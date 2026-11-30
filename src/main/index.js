import {
  app,
  shell,
  BrowserWindow,
  Menu,
  ipcMain,
  session,
  desktopCapturer,
  dialog,
  protocol,
  net,
  components
} from 'electron'
import { join, extname, basename, resolve as resolvePath } from 'path'
import { pathToFileURL } from 'url'
import { spawn } from 'child_process'
import crypto from 'crypto'
import http from 'http'
import fs from 'fs/promises'
import fsSync from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { createUpdater } from './updater.js'

const APP_NAME = 'Kineta'
const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.webm'])
const UA = 'Kineta/3.0 (desktop music visualizer)'
const NOT_MUSIC = /(^|[\\/ _.()-])(sfx|fx|sound ?effects?|samples?|stems?|one.?shots?|foley|ringtones?|asset|assets|ambien(ce|t loop)|risers?|swoosh|whoosh|woosh|stingers?|notification|alert|voice ?memo|recording|podcast|audiobook|tutorial)([\\/ _.()-]|$)/i

if (process.env.KINETA_USER_DATA) {
  app.setPath('userData', process.env.KINETA_USER_DATA)
}
if (process.env.KINETA_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.KINETA_DEBUG_PORT)
}
// Smooth, GPU-first rendering for the show
app.commandLine.appendSwitch('force_high_performance_gpu')
// macOS: system-audio capture for Live mode (ScreenCaptureKit loopback, macOS 13+ / CoreAudio tap 14.2+)
if (process.platform === 'darwin') app.commandLine.appendSwitch('enable-features', 'MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride')
app.commandLine.appendSwitch('enable-gpu-rasterization')
app.commandLine.appendSwitch('ignore-gpu-blocklist')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'kmedia',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
  }
])

let mainWindow = null

// ---------------------------------------------------------------- kineta:// links
// Email links (account confirmation, password reset, magic links) come back as kineta://auth-callback#access_token=...
// so they open THIS app and sign the user in, on Windows and macOS. One running instance receives them.
const PROTOCOL = 'kineta'
let pendingDeepLink = null
if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [resolvePath(process.argv[1])])
else app.setAsDefaultProtocolClient(PROTOCOL)
const deliverDeepLink = (url) => {
  if (!url || !String(url).startsWith(`${PROTOCOL}://`)) return
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    mainWindow.webContents.send('deeplink', url)
  } else pendingDeepLink = url
}
if (!process.env.KINETA_DEBUG_PORT && !app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', (_e, argv) => deliverDeepLink(argv.find((a) => String(a).startsWith(`${PROTOCOL}://`))))
app.on('open-url', (e, url) => {
  e.preventDefault() // macOS
  deliverDeepLink(url)
})
pendingDeepLink = process.argv.find((a) => String(a).startsWith(`${PROTOCOL}://`)) || null

const paths = {
  get data() {
    return app.getPath('userData')
  },
  get media() {
    return join(app.getPath('userData'), 'media')
  },
  get covers() {
    return join(app.getPath('userData'), 'covers')
  }
}

async function ensureDirs() {
  await fs.mkdir(paths.media, { recursive: true })
  await fs.mkdir(paths.covers, { recursive: true })
}

// keep the downloaded-audio cache bounded (oldest files go first)
async function pruneCache(maxBytes = 3 * 1024 ** 3) {
  const files = []
  for (const f of await fs.readdir(paths.media).catch(() => [])) {
    const st = await fs.stat(join(paths.media, f)).catch(() => null)
    if (st) files.push({ f, size: st.size, t: st.atimeMs || st.mtimeMs })
  }
  let total = files.reduce((a, b) => a + b.size, 0)
  files.sort((a, b) => a.t - b.t)
  for (const x of files) {
    if (total <= maxBytes) break
    await fs.unlink(join(paths.media, x.f)).catch(() => {})
    total -= x.size
  }
}

const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 20)

async function fetchWithTimeout(url, { timeoutMs = 12000, headers = {} } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await net.fetch(url, {
      headers: { 'User-Agent': UA, ...headers },
      signal: controller.signal
    })
  } finally {
    clearTimeout(timer)
  }
}

// ---------------------------------------------------------------- local library

