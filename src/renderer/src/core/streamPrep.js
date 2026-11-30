// Show programs for STREAMED songs (Spotify), whose audio Kineta can never read (DRM) and must not download.
// The song's structure comes from its time-stamped lyrics (verse blocks, repeated chorus blocks, instrumental gaps)
// and, after the first full listen, from what Kineta learned while it played (tempo + energy curve, numbers only,
// see learnStream). The Director + AI brief then design a real section-by-section show on that timeline, and the
// beat-level detail comes from the realtime analyser while it plays ("stream" mode in show.js).
import { Director } from '../show/director.js'
import { buildTimeline } from '../lyrics/timeline.js'
import { fetchLyrics } from '../lyrics/fetch.js'
import { paletteFromImage } from '../ui/palette.js'
import { familyFromTags } from '../analysis/style.js'
import { cachedBrief, requestBrief } from '../ai/brief.js'
import { groq } from '../ai/groq.js'
import { db } from './db.js'
import { normTitle, clamp } from './util.js'

const K = window.kineta
const words = (s) => new Set(normTitle(s).split(' ').filter((w) => w.length > 2))
const sim = (a, b) => {
  if (!a.size || !b.size) return 0
  let n = 0
  for (const w of a) if (b.has(w)) n++
  return n / Math.min(a.size, b.size)
}

// verse / chorus / instrumental structure from line timestamps (+ learned energy when we have it)
export function sectionsFromLyrics(tl, duration, learned = null) {
  const lines = tl?.lines || []
  const lvlAt = (a, b) => {
    if (!learned?.energy?.length) return null
    const e = learned.energy
    const i0 = Math.max(0, Math.floor(a / learned.step))
    const i1 = Math.min(e.length, Math.ceil(b / learned.step))
    let s = 0
    for (let i = i0; i < i1; i++) s += e[i]
    return i1 > i0 ? s / (i1 - i0) : null
  }
  if (lines.length < 4) {
    // instrumental / no lyrics: a classic arc by proportion (refined by learned energy when present)
    const arc = [['intro', 0.08], ['verse', 0.2], ['build', 0.07], ['drop', 0.18], ['break', 0.12], ['verse', 0.13], ['drop', 0.14], ['outro', 0.08]]
    let t = 0
    return arc.map(([type, f], i) => {
      const s = { start: t, end: i === arc.length - 1 ? duration : t + f * duration, type }
      t = s.end
      return s
    })
  }
  // 1. blocks of lines separated by breaths > 2.2 s
  const blocks = []
  for (const l of lines) {
    const b = blocks[blocks.length - 1]
    if (b && l.start - b.end < 2.2) {
      b.end = l.end
      b.text += ' ' + l.text
    } else blocks.push({ start: l.start, end: l.end, text: l.text })
  }
  // 2. the most-repeated block text is the chorus
  const ws = blocks.map((b) => words(b.text))
  const rep = blocks.map((_, i) => ws.filter((w, j) => j !== i && sim(ws[i], w) > 0.6).length)
  const maxRep = Math.max(0, ...rep)
  const out = []
  const push = (start, end, type) => end - start > 1 && out.push({ start, end, type })
  if (blocks[0].start > 3) push(0, blocks[0].start, 'intro')
  let choruses = 0
  blocks.forEach((b, i) => {
    const isChorus = maxRep > 0 && rep[i] >= Math.max(1, maxRep - 1) && b.end - b.start > 6
    if (isChorus) {
      // the end of the preceding verse builds into it
      const prev = out[out.length - 1]
      if (prev && prev.type === 'verse' && prev.end - prev.start > 14) {
        const cut = prev.end - Math.min(8, (prev.end - prev.start) * 0.3)
        out.push({ start: cut, end: prev.end, type: 'build' })
        prev.end = cut
      }
      choruses++
    }
    push(b.start, b.end, isChorus ? 'chorus' : 'verse')
    const next = blocks[i + 1]
    const gapEnd = next ? next.start : duration
    // instrumental stretch between sung blocks
    if (gapEnd - b.end > 6) {
      const e = lvlAt(b.end, gapEnd)
      push(b.end, gapEnd, next ? (isChorus || (e != null && e > 0.6) ? 'drop' : 'break') : 'outro')
    } else if (next) {
      out[out.length - 1].end = next.start
    }
  })
  if (out.length && out[out.length - 1].end < duration - 1) push(out[out.length - 1].end, duration, 'outro')
  // merge neighbours of the same kind (short lyric blocks split one verse into many)
  for (let i = out.length - 1; i > 0; i--) {
    if (out[i].type === out[i - 1].type) {
      out[i - 1].end = out[i].end
      out.splice(i, 1)
    }
  }
  // a song that ends on a sung verse still gets a short outro to land on
  const last = out[out.length - 1]
  if (last && last.type !== 'outro' && last.end - last.start > 16) {
    const cut = Math.max(last.start + 8, duration - 10)
    out.push({ start: cut, end: duration, type: 'outro' })
    last.end = cut
  }
  // levels: learned energy when available, otherwise the usual song arc
  const base = { intro: 0.35, verse: 0.55, build: 0.66, chorus: 0.84, drop: 0.92, break: 0.4, outro: 0.32 }
  let seenChorus = 0
  for (const s of out) {
    const e = lvlAt(s.start, s.end)
    s.level = e != null ? clamp(e) : base[s.type]
    s.energy = s.level
    if (s.type === 'chorus' || s.type === 'drop') s.isPeak = ++seenChorus >= Math.max(2, choruses)
  }
  return out
}

