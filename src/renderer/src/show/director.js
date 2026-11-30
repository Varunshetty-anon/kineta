import { composeLook, recipesFor, WORLDS, BASE_LOOK, MOTION_KEYS, PHRASE_BARS, ANTICIPATE, FADE } from './scenes.js'
import { genome } from './genome.js'
import { breedGenes, genesToRecipe, songBias } from './breeder.js'
import { lyricDensity } from '../lyrics/timeline.js'
import { rng, hashString, clamp, lerp, smoothstep, todayKey } from '../core/util.js'

const NUM_KEYS = Object.keys(BASE_LOOK).filter((k) => typeof BASE_LOOK[k] === 'number')

// the "major" visual layers; stacking more than a few of them is what made shows look like soup
export const ELEMENT_KEYS = ['heroAmt', 'ledAmt', 'tilesAmt', 'risoAmt', 'chromeAmt', 'prismAmt', 'liquidAmt', 'emberAmt', 'floorAmt', 'stringAmt', 'haloAmt', 'auroraAmt', 'ribbonAmt', 'causticAmt', 'eclipseAmt', 'inkAmt', 'streakAmt', 'bokehAmt', 'monolithAmt', 'washAmt', 'horizonAmt']
const CALM = new Set(['intro', 'verse', 'break', 'outro'])
// how often a world puts the audience in frame (concert worlds a lot, print / dream worlds rarely)
const CROWD_W = { euphoria: 0.7, festival: 0.8, noir: 0.5, shonen: 0.45, afterlife: 0.45, velvet: 0.35, gawx: 0.3, tokyo: 0.25, riso: 0.12, aurora: 0.15 }
const SHOTS = [0, 0.07, 0.14] // wide, medium, close
// each world's calm "visual idea" when a section would otherwise only show the blurred cover
const SIGNATURE_EL = { velvet: ['heroAmt', 0.85], aurora: ['auroraAmt', 0.75], afterlife: ['monolithAmt', 0.7], noir: ['liquidAmt', 0.45], euphoria: ['horizonAmt', 0.6], festival: ['emberAmt', 0.6], tokyo: ['ledAmt', 0.45], shonen: ['streakAmt', 0.5], gawx: ['tilesAmt', 0.5], riso: ['risoAmt', 0.65] }

// keep the strongest N layers of a look, fade the rest out (composition over clutter)
export function capElements(look, n) {
  const on = ELEMENT_KEYS.filter((k) => (look[k] || 0) > 0.02).sort((a, b) => (look[b] || 0) - (look[a] || 0))
  for (const k of on.slice(n)) look[k] = 0
  return look
}

// brief sections are keyed by song-part; the analyser's labels map onto them
const ALIAS = { chorus: 'drop', drop: 'chorus', pre: 'build', intro: 'verse', outro: 'break' }
const briefSec = (brief, type) => brief?.sections?.[type] || brief?.sections?.[ALIAS[type]] || null
const normWord = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '')

export function blendLooks(a, b, t) {
  if (t <= 0) return a
  if (t >= 1) return b
  const out = { ...b }
  for (const k of NUM_KEYS) out[k] = lerp(a[k] ?? BASE_LOOK[k], b[k] ?? BASE_LOOK[k], t)
  out.strobeMode = t < 0.5 ? a.strobeMode : b.strobeMode
  out.strobeAmt = t < 0.5 ? a.strobeAmt * (1 - t * 2) : b.strobeAmt * (t * 2 - 1)
  out.lyric = t < 0.35 ? a.lyric : b.lyric
  const am = a.motion || BASE_LOOK.motion
  const bm = b.motion || BASE_LOOK.motion
  out.motion = {}
  for (const k of MOTION_KEYS) out.motion[k] = lerp(am[k] || 0, bm[k] || 0, t)
  out.beamsA = scaleBeams(a.beamsA ? dominant(a) : a.beams, 1 - t)
  out.beamsB = scaleBeams(b.beams, t)
  return out
}