// loop / sample libraries that live inside Music folders (macOS GarageBand + Logic, DAW sample packs): not songs
const SKIP_DIRS = /^(Audio Music Apps|GarageBand|Logic|Apple Loops|Voice Memos|Ableton|FL Studio|Splice|Samples?|Loops)$/i
async function walk(dir, out, depth = 0) {
  if (depth > 6) return
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (!e.name.startsWith('.') && !SKIP_DIRS.test(e.name)) await walk(full, out, depth + 1)
    } else if (AUDIO_EXT.has(extname(e.name).toLowerCase())) {
      out.push(full)
    }
  }
}

function guessFromFilename(file) {
  const name = basename(file, extname(file))
  const m = name.split(' - ')
  if (m.length >= 2) return { title: m[0].trim(), artist: m.slice(1).join(' - ').trim() }
  return { title: name.trim(), artist: '' }
}

async function readTrackMeta(file) {
  const mm = await import('music-metadata')
  const stat = await fs.stat(file)
  let common = {}
  let format = {}
  try {
    const parsed = await mm.parseFile(file, { duration: true, skipCovers: false })
    common = parsed.common || {}
    format = parsed.format || {}
  } catch (err) {
    console.warn('[kineta] metadata failed', file, err?.message)
  }
  const guess = guessFromFilename(file)
  let coverPath = ''
  const pic = common.picture?.[0]
  if (pic?.data) {
    const ext = /png/i.test(pic.format || '') ? '.png' : '.jpg'
    coverPath = join(paths.covers, `local-${hash(file)}${ext}`)
    if (!fsSync.existsSync(coverPath)) await fs.writeFile(coverPath, Buffer.from(pic.data))
  }
  const artists = common.artists?.length ? common.artists : common.artist ? [common.artist] : []
  return {
    id: `local-${hash(file)}`,
    source: 'local',
    path: file,
    title: common.title || guess.title,
    artist: artists.join(', ') || guess.artist || 'Unknown artist',
    primaryArtist: artists[0] || guess.artist.split(/[;,&]/)[0]?.trim() || '',
    album: common.album || '',
    genreTags: common.genre || [],
    tagBpm: common.bpm || 0,
    duration: format.duration || 0,
    sampleRate: format.sampleRate || 0,
    bitDepth: format.bitsPerSample || 0,
    codec: format.codec || extname(file).slice(1).toUpperCase(),
    lossless: !!format.lossless,
    bitrate: format.bitrate || 0,
    coverPath,
    size: stat.size,
    mtime: stat.mtimeMs
  }
}

// ---------------------------------------------------------------- now playing (Windows SMTC)

