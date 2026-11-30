import { parseLyricsFile, parseLrc } from './parse.js'
import { normTitle } from '../core/util.js'
import { db } from '../core/db.js'

async function getJson(url) {
  if (window.kineta?.json) return window.kineta.json(url, { timeoutMs: 10000 })
  try {
    const r = await fetch(url)
    return { ok: r.ok, data: r.ok ? await r.json() : null }
  } catch {
    return { ok: false, data: null }
  }
}

function similarity(a, b) {
  a = normTitle(a)
  b = normTitle(b)
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.includes(b) || b.includes(a)) return 0.8
  const A = new Set(a.split(' '))
  const B = new Set(b.split(' '))
  let inter = 0
  for (const w of A) if (B.has(w)) inter++
  return inter / Math.max(A.size, B.size)
}

function splitArtists(s) {
  return String(s || '')
    .split(/\s*(?:;|,|&|\bfeat\.?|\bft\.?|\bx\b|\/)\s*/i)
    .map((x) => x.trim())
    .filter(Boolean)
}

function score(rec, track, duration) {
  let s = 0
  const dd = Math.abs((rec.duration || 0) - duration)
  if (duration > 0) s += dd <= 1.5 ? 4 : dd <= 3 ? 2.5 : dd <= 6 ? 0.5 : -4
  if (rec.hasWordSync && rec.lyricsfile) s += 2.5
  if (rec.syncedLyrics) s += 2
  if (rec.instrumental) s -= 8
  s += similarity(rec.trackName, track.title) * 3
  const artists = splitArtists(track.artist)
  const artistSim = Math.max(0, ...artists.map((a) => similarity(rec.artistName, a)))
  s += artistSim * 2
  // same title + similar length by a DIFFERENT artist is another song: never show its lyrics (no lyrics beats wrong lyrics)
  if (artists.length && artistSim < 0.45) s -= 6
  return s
}

export async function fetchLyrics(track, duration) {
  const cacheKey = track.id
  const cached = await db.get('lyrics', cacheKey).catch(() => null)
  if (cached && cached.v === 4) return cached

  const title = normTitle(track.title) || track.title
  const artists = splitArtists(track.artist)
  const primary = track.primaryArtist || artists[0] || ''
  const qs = []
  if (primary) {
    qs.push(`https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(primary)}`)
    if (duration > 30)
      qs.push(
        `https://lrclib.net/api/get?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(primary)}&duration=${Math.round(duration)}`
      )
  }
  qs.push(`https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${primary}`.trim())}`)

  const results = await Promise.all(qs.map(getJson))
  const recs = []
  for (const r of results) {
    if (!r.ok || !r.data) continue
    if (Array.isArray(r.data)) recs.push(...r.data)
    else recs.push(r.data)
  }
  const seen = new Set()
  const ranked = recs
    .filter((r) => r && r.id && !seen.has(r.id) && seen.add(r.id))
    .map((r) => ({ r, s: score(r, track, duration) }))
    .sort((a, b) => b.s - a.s)

  let out = { v: 4, kind: 'none', lines: [], source: null }
  const best = ranked.find((x) => x.s > 3 && (x.r.syncedLyrics || x.r.lyricsfile))
  if (best) {
    const r = best.r
    let lines = []
    let kind = 'line'
    if (r.hasWordSync && r.lyricsfile) {
      try {
        lines = parseLyricsFile(r.lyricsfile).lines
        if (lines.length && lines.some((l) => l.words.length)) kind = 'word'
      } catch (err) {
        console.warn('[lyrics] lyricsfile parse failed', err)
      }
    }
    if (!lines.length && r.syncedLyrics) {
      lines = parseLrc(r.syncedLyrics)
      if (lines.some((l) => l.words.length)) kind = 'word'
    }
    out = {
      v: 4,
      kind: lines.length ? kind : 'none',
      lines,
      source: { id: r.id, title: r.trackName, artist: r.artistName, duration: r.duration },
      durationDelta: duration ? (r.duration || 0) - duration : 0
    }
  } else if (ranked.some((x) => x.r.instrumental && x.s > 2)) {
    out = { v: 4, kind: 'instrumental', lines: [], source: null }
  }
  db.put('lyrics', cacheKey, out).catch(() => {})
  return out
}

export function parseUserLyrics(text) {
  if (/^\s*version:|^\s*lines:/m.test(text)) {
    const { lines } = parseLyricsFile(text)
    return { v: 4, kind: lines.some((l) => l.words.length) ? 'word' : 'line', lines, source: { user: true } }
  }
  const lines = parseLrc(text)
  return { v: 4, kind: lines.some((l) => l.words.length) ? 'word' : 'line', lines, source: { user: true } }
}