const dominant = (look) => ((look.beamsB?.amt || 0) > (look.beamsA?.amt || 0) ? look.beamsB : look.beamsA)
const scaleBeams = (bm, k) => ({ ...bm, amt: (bm?.amt || 0) * k })

export const binSearch = (arr, t, key = (x) => x) => {
  let lo = 0
  let hi = arr.length - 1
  let ans = -1
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (key(arr[m]) <= t) {
      ans = m
      lo = m + 1
    } else hi = m - 1
  }
  return ans
}

export class Director {
  constructor({ analysis, style, timeline, track, avoidWorlds = [], preferredWorlds = null, brief = null, stage = null }) {
    this.analysis = analysis
    this.style = style
    this.family = style?.family || 'pop'
    this.timeline = timeline
    // the same song gets a fresh interpretation each day (the genome evolves too)
    this.r = rng(hashString(`${track?.id || 'x'}:${this.family}:${todayKey()}`))
    // an AI show brief (ai/brief.js) is a set of constraints chosen for THIS song; breeding still varies the details
    this.brief = brief
    this.stage = stage
    const bw = brief?.world && WORLDS[brief.world] && !avoidWorlds.includes(brief.world) ? brief.world : null
    const sw = (stage?.worlds || []).filter((w) => WORLDS[w])
    if (sw.length) {
      // a DJ set / concert has ONE stage design: the song's brief only wins if it agrees with the stage
      const ok = sw.filter((w) => !avoidWorlds.includes(w))
      const pool = ok.length ? ok : sw
      this.world = bw && sw.includes(bw) ? bw : pool[Math.floor(this.r() * pool.length)]
    } else this.world = bw || genome.pickWorld(this.family, analysis?.features, this.r, avoidWorlds, preferredWorlds)
    this.W = WORLDS[this.world]
    // scenes bred for THIS song from its own sound (every new track gets its own)
    const bias = songBias(analysis?.features, analysis)
    const sr = rng(hashString(`song-scenes:${track?.id}`))
    this.songRecipes = {}
    for (const sec of ['verse', 'build', 'drop', 'break']) {
      const genes = breedGenes(this.world, sec, sr, bias)
      this.songRecipes[sec] = { id: `s-${sec}`, fn: genesToRecipe(genes, sec), genes }
    }
    this.cues = []
    this.recipeKeys = new Set()
    this.accents = { duo: [], leak: [], invert: [], slice: [], flash: [], ring: [], impact: [], shutter: [], blocks: [], burst: [] }
    this.lines = []
    this.build()
    this.assignLyricStyles()
  }

  barTimesIn(a, b) {
    const db = this.analysis.downbeats
    const out = []
    for (let i = 0; i < db.length; i++) if (db[i] >= a - 0.01 && db[i] < b - 0.01) out.push(db[i])
    return out
  }

