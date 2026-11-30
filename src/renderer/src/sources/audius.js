// Audius: free, legal, full-length streams (320 kbps) from independent artists,
// plus the artist's original upload (lossless) when they allow downloads.
const APP = 'KINETA'

export const AUDIUS_CRATES = [
  { id: 'house', label: 'House', genres: ['House', 'Deep House', 'Tech House'] },
  { id: 'electronic', label: 'Electronic', genres: ['Electronic', 'Techno', 'Trance', 'Progressive House'] },
  { id: 'bass', label: 'Bass', genres: ['Dubstep', 'Drum & Bass', 'Trap', 'Future Bass'] },
  { id: 'hiphop', label: 'Hip-Hop', genres: ['Hip-Hop/Rap'] },
  { id: 'pop', label: 'Pop', genres: ['Pop', 'Future House'] },
  { id: 'rnb', label: 'R&B', genres: ['R&B/Soul'] },
  { id: 'latin', label: 'Latin & Afro', genres: ['Latin', 'Reggae', 'World'] },
  { id: 'rock', label: 'Rock', genres: ['Rock', 'Alternative', 'Metal', 'Punk'] },
  { id: 'chill', label: 'Chill', genres: ['Lo-Fi', 'Ambient', 'Downtempo', 'Acoustic', 'Folk'] }
]

let host = null
let hostAt = 0

async function getJson(url, timeoutMs = 12000) {
  if (window.kineta?.json) return window.kineta.json(url, { timeoutMs })
  try {
    const r = await fetch(url)
    return { ok: r.ok, data: r.ok ? await r.json() : null }
  } catch (err) {
    return { ok: false, data: null, error: err?.message }
  }
}

async function base() {
  if (host && Date.now() - hostAt < 15 * 60 * 1000) return host
  const r = await getJson('https://api.audius.co', 6000)
  const list = r.ok && Array.isArray(r.data?.data) ? r.data.data.filter((h) => /^https:/.test(h)) : []
  host = list[0] || 'https://api.audius.co'
  hostAt = Date.now()
  return host
}

function normalize(t, b, crate) {
  const art = t.artwork || {}
  const canOriginal = !!(t.is_downloadable && t.is_original_available && t.access?.download !== false)
  return {
    id: `au-${t.id}`,
    source: 'audius',
    remoteId: t.id,
    title: t.title,
    artist: t.user?.name || 'Unknown artist',
    primaryArtist: t.user?.name || '',
    artistHandle: t.user?.handle || '',
    artistId: t.user?.id || '',
    verified: !!t.user?.is_verified,
    album: '',
    duration: t.duration || 0,
    genreTags: [t.genre, t.mood].filter(Boolean),
    tagBpm: t.bpm || 0,
    tagKey: t.musical_key || '',
    coverUrl: art['1000x1000'] || art['480x480'] || art['150x150'] || '',
    streamUrl: `${b}/v1/tracks/${t.id}/stream?app_name=${APP}`,
    originalUrl: canOriginal ? `${b}/v1/tracks/${t.id}/download?app_name=${APP}&original=true` : '',
    quality: canOriginal ? 'Original' : '320 kbps',
    plays: t.play_count || 0,
    favorites: t.favorite_count || 0,
    crate: crate || null,
    permalink: t.permalink ? `https://audius.co${t.permalink}` : ''
  }
}

export const JUNK_TITLE = /\b(preview|snippet|teaser|sample pack|type beat|podcast|episode|interview|name that tune|news|displaces)\b|#\d{2,}/i

const usable = (t) =>
  t &&
  t.id &&
  t.title &&
  !t.is_stream_gated &&
  t.is_streamable !== false &&
  t.access?.stream !== false &&
  t.duration >= 90 &&
  t.duration <= 480 &&
  !JUNK_TITLE.test(t.title) &&
  !/\b(dj mix|promo mix|mixtape|full set|live set|megamix|mini mix|mixset|dj set)\b|\| mix\b/i.test(t.title) &&
  ((t.favorite_count || 0) >= 3 || (t.play_count || 0) >= 150)

export async function trending({ genre = null, time = 'week', limit = 20, crate = null } = {}) {
  const b = await base()
  const g = genre ? `&genre=${encodeURIComponent(genre)}` : ''
  const r = await getJson(`${b}/v1/tracks/trending?time=${time}&limit=${Math.min(100, limit * 2)}${g}&app_name=${APP}`)
  if (!r.ok || !Array.isArray(r.data?.data)) return []
  return r.data.data.filter(usable).slice(0, limit).map((t) => normalize(t, b, crate))
}

export async function search(query, limit = 20) {
  const b = await base()
  const r = await getJson(`${b}/v1/tracks/search?query=${encodeURIComponent(query)}&limit=${limit * 2}&app_name=${APP}`)
  if (!r.ok || !Array.isArray(r.data?.data)) return []
  return r.data.data.filter(usable).slice(0, limit).map((t) => normalize(t, b, null))
}

// One fresh crate per day across all genres (seeded rotation of time windows)
export async function dailyCrates(perCrate = 8, weights = {}) {
  const out = []
  const jobs = AUDIUS_CRATES.map(async (c) => {
    const w = weights[c.id] ?? 1
    const n = Math.max(3, Math.round(perCrate * Math.min(2, Math.max(0.5, w))))
    const lists = await Promise.all(
      c.genres.slice(0, 2).map((g) => trending({ genre: g, time: 'week', limit: n, crate: c.id }))
    )
    const merged = []
    const seen = new Set()
    for (let i = 0; i < n * 2; i++) {
      for (const l of lists) {
        const t = l[i]
        if (t && !seen.has(t.id)) {
          seen.add(t.id)
          merged.push(t)
        }
      }
    }
    return merged.slice(0, n)
  })
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'fulfilled') out.push(...r.value)
  return out
}

export async function underground(limit = 20) {
  const b = await base()
  const r = await getJson(`${b}/v1/tracks/trending/underground?limit=${Math.min(100, limit * 2)}&app_name=${APP}`)
  if (!r.ok || !Array.isArray(r.data?.data)) return []
  return r.data.data.filter(usable).slice(0, limit).map((t) => normalize(t, b, null))
}

export async function relatedArtists(userId, limit = 6) {
  if (!userId) return []
  const b = await base()
  const r = await getJson(`${b}/v1/users/${userId}/related?limit=${limit}&app_name=${APP}`)
  return r.ok && Array.isArray(r.data?.data) ? r.data.data.map((u) => u.id) : []
}

export async function artistTop(userId, limit = 4) {
  if (!userId) return []
  const b = await base()
  const r = await getJson(`${b}/v1/users/${userId}/tracks?sort=plays&limit=${limit * 2}&app_name=${APP}`)
  if (!r.ok || !Array.isArray(r.data?.data)) return []
  return r.data.data.filter(usable).slice(0, limit).map((t) => normalize(t, b, null))
}
