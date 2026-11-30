// Passive Spotify taste harvester (via Windows SMTC while Spotify plays) + playlist / history import.
// Legal metadata only: learns artist & genre taste, then discovers playable indie/remix tracks on Audius.
import { search as audiusSearch } from './audius.js'
import { CONFIG } from '../config.js'
import { bus } from '../core/bus.js'
import { groq } from '../ai/groq.js'
import { todayKey, normTitle } from '../core/util.js'
import { db } from '../core/db.js'

const K = window.kineta

async function itunesMeta(title, artist) {
  if (!K?.json || !title) return null
  const primary = String(artist || '').split(/[;,&]/)[0].trim()
  const q = `${normTitle(title)} ${primary}`.trim()
  const r = await K.json(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=3`).catch(() => null)
  const hit = r?.ok ? r.data?.results?.[0] : null
  if (!hit) return null
  return {
    genre: hit.primaryGenreName || '',
    album: hit.collectionName || ''
  }
}

async function discoverArtistMatches(artist, lib, maxAdd = 3) {
  const pa = String(artist || '').split(/[;,&]/)[0].trim()
  if (!pa || pa.length < 2) return 0
  const hits = await audiusSearch(pa, 6).catch(() => [])
  const day = todayKey()
  let added = 0
  const want = normTitle(pa)
  for (const h of hits) {
    if (added >= maxAdd) break
    if (lib.get(h.id)) continue
    // only the artist's own verified Audius account; anything else under a famous name is a re-upload
    if (!h.verified || normTitle(h.artist) !== want) continue
    await lib.upsert({ ...h, freshDay: day, coverSrc: '' }, { silent: true })
    added++
  }
  return added
}

export function isLikelyBootleg(track, mainstreamArtists = []) {
  if (!track || track.verified) return false
  const hay = `${normTitle(track.title || '')} ${normTitle(track.artist || '')}`
  for (const a of mainstreamArtists) {
    const na = normTitle(String(a || '').split(/[;,&]/)[0])
    if (na.length >= 4 && hay.includes(na)) return true
  }
  return false
}

export async function discoverSceneMatches(taste, lib, maxAdd = 8) {
  const queries = taste?.spotifyDiscoveryQueries?.(6) || []
  if (!queries.length) return 0
  const known = taste?.topSpotifyQueries?.(25) || []
  const day = todayKey()
  let added = 0
  for (const q of queries.slice(0, 4)) {
    if (added >= maxAdd) break
    const hits = await audiusSearch(q, 6).catch(() => [])
    for (const h of hits) {
      if (added >= maxAdd) break
      if (lib.get(h.id) || isLikelyBootleg(h, known)) continue
      await lib.upsert({ ...h, freshDay: day, coverSrc: '' }, { silent: true })
      added++
    }
  }
  return added
}

export function startSpotifyWatcher({ lib, taste, getMode }) {
  if (!K?.startNowPlaying || !K?.onNowPlaying) return () => {}
  K.startNowPlaying().catch(() => {})
  let pendingKey = ''
  let dwellTimer = 0
  const learnedKeys = new Set()

  const off = K.onNowPlaying((d) => {
    if (!d || d.none || !d.title) return
    if (getMode?.() === 'live') return
    if (!/spotify/i.test(d.app || '')) return
    if (d.status && d.status !== 'Playing') {
      clearTimeout(dwellTimer)
      pendingKey = ''
      return
    }
    const key = `${d.title}::${d.artist || ''}`.toLowerCase()
    if (key === pendingKey || learnedKeys.has(key)) return
    pendingKey = key
    clearTimeout(dwellTimer)
    const snap = { title: d.title, artist: d.artist || '', album: d.album || '' }
    dwellTimer = setTimeout(async () => {
      learnedKeys.add(key)
      const meta = await itunesMeta(snap.title, snap.artist)
      const genreTags = meta?.genre ? [meta.genre] : []
      taste.ingestSpotifyTrack({ ...snap, genreTags }, 1.6)
      let added = await discoverArtistMatches(snap.artist, lib, 3)
      if (!added) added += await discoverSceneMatches(taste, lib, 4)
      if (added) {
        const fresh = lib.all().filter((t) => t.source === 'audius' && t.freshDay === todayKey() && t.state !== 'ready').slice(0, 3)
        fresh.forEach((t) => lib.enqueue(t))
      }
    }, 12000)
  })

  return () => {
    clearTimeout(dwellTimer)
    off?.()
  }
}

export async function importSpotifyUrl(url, { lib, taste }) {
  if (!K?.spotifyPlaylistMeta) return { ok: false, error: 'Desktop app required for link import' }
  const res = await K.spotifyPlaylistMeta(url)
  if (!res?.ok) return res || { ok: false, error: 'Could not read Spotify URL' }

  const raw = res.tracks.slice(0, 40)
  // Enrich up to 10 distinct lead artists via iTunes so genre/family affinities are accurate
  const seenArtists = []
  for (const t of raw) {
    const a = String(t.artist || '').split(/[;,&]/)[0].trim()
    if (a && !seenArtists.includes(a) && seenArtists.length < 10) seenArtists.push(a)
  }
  const metaResults = await Promise.allSettled(
    seenArtists.map((a) => {
      const sample = raw.find((t) => String(t.artist || '').startsWith(a))
      return itunesMeta(sample?.title || a, a).then((m) => [a.toLowerCase(), m?.genre || ''])
    })
  )
  const genreByArtist = {}
  for (const r of metaResults) {
    if (r.status === 'fulfilled' && r.value[1]) genreByArtist[r.value[0]] = r.value[1]
  }

  const batch = raw.map((t) => {
    const a = String(t.artist || '').split(/[;,&]/)[0].trim().toLowerCase()
    const g = genreByArtist[a]
    return { title: t.title, artist: t.artist, genreTags: g ? [g] : [], weight: 1.4 }
  })
  const count = taste.ingestSpotifyBatch(batch)

  let matched = 0
  for (const a of seenArtists.slice(0, 6)) {
    matched += await discoverArtistMatches(a, lib, 2)
  }
  if (matched < 4) matched += await discoverSceneMatches(taste, lib, 6)
  if (matched) lib.all().filter((t) => t.source === 'audius' && t.state !== 'ready').slice(0, 6).forEach((t) => lib.enqueue(t))
  return { ok: true, name: res.name, count, matched }
}

// RFC-4180-ish line splitter: keeps empty cells and commas inside quotes ("" = escaped quote)
function csvCells(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') q = false
      else cur += ch
    } else if (ch === '"') q = true
    else if (ch === ',') {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out
}

export async function importSpotifyJsonFile(file, { lib, taste }) {
  if (!file) return { ok: false, error: 'No file selected' }
  const text = await file.text()
  const items = []
  if (file.name.toLowerCase().endsWith('.csv')) {
    const lines = text.split(/\r?\n/).filter(Boolean)
    const hdr = csvCells(lines.shift() || '')
    const tCol = hdr.findIndex((h) => /track name/i.test(h))
    const aCol = hdr.findIndex((h) => /artist name/i.test(h))
    for (const line of lines.slice(0, 400)) {
      const cols = csvCells(line)
      const title = cols[tCol >= 0 ? tCol : 1]
      const artist = cols[aCol >= 0 ? aCol : 2] || ''
      if (title) items.push({ title, artist, weight: 1.3 })
    }
  } else {
    let arr
    try {
      arr = JSON.parse(text)
    } catch {
      return { ok: false, error: 'Invalid Spotify JSON file' }
    }
    const list = Array.isArray(arr) ? arr : arr?.tracks || []
    // streaming history is chronological and can hold tens of thousands of plays:
    // aggregate per track so the songs you actually replay (and recently) carry the weight
    const agg = new Map()
    const newest = list.reduce((m, r) => Math.max(m, Date.parse(r.endTime || r.ts || '') || 0), 0)
    for (const r of list) {
      const ms = r.msPlayed ?? r.ms_played ?? 60000
      if (ms < 30000) continue
      const title = r.trackName || r.master_metadata_track_name || r.track?.name || r.title
      const artist = r.artistName || r.master_metadata_album_artist_name || r.artist || ''
      if (!title) continue
      const at = Date.parse(r.endTime || r.ts || '') || newest
      const recency = newest ? Math.pow(0.5, (newest - at) / (120 * 86400000)) : 1 // 4-month half-life
      const k = `${title}::${artist}`.toLowerCase()
      const e = agg.get(k) || { title, artist, w: 0 }
      e.w += Math.min(1, ms / 150000) * (0.35 + 0.65 * recency)
      agg.set(k, e)
    }
    for (const e of [...agg.values()].sort((a, b) => b.w - a.w)) {
      items.push({ title: e.title, artist: e.artist, weight: Math.min(3, 0.6 + Math.log2(1 + e.w) * 0.6) })
    }
  }
  if (!items.length) return { ok: false, error: 'No tracks found in export file' }

  const count = taste.ingestSpotifyBatch(items.slice(0, 300))
  let matched = 0
  for (const a of taste.topSpotifyQueries(6)) {
    matched += await discoverArtistMatches(a, lib, 2)
  }
  if (matched < 4) matched += await discoverSceneMatches(taste, lib, 6)
  if (matched) lib.all().filter((t) => t.source === 'audius' && t.state !== 'ready').slice(0, 6).forEach((t) => lib.enqueue(t))
  return { ok: true, count, matched }
}

const PKCE_KV_KEY = 'spotify-pkce'

export async function getSpotifyPkceStatus() {
  const rec = await db.get('kv', PKCE_KV_KEY).catch(() => null)
  return {
    connected: Boolean(rec?.refreshToken || rec?.accessToken),
    clientId: rec?.clientId || '',
    updatedAt: rec?.updatedAt || 0,
    lastCount: rec?.lastCount || 0
  }
}

async function fetchSpotifyApi(accessToken, url) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!res.ok) return { ok: false, status: res.status, data: null }
  const data = await res.json().catch(() => null)
  return { ok: true, status: res.status, data }
}

const LIB_KV_KEY = 'spotify-library'
const spTrack = (tr, kind) =>
  tr?.id
    ? {
        sid: tr.id,
        uri: tr.uri || `spotify:track:${tr.id}`,
        title: String(tr.name || ''),
        artist: (tr.artists || []).map((a) => a.name).filter(Boolean).join(', '),
        album: tr.album?.name || '',
        cover: tr.album?.images?.[1]?.url || tr.album?.images?.[0]?.url || '',
        durationMs: tr.duration_ms || 0,
        kind
      }
    : null

// all of the user's Liked Songs (paged, up to 1000)
async function allLiked(accessToken) {
  const out = []
  let url = 'https://api.spotify.com/v1/me/tracks?limit=50'
  for (let i = 0; i < 20 && url; i++) {
    const r = await fetchSpotifyApi(accessToken, url)
    if (!r.ok) break
    for (const it of r.data?.items || []) out.push(it.track)
    url = r.data?.next || null
  }
  return out
}

// the user's Spotify world for the UI: liked, top, and "because you like <artist>" (artists' own top tracks)
export async function getSpotifyLibrary() {
  return (await db.get('kv', LIB_KV_KEY).catch(() => null)) || { liked: [], top: [], related: [], artists: [], at: 0 }
}

async function syncSpotifyWithToken(accessToken, { lib, taste }) {
  const likedAll = await allLiked(accessToken)
  const [topShort, topMed, topLong, saved, recent, artShort, artMed] = await Promise.all([
    fetchSpotifyApi(accessToken, 'https://api.spotify.com/v1/me/top/tracks?time_range=short_term&limit=50'),
    fetchSpotifyApi(accessToken, 'https://api.spotify.com/v1/me/top/tracks?time_range=medium_term&limit=50'),
    fetchSpotifyApi(accessToken, 'https://api.spotify.com/v1/me/top/tracks?time_range=long_term&limit=50'),
    fetchSpotifyApi(accessToken, 'https://api.spotify.com/v1/me/tracks?limit=50'),
    fetchSpotifyApi(accessToken, 'https://api.spotify.com/v1/me/player/recently-played?limit=50'),
    fetchSpotifyApi(accessToken, 'https://api.spotify.com/v1/me/top/artists?time_range=short_term&limit=25'),
    fetchSpotifyApi(accessToken, 'https://api.spotify.com/v1/me/top/artists?time_range=medium_term&limit=25')
  ])

  if (![topShort, topMed, topLong, saved, recent].some((r) => r.ok)) {
    const firstErr = [topShort, saved, recent].find((r) => !r.ok)
    return { ok: false, status: firstErr?.status || 0, error: `Spotify API HTTP ${firstErr?.status || 'error'}` }
  }

  const artistGenres = new Map()
  for (const r of [artShort, artMed]) {
    for (const a of r.data?.items || []) {
      const k = normTitle(a?.name || '')
      if (k && Array.isArray(a.genres) && a.genres.length) {
        artistGenres.set(k, [...new Set([...(artistGenres.get(k) || []), ...a.genres.slice(0, 4)])])
      }
    }
  }

  const byKey = new Map()
  const addTrack = (tr, weight) => {
    if (!tr?.name) return
    const title = String(tr.name).trim()
    const artist = (tr.artists || []).map((a) => a.name).filter(Boolean).join(', ')
    const primary = tr.artists?.[0]?.name || ''
    const k = `${title}::${primary || artist}`.toLowerCase()
    const genres = artistGenres.get(normTitle(primary)) || []
    const prev = byKey.get(k)
    if (prev) {
      prev.weight = Math.max(prev.weight, weight)
      if (genres.length) prev.genreTags = [...new Set([...prev.genreTags, ...genres])]
    } else {
      byKey.set(k, { title, artist, genreTags: genres, weight })
    }
  }

  for (const tr of topShort.data?.items || []) addTrack(tr, 2.2)
  for (const tr of topMed.data?.items || []) addTrack(tr, 1.6)
  for (const tr of topLong.data?.items || []) addTrack(tr, 1.2)
  for (const item of saved.data?.items || []) addTrack(item?.track, 1.5)
  for (const item of recent.data?.items || []) addTrack(item?.track, 1.3)

  for (const tr of likedAll) addTrack(tr, 1.4)

  // save the user's Spotify world (liked / top / related) for the "From your Spotify" shelves
  const seen = new Set()
  const uniq = (arr) => arr.filter((x) => x && !seen.has(x.sid) && seen.add(x.sid))
  const top = uniq([...(topShort.data?.items || []), ...(topMed.data?.items || [])].map((t) => spTrack(t, 'top')))
  const liked = uniq(likedAll.map((t) => spTrack(t, 'liked')))
  const artists = [...(artShort.data?.items || []), ...(artMed.data?.items || [])]
    .filter((a, i, all) => a?.id && all.findIndex((b) => b?.id === a.id) === i)
    .slice(0, 12)
    .map((a) => ({ id: a.id, name: a.name, genres: (a.genres || []).slice(0, 3), image: a.images?.[1]?.url || a.images?.[0]?.url || '' }))
  // "Picked for you": Spotify blocks artist top-tracks / recommendations for new apps, so the AI engine suggests
  // songs from the listener's taste and each one is resolved with Spotify search (real tracks only, no inventions)
  const related = await aiPicks(accessToken, [...top, ...liked].slice(0, 30), artists, seen).catch(() => [])
  await db.put('kv', LIB_KV_KEY, { liked, top, related, artists, at: Date.now() })
  bus.emit('spotify:library', { liked: liked.length, top: top.length, related: related.length })

  const items = [...byKey.values()].sort((a, b) => b.weight - a.weight).slice(0, 300)
  if (!items.length) return { ok: true, count: 0, matched: 0 }

  const count = taste.ingestSpotifyBatch(items)
  let matched = 0
  for (const a of taste.topSpotifyQueries(8)) {
    matched += await discoverArtistMatches(a, lib, 2)
  }
  if (matched < 4) matched += await discoverSceneMatches(taste, lib, 8)
  if (matched) lib.all().filter((t) => t.source === 'audius' && t.state !== 'ready').slice(0, 6).forEach((t) => lib.enqueue(t))
  return { ok: true, count, matched, liked: liked.length, top: top.length, related: related.length, artists: artists.length }
}

export const spotifyReady = () => !!CONFIG.spotifyClientId

async function aiPicks(accessToken, seeds, artists, seen) {
  if (!groq.ready || !seeds.length) return []
  const sys = `You are a music curator. From a listener's top Spotify songs, suggest 24 OTHER real, existing songs they would love:
same languages and scenes, similar artists, a few deeper cuts, no songs from the input list. Never invent songs.
Reply ONLY with JSON: { "picks": [ { "title": "...", "artist": "...", "because": "one of the input artists" } ] }`
  const raw = await groq.chatJSON('fast', sys, JSON.stringify({ top: seeds.map((t) => `${t.title} - ${t.artist}`), artists: artists.map((a) => a.name) }), { maxTokens: 900, temperature: 0.6 })
  const out = []
  for (const p of (Array.isArray(raw?.picks) ? raw.picks : []).slice(0, 24)) {
    if (!p?.title || !p?.artist) continue
    const q = encodeURIComponent(`track:${String(p.title).slice(0, 60)} artist:${String(p.artist).split(/[,&]/)[0].slice(0, 40)}`)
    const r = await fetchSpotifyApi(accessToken, `https://api.spotify.com/v1/search?type=track&limit=1&q=${q}`)
    const x = spTrack(r.data?.tracks?.items?.[0], 'related')
    if (x && !seen.has(x.sid)) {
      seen.add(x.sid)
      out.push({ ...x, because: String(p.because || '').slice(0, 40) })
    }
  }
  return out
}