  build() {
    const A = this.analysis
    const wk = this.world
    const W = this.W
    const r = this.r
    const beatLen = 60 / (A.bpm || 120)
    this.beatLen = beatLen
    const sections = A.sections || []
    const hasLyrics = !!this.timeline?.lines?.length
    const lastRecipe = {}
    let cueIdx = 0

    sections.forEach((s, si) => {
      const prev = sections[si - 1]
      const type = s.type
      const isDropish = type === 'drop' || type === 'chorus'
      const phrase = PHRASE_BARS[wk] || 8
      const bars = this.barTimesIn(s.start, s.end)
      const cuts = [s.start]
      for (let k = phrase; k < bars.length; k += phrase) if (s.end - bars[k] > beatLen * 6) cuts.push(bars[k])

      const antBeats = ANTICIPATE[wk] || 0
      const comesFromBuild = prev && (prev.type === 'build' || prev.energy < s.energy * 0.8)
      if (isDropish && antBeats > 0 && comesFromBuild && this.cues.length) {
        const preStart = s.start - antBeats * beatLen
        const last = this.cues[this.cues.length - 1]
        if (preStart > last.start + beatLen) {
          last.end = preStart
          const singing = hasLyrics && lyricDensity(this.timeline, preStart, s.start) > 0.4
          const look = { ...last.look, master: 0.07, beams: { ...last.look.beams, amt: 0 }, strobeAmt: 0, build: 1, letterbox: Math.max(last.look.letterbox, 0.9), lyric: singing ? last.look.lyric : 'hidden' }
          this.cues.push({ start: preStart, end: s.start, type: 'pre', look, fade: 0.04, cut: true })
        }
      }

      cuts.forEach((c0, k) => {
        const c1 = k + 1 < cuts.length ? cuts[k + 1] : s.end
        const { list, key, section } = recipesFor(wk, type)
        const pool = [...list, ...genome.bredFor(wk, section)]
        if (this.songRecipes[section]) pool.push(this.songRecipes[section])
        const pick = genome.pickRecipe(wk, section, pool, r, lastRecipe[key] ?? null, { [`s-${section}`]: s.isPeak ? 1.8 : 1.3 })
        lastRecipe[key] = pick.id
        this.recipeKeys.add(`${key}:${pick.id}`)
        const look = composeLook(wk, type, pick, r, { isPeak: s.isPeak, level: s.level, sub: k })
        look.palShift = cueIdx % 3
        this.applyBrief(look, type, r)
        capElements(look, CALM.has(type) ? 2 : 3)
        // calm cinematic worlds: the crisp album art is the subject of the frame (slow dolly), not a blur
        if (CALM.has(type) && (wk === 'velvet' || wk === 'riso') && (look.heroAmt || 0) < 0.3 && r() < 0.6) {
          look.heroAmt = 0.85
          capElements(look, 2)
        }
        // never a bare blurred-cover frame: if nothing carries the picture, the world's signature element does
        if (!ELEMENT_KEYS.some((k) => (look[k] || 0) >= 0.25)) {
          const sig = SIGNATURE_EL[wk] || ['bokehAmt', 0.5]
          look[sig[0]] = Math.max(look[sig[0]] || 0, sig[1] * (0.85 + r() * 0.3))
        }
        // light needs darkness: when a light-based element carries the frame, the blurred cover steps back
        // (an aurora or bokeh over a bright cover wash is invisible -> the "bland" look)
        const lightEl = ['auroraAmt', 'bokehAmt', 'causticAmt', 'ribbonAmt', 'emberAmt', 'streakAmt', 'horizonAmt', 'eclipseAmt', 'monolithAmt', 'liquidAmt']
        if (lightEl.some((k) => (look[k] || 0) >= 0.3)) {
          look.coverAmt = Math.min(look.coverAmt ?? 0.5, 0.3)
          look.dark = Math.max(look.dark ?? 0.5, 0.62)
        }
        const dens = hasLyrics ? lyricDensity(this.timeline, c0, c1) : 0
        if (!hasLyrics || dens < 0.02) look.lyric = 'hidden'
        else if (isDropish && dens < 0.14) look.lyric = 'hidden' // instrumental drop: visuals take over
        else if (look.lyric === 'impact' && dens > 0.75) look.lyric = 'line'
        let fade = FADE[wk] ?? 0.6
        let cut = false
        if (k === 0) {
          if (isDropish && comesFromBuild) {
            fade = 0
            cut = true
          } else if (type === 'break' || type === 'outro') fade *= 2
          else if (type === 'build') fade = Math.min(fade, 0.4)
        } else if (isDropish && fade < 0.6) {
          cut = r() < 0.6
          if (cut) fade = 0
        }
        if (si === 0 && k === 0) fade = 2.5
        // editorial transition on the downbeat instead of a plain crossfade:
        //   wash -> white light swells for the last beat, then a hard cut into the drop
        //   dip  -> half-beat dip to black, new look revealed over one beat (mood changes, breaks, outros)
        //   cut  -> hard cut on the downbeat (energy steps); fade -> slow dissolve (calm worlds only)
        let trans = cut ? 'cut' : 'fade'
        const calmWorld = (FADE[wk] ?? 0.6) >= 2
        if (k === 0 && si > 0) {
          if (isDropish && comesFromBuild) trans = (ANTICIPATE[wk] || 0) > 0 ? 'cut' : 'wash'
          else if ((type === 'break' || type === 'outro') && !calmWorld) trans = 'dip'
          else if (prev && Math.abs((s.level ?? 0.5) - (prev.level ?? 0.5)) > 0.28 && !calmWorld) trans = r() < 0.5 ? 'dip' : 'cut'
        }
        if (trans === 'dip' || trans === 'wash' || trans === 'cut') {
          fade = 0
          cut = true
        }
        // camera: every cue gets a shot size + framing; a cut never repeats the previous size
        let shot = SHOTS[Math.floor(r() * SHOTS.length)]
        if (shot === this._lastShot) shot = SHOTS[(SHOTS.indexOf(shot) + 1 + Math.floor(r() * 2)) % SHOTS.length]
        this._lastShot = shot
        look.shot = shot
        look.shotX = (r() - 0.5) * shot * 0.35
        look.shotY = (r() - 0.5) * shot * 0.25
        // audience in frame: concert worlds and every DJ set / concert stage
        const soft = (A.features?.arousal ?? 0.5) < 0.45 || wk === 'velvet' || wk === 'aurora'
        const cw = (CROWD_W[wk] || 0) * (this.stage ? 1.4 : 1)
        if (look.crowdAmt == null || look.crowdAmt === 0) {
          look.crowdAmt = r() < cw ? (isDropish ? 0.95 : type === 'intro' || type === 'outro' ? 0.55 : 0.8) : 0
        }
        look.crowdPhones = soft && !isDropish ? 1 : soft ? 0.5 : 0
        look.crowdArms = isDropish ? 1 : type === 'build' ? 0.6 : 0.3
        this.cues.push({ start: c0, end: c1, type, look, fade, cut, trans, isPeak: s.isPeak, level: s.level, section: si, recipe: `${key}:${pick.id}`, genes: pick.genes })
        cueIdx++

        // ---- accents on the bar grid
        for (const bt of this.barTimesIn(c0, c1)) {
          if (look.duoRate && r() < look.duoRate) this.accents.duo.push({ t: bt, d: beatLen * r.pick([1, 1, 2]) })
          if (look.leakRate && r() < look.leakRate * 0.35) this.accents.leak.push({ t: bt, d: beatLen * 4, a: r() * 6.28 })
          if (look.ringOnHit && r() < look.ringOnHit) this.accents.ring.push({ t: bt, d: beatLen * 1.5 })
          if (look.motion.rings > 0.3 && r() < look.motion.rings * 0.5) this.accents.ring.push({ t: bt, d: beatLen * 2, a: 0.5 })
        }
        if (look.impactRate) {
          for (const im of A.impacts || []) {
            if (im.t >= c0 && im.t < c1 && im.s > 0.6 && r() < look.impactRate) this.accents.impact.push({ t: im.t, d: 0.07 })
          }
        }
        if (look.leakRate && r() < 0.6) this.accents.leak.push({ t: c0, d: beatLen * 6, a: r() * 6.28 })
        if (cut) {
          if (look.sliceOnCut && r() < look.sliceOnCut) this.accents.slice.push({ t: c0, d: 0.22 })
          this.accents.flash.push({ t: c0, d: s.isPeak ? beatLen * 1.5 : beatLen * 0.75, a: s.isPeak ? 0.9 : 0.5 })
          if (look.motion.speed > 0.2) this.accents.burst.push({ t: c0, d: beatLen * 2 })
        }
        // section changes get an edit transition in graphic worlds
        if (k === 0 && si > 0 && look.motion.blocks > 0.3 && !(isDropish && comesFromBuild)) this.accents.blocks.push({ t: c0 - beatLen * 0.5, d: beatLen, a: r() })
        if (k === 0 && si > 0 && (wk === 'afterlife' || wk === 'velvet') && type !== 'drop') this.accents.shutter.push({ t: c0 - 0.25, d: 0.5 })
        if (look.invertRate) {
          for (const im of A.impacts || []) if (im.t >= c0 && im.t < c1 && im.s > 0.65 && r() < look.invertRate) this.accents.invert.push({ t: im.t, d: 0.07 })
        }
      })

      // signature moment on the biggest drops
      if (s.isPeak && isDropish) {
        const sig = W.signature
        if (sig === 'whiteout') this.accents.flash.push({ t: s.start, d: beatLen * 2.5, a: 1.1 })
        if (sig === 'eclipse') {
          this.accents.ring.push({ t: s.start, d: beatLen * 3 })
          this.accents.flash.push({ t: s.start, d: beatLen * 1.5, a: 0.8 })
        }
        if (sig === 'glitch') this.accents.slice.push({ t: s.start, d: 0.5 })
        if (sig === 'impact') for (let i = 0; i < 3; i++) this.accents.impact.push({ t: s.start + i * beatLen, d: 0.08 })
        if (sig === 'blocks') this.accents.blocks.push({ t: s.start - beatLen, d: beatLen * 1.2, a: 0.2 })
        if (sig === 'leak') this.accents.leak.push({ t: s.start, d: beatLen * 8, a: 2.2 })
        if (sig === 'tiles' || sig === 'rings') this.accents.ring.push({ t: s.start, d: beatLen * 2 })
        if (W.motion.speed > 0.2) this.accents.burst.push({ t: s.start, d: beatLen * 4 })
      }
    })

    this.applyMoments(beatLen)
    for (const k of Object.keys(this.accents)) this.accents[k].sort((a, b) => a.t - b.t)
    if (!this.cues.length) {
      const { list } = recipesFor(wk, 'verse')
      const look = composeLook(wk, 'verse', list[0], r, {})
      this.cues.push({ start: 0, end: A.duration, type: 'verse', look, fade: 2, cut: false, recipe: `${wk}:verse:h0` })
    }
  }

