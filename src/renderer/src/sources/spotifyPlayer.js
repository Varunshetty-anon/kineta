// Spotify's official in-app player (Web Playback SDK): Spotify audio plays INSIDE Kineta as a Spotify Connect device
// called "Kineta". Needs Spotify Premium, the 'streaming' scope, and Widevine DRM (castLabs Electron build).
// Falls back to remote-controlling the user's Spotify app when any of those is missing.
import { spotifyAccessToken } from './spotify.js'
import { bus } from '../core/bus.js'

let player = null
let deviceId = null
let state = null
let stateAt = 0
let readyP = null
let lastError = ''

export function loadPlayer() {
  if (readyP) return readyP
  readyP = new Promise((resolve) => {
    if (!navigator.requestMediaKeySystemAccess) return resolve(null)
    const timer = setTimeout(() => resolve(null), 20000)
    window.onSpotifyWebPlaybackSDKReady = () => {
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
          if (ev !== 'playback_error') {
            clearTimeout(timer)
            resolve(null)
          }
        })
      }
      player.connect()
    }
    const sc = document.createElement('script')
    sc.src = 'https://sdk.scdn.co/spotify-player.js'
    sc.async = true
    sc.onerror = () => resolve(null)
    document.head.appendChild(sc)
  })
  return readyP
}

export const playerInfo = () => ({ deviceId, error: lastError, active: !!state && !!state.track_window?.current_track })

// start a Spotify track inside Kineta; resolves { ok } (false -> caller falls back to the Spotify app)
export async function playInKineta(uri) {
  const p = await loadPlayer()
  if (!p || !deviceId) return { ok: false, error: lastError || 'in-app player unavailable' }
  await p.activateElement?.()
  const token = await spotifyAccessToken()
  const r = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ uris: [uri] })
  }).catch(() => ({ ok: false, status: 0 }))
  return { ok: r.ok || r.status === 204, status: r.status }
}

// exact position from the in-app player (sub-frame precise between state events)
export function playerPosition() {
  if (!state?.track_window?.current_track) return null
  const t = state.track_window.current_track
  const posMs = state.paused ? state.position : state.position + (performance.now() - stateAt)
  return {
    posMs,
    durMs: state.duration,
    paused: state.paused,
    track: { id: t.id, title: t.name, artist: (t.artists || []).map((a) => a.name).join(', '), album: t.album?.name || '', cover: t.album?.images?.[0]?.url || '' }
  }
}

export const playerControls = {
  toggle: () => player?.togglePlay(),
  next: () => player?.nextTrack(),
  prev: () => player?.previousTrack(),
  seek: (ms) => player?.seek(ms)
}