// account tier: in-app playback (Spotify Web Playback SDK) needs Premium
export async function spotifyProfile() {
  const token = await spotifyToken()
  if (!token) return null
  const r = await fetchSpotifyApi(token, 'https://api.spotify.com/v1/me')
  return r.ok ? { name: r.data?.display_name || '', product: r.data?.product || 'unknown', country: r.data?.country || '' } : null
}

// one click: Kineta's own Spotify app id is built in (config.js); the user only approves on Spotify's page
export async function connectSpotifyPkce(clientId, { lib, taste }) {
  if (!K?.spotifyPkceAuth) return { ok: false, error: 'Desktop app required for Spotify PKCE' }
  const cid = String(clientId || CONFIG.spotifyClientId || '').trim()
  if (!cid) return { ok: false, error: 'Spotify connection is not set up in this build yet' }
  const auth = await K.spotifyPkceAuth(cid)
  if (!auth?.ok) return auth || { ok: false, error: 'Spotify authorization failed' }

  const rec = {
    clientId: cid,
    accessToken: auth.access_token,
    refreshToken: auth.refresh_token || '',
    scope: auth.scope || '',
    expiresAt: Date.now() + (auth.expires_in || 3600) * 1000,
    updatedAt: Date.now(),
    lastCount: 0
  }
  await db.put('kv', PKCE_KV_KEY, rec)
  import('./spotifyPlayer.js')
    .then((m) => m.resetPlayerDrm?.())
    .catch(() => {})
  const sync = await syncSpotifyWithToken(rec.accessToken, { lib, taste })
  if (sync.ok) {
    rec.lastCount = sync.count
    await db.put('kv', PKCE_KV_KEY, rec)
  }
  return sync
}