  // brief -> per-cue constraints (elements, beams, strobe, motion, camera, lyric mode, grade)
  applyBrief(look, type, r) {
    const B = this.brief
    const sg = this.stage?.grade || {}
    // set-wide grade first (one show identity across the DJ set), the song's own brief adds the rest
    if (sg.dark != null) look.dark = sg.dark
    if (sg.desat != null) look.desat = sg.desat
    if (sg.grain != null) look.grain = sg.grain
    if (sg.bloom != null) look.bloomAmt = sg.bloom
    if (!B) {
      look.swellMode = this.style?.swellMode ? 1 : 0
      return
    }
    const rx = B.reactivity || {}
    if (rx.subDrive != null) look.subDrive = rx.subDrive
    if (rx.midDrive != null) look.midDrive = rx.midDrive
    if (rx.highDrive != null) look.highDrive = rx.highDrive
    look.swellMode = rx.swellMode != null ? (rx.swellMode ? 1 : 0) : this.style?.swellMode ? 1 : 0
    const g = this.stage?.grade ? {} : B.grade || {}
    if (g.dark != null) look.dark = g.dark
    if (g.desat != null) look.desat = g.desat
    if (g.grain != null) look.grain = g.grain
    if (g.bloom != null) look.bloomAmt = g.bloom
    const sec = briefSec(B, type)
    if (!sec) return
    const jit = () => 0.85 + r() * 0.3 // same intent, never the identical frame twice
    if (sec.elements) {
      for (const k of ELEMENT_KEYS) look[k] = sec.elements[k] != null ? clamp(sec.elements[k] * jit(), 0, 1.2) : 0
      if (sec.elements.coverAmt != null) look.coverAmt = sec.elements.coverAmt
      if (sec.elements.crowdAmt != null) look.crowdAmt = sec.elements.crowdAmt
    }
    if (sec.beams === null) look.beams = { ...look.beams, amt: 0 }
    else if (sec.beams) look.beams = { ...look.beams, ...sec.beams, amt: clamp((sec.beams.amt ?? look.beams.amt) * jit(), 0, 1.1) }
    if (sec.strobe) {
      look.strobeMode = sec.strobe
      look.strobeAmt = sec.strobe === 'off' ? 0 : Math.max(look.strobeAmt || 0, 0.25)
    }
    if (sec.motion) {
      const m = { ...look.motion }
      for (const k of Object.keys(m)) m[k] = sec.motion[k] != null ? sec.motion[k] : m[k] * 0.25
      look.motion = m
    }
    if (sec.camera) {
      if (sec.camera.punch != null) look.punch = sec.camera.punch
      if (sec.camera.shake != null) look.shake = sec.camera.shake
    }
    if (sec.lyric?.mode) look.lyric = sec.lyric.mode
  }