const SMTC_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' })[0]
function Await($op, $type) { $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$propType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$lastKey = ''
$props = $null
while ($true) {
  $s = $null
  $sessions = $mgr.GetSessions()
  foreach ($c in $sessions) { if ($c.SourceAppUserModelId -match 'Spotify') { $s = $c } }
  if (-not $s) { $s = $mgr.GetCurrentSession() }
  if ($s) {
    $t = $s.GetTimelineProperties()
    $info = $s.GetPlaybackInfo()
    $key = $s.SourceAppUserModelId + '|' + $t.EndTime.Ticks + '|' + $t.StartTime.Ticks
    if ($key -ne $lastKey -or $props -eq $null -or ([DateTime]::Now.Second % 3 -eq 0)) {
      $props = Await ($s.TryGetMediaPropertiesAsync()) $propType
      $lastKey = $key
    }
    $o = [ordered]@{
      app = $s.SourceAppUserModelId
      title = $props.Title
      artist = $props.Artist
      album = $props.AlbumTitle
      status = [string]$info.PlaybackStatus
      position = $t.Position.TotalSeconds
      duration = $t.EndTime.TotalSeconds
      updated = $t.LastUpdatedTime.ToUnixTimeMilliseconds()
      now = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    }
    [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress))
  } else {
    [Console]::Out.WriteLine('{"none":true}')
  }
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 350
}
`

// macOS equivalent of the SMTC loop: JavaScript-for-Automation polling Spotify / Apple Music (never launches them:
// Application(x).running() is checked first). Emits the same JSON line shape as the PowerShell script.
const MAC_NOWPLAYING_SCRIPT = String.raw`
ObjC.import('Foundation')
function out(s) {
  $.NSFileHandle.fileHandleWithStandardOutput.writeData($(s + '
').dataUsingEncoding($.NSUTF8StringEncoding))
}
while (true) {
  var o = null
  var apps = ['Spotify', 'Music']
  for (var i = 0; i < apps.length; i++) {
    try {
      var A = Application(apps[i])
      if (!A.running()) continue
      var st = String(A.playerState())
      if (st === 'stopped') continue
      var t = A.currentTrack
      var dur = Number(t.duration()) || 0
      if (apps[i] === 'Spotify') dur = dur / 1000
      var now = Date.now()
      var cand = { app: apps[i], title: String(t.name() || ''), artist: String(t.artist() || ''), album: String(t.album() || ''),
        status: st === 'playing' ? 'Playing' : 'Paused', position: Number(A.playerPosition()) || 0, duration: dur, updated: now, now: now }
      if (!o || cand.status === 'Playing') o = cand
      if (cand.status === 'Playing') break
    } catch (e) {}
  }
  out(JSON.stringify(o || { none: true }))
  delay(0.35)
}
`

let smtcProc = null
function startNowPlaying() {
  if (smtcProc) return true
  if (process.platform === 'darwin') {
    const scriptPath = join(app.getPath('temp'), 'kineta-nowplaying.js')
    fsSync.writeFileSync(scriptPath, MAC_NOWPLAYING_SCRIPT, 'utf8')
    smtcProc = spawn('/usr/bin/osascript', ['-l', 'JavaScript', scriptPath])
  } else if (process.platform === 'win32') {
    const scriptPath = join(app.getPath('temp'), 'kineta-smtc.ps1')
    fsSync.writeFileSync(scriptPath, SMTC_SCRIPT, 'utf8')
    smtcProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
      windowsHide: true
    })
  } else return false
  smtcProc.on('error', () => {
    smtcProc = null
  })
  let buf = ''
  smtcProc.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line.startsWith('{')) continue
      try {
        const data = JSON.parse(line)
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('nowplaying:update', data)
      } catch {
        /* partial line */
      }
    }
  })
  smtcProc.on('exit', () => {
    smtcProc = null
  })
  return true
}
function stopNowPlaying() {
  if (smtcProc) {
    smtcProc.kill()
    smtcProc = null
  }
}

// ---------------------------------------------------------------- window

function createWindow() {
  mainWindow = new BrowserWindow({
    title: APP_NAME,
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 16, y: 15 }, vibrancy: undefined }
      : { titleBarOverlay: { color: '#00000000', symbolColor: '#e8e8ec', height: 44 } }),
    backgroundColor: '#07070a',
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow.show())
  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingDeepLink) setTimeout(() => deliverDeepLink(pendingDeepLink), 1500)
    pendingDeepLink = null
  })
  mainWindow.on('enter-full-screen', () => mainWindow.webContents.send('window:fullscreen', true))
  mainWindow.on('leave-full-screen', () => mainWindow.webContents.send('window:fullscreen', false))

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  // Clean Chrome User-Agent so Spotify's Web Playback SDK & widevine-license WAF accept the embedded player
  const chromeMajor = (process.versions.chrome || '142').split('.')[0]
  const cleanUa = app.userAgentFallback.replace(/\s+(Kineta|Electron)\/\S+/gi, '')
  app.userAgentFallback = cleanUa
  // castLabs Electron (Widevine): the DRM module must be ready before Spotify's in-app player can play.
  // `components` only exists in the castLabs build; plain Electron skips this.
  if (components?.whenReady) {
    await components.whenReady().catch((err) => console.warn('[widevine] not available', err?.message || err))
  }
  app.setName(APP_NAME)
  electronApp.setAppUserModelId('com.kineta.app')
  await ensureDirs()
  pruneCache().catch(() => {})

  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['*://*.spotify.com/*', '*://*.scdn.co/*'] },
    (details, callback) => {
      const headers = { ...details.requestHeaders, 'User-Agent': cleanUa }
      if (headers['Sec-CH-UA'] || headers['sec-ch-ua']) {
        const ch = `"Google Chrome";v="${chromeMajor}", "Chromium";v="${chromeMajor}", "Not_A Brand";v="24"`
        if (headers['sec-ch-ua']) headers['sec-ch-ua'] = ch
        else headers['Sec-CH-UA'] = ch
      }
      callback({ requestHeaders: headers })
    }
  )

  session.defaultSession.webRequest.onCompleted(
    { urls: ['*://*.spotify.com/*widevine-license*'] },
    (details) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('spotify:drm', {
          ok: details.statusCode >= 200 && details.statusCode < 300,
          status: details.statusCode
        })
      }
    }
  )

  // kmedia://file/<encoded absolute path>  -> streams local audio / covers with range support
  protocol.handle('kmedia', async (request) => {
    const url = new URL(request.url)
    const filePath = decodeURIComponent(url.pathname.replace(/^\//, ''))
    const res = await net.fetch(pathToFileURL(filePath).toString(), { headers: request.headers })
    const headers = new Headers(res.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Cache-Control', 'max-age=31536000')
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  })

  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
      callback({ video: sources[0], audio: 'loopback' })
    })
  })

  ipcMain.handle('window:toggle-fullscreen', (_e, force) => {
    if (!mainWindow) return false
    if (process.platform === 'darwin') {
      const next = typeof force === 'boolean' ? force : !mainWindow.isSimpleFullScreen()
      mainWindow.setSimpleFullScreen(next)
      mainWindow.webContents.send('window:fullscreen', next)
      return next
    }
    if (process.platform === 'linux' && !process.env.XDG_CURRENT_DESKTOP) {
      const next = typeof force === 'boolean' ? force : !mainWindow._headlessFs
      mainWindow._headlessFs = next
      mainWindow.webContents.send('window:fullscreen', next)
      return next
    }
    const next = typeof force === 'boolean' ? force : !mainWindow.isFullScreen()
    mainWindow.setFullScreen(next)
    return next
  })

  // Library
  ipcMain.handle('library:default-folders', () => {
    const music = app.getPath('music')
    return fsSync.existsSync(music) ? [music] : []
  })

  ipcMain.handle('library:pick', async (_e, kind = 'files') => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: kind === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'],
      filters:
        kind === 'folder'
          ? []
          : [{ name: 'Audio', extensions: [...AUDIO_EXT].map((e) => e.slice(1)) }]
    })
    return res.canceled ? [] : res.filePaths
  })

  ipcMain.handle('library:scan', async (_e, targets = [], knownMtimes = {}) => {
    const files = []
    for (const t of targets) {
      try {
        const st = await fs.stat(t)
        if (st.isDirectory()) await walk(t, files)
        else if (AUDIO_EXT.has(extname(t).toLowerCase())) files.push(t)
      } catch {
        /* missing */
      }
    }
    const out = []
    for (const f of files) {
      try {
        const st = await fs.stat(f)
        if (st.size < 400 * 1024 || NOT_MUSIC.test(f)) continue // skip SFX / stingers / sample packs
        if (knownMtimes[f] && knownMtimes[f] === st.mtimeMs) {
          out.push({ path: f, unchanged: true })
          continue
        }
        const meta = await readTrackMeta(f)
        // songs only: real tracks are 90 s+ and are not SFX/loops/recordings
        if (!meta.duration || meta.duration < 90 || NOT_MUSIC.test(meta.title || '')) continue
        out.push(meta)
      } catch (err) {
        console.warn('[kineta] scan failed', f, err?.message)
      }
    }
    return out
  })

  ipcMain.handle('library:read-file', async (_e, filePath) => {
    const data = await fs.readFile(filePath)
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  })

  // Network
  ipcMain.handle('net:json', async (_e, url, opts = {}) => {
    try {
      const res = await fetchWithTimeout(url, { timeoutMs: opts.timeoutMs || 12000 })
      if (!res.ok) return { ok: false, status: res.status, data: null }
      return { ok: true, status: res.status, data: await res.json() }
    } catch (err) {
      return { ok: false, status: 0, data: null, error: err?.message }
    }
  })

  // Generic JSON request (used for cloud sync: Supabase auth + REST)
  // upload one of the user's own music files to their private cloud bucket (binary body; renderer can't stream files)
  ipcMain.handle('cloud:upload', async (_e, { url, headers = {}, filePath, maxBytes = 50 * 1024 * 1024 } = {}) => {
    try {
      const st = await fs.stat(filePath)
      if (st.size > maxBytes) return { ok: false, error: 'file too large for cloud sync', size: st.size }
      const buf = await fs.readFile(filePath)
      const ext = extname(filePath).toLowerCase()
      const type = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg' }[ext] || 'application/octet-stream'
      const res = await net.fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': type }, body: buf })
      return { ok: res.ok, status: res.status, size: st.size, text: res.ok ? '' : (await res.text()).slice(0, 300) }
    } catch (err) {
      return { ok: false, status: 0, error: err?.message || String(err) }
    }
  })

  ipcMain.handle('net:request', async (_e, { method = 'GET', url, headers = {}, body = null, timeoutMs = 15000 } = {}) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await net.fetch(url, {
        method,
        headers: { 'User-Agent': UA, ...headers },
        body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
        signal: controller.signal
      })
      const text = await res.text()
      let data = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = null
      }
      return { ok: res.ok, status: res.status, data, text: data ? '' : text.slice(0, 500) }
    } catch (err) {
      return { ok: false, status: 0, data: null, text: err?.message || String(err) }
    } finally {
      clearTimeout(timer)
    }
  })

  // Download a remote asset once into the on-disk cache (full original stream, no re-encode)
  ipcMain.handle('cache:fetch', async (_e, url, key, kind = 'media') => {
    const dir = kind === 'cover' ? paths.covers : paths.media
    const guessExt = kind === 'cover' ? '.jpg' : '.mp3'
    const target = join(dir, `${hash(key || url)}${guessExt}`)
    if (fsSync.existsSync(target)) {
      const st = await fs.stat(target)
      if (st.size > 1024) return { ok: true, path: target, cached: true }
    }
    try {
      const res = await fetchWithTimeout(url, { timeoutMs: kind === 'cover' ? 15000 : 120000 })
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < 1024) return { ok: false, error: 'Empty response' }
      await fs.writeFile(target, buf)
      return { ok: true, path: target, cached: false, bytes: buf.length }
    } catch (err) {
      return { ok: false, error: err?.message || String(err) }
    }
  })

  ipcMain.handle('cache:stats', async () => {
    let bytes = 0
    let files = 0
    for (const d of [paths.media, paths.covers]) {
      for (const f of await fs.readdir(d).catch(() => [])) {
        const st = await fs.stat(join(d, f)).catch(() => null)
        if (st) {
          bytes += st.size
          files++
        }
      }
    }
    return { bytes, files }
  })

  // Now playing (Spotify or any SMTC app) for Live mode lyrics
  ipcMain.handle('nowplaying:start', () => startNowPlaying())
  ipcMain.handle('nowplaying:stop', () => stopNowPlaying())

  // Cloud SQL helper, safe external links, and read-only Spotify playlist metadata
  ipcMain.handle('cloud:schema-sql', async () => {
    const candidates = [
      join(app.getAppPath(), 'supabase/schema.sql'),
      join(__dirname, '../../supabase/schema.sql')
    ]
    for (const p of candidates) {
      if (fsSync.existsSync(p)) return await fs.readFile(p, 'utf8')
    }
    return ''
  })

  ipcMain.handle('shell:open', (_e, url) => {
    // web links, plus Spotify track/album links (open the user's own Spotify app)
    if (typeof url === 'string' && (/^https?:\/\//i.test(url) || /^spotify:(track|album|artist|playlist):[A-Za-z0-9]{10,40}$/.test(url))) {
      shell.openExternal(url)
      return true
    }
    return false
  })

  ipcMain.handle('spotify:playlist-meta', async (_e, url) => {
    const m = String(url || '').match(/open\.spotify\.com\/(playlist|album)\/([A-Za-z0-9]+)/i)
    if (!m) return { ok: false, error: 'Paste a public Spotify playlist or album link' }
    const [, kind, id] = m
    try {
      const res = await fetchWithTimeout(`https://open.spotify.com/embed/${kind}/${id}`, { timeoutMs: 12000 })
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
      const html = await res.text()
      const dataMatch = html.match(/<script\s+id="__NEXT_DATA__"\s+type="application\/json">([\s\S]*?)<\/script>/i)
      if (!dataMatch) return { ok: false, error: 'Could not read playlist metadata (check it is public)' }
      const json = JSON.parse(dataMatch[1])
      const entity = json?.props?.pageProps?.state?.data?.entity || {}
      const rawTracks = Array.isArray(entity.trackList) ? entity.trackList : []
      const tracks = rawTracks
        .filter((x) => x && x.title)
        .map((x) => ({ title: String(x.title).trim(), artist: String(x.subtitle || '').trim() }))
      if (!tracks.length) return { ok: false, error: 'No tracks found in playlist' }
      return { ok: true, name: String(entity.name || entity.title || 'Spotify Playlist').trim(), tracks }
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed reading Spotify playlist' }
    }
  })

  // Spotify Web API PKCE OAuth via loopback redirect (user supplies own Client ID; no client secret stored)
  ipcMain.handle('spotify:pkce-auth', async (_e, clientId) => {
    const cid = String(clientId || '').trim()
    if (!cid || cid.length < 16) return { ok: false, error: 'Enter your Spotify Developer Client ID first' }
    const redirectUri = 'http://127.0.0.1:43827/callback'
    const verifier = crypto.randomBytes(48).toString('base64url')
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
    const state = crypto.randomBytes(16).toString('hex')
    const scope = 'user-top-read user-library-read user-read-recently-played user-read-playback-state user-modify-playback-state user-follow-read playlist-read-private user-read-private user-read-email streaming'

    let server = null
    try {
      const code = await new Promise((resolve, reject) => {
        let timer = null
        server = http.createServer((req, res) => {
          try {
            const url = new URL(req.url || '/', redirectUri)
            if (url.pathname !== '/callback') {
              res.writeHead(404).end('Not found')
              return
            }
            const errParam = url.searchParams.get('error')
            const gotState = url.searchParams.get('state')
            const authCode = url.searchParams.get('code')
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
            res.end(
              errParam
                ? '<html><body style="background:#0c0c0f;color:#e5e5ea;font-family:sans-serif;padding:40px"><h2>Authorization cancelled</h2><p>You can close this tab and return to Kineta.</p></body></html>'
                : '<html><body style="background:#0c0c0f;color:#e5e5ea;font-family:sans-serif;padding:40px"><h2>Connected to Kineta</h2><p>You can close this tab and return to Kineta.</p></body></html>'
            )
            clearTimeout(timer)
            if (errParam) return reject(new Error(errParam))
            if (gotState !== state || !authCode) return reject(new Error('Invalid OAuth callback state'))
            resolve(authCode)
          } catch (err) {
            reject(err)
          }
        })
        server.on('error', (err) => {
          clearTimeout(timer)
          reject(err)
        })
        server.listen(43827, '127.0.0.1', () => {
          const authUrl =
            'https://accounts.spotify.com/authorize?' +
            new URLSearchParams({
              client_id: cid,
              response_type: 'code',
              redirect_uri: redirectUri,
              code_challenge_method: 'S256',
              code_challenge: challenge,
              state,
              scope
            }).toString()
          shell.openExternal(authUrl)
        })
        timer = setTimeout(() => reject(new Error('Spotify sign-in timed out')), 120000)
      })

      const tokenRes = await net.fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cid,
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier
        }).toString()
      })
      const json = await tokenRes.json().catch(() => ({}))
      if (!tokenRes.ok || !json.access_token) {
        return { ok: false, error: json.error_description || json.error || `HTTP ${tokenRes.status}` }
      }
      return { ok: true, ...json }
    } catch (err) {
      return { ok: false, error: err?.message || 'Spotify PKCE sign-in failed' }
    } finally {
      try {
        server?.close()
      } catch {
        /* ignore close errors */
      }
    }
  })

  ipcMain.handle('spotify:pkce-refresh', async (_e, clientId, refreshToken) => {
    const cid = String(clientId || '').trim()
    const rt = String(refreshToken || '').trim()
    if (!cid || !rt) return { ok: false, error: 'Missing Spotify refresh token' }
    try {
      const res = await net.fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cid,
          grant_type: 'refresh_token',
          refresh_token: rt
        }).toString()
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.access_token) {
        return { ok: false, error: json.error_description || json.error || `HTTP ${res.status}` }
      }
      return { ok: true, ...json }
    } catch (err) {
      return { ok: false, error: err?.message || 'Token refresh failed' }
    }
  })

  const updater = createUpdater({ getWindow: () => mainWindow })
  ipcMain.handle('updater:status', () => updater.getStatus())
  ipcMain.handle('updater:check', (_e, opts = {}) =>
    updater.checkForUpdates({ manual: opts.manual !== false })
  )
  ipcMain.handle('updater:install', () => updater.installUpdate())

  if (process.platform === 'darwin') {
    const menuTemplate = [
      {
        label: APP_NAME,
        submenu: [
          { role: 'about' },
          {
            label: 'Check for Updates…',
            click: () => {
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('update:manual-check')
              }
              updater.checkForUpdates({ manual: true }).catch(() => {})
            }
          },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          {
            label: 'Toggle Full Screen',
            accelerator: 'Ctrl+Command+F',
            click: () => {
              if (!mainWindow) return
              const next = !mainWindow.isSimpleFullScreen()
              mainWindow.setSimpleFullScreen(next)
              mainWindow.webContents.send('window:fullscreen', next)
            }
          },
          ...(is.dev || process.env.KINETA_DEBUG_PORT
            ? [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }]
            : [])
        ]
      },
      { role: 'windowMenu' }
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate))
  }

  createWindow()
  updater.startAutoCheck()

  app.on('before-quit', () => updater.stopAutoCheck())

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', stopNowPlaying)
app.on('window-all-closed', () => {
  stopNowPlaying()
  if (process.platform !== 'darwin') app.quit()
})

