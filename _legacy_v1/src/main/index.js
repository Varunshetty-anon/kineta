import { app, shell, BrowserWindow, ipcMain, session, desktopCapturer } from 'electron'
import { join } from 'path'
import fs from 'fs/promises'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'

let mainWindow = null

function getBrainFilePath() {
  return join(app.getPath('userData'), 'kineta-brain-v1.json')
}

async function fetchJsonSafe(url, timeoutMs = 10000) {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Kineta-AudioEngine/2.0 (https://kineta.audio)',
        Accept: 'application/json'
      },
      signal: controller.signal
    })
    clearTimeout(timeoutId)
    if (!res.ok) return { ok: false, status: res.status, data: null }
    const data = await res.json()
    return { ok: true, status: res.status, data }
  } catch (err) {
    clearTimeout(timeoutId)
    return { ok: false, status: 0, data: null, error: err?.message || String(err) }
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: 'Kineta',
    width: 1400,
    height: 900,
    minWidth: 780,
    minHeight: 580,
    show: true,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#06060a',
      symbolColor: '#d4d4dc',
      height: 52
    },
    backgroundColor: '#050508',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  const bringToFront = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.show()
    mainWindow.focus()
  }

  bringToFront()
  mainWindow.once('ready-to-show', bringToFront)
  mainWindow.webContents.once('did-finish-load', bringToFront)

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

app.whenReady().then(() => {
  app.setName?.('Kineta')
  electronApp.setAppUserModelId('com.kineta.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // System audio loopback handler for Live Mode
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
      callback({ video: sources[0], audio: 'loopback' })
    })
  })

  // IPC: Toggle / Exit Fullscreen
  ipcMain.handle('toggle-fullscreen', () => {
    if (!mainWindow) return false
    const isFullScreen = mainWindow.isFullScreen()
    mainWindow.setFullScreen(!isFullScreen)
    if (!isFullScreen) {
      mainWindow.setMenuBarVisibility(false)
    }
    return !isFullScreen
  })

  ipcMain.handle('exit-fullscreen', () => {
    if (!mainWindow) return
    mainWindow.setFullScreen(false)
    mainWindow.setMenuBarVisibility(false)
  })

  ipcMain.handle('is-fullscreen', () => {
    return mainWindow ? mainWindow.isFullScreen() : false
  })

  // Native Desktop Persistence for Self-Training KinetaBrain
  ipcMain.handle('load-brain', async () => {
    try {
      const raw = await fs.readFile(getBrainFilePath(), 'utf8')
      return JSON.parse(raw)
    } catch {
      return null
    }
  })

  ipcMain.handle('save-brain', async (_event, data) => {
    try {
      const target = getBrainFilePath()
      await fs.writeFile(target, JSON.stringify(data), 'utf8')
      return true
    } catch {
      return false
    }
  })

  // Multi-Source Free Cloud Enrichment (LRCLIB + lyrics.ovh plain fallback + Deezer canonical BPM/gain)
  ipcMain.handle('cloud-enrich-track', async (_event, meta = {}) => {
    const title = String(meta.title || '').trim()
    const artist = String(meta.artist || '').trim()
    const dur = Math.round(meta.fullDuration || meta.duration || 0)
    if (!title) return { ok: false, lrclib: null, plainFallback: null, cloudBpm: 0 }

    const queries = []
    if (artist && dur > 45) {
      const params = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(dur) })
      queries.push(fetchJsonSafe(`https://lrclib.net/api/get?${params.toString()}`, 8000))
    } else {
      queries.push(Promise.resolve({ ok: false, data: null }))
    }

    const qStr = [artist, title].filter(Boolean).join(' ')
    queries.push(fetchJsonSafe(`https://lrclib.net/api/search?q=${encodeURIComponent(qStr)}`, 8000))
    queries.push(
      fetchJsonSafe(`https://api.deezer.com/search?q=${encodeURIComponent(qStr)}&limit=3`, 6000)
    )

    const [exactRes, searchRes, deezerRes] = await Promise.all(queries)

    let cloudBpm = 0
    if (deezerRes.ok && Array.isArray(deezerRes.data?.data)) {
      const firstHit = deezerRes.data.data.find((d) => d.bpm && d.bpm > 45) || null
      if (firstHit) cloudBpm = Math.round(firstHit.bpm)
    }

    let plainFallback = null
    const hasSynced =
      (exactRes.ok && exactRes.data?.syncedLyrics) ||
      (searchRes.ok && Array.isArray(searchRes.data) && searchRes.data.some((r) => r.syncedLyrics))

    if (!hasSynced && artist) {
      const ovh = await fetchJsonSafe(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
        6500
      )
      if (ovh.ok && ovh.data?.lyrics) {
        plainFallback = ovh.data.lyrics
      }
    }

    return {
      ok: true,
      exact: exactRes.ok ? exactRes.data : null,
      search: searchRes.ok && Array.isArray(searchRes.data) ? searchRes.data : [],
      plainFallback,
      cloudBpm
    }
  })

  // General CORS-free JSON bridge
  ipcMain.handle('fetch-json', async (_event, url, options = {}) => {
    const res = await fetchJsonSafe(url, options.timeoutMs || 12000)
    return {
      ok: res.ok,
      status: res.status || 0,
      data: res.data,
      error: res.error || (res.ok ? null : `HTTP ${res.status}`)
    }
  })

  // Binary audio stream bridge
  ipcMain.handle('fetch-audio-buffer', async (_event, url) => {
    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 20000)
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Kineta-AudioEngine/2.0 (https://kineta.audio)' },
        signal: controller.signal
      })
      clearTimeout(timeoutId)
      if (!res.ok) {
        return { ok: false, status: res.status, buffer: null, contentType: null, error: `HTTP ${res.status}` }
      }
      const arrayBuffer = await res.arrayBuffer()
      return {
        ok: true,
        status: res.status,
        buffer: new Uint8Array(arrayBuffer),
        contentType: res.headers.get('content-type') || 'audio/mpeg',
        error: null
      }
    } catch (err) {
      return { ok: false, status: 0, buffer: null, contentType: null, error: err?.message || String(err) }
    }
  })

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