  // brief "moments": hand-placed hits at timestamps (snapped to the nearest beat)
  applyMoments(beatLen) {
    const moments = this.brief?.moments || []
    const beats = this.analysis.beats || []
    const snap = (t) => {
      const i = binSearch(beats, t)
      const a = beats[i]
      const b = beats[i + 1]
      if (a == null) return t
      return b != null && b - t < t - a ? b : a
    }
    for (const m of moments) {
      const t = snap(m.t)
      if (m.fx === 'whiteout') this.accents.flash.push({ t, d: beatLen * 2.5, a: 1.1 })
      else if (m.fx === 'flash') this.accents.flash.push({ t, d: beatLen, a: 0.7 })
      else if (m.fx === 'ring') this.accents.ring.push({ t, d: beatLen * 2.5 })
      else if (m.fx === 'slice') this.accents.slice.push({ t, d: 0.4 })
      else if (m.fx === 'impact') for (let i = 0; i < 3; i++) this.accents.impact.push({ t: t + i * beatLen, d: 0.08 })
      else if (m.fx === 'blocks') this.accents.blocks.push({ t: t - beatLen, d: beatLen * 1.2, a: 0.3 })
      else if (m.fx === 'leak') this.accents.leak.push({ t, d: beatLen * 8, a: 2.2 })
      else if (m.fx === 'burst') this.accents.burst.push({ t, d: beatLen * 4 })
      else if (m.fx === 'shutter') this.accents.shutter.push({ t: t - 0.25, d: 0.5 })
    }
  }

