// Spotify's official in-app player (Web Playback SDK): Spotify audio plays INSIDE Kineta as a Spotify Connect device
// called "Kineta". Needs Spotify Premium, the 'streaming' scope, and a Widevine license from Spotify's DRM server
// (castLabs Electron + VMP signature). If Widevine license acquisition fails (e.g. HTTP 403 on unsigned / dev-mode
// apps), this module detects it immediately, disconnects the silent Connect device, and lets callers fall back
// cleanly to the user's Spotify desktop app without any silent-audio hiccup.
import { spotifyAccessToken } from './spotify.js'
import { bus } from '../core/bus.js'
import { clamp } from '../core/util.js'

let player = null
let deviceId = null
let state = null
let stateAt = 0
let readyP = null
let lastError = ''
let drmState = 'unknown' // 'unknown' | 'ok' | 'blocked'
const drmListeners = new Set()

function notifyDrm(ok, reason = '') {
  if (ok) {
    drmState = 'ok'
  } else {
    drmState = 'blocked'
    if (reason) lastError = reason
    disableInAppPlayer()
  }
  for (const fn of [...drmListeners]) fn(ok)
  drmListeners.clear()
}

function disableInAppPlayer() {
  const p = player
  player = null
  deviceId = null
  state = null
  readyP = null
  try {
    p?.disconnect()
  } catch {
    /* noop */
  }
}

window.kineta?.onSpotifyDrm?.((d) => {
  if (!d) return
  if (d.ok) notifyDrm(true)
  else notifyDrm(false, `widevine-license HTTP ${d.status}`)
})

export function resetPlayerDrm() {
  if (drmState === 'blocked') drmState = 'unknown'
  lastError = ''
}

export async function loadPlayer() {
  if (drmState === 'blocked') return null
  if (readyP) return readyP
  if (!navigator.requestMediaKeySystemAccess) return null
  const initialToken = await spotifyAccessToken()
  if (!initialToken) return null
  readyP = new Promise((resolve) => {
    const failInit = () => {
      readyP = null
      resolve(null)
    }
    const timer = setTimeout(failInit, 12000)
    const boot = () => {
      if (drmState === 'blocked' || !window.Spotify?.Player) {
        clearTimeout(timer)
        return failInit()
      }
      player = new window.Spotify.Player({
        name: 'Kineta',
        getOAuthToken: (cb) => spotifyAccessToken().then((t) => cb(t || '')),
        volume: 0.9
      })
      player.addListener('ready', ({ device_id }) => {
        deviceId = device_id
        clearTimeout(timer)
        bus.emit('spplayer:ready', device_id)
        resolve(player)
      })
      player.addListener('not_ready', () => {
        deviceId = null
      })
      player.addListener('player_state_changed', (s) => {
        state = s
        stateAt = performance.now()
        bus.emit('spplayer:state', s)
      })
      for (const ev of ['initialization_error', 'authentication_error', 'account_error', 'playback_error']) {
        player.addListener(ev, ({ message }) => {
          lastError = `${ev}: ${message}`
          console.warn('[spotify player]', lastError)
          bus.emit('spplayer:error', { type: ev, message })
          if (ev === 'playback_error' || ev === 'account_error') {
            notifyDrm(false, lastError)
          }
          if (ev !== 'playback_error') {
            clearTimeout(timer)
            resolve(null)
          }
        })
      }
      player.connect()
    }
    if (window.Spotify?.Player) {
      boot()
      return
    }
    window.onSpotifyWebPlaybackSDKReady = boot
    if (!document.querySelector('script[src*="sdk.scdn.co/spotify-player.js"]')) {
      const sc = document.createElement('script')
      sc.src = 'https://sdk.scdn.co/spotify-player.js'
      sc.async = true
      sc.onerror = () => {
        clearTimeout(timer)
        resolve(null)
      }
      document.head.appendChild(sc)
    }
  })
  return readyP
}

export const playerInfo = () => ({
  deviceId,
  drmState,
  error: lastError,
  active: !!player && !!state && !state.paused && !!state.track_window?.current_track
})

// Verify real decrypted audio advances on the first play before trusting the in-app player
function verifyPlaybackStarts(startPosMs = 0, timeoutMs = 2400) {
  if (drmState === 'ok') return Promise.resolve(true)
  if (drmState === 'blocked') return Promise.resolve(false)
  return new Promise((resolve) => {
    let settled = false
    const done = (ok) => {
      if (settled) return
      settled = true
      clearInterval(poll)
      clearTimeout(timer)
      drmListeners.delete(onDrm)
      resolve(ok)
    }
    const onDrm = (ok) => done(ok)
    drmListeners.add(onDrm)
    const poll = setInterval(() => {
      if (drmState === 'blocked') return done(false)
      if (drmState === 'ok') return done(true)
      const p = playerPosition()
      if (p && !p.paused && p.posMs >= startPosMs + 140) {
        drmState = 'ok'
        done(true)
      }
    }, 80)
    const timer = setTimeout(() => {
      const p = playerPosition()
      const progressed = Boolean(p && !p.paused && p.posMs >= startPosMs + 120)
      if (progressed) drmState = 'ok'
      else notifyDrm(false, lastError || 'in-app audio did not advance (DRM blocked)')
      done(progressed)
    }, timeoutMs)
  })
}

// Start a Spotify track inside Kineta; resolves { ok } (false -> caller falls back to the Spotify app immediately)
export async function playInKineta(uri, positionMs = 0) {
  if (drmState === 'blocked') return { ok: false, drmBlocked: true, error: lastError }
  const p = await loadPlayer()
  if (!p || !deviceId) return { ok: false, error: lastError || 'in-app player unavailable' }
  await p.activateElement?.()
  const token = await spotifyAccessToken()
  if (!token) return { ok: false, error: 'no Spotify token' }
  const body = { uris: [uri] }
  if (positionMs > 0) body.position_ms = Math.round(positionMs)
  const r = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }).catch(() => ({ ok: false, status: 0 }))
  if (!r.ok && r.status !== 204) return { ok: false, status: r.status }
  const verified = await verifyPlaybackStarts(positionMs)
  if (!verified) return { ok: false, drmBlocked: true, error: lastError || 'DRM license rejected' }
  return { ok: true, status: r.status || 204 }
}

// Exact position from the in-app player (sub-frame precise between state events)
export function playerPosition() {
  if (!player || drmState === 'blocked' || !state?.track_window?.current_track) return null
  const t = state.track_window.current_track
  const posMs = state.paused ? state.position : state.position + (performance.now() - stateAt)
  return {
    posMs,
    durMs: state.duration,
    paused: state.paused,
    track: {
      id: t.id,
      title: t.name,
      artist: (t.artists || []).map((a) => a.name).join(', '),
      album: t.album?.name || '',
      cover: t.album?.images?.[0]?.url || ''
    }
  }
}

export const playerControls = {
  toggle: () => player?.togglePlay(),
  pause: () => player?.pause(),
  resume: () => player?.resume(),
  next: () => player?.nextTrack(),
  prev: () => player?.previousTrack(),
  seek: (ms) => player?.seek(Math.max(0, Math.round(ms))),
  setVolume: (v) => player?.setVolume(clamp(v, 0, 1))
}
