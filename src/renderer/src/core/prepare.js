import { Director } from '../show/director.js'
import { makeLook } from '../show/scenes.js'
import { buildTimeline } from '../lyrics/timeline.js'
import { fetchLyrics } from '../lyrics/fetch.js'
import { paletteFromImage } from '../ui/palette.js'
import { classify } from '../analysis/style.js'
import { cachedBrief, requestBrief } from '../ai/brief.js'
import { groq } from '../ai/groq.js'
import { bus } from './bus.js'
import { rng } from './util.js'
import { db } from './db.js'

const FONT_PACKS = {
  sans: { flow: "'Inter'", line: "'Space Grotesk'", impact: "'Unbounded'", cinema: "'Inter'" },
  serif: { flow: "'Fraunces'", line: "'Instrument Serif'", impact: "'Fraunces'", cinema: "'Instrument Serif'" },
  display: { flow: "'Space Grotesk'", line: "'Unbounded'", impact: "'Unbounded'", cinema: "'Space Grotesk'" }
}

function loadImg(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null)
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

// Everything a deck + the show need for one track.
export async function prepareProgram(lib, track, { onProgress, avoidWorlds = [], preferredWorlds = null, stage = null } = {}) {
  const coverSrc = await lib.ensureCover(track)
  const [palette, coverImg] = await Promise.all([paletteFromImage(coverSrc, track.id), loadImg(coverSrc)])
  let buffer = await lib.loadBuffer(track)
  let element = null
  let analysis = track.state === 'ready' ? await lib.getAnalysis(track.id) : null
  if (!analysis && buffer) {
    analysis = await lib.analyze(track, onProgress).catch((err) => {
      console.error('[prepare] analysis failed', err)
      return null
    })
    buffer = await lib.loadBuffer(track)
  }
  if (!buffer) element = lib.mediaElementFor(track)
  const duration = buffer?.duration || track.duration || 0
  let timeline = null
  const userLyr = await db.get('lyrics', `user-${track.id}`).catch(() => null)
  const lyr = userLyr || (await fetchLyrics(track, duration).catch(() => null))
  if (lyr && lyr.lines?.length) timeline = buildTimeline(lyr, { duration, analysis })
  const style = track.style || (analysis ? classify(track, analysis) : { family: 'pop' })
  const brief = analysis ? await cachedBrief(track.id) : null
  const director = analysis
    ? new Director({ analysis, style, timeline, track, avoidWorlds: avoidWorlds.filter(Boolean), preferredWorlds, brief, stage })
    : null
  const fallbackLook = makeLook(style.family, 'verse', rng(7), { level: 0.6 })
  fallbackLook.beamsA = fallbackLook.beams
  fallbackLook.beamsB = { ...fallbackLook.beams, amt: 0 }
  if (!timeline) fallbackLook.lyric = 'hidden'
  const prog = {
    track,
    buffer,
    element,
    analysis,
    timeline,
    palette,
    coverImg,
    coverSrc,
    style,
    brief,
    fontOverride: brief?.font ? FONT_PACKS[brief.font] || null : null,
    director,
    fallbackLook,
    duration
  }
  if (!brief && analysis && groq.ready) {
    requestBrief(prog)
      .then((b) => b && bus.emit('ai:brief', { trackId: track.id, brief: b }))
      .catch(() => {})
  }
  return prog
}