  // lyric style + layout are chosen per SECTION (a real lyric video keeps one composition per part);
  // a repeated line (the hook) always comes back in the look it had the first time
  assignLyricStyles() {
    const tl = this.timeline
    if (!tl) return
    const W = this.W
    const r = rng(hashString(`${this.world}:lines:${todayKey()}`))
    const emph = new Set((this.brief?.emphasis || []).flatMap((p) => String(p).split(/\s+/)).map(normWord).filter((w) => w.length > 1))
    if (emph.size) for (const line of tl.lines) for (const w of line.words) if (emph.has(normWord(w.text))) w.emph = true
    const bySection = new Map()
    const byText = new Map()
    let prevStyle = null
    let prevLayout = null
    this.stylesUsed = new Set()
    this.lines = tl.lines.map((line) => {
      const ci = this.cueAt(line.start + 0.05)
      const cue = this.cues[ci]
      const mode = cue?.look.lyric || 'line'
      const text = normWord(line.words.map((w) => w.text).join(' '))
      const hook = text.length > 6 && byText.get(`${mode}:${text}`)
      if (hook) return hook
      const key = `${cue?.section ?? ci}:${mode}`
      let pick = bySection.get(key)
      if (!pick) {
        const pool = mode === 'impact' ? W.impactStyles : W.lineStyles
        const want = briefSec(this.brief, cue?.type)?.lyric
        const style = want?.style && pool.includes(want.style) ? want.style : genome.pickStyle(pool.filter((s) => s !== 'stack'), r, prevStyle)
        let layout = want?.layout && W.layouts.includes(want.layout) ? want.layout : r.pick(W.layouts)
        if (!want?.layout && layout === prevLayout && new Set(W.layouts).size > 1) layout = r.pick(W.layouts.filter((l) => l !== prevLayout))
        pick = { style, layout }
        bySection.set(key, pick)
        prevStyle = style
        prevLayout = layout
      }
      const short = line.words.filter((w) => !w.bg).length <= 4
      const out = pick.style === 'stack' && !short ? { ...pick, style: 'rise' } : pick
      if (text.length > 6) byText.set(`${mode}:${text}`, out)
      this.stylesUsed.add(out.style)
      return out
    })
  }