// beat grid: learned tempo + phase after the first listen, otherwise a provisional grid the live analyser corrects
function grid(duration, learned) {
  const bpm = learned?.bpm || 120
  const beatLen = 60 / bpm
  const t0 = learned?.phase || 0
  const beats = []
  for (let t = t0; t < duration; t += beatLen) beats.push(t)
  return { bpm, beats, downbeats: beats.filter((_, i) => i % 4 === 0) }
}

const coverFor = async (sp) => {
  if (!sp.cover) return ''
  const r = await K.cacheFetch(sp.cover, `sp-art-${sp.sid}`, 'cover').catch(() => null)
  return r?.ok ? `kmedia://file/${encodeURIComponent(r.path)}` : ''
}

// sp: { sid, uri, title, artist, album, cover, durationMs }
export async function prepareStreamProgram(sp, { brief: wantBrief = true } = {}) {
  const duration = (sp.durationMs || 0) / 1000
  const track = { id: `sp-${sp.sid}`, sid: sp.sid, uri: sp.uri, title: sp.title, artist: sp.artist, album: sp.album || '', source: 'spotify', duration }
  const [lyr, learned, coverSrc] = await Promise.all([
    fetchLyrics(track, duration).catch(() => null),
    db.get('kv', `stream-learn:${sp.sid}`).catch(() => null),
    coverFor(sp)
  ])
  const timeline = lyr?.lines?.length ? buildTimeline(lyr, { duration }) : null
  const g = grid(duration, learned)
  const sections = sectionsFromLyrics(timeline, duration, learned)
  const analysis = {
    duration,
    bpm: g.bpm,
    beats: g.beats,
    downbeats: g.downbeats,
    sections,
    impacts: [],
    key: '',
    features: learned?.features || { arousal: 0.55, valence: 0.5, brightness: 0.5, percussive: 0.4, bassRatio: 12, dynamics: 0.4 },
    stream: true
  }
  const itunes = await K.json(`https://itunes.apple.com/search?term=${encodeURIComponent(`${normTitle(sp.title)} ${sp.artist.split(/[,&]/)[0]}`)}&media=music&entity=song&limit=1`).catch(() => null)
  const genre = itunes?.ok ? itunes.data?.results?.[0]?.primaryGenreName || '' : ''
  track.genreTags = genre ? [genre] : []
  const style = { family: familyFromTags([genre]) || 'pop' }
  const [palette, coverImg] = await Promise.all([
    paletteFromImage(coverSrc, track.id),
    new Promise((res) => {
      if (!coverSrc) return res(null)
      const im = new Image()
      im.crossOrigin = 'anonymous'
      im.onload = () => res(im)
      im.onerror = () => res(null)
      im.src = coverSrc
    })
  ])
  const prog = { track, analysis, timeline, palette, coverImg, coverSrc, style, duration, stream: true, learned: !!learned }
  let brief = await cachedBrief(track.id)
  if (!brief && wantBrief && groq.ready) brief = await requestBrief(prog).catch(() => null)
  prog.brief = brief
  prog.director = new Director({ analysis, style, timeline, track, brief })
  return prog
}

// learned while it plays: tempo + phase + energy per 0.5 s (features only; nothing of the audio is kept)
export async function learnStream(sid, samples, bpmEst, firstKick) {
  if (!samples?.length) return
  const step = 0.5
  const n = Math.ceil(samples[samples.length - 1].t / step) + 1
  const sum = new Float32Array(n)
  const cnt = new Float32Array(n)
  for (const s of samples) {
    const i = Math.floor(s.t / step)
    sum[i] += s.e
    cnt[i]++
  }
  let max = 0.0001
  const energy = Array.from(sum, (v, i) => (cnt[i] ? v / cnt[i] : 0))
  for (const v of energy) max = Math.max(max, v)
  const norm = energy.map((v) => Math.round((v / max) * 1000) / 1000)
  const mean = norm.reduce((a, b) => a + b, 0) / norm.length
  await db.put('kv', `stream-learn:${sid}`, {
    step,
    energy: norm,
    bpm: bpmEst ? Math.round(bpmEst * 10) / 10 : null,
    phase: firstKick != null ? firstKick % (60 / (bpmEst || 120)) : 0,
    features: { arousal: clamp(mean * 1.1), valence: 0.5, brightness: 0.5, percussive: 0.4, bassRatio: 12, dynamics: clamp(Math.max(...norm) - Math.min(...norm)) },
    at: Date.now()
  })
}
