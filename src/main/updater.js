import { app, net, shell } from 'electron'
import { spawn } from 'child_process'
import crypto from 'crypto'
import fs from 'fs/promises'
import fsSync from 'fs'
import os from 'os'
import { basename, join } from 'path'

const DEFAULT_MANIFEST_URL =
  'https://github.com/Varunshetty-anon/kineta/releases/latest/download/release.json'
const CHECK_INTERVAL_MS = 30 * 60 * 1000
const UA = 'Kineta-Updater/1.0'

export function compareSemver(a, b) {
  const parse = (v) =>
    String(v || '0.0.0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.length, pb.length, 3)
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0
    const db = pb[i] || 0
    if (da > db) return 1
    if (da < db) return -1
  }
  return 0
}

function normalizeSha512(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (/^[0-9a-f]{128}$/i.test(s)) return s.toLowerCase()
  try {
    const hex = Buffer.from(s, 'base64').toString('hex')
    return hex.length === 128 ? hex.toLowerCase() : ''
  } catch {
    return ''
  }
}

function fileSha512(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha512')
    const rs = fsSync.createReadStream(filePath)
    rs.on('data', (chunk) => h.update(chunk))
    rs.on('error', reject)
    rs.on('end', () => resolve(h.digest('hex')))
  })
}

function execFilePromise(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let errOut = ''
    p.stderr.on('data', (d) => {
      errOut += d.toString('utf8')
    })
    p.on('error', reject)
    p.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(errOut.trim() || `${basename(cmd)} exited with ${code}`))
    })
  })
}