  cueAt(t) {
    return Math.max(0, binSearch(this.cues, t, (c) => c.start))
  }

  accent(list, t) {
    const i = binSearch(list, t, (e) => e.t)
    if (i < 0) return { v: 0 }
    const e = list[i]
    const x = (t - e.t) / e.d
    if (x > 1 || x < 0) return { v: 0, x }
    return { v: Math.pow(1 - x, 1.6) * (e.a ?? 1), e, x }
  }

  sample(t) {
    const i = this.cueAt(t)
    const cue = this.cues[i]
    const prev = this.cues[i - 1]
    let look
    if (!prev || cue.fade <= 0) look = { ...cue.look, beamsA: cue.look.beams, beamsB: { ...cue.look.beams, amt: 0 } }
    else {
      const p = smoothstep(0, 1, clamp((t - cue.start) / cue.fade))
      const from = prev.look.beamsA ? prev.look : { ...prev.look, beamsA: prev.look.beams, beamsB: { ...prev.look.beams, amt: 0 } }
      look = blendLooks(from, cue.look, p)
    }
    // blendLooks returns the cue's own object at t<=0 / t>=1: copy before any per-frame changes, or the
    // push-in / dip / wash below would compound on the stored cue every frame
    look = { ...look }
    const nextCue = this.cues[i + 1]
    const secProgress = clamp((t - cue.start) / Math.max(0.4, cue.end - cue.start))
    let riser = 0
    if (cue.type === 'build') {
      riser = Math.pow(secProgress, 1.35)
      look.build = (cue.look.build || 0) * Math.pow(secProgress, 1.4)
    } else if ((nextCue?.type === 'drop' || nextCue?.type === 'chorus') && cue.end - t < 4.5) {
      riser = clamp(1 - (cue.end - t) / 4.5) * 0.65
    }
    // editorial transitions (see build()): brightness envelopes around the cue boundaries
    const bl = this.beatLen || 0.5
    if (nextCue?.trans === 'dip' && t > nextCue.start - bl * 0.5) look.master = (look.master ?? 1) * smoothstep(0, 1, (nextCue.start - t) / (bl * 0.5))
    if (cue.trans === 'dip' && t - cue.start < bl) look.master = (look.master ?? 1) * smoothstep(0, 1, (t - cue.start) / bl)
    if (nextCue?.trans === 'wash' && t > nextCue.start - bl) {
      const w = clamp(1 - (nextCue.start - t) / bl)
      look.master = (look.master ?? 1) * (1 + 1.1 * w * w)
    }
    // slow push-in inside a shot (calm sections drift more), cuts reset it
    look.shot = (look.shot || 0) + (CALM.has(cue.type) ? 0.05 : 0.02) * secProgress
    const isDropish = cue.type === 'drop' || cue.type === 'chorus'
    const dropImpact = isDropish && t >= cue.start && t - cue.start < 2.0 ? Math.exp(-(t - cue.start) / 0.48) * (cue.isPeak ? 1 : 0.72) : 0
    return { look, cue, index: i, buildP: riser, riser, dropImpact, secProgress }
  }
}