export async function refreshSpotifyPkce({ lib, taste }) {
  const rec = await db.get('kv', PKCE_KV_KEY).catch(() => null)
  if (!rec?.clientId || (!rec?.refreshToken && !rec?.accessToken)) {
    return { ok: false, error: 'Connect Spotify API first' }
  }
  let token = rec.accessToken
  if ((!token || Date.now() >= (rec.expiresAt || 0) - 60000) && rec.refreshToken && K?.spotifyPkceRefresh) {
    const ref = await K.spotifyPkceRefresh(rec.clientId, rec.refreshToken)
    if (!ref?.ok) return ref || { ok: false, error: 'Spotify token refresh failed' }
    token = ref.access_token
    rec.accessToken = token
    if (ref.refresh_token) rec.refreshToken = ref.refresh_token
    rec.expiresAt = Date.now() + (ref.expires_in || 3600) * 1000
  }
  let sync = await syncSpotifyWithToken(token, { lib, taste })
  if (!sync.ok && sync.status === 401 && rec.refreshToken && K?.spotifyPkceRefresh) {
    const ref = await K.spotifyPkceRefresh(rec.clientId, rec.refreshToken)
    if (ref?.ok) {
      rec.accessToken = ref.access_token
      if (ref.refresh_token) rec.refreshToken = ref.refresh_token
      rec.expiresAt = Date.now() + (ref.expires_in || 3600) * 1000
      sync = await syncSpotifyWithToken(rec.accessToken, { lib, taste })
    }
  }
  if (sync.ok) {
    rec.updatedAt = Date.now()
    rec.lastCount = sync.count
    await db.put('kv', PKCE_KV_KEY, rec)
  }
  return sync
}