export function createUpdater({ getWindow }) {
  const getCurrentVersion = () => process.env.KINETA_APP_VERSION || app.getVersion()
  const getManifestUrl = () => process.env.KINETA_UPDATE_URL || DEFAULT_MANIFEST_URL
  const getPlatformKey = () =>
    process.env.KINETA_UPDATE_PLATFORM || `${process.platform}-${process.arch}`

  let stagedPath = null
  let stagedVersion = null
  let lastProgressSentAt = 0
  let pollTimer = null

  const status = {
    state: 'idle', // idle | checking | downloading | verifying | ready | installing | up-to-date | error
    currentVersion: getCurrentVersion(),
    version: null,
    progress: 0,
    transferred: 0,
    total: 0,
    releaseUrl: null,
    publishedAt: null,
    notes: '',
    error: null
  }

  const snapshot = () => ({
    ...status,
    currentVersion: getCurrentVersion()
  })

  const emit = (patch = {}, throttle = false) => {
    Object.assign(status, patch, { currentVersion: getCurrentVersion() })
    const now = Date.now()
    if (throttle && now - lastProgressSentAt < 120) return
    lastProgressSentAt = now
    const win = getWindow?.()
    if (win && !win.isDestroyed()) {
      win.webContents.send('update:status', snapshot())
    }
  }

  async function fetchJson(url, timeoutMs = 15000) {
    const sep = url.includes('?') ? '&' : '?'
    const bustUrl = `${url}${sep}_t=${Date.now()}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await net.fetch(bustUrl, {
        headers: {
          'User-Agent': UA,
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache'
        },
        signal: controller.signal
      })
      if (!res.ok) return { ok: false, status: res.status, data: null }
      return { ok: true, status: res.status, data: await res.json() }
    } catch (err) {
      return { ok: false, status: 0, data: null, error: err?.message || String(err) }
    } finally {
      clearTimeout(timer)
    }
  }

  async function stageDarwinZip(zipPath, updateDir) {
    const stageDir = join(updateDir, 'staged')
    await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {})
    await fs.mkdir(stageDir, { recursive: true })
    await execFilePromise('/usr/bin/ditto', ['-x', '-k', zipPath, stageDir])
    const entries = await fs.readdir(stageDir)
    const appName = entries.find((e) => e === 'Kineta.app') || entries.find((e) => e.endsWith('.app'))
    if (!appName) throw new Error('Extracted macOS archive did not contain Kineta.app')
    const appBundle = join(stageDir, appName)
    const binPath = join(appBundle, 'Contents', 'MacOS', 'Kineta')
    if (!fsSync.existsSync(binPath)) {
      throw new Error('Extracted Kineta.app bundle is incomplete')
    }
    await execFilePromise('/usr/bin/xattr', ['-cr', appBundle]).catch(() => {})
    return appBundle
  }

  async function cleanOldDownloads(updateDir, keepFile) {
    const entries = await fs.readdir(updateDir).catch(() => [])
    for (const name of entries) {
      if (name === keepFile || name === 'staged') continue
      await fs.rm(join(updateDir, name), { recursive: true, force: true }).catch(() => {})
    }
  }

  async function downloadAndStage(asset, manifest) {
    const expectedHex = normalizeSha512(asset.sha512)
    if (!expectedHex) throw new Error('Release manifest is missing a valid SHA-512 checksum')

    const updateDir = join(os.tmpdir(), 'kineta-update')
    await fs.mkdir(updateDir, { recursive: true })
    const safeName = basename(asset.file || new URL(asset.url).pathname) || `kineta-${manifest.version}.bin`
    const finalPath = join(updateDir, safeName)
    const partPath = `${finalPath}.part`
    await cleanOldDownloads(updateDir, safeName)

    let verifiedOnDisk = false
    if (fsSync.existsSync(finalPath)) {
      const existingHex = await fileSha512(finalPath).catch(() => '')
      if (existingHex === expectedHex) verifiedOnDisk = true
      else await fs.unlink(finalPath).catch(() => {})
    }

    if (!verifiedOnDisk) {
      await fs.unlink(partPath).catch(() => {})
      emit({
        state: 'downloading',
        version: manifest.version,
        progress: 0,
        transferred: 0,
        total: asset.size || 0,
        releaseUrl: manifest.releaseUrl || null,
        publishedAt: manifest.publishedAt || null,
        notes: manifest.notes || '',
        error: null
      })

      const res = await net.fetch(asset.url, { headers: { 'User-Agent': UA } })
      if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`)

      const total = Number(res.headers.get('content-length')) || Number(asset.size) || 0
      const hasher = crypto.createHash('sha512')
      const ws = fsSync.createWriteStream(partPath)
      const reader = res.body.getReader()
      let transferred = 0

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
          hasher.update(buf)
          transferred += buf.length
          if (!ws.write(buf)) {
            await new Promise((r) => ws.once('drain', r))
          }
          const progress = total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 0
          emit({ state: 'downloading', progress, transferred, total }, true)
        }
        await new Promise((resolve, reject) => ws.end((err) => (err ? reject(err) : resolve())))
      } catch (err) {
        ws.destroy()
        await fs.unlink(partPath).catch(() => {})
        throw err
      }

      emit({ state: 'verifying', progress: 99, transferred, total })
      const gotHex = hasher.digest('hex')
      if (gotHex !== expectedHex) {
        await fs.unlink(partPath).catch(() => {})
        throw new Error('Update integrity check failed (SHA-512 mismatch)')
      }
      await fs.rename(partPath, finalPath)
    }

    let targetPayload = finalPath
    if (process.platform === 'darwin' && finalPath.endsWith('.zip')) {
      emit({ state: 'verifying', version: manifest.version, progress: 99 })
      targetPayload = await stageDarwinZip(finalPath, updateDir)
    } else if (process.platform === 'linux') {
      await fs.chmod(finalPath, 0o755).catch(() => {})
    }

    stagedPath = targetPayload
    stagedVersion = manifest.version
    emit({
      state: 'ready',
      version: manifest.version,
      progress: 100,
      releaseUrl: manifest.releaseUrl || null,
      publishedAt: manifest.publishedAt || null,
      notes: manifest.notes || '',
      error: null
    })
  }

  function resolveAsset(manifest) {
    const platforms = manifest?.platforms || {}
    const key = getPlatformKey()
    if (platforms[key]) return platforms[key]
    if (key.startsWith('win32-') && platforms['win32-x64']) return platforms['win32-x64']
    return null
  }

  async function checkForUpdates({ manual = false } = {}) {
    if (['checking', 'downloading', 'verifying', 'installing'].includes(status.state)) {
      return snapshot()
    }
    if (status.state === 'ready' && stagedPath && fsSync.existsSync(stagedPath) && !manual) {
      return snapshot()
    }

    emit({ state: 'checking', error: null })
    const res = await fetchJson(getManifestUrl())
    if (!res.ok || !res.data) {
      if (res.status === 404) {
        emit({ state: manual ? 'up-to-date' : 'idle', error: null })
        return snapshot()
      }
      if (manual) {
        emit({
          state: 'error',
          error: res.error || `Could not reach update server (HTTP ${res.status})`
        })
      } else {
        emit({ state: 'idle', error: null })
      }
      return snapshot()
    }

    const manifest = res.data
    const remoteVer = String(manifest.version || '').trim()
    if (!remoteVer || compareSemver(remoteVer, getCurrentVersion()) <= 0) {
      emit({
        state: 'up-to-date',
        version: remoteVer || getCurrentVersion(),
        releaseUrl: manifest.releaseUrl || null,
        error: null
      })
      return snapshot()
    }

    if (stagedVersion === remoteVer && stagedPath && fsSync.existsSync(stagedPath)) {
      emit({
        state: 'ready',
        version: remoteVer,
        progress: 100,
        releaseUrl: manifest.releaseUrl || null,
        publishedAt: manifest.publishedAt || null,
        notes: manifest.notes || '',
        error: null
      })
      return snapshot()
    }

    const asset = resolveAsset(manifest)
    if (!asset?.url || !asset?.sha512) {
      if (manual) {
        emit({
          state: 'error',
          version: remoteVer,
          releaseUrl: manifest.releaseUrl || null,
          error: `Update v${remoteVer} is still building for ${getPlatformKey()}`
        })
      } else {
        emit({ state: 'idle', error: null })
      }
      return snapshot()
    }

    try {
      await downloadAndStage(asset, manifest)
    } catch (err) {
      emit({
        state: 'error',
        version: remoteVer,
        error: err?.message || 'Failed to download update'
      })
    }
    return snapshot()
  }

  async function installUpdate() {
    if (status.state !== 'ready' || !stagedPath || !fsSync.existsSync(stagedPath)) {
      return { ok: false, error: 'Update is not ready yet' }
    }
    if (process.env.KINETA_UPDATE_DRY_RUN === '1') {
      return {
        ok: true,
        dryRun: true,
        version: stagedVersion,
        stagedPath,
        platform: process.platform
      }
    }

    emit({ state: 'installing', error: null })

    if (process.platform === 'win32') {
      const child = spawn(stagedPath, ['--updated', '/S', '--force-run'], {
        detached: true,
        stdio: 'ignore',
        cwd: os.tmpdir(),
        windowsHide: true
      })
      child.unref()
      setImmediate(() => app.quit())
      return { ok: true }
    }

    if (process.platform === 'darwin') {
      const m = process.execPath.match(/^(.+?\.app)\/Contents\/MacOS\//)
      const rawApp = m ? m[1] : '/Applications/Kineta.app'
      const targetApp = rawApp.startsWith('/Volumes/') ? '/Applications/Kineta.app' : rawApp
      const scriptPath = join(os.tmpdir(), 'kineta-apply-update.sh')
      const script = [
        '#!/bin/sh',
        'PID="$1"',
        'STAGED_APP="$2"',
        'TARGET_APP="$3"',
        'i=0',
        'while kill -0 "$PID" 2>/dev/null && [ $i -lt 120 ]; do',
        '  sleep 0.25',
        '  i=$((i + 1))',
        'done',
        'DEST_DIR="$(dirname "$TARGET_APP")"',
        'if [ ! -w "$DEST_DIR" ]; then',
        '  DEST_DIR="$HOME/Applications"',
        '  mkdir -p "$DEST_DIR"',
        '  TARGET_APP="$DEST_DIR/Kineta.app"',
        'fi',
        'BACKUP_APP="${TARGET_APP}.old.$$"',
        'rm -rf "$BACKUP_APP"',
        'if [ -d "$TARGET_APP" ]; then',
        '  mv "$TARGET_APP" "$BACKUP_APP" || exit 1',
        'fi',
        'if /usr/bin/ditto "$STAGED_APP" "$TARGET_APP"; then',
        '  /usr/bin/xattr -cr "$TARGET_APP" 2>/dev/null || true',
        '  rm -rf "$BACKUP_APP" "$(dirname "$STAGED_APP")"',
        '  /usr/bin/open -n "$TARGET_APP"',
        'else',
        '  if [ -d "$BACKUP_APP" ] && [ ! -d "$TARGET_APP" ]; then',
        '    mv "$BACKUP_APP" "$TARGET_APP"',
        '  fi',
        '  exit 1',
        'fi',
        ''
      ].join('\n')
      await fs.writeFile(scriptPath, script, { mode: 0o700 })
      const child = spawn('/bin/sh', [scriptPath, String(process.pid), stagedPath, targetApp], {
        detached: true,
        stdio: 'ignore',
        cwd: '/tmp'
      })
      child.unref()
      setImmediate(() => app.quit())
      return { ok: true }
    }

    if (process.platform === 'linux' && process.env.APPIMAGE) {
      const scriptPath = join(os.tmpdir(), 'kineta-apply-appimage.sh')
      const script = [
        '#!/bin/sh',
        'PID="$1"',
        'STAGED="$2"',
        'TARGET="$3"',
        'i=0',
        'while kill -0 "$PID" 2>/dev/null && [ $i -lt 120 ]; do',
        '  sleep 0.25',
        '  i=$((i + 1))',
        'done',
        'cp -f "$STAGED" "$TARGET" && chmod +x "$TARGET" && rm -f "$STAGED" && "$TARGET" >/dev/null 2>&1 &',
        ''
      ].join('\n')
      await fs.writeFile(scriptPath, script, { mode: 0o700 })
      const child = spawn(
        '/bin/sh',
        [scriptPath, String(process.pid), stagedPath, process.env.APPIMAGE],
        { detached: true, stdio: 'ignore', cwd: '/tmp' }
      )
      child.unref()
      setImmediate(() => app.quit())
      return { ok: true }
    }

    shell.showItemInFolder(stagedPath)
    return { ok: true, openedFolder: true }
  }

  function startAutoCheck() {
    if (process.env.KINETA_DISABLE_UPDATER === '1') return
    if (!app.isPackaged && !process.env.KINETA_UPDATE_URL) return
    const initialDelay = process.env.KINETA_UPDATE_URL ? 1500 : 12000
    setTimeout(() => {
      checkForUpdates({ manual: false }).catch(() => {})
    }, initialDelay)
    clearInterval(pollTimer)
    pollTimer = setInterval(() => {
      checkForUpdates({ manual: false }).catch(() => {})
    }, CHECK_INTERVAL_MS)
  }

  function stopAutoCheck() {
    clearInterval(pollTimer)
    pollTimer = null
  }

  return {
    getStatus: snapshot,
    checkForUpdates,
    installUpdate,
    startAutoCheck,
    stopAutoCheck
  }
}