export async function disconnectSpotifyPkce() {
  await db.del('kv', PKCE_KV_KEY).catch(() => {})
  await db.del('kv', LIB_KV_KEY).catch(() => {})
}

// a valid access token (refreshing it when needed)
async function spotifyToken() {
  const rec = await db.get('kv', PKCE_KV_KEY).catch(() => null)
  if (!rec?.accessToken && !rec?.refreshToken) return null
  if (Date.now() < (rec.expiresAt || 0) - 60000 && rec.accessToken) return rec.accessToken
  if (!rec.refreshToken || !K?.spotifyPkceRefresh) return rec.accessToken || null
  const ref = await K.spotifyPkceRefresh(rec.clientId, rec.refreshToken)
  if (!ref?.ok) return null
  rec.accessToken = ref.access_token
  if (ref.refresh_token) rec.refreshToken = ref.refresh_token
  rec.expiresAt = Date.now() + (ref.expires_in || 3600) * 1000
  await db.put('kv', PKCE_KV_KEY, rec)
  return rec.accessToken
}

// Songs that only exist on Spotify play in the user's own Spotify app (legal, full quality, their account);
// Kineta follows along in Live/DJ mode with the show + synced lyrics. Premium can be started remotely (including
// directly at a phrase cue positionMs); otherwise the track is opened in the Spotify app.
export async function playOnSpotify(track, { positionMs = 0 } = {}) {
  const token = await spotifyToken()
  const payload = { uris: [track.uri] }
  if (positionMs > 0) payload.position_ms = Math.round(positionMs)
  const play = (devId = '') =>
    fetch(`https://api.spotify.com/v1/me/player/play${devId ? `?device_id=${encodeURIComponent(devId)}` : ''}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => ({ ok: false, status: 0 }))
  if (token) {
    let r = await play()
    if (r.ok || r.status === 204) return { ok: true, mode: 'remote' }
    if (r.status === 403) {
      K?.openExternal?.(track.uri)
      return { ok: true, mode: 'opened', premium: false }
    }
    if (r.status === 404) {
      // no active Spotify device: open the Spotify app here, wait until it registers, then start the song on it
      K?.openExternal?.(track.uri)
      for (let i = 0; i < 14; i++) {
        await new Promise((res) => setTimeout(res, 900))
        const d = await fetch('https://api.spotify.com/v1/me/player/devices', { headers: { Authorization: `Bearer ${token}` } })
          .then((x) => x.json())
          .catch(() => null)
        const dev = (d?.devices || []).find((x) => x.name !== 'Kineta' && x.type === 'Computer') || (d?.devices || []).find((x) => x.name !== 'Kineta')
        if (!dev) continue
        r = await play(dev.id)
        if (r.ok || r.status === 204) return { ok: true, mode: 'remote' }
        if (r.status === 403) return { ok: true, mode: 'opened', premium: false }
      }
    }
  }
  K?.openExternal?.(track.uri)
  return { ok: true, mode: 'opened' }
}

async function spPlayerCmd(method, path, body = null) {
  const token = await spotifyToken()
  if (!token) return false
  const r = await fetch(`https://api.spotify.com/v1/me/player${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  }).catch(() => null)
  return Boolean(r && (r.ok || r.status === 204))
}

export const spotifyRemoteControls = {
  pause: () => spPlayerCmd('PUT', '/pause'),
  resume: () => spPlayerCmd('PUT', '/play'),
  next: () => spPlayerCmd('POST', '/next'),
  prev: () => spPlayerCmd('POST', '/previous'),
  seek: (ms) => spPlayerCmd('PUT', `/seek?position_ms=${Math.max(0, Math.round(ms))}`),
  setVolume: (pct) => spPlayerCmd('PUT', `/volume?volume_percent=${Math.max(0, Math.min(100, Math.round(pct)))}`)
}

// Exactly what Spotify is playing right now and where (millisecond position, measured at the request midpoint so
// network latency doesn't skew lyric sync). null when nothing is playing.
export async function currentlyPlaying() {
  const token = await spotifyToken()
  if (!token) return null
  const t0 = Date.now()
  const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing?additional_types=track', { headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
  const t1 = Date.now()
  if (!r || r.status === 204 || !r.ok) return null
  const d = await r.json().catch(() => null)
  const it = d?.item
  if (!it?.id) return null
  return {
    id: it.id,
    uri: it.uri,
    title: it.name || '',
    artist: (it.artists || []).map((a) => a.name).join(', '),
    album: it.album?.name || '',
    cover: it.album?.images?.[0]?.url || '',
    durationMs: it.duration_ms || 0,
    progressMs: d.progress_ms || 0,
    isPlaying: !!d.is_playing,
    at: (t0 + t1) / 2
  }
}

export const spotifyAccessToken = () => spotifyToken()

// connections made before Kineta asked for in-app playback lack the 'streaming' permission -> one-click reconnect
export async function needsReconnect() {
  const rec = await db.get('kv', PKCE_KV_KEY).catch(() => null)
  if (!rec?.accessToken && !rec?.refreshToken) return false
  return !/(^|\s)streaming(\s|$)/.test(rec.scope || '')
}
