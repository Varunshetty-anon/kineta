import { ShowRenderer } from './renderer.js'
import { KineticLyrics } from '../lyrics/kinetic.js'
import { blendLooks } from './director.js'
import { WORLDS, FAMILY_WORLDS } from './scenes.js'
import { MotionLayer } from './motion.js'
import { genome } from './genome.js'
import { memory } from '../ai/memory.js'
import { Realtime } from '../audio/realtime.js'
import { syntheticStreamFeats } from '../core/streamPrep.js'
import { clamp, lerp, formatTime, escapeHtml } from '../core/util.js'
import { bus } from '../core/bus.js'
import { icon } from '../ui/icons.js'

const ENV_KEYS = ['rms', 'sub', 'bass', 'mid', 'high', 'kick', 'snare', 'flux', 'vocal', 'energy']

function envAt(env, t) {
  const out = {}
  if (!env) return null
  const x = t * env.fps
  const i = Math.max(0, Math.min(env.rms.length - 2, Math.floor(x)))
  const f = clamp(x - i)
  for (const k of ENV_KEYS) {
    const a = env[k]
    out[k] = a ? a[i] + (a[i + 1] - a[i]) * f : 0
  }
  return out
}

function beatAt(beats, t) {
  if (!beats || beats.length < 2) return { i: -1, phase: 0, len: 0.5 }
  let lo = 0
  let hi = beats.length - 1
  let i = -1
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (beats[m] <= t) {
      i = m
      lo = m + 1
    } else hi = m - 1
  }
  if (i < 0) return { i: -1, phase: 0, len: beats[1] - beats[0], since: 99 }
  const len = (beats[Math.min(beats.length - 1, i + 1)] - beats[i]) || beats[i] - beats[i - 1] || 0.5
  return { i, phase: clamp((t - beats[i]) / len), len, since: t - beats[i] }
}

const rotPal = (pal, k) => {
  const c = [pal.c0, pal.c1, pal.c2]
  return { ...pal, c0: c[k % 3], c1: c[(k + 1) % 3], c2: c[(k + 2) % 3] }
}
const mixCol = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]

// cinematic split-tone per world: shadows lean one way, highlights another (film grading, not filters)
const TONES = {
  noir: { lo: [0.12, 0.3, 0.4], hi: [1.0, 0.72, 0.45], amt: 0.75 },
  velvet: { lo: [0.36, 0.16, 0.22], hi: [1.0, 0.83, 0.6], amt: 0.8 },
  afterlife: { lo: [0.1, 0.16, 0.38], hi: [0.85, 0.9, 1.0], amt: 0.7 },
  euphoria: { lo: [0.28, 0.14, 0.45], hi: [1.0, 0.86, 0.66], amt: 0.6 },
  festival: { lo: [0.4, 0.1, 0.32], hi: [1.0, 0.8, 0.45], amt: 0.65 },
  tokyo: { lo: [0.05, 0.32, 0.42], hi: [1.0, 0.62, 0.82], amt: 0.6 },
  shonen: { lo: [0.34, 0.05, 0.06], hi: [1.0, 0.95, 0.9], amt: 0.6 },
  gawx: { lo: [0.2, 0.2, 0.32], hi: [1.0, 0.92, 0.8], amt: 0.35 },
  riso: { lo: [0.14, 0.22, 0.42], hi: [1.0, 0.9, 0.74], amt: 0.55 },
  aurora: { lo: [0.06, 0.3, 0.34], hi: [1.0, 0.86, 0.88], amt: 0.6 },
  default: { lo: [0.3, 0.3, 0.36], hi: [1.0, 0.9, 0.8], amt: 0.4 }
}

export class Show {
  constructor(root, engine) {
    this.root = root
    this.engine = engine
    root.innerHTML = `
      <canvas class="show-canvas"></canvas>
      <canvas class="show-motion"></canvas>
      <div class="show-lyrics"></div>
      <div class="hud-mix"></div>
      <div class="show-hud">
        <div class="hud-top">
          <div class="hud-track"><img class="hud-cover" alt=""/><div><div class="hud-title"></div><div class="hud-artist"></div></div></div>
          <div class="hud-dj-bar"></div>
          <div class="hud-actions">
            <button class="hud-btn hud-dj-only" data-act="dj-drop" title="Drop next track now">${icon('spark', 18)}</button>
            <button class="hud-btn" data-act="reroll" title="Remix visual look">${icon('reroll', 18)}</button>
            <button class="hud-btn" data-act="lyrics" title="Lyrics (L)">${icon('lyrics')}</button>
            <button class="hud-btn" data-act="fs" title="Fullscreen (F)">${icon('expand')}</button>
            <button class="hud-btn" data-act="close" title="Exit (Esc)">${icon('close')}</button>
          </div>
        </div>
        <div class="hud-bottom">
          <div class="hud-controls">
            <button class="hud-btn" data-act="prev">${icon('prev')}</button>
            <button class="hud-btn hud-play" data-act="play">${icon('pause')}</button>
            <button class="hud-btn" data-act="next">${icon('next')}</button>
          </div>
          <div class="hud-time"><span class="hud-cur">0:00</span><div class="hud-bar"><div class="hud-fill"></div></div><span class="hud-dur">0:00</span></div>
        </div>
      </div>`
    this.canvas = root.querySelector('.show-canvas')
    this.renderer = new ShowRenderer(this.canvas)
    this.lyrics = new KineticLyrics(root.querySelector('.show-lyrics'))
    this.motion = new MotionLayer(root.querySelector('.show-motion'))
    this.session = null
    this.hud = {
      root: root.querySelector('.show-hud'),
      title: root.querySelector('.hud-title'),
      artist: root.querySelector('.hud-artist'),
      cover: root.querySelector('.hud-cover'),
      djBar: root.querySelector('.hud-dj-bar'),
      mix: root.querySelector('.hud-mix'),
      cur: root.querySelector('.hud-cur'),
      dur: root.querySelector('.hud-dur'),
      fill: root.querySelector('.hud-fill'),
      bar: root.querySelector('.hud-bar'),
      play: root.querySelector('.hud-play')
    }
    this.realtime = new Realtime(engine.analyser)
    this.progs = [null, null]
    this.live = null
    this.mode = null
    this.lyricsOn = true
    this.raf = 0
    this.coverKey = null
    this.visualMix = 0
    this.mixInfo = null
    this.djFx = { djFilter: 0, djRoll: 0 }
    this.U = {}
    this.hudTimer = 0
    this.offsetMs = 0
    root.addEventListener('mousemove', () => this.pokeHud())
    root.addEventListener('click', (e) => {
      const arch = e.target.closest('[data-arch]')
      if (arch) return bus.emit('dj:switch', arch.dataset.arch)
      const b = e.target.closest('[data-act]')
      if (!b) return
      bus.emit('show:action', b.dataset.act)
    })
    this.hud.bar.addEventListener('click', (e) => {
      const r = this.hud.bar.getBoundingClientRect()
      bus.emit('show:seek', clamp((e.clientX - r.left) / r.width))
    })
  }

  pokeHud() {
    this.hud.root.classList.add('on')
    this.root.classList.remove('nocursor')
    clearTimeout(this.hudTimer)
    this.hudTimer = setTimeout(() => {
      this.hud.root.classList.remove('on')
      this.root.classList.add('nocursor')
    }, 2600)
  }

  setProgram(deckIdx, prog) {
    this.progs[deckIdx] = prog
    if (deckIdx === this.engine.activeIndex) this.applyProgram(prog)
  }

  applyProgram(prog) {
    if (!prog) return
    const fam = prog.style?.family || 'pop'
    const worldKey = prog.director?.world || (FAMILY_WORLDS[fam] || FAMILY_WORLDS.pop)[0]
    this.world = worldKey
    this.lyrics.fontOverride = prog.fontOverride || null
    this.lyrics.setWorld(worldKey, WORLDS[worldKey])
    this.lyrics.setTimeline(prog.timeline || null, prog.director?.lines || [])
    this.lyrics.setPalette(prog.palette.show)
    this.root.dataset.family = fam
    this.root.dataset.world = worldKey
    this.motionFont = WORLDS[worldKey].fonts.impact
    this.beginSession(prog)
    if (this.coverKey !== prog.track?.id) {
      this.renderer.setCover(prog.coverImg || null, prog.palette?.show)
      this.coverKey = prog.track?.id
    }
    this.hud.title.textContent = prog.track?.title || ''
    this.hud.artist.textContent = prog.track?.artist || ''
    this.hud.cover.src = prog.coverSrc || ''
    this.hud.cover.style.visibility = prog.coverSrc ? 'visible' : 'hidden'
    this.root.classList.add('intro-title')
    clearTimeout(this.titleTimer)
    this.titleTimer = setTimeout(() => this.root.classList.remove('intro-title'), 5200)
  }

  setLive(liveProg) {
    this.live = liveProg
    if (liveProg) this.applyProgram(liveProg)
  }

  setDjMeta(activeArch, vibes) {
    if (!this.hud.djBar) return
    this.hud.djBar.innerHTML = Object.entries(vibes || {})
      .filter(([k]) => k !== 'auto')
      .map(([k, v]) => `<button class="hud-arch${k === activeArch ? ' on' : ''}" data-arch="${k}">${escapeHtml(v.label)}</button>`)
      .join('')
  }

  open(mode) {
    this.mode = mode
    this.root.classList.remove('hidden')
    this.root.dataset.mode = mode
    this.renderer.resize()
    const prog = mode === 'live' ? this.live : this.progs[this.engine.activeIndex]
    if (prog) this.applyProgram(prog)
    this.pokeHud()
    cancelAnimationFrame(this.raf)
    this.last = performance.now()
    const loop = (now) => {
      this.raf = requestAnimationFrame(loop)
      try {
        this.frame(now)
      } catch (err) {
        console.error('[show] frame error', err)
      }
      this.renderer.adapt(now - this.last)
      this.last = now
    }
    this.raf = requestAnimationFrame(loop)
  }

  // genome feedback: how long each interpretation actually held your attention
  beginSession(prog) {
    this.endSession(false)
    if (!prog?.director) return
    this.session = { prog, start: performance.now(), duration: prog.duration || 180 }
  }

  endSession(exited) {
    const s = this.session
    this.session = null
    if (!s) return
    const watched = (performance.now() - s.start) / 1000
    if (watched < 5) return
    genome.learn({
      world: s.prog.director.world,
      recipes: [...s.prog.director.recipeKeys],
      styles: [...(s.prog.director.stylesUsed || [])],
      watched,
      duration: s.duration,
      exitedEarly: !!exited,
      liked: !!s.prog.track?.liked
    })
    memory.record({
      brief: s.prog.brief,
      track: s.prog.track,
      watched,
      duration: s.duration,
      exitedEarly: !!exited,
      liked: !!s.prog.track?.liked
    })
  }

  close() {
    this.endSession(true)
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.mode = null
    this.root.classList.add('hidden')
  }

  get isOpen() {
    return !!this.mode
  }

  setLyricsOn(v) {
    this.lyricsOn = v
    this.root.classList.toggle('lyrics-off', !v)
  }

  // ------------------------------------------------------------- per frame
  // pre-built director (library songs AND streamed songs): look + every accent at song time t
  _sampleDirector(prog, t, accents) {
    let palette
    const s = prog.director.sample(t)
    const look = s.look
    this._riser = s.riser || 0
    this._dropImpact = s.dropImpact || 0
    this._secProgress = s.secProgress ?? 0.5
    if (look.palShift) palette = rotPal(prog.palette.show, look.palShift)
    const D = prog.director
    accents.duo = D.accent(D.accents.duo, t).v > 0.02 ? 1 : 0
    const lk = D.accent(D.accents.leak, t)
    accents.leak = lk.v
    accents.leakA = lk.e?.a || 0
    accents.invert = D.accent(D.accents.invert, t).v > 0.05 ? 1 : 0
    accents.slice = D.accent(D.accents.slice, t).v
    accents.flash = D.accent(D.accents.flash, t).v
    const rg = D.accent(D.accents.ring, t)
    accents.ring = rg.v
    accents.ringT = rg.x ?? 0
    accents.impact = D.accent(D.accents.impact, t).v > 0.01 ? 1 : 0
    const sh = D.accent(D.accents.shutter, t)
    accents.shutter = sh.v > 0 ? Math.sin(Math.PI * clamp(sh.x ?? 0)) : 0
    const bl = D.accent(D.accents.blocks, t)
    accents.blocks = bl.v > 0 ? 1 - (bl.x ?? 1) : 0
    accents.burst = D.accent(D.accents.burst, t).v
    this.curSection = s.cue.type
    return { look, palette }
  }

  frame(now) {
    const eng = this.engine
    const U = this.U
    let look
    let feats
    let beat
    let t = 0
    let duration = 0
    let palette
    let accents = { duo: 0, leak: 0, leakA: 0, invert: 0, slice: 0, flash: 0, ring: 0, ringT: 0, impact: 0, shutter: 0, blocks: 0, burst: 0 }
    let prog

    if (this.mode === 'live' && this.live?.stream && this.live?.director) {
      // streamed song (Spotify): the designed show runs on the song's own timeline; beats/energy come live
      const rawF = this.realtime.update()
      prog = this.live
      t = prog.clock ? prog.clock() : 0
      duration = prog.duration || 0
      const f = rawF.rms >= 0.003 ? rawF : syntheticStreamFeats(prog, t)
      feats = f
      beat = prog.learned && prog.analysis?.beats?.length >= 2
        ? beatAt(prog.analysis.beats, t)
        : { phase: f.beatPhase, i: f.beatN, len: 60 / f.bpm, since: (f.beatPhase * 60) / f.bpm }
      const r = this._sampleDirector(prog, t, accents)
      look = r.look
      palette = r.palette || prog.palette?.show
    } else if (this.mode === 'live') {
      const f = this.realtime.update()
      prog = this.live
      const res = prog?.director?.sample(f) || null
      look = res?.look
      feats = f
      beat = { phase: f.beatPhase, i: f.beatN, len: 60 / f.bpm, since: (f.beatPhase * 60) / f.bpm }
      accents.flash = res?.accents.flash || 0
      accents.slice = res?.accents.slice || 0
      accents.duo = res?.accents.duo > 0.3 ? 1 : 0
      this._riser = res?.riser || 0
      this._dropImpact = res?.dropImpact || 0
      this._secProgress = res?.secProgress ?? 0.5
      t = prog?.clock ? prog.clock() : 0
      duration = prog?.duration || 0
      palette = prog?.palette?.show
    } else if (this.progs[eng.activeIndex]?.stream && this.progs[eng.activeIndex]?.director) {
      // Stream DJ / Spotify Concert set: single stream on song clock + phrase-aligned visual handovers
      prog = this.progs[eng.activeIndex]
      t = (prog.clock ? prog.clock() : 0) + this.offsetMs / 1000
      duration = prog.duration || 0
      const rawF = this.realtime.update()
      const f = rawF.rms >= 0.003 ? rawF : syntheticStreamFeats(prog, t)
      feats = { ...f }
      beat = prog.learned && prog.analysis?.beats?.length >= 2
        ? beatAt(prog.analysis.beats, t)
        : { phase: f.beatPhase, i: f.beatN, len: 60 / f.bpm, since: (f.beatPhase * 60) / f.bpm }
      const r = this._sampleDirector(prog, t, accents)
      look = r.look
      palette = r.palette || prog.palette?.show
      const other = this.progs[1 - eng.activeIndex]
      if (this.mode === 'dj' && this.mixInfo && other?.director) {
        const m = clamp(this.mixInfo.visual)
        if (m > 0.001) {
          const t2 = other.clock ? other.clock() : other.cues?.inPoint || 0
          const s2 = other.director.sample(t2)
          look = blendLooks(look.beamsA ? look : { ...look, beamsA: look.beams, beamsB: { ...look.beams, amt: 0 } }, s2.look, m)
          const f2 = syntheticStreamFeats(other, t2)
          for (const k of ENV_KEYS) feats[k] = lerp(feats[k] ?? 0, f2[k] ?? 0, m)
          const p2 = other.palette.show
          palette = { ...palette, c0: mixCol(palette.c0, p2.c0, m), c1: mixCol(palette.c1, p2.c1, m), c2: mixCol(palette.c2, p2.c2, m), c3: mixCol(palette.c3, p2.c3, m), bg: mixCol(palette.bg, p2.bg, m) }
          if (m > 0.5 && this.coverKey !== other.track.id) {
            this.renderer.setCover(other.coverImg || null, other.palette?.show)
            this.coverKey = other.track.id
          }
        }
      }
    } else {
      const deck = eng.active
      prog = this.progs[eng.activeIndex]
      if (!prog) return
      t = deck.time + this.offsetMs / 1000
      duration = deck.duration
      const A = prog.analysis
      if (A) {
        feats = envAt(A.envelopes, t)
        beat = beatAt(A.beats, t)
        const r = this._sampleDirector(prog, t, accents)
        look = r.look
        palette = r.palette
      } else {
        const f = this.realtime.update()
        feats = f
        beat = { phase: f.beatPhase, i: f.beatN, len: 60 / f.bpm, since: (f.beatPhase * 60) / f.bpm }
        look = prog.director?.fallback?.(f) || prog.fallbackLook
      }
      palette = palette || prog.palette.show

      // DJ: blend toward the incoming deck while mixing
      const other = this.progs[1 - eng.activeIndex]
      if (this.mode === 'dj' && this.mixInfo && other?.analysis && eng.other.playing) {
        const m = clamp(this.mixInfo.visual)
        if (m > 0.001) {
          const t2 = eng.other.time
          const s2 = other.director.sample(t2)
          look = blendLooks(look.beamsA ? look : { ...look, beamsA: look.beams, beamsB: { ...look.beams, amt: 0 } }, s2.look, m)
          const f2 = envAt(other.analysis.envelopes, t2)
          for (const k of ENV_KEYS) feats[k] = lerp(feats[k], f2[k], m)
          const b2 = beatAt(other.analysis.beats, t2)
          if (m > 0.5) beat = b2
          const p2 = other.palette.show
          palette = { ...palette, c0: mixCol(palette.c0, p2.c0, m), c1: mixCol(palette.c1, p2.c1, m), c2: mixCol(palette.c2, p2.c2, m), c3: mixCol(palette.c3, p2.c3, m), bg: mixCol(palette.bg, p2.bg, m) }
          if (m > 0.5 && this.coverKey !== other.track.id) {
            this.renderer.setCover(other.coverImg || null, other.palette?.show)
            this.coverKey = other.track.id
          }
        }
      }
    }
    if (!look || !feats || !palette) return

    // ------------------------------------------------ accents from the music
    const since = beat.since ?? beat.phase * beat.len
    const beatPulse = Math.exp(-since / 0.12)
    let strobe = 0
    const sAmt = look.strobeAmt || 0
    if (sAmt > 0.001) {
      if (look.strobeMode === 'beat') strobe = since < 0.05 ? sAmt : 0
      else if (look.strobeMode === 'snare') strobe = feats.snare > 0.62 ? sAmt * clamp((feats.snare - 0.62) / 0.3) : 0
      else if (look.strobeMode === 'eighth') {
        const div = look.build > 0.75 ? 4 : look.build > 0.4 ? 2 : 1
        const sub = (beat.phase * div) % 1
        strobe = sub * beat.len / div < 0.035 ? sAmt * (0.4 + look.build * 0.8) : 0
      }
    }
    const kick = feats.kick || 0
    const shakeAmt = (look.shake || 0) * (feats.sub * 0.6 + kick * 0.4) * 0.0045
    const ang = now * 0.37

    // frame-rate-independent dt + musical phase + frequency-band envelopes
    const fdt = clamp((now - (this._mLast || now)) / 1000, 0, 0.05)
    const ease = (k) => 1 - Math.pow(1 - k, fdt * 60)
    const swell = (look.swellMode || 0) > 0.5
    const atkRel = (prev, target, atk, rel) => prev + (target - prev) * (1 - Math.exp(-fdt / Math.max(0.005, target > prev ? atk : rel)))
    const subT = clamp((feats.sub || 0) * 0.6 + kick * 0.55)
    const midT = clamp((feats.mid || 0) * 0.65 + (feats.vocal || 0) * 0.45)
    const highT = clamp((feats.high || 0) * 0.6 + (feats.snare || 0) * 0.5 + (feats.flux || 0) * 0.3)
    const subE = (this._subEnv = atkRel(this._subEnv || 0, subT, swell ? 0.08 : 0.014, swell ? 0.32 : 0.13))
    const midE = (this._midEnv = atkRel(this._midEnv || 0, midT, swell ? 0.12 : 0.045, swell ? 0.38 : 0.24))
    const highE = (this._highEnv = atkRel(this._highEnv || 0, highT, swell ? 0.06 : 0.015, swell ? 0.2 : 0.095))
    const smoothE = (this._smoothE = atkRel(this._smoothE || 0, feats.energy ?? feats.rms ?? 0.4, 0.12, 0.3))
    const riser = this._riser || 0
    const dropImpact = this._dropImpact || 0
    const secP = this._secProgress ?? 0.5
    const secType = this.curSection || ''
    const secScale =
      secType === 'intro'
        ? lerp(0.38, 1.0, clamp(secP * 0.7 + (feats.rms ?? 0.3) * 0.45))
        : secType === 'outro'
          ? clamp(0.22 + 0.85 * (feats.rms ?? 0.4) + 0.35 * (1 - secP), 0.15, 1)
          : 1
    this.musicTime = (this.musicTime || 0) + fdt * clamp(0.22 + 1.15 * smoothE + 0.85 * riser + 0.45 * (feats.flux || 0) + 0.45 * dropImpact, 0.16, 2.8)

    // ------------------------------------------------ uniforms
    U.time = this.musicTime
    U.c0 = palette.c0
    U.c1 = palette.c1
    U.c2 = palette.c2
    U.c3 = palette.c3
    U.bg = palette.bg
    U.beat = beatPulse
    U.beatN = Math.max(0, beat.i)
    U.energy = smoothE
    U.bass = subE
    U.mid = midE
    U.high = highE
    U.kick = kick
    U.snare = feats.snare
    U.vocal = feats.vocal || 0
    U.build = look.build || 0
    U.riser = riser
    U.dropImpact = dropImpact
    U.coverAmt = (look.coverAmt || 0) * lerp(0.75, 1.15, smoothE) * secScale
    U.coverZoom = look.coverZoom
    U.coverSpin = look.coverSpin
    U.dark = look.dark
    U.desat = look.desat
    U.washAmt = (look.washAmt || 0) * lerp(0.55, 1.15, smoothE) * secScale
    U.washAngle = look.washAngle
    U.washSpeed = look.washSpeed
    U.horizonAmt = (look.horizonAmt || 0) * (0.6 + 0.55 * (look.build || 0) + 0.35 * subE) * secScale
    U.horizonY = look.horizonY + (look.build || 0) * 0.2
    U.sunrise = look.sunrise
    const lm = this.lyricsOn ? look.lyric : 'hidden'
    U.spotAmt = look.spotAmt + (lm !== 'hidden' ? 0.12 : 0)
    U.spotPos = lm === 'flow' ? [0.3, 0.5] : lm === 'cinema' ? [0.5, 0.25] : [look.spotX, look.spotY]
    U.haze = look.haze
    U.feedback = look.feedback
    U.fbZoom = look.fbZoom + kick
    U.beamTint = look.beamTint
    const bA = look.beamsA || look.beams
    const bB = look.beamsB || { amt: 0 }
    U.bA = this.packBeams(bA, 'A', feats, riser, dropImpact)
    U.bB = this.packBeams(bB, 'B', feats, riser, dropImpact)
    U.strobe = strobe
    U.flash = accents.flash
    U.duo = accents.duo
    U.leak = accents.leak
    U.leakAngle = accents.leakA
    U.zoom = (look.punch || 0) * (0.022 * kick + 0.01 * beatPulse) + accents.flash * 0.035 + (look.build || 0) * 0.02 + dropImpact * 0.028
    // RGB split belongs to cyber / anime-edit worlds; elsewhere only a trace on hits
    const rgbOk = this.world === 'tokyo' || this.world === 'shonen'
    U.chroma = ((look.chroma || 0) * (0.35 + kick * 0.9 + dropImpact * 0.5) + accents.slice * 1.2 + accents.flash * 0.4) * (rgbOk ? 1 : 0.35)
    U.grain = look.grain
    // anti-slop glow budget: bloom is earned by the music (energy / drop), never a constant haze of glow
    const glowCap = 0.5 + 0.28 * clamp(feats.energy ?? 0.5) + dropImpact * 0.2
    U.bloomAmt = Math.min((look.bloomAmt || 0.7) * (1 + dropImpact * 0.35), glowCap)
    U.slice = accents.slice
    U.invert = accents.invert
    U.djFilter = this.mode === 'dj' ? this.djFx?.djFilter || 0 : 0
    U.djRoll = this.mode === 'dj' ? this.djFx?.djRoll || 0 : 0
    let master = look.master ?? 1
    if (this.mode !== 'live' && duration > 0) {
      master *= clamp(t / 1.5) * clamp((duration - t) / 2.5)
    }
    U.master = master
    U.exposure = 0.86 + 0.24 * smoothE + 0.14 * dropImpact
    U.shake = [Math.sin(ang * 13.1) * shakeAmt, Math.cos(ang * 11.7) * shakeAmt]
    // camera shot (director) + audience + grade
    U.shot = look.shot || 0
    U.shotOff = [look.shotX || 0, look.shotY || 0]
    const tone = TONES[this.world] || TONES.default
    U.toneAmt = tone.amt
    U.toneLo = mixCol(tone.lo, palette.c2, 0.3)
    U.toneHi = mixCol(tone.hi, palette.c0, 0.25)
    const subDrive = clamp(look.subDrive ?? 1, 0.2, 1.8)
    const midDrive = clamp(look.midDrive ?? 1, 0.2, 1.8)
    const highDrive = clamp(look.highDrive ?? 1, 0.2, 1.8)
    const modFor = {
      monolithAmt: (0.45 + 0.65 * subE) * subDrive,
      floorAmt: (0.45 + 0.65 * subE) * subDrive,
      liquidAmt: (0.4 + 0.7 * subE) * subDrive,
      eclipseAmt: (0.5 + 0.55 * subE) * subDrive,
      auroraAmt: (0.38 + 0.72 * midE) * midDrive,
      ribbonAmt: (0.38 + 0.72 * midE) * midDrive,
      causticAmt: (0.4 + 0.68 * midE) * midDrive,
      bokehAmt: (0.42 + 0.68 * midE) * midDrive,
      inkAmt: (0.4 + 0.7 * midE) * midDrive,
      prismAmt: (0.45 + 0.65 * midE) * midDrive,
      stringAmt: (0.4 + 0.75 * midE) * midDrive,
      haloAmt: (0.45 + 0.65 * (0.5 * midE + 0.5 * subE) + 0.4 * dropImpact) * midDrive,
      emberAmt: (0.35 + 0.8 * highE + 0.35 * dropImpact) * highDrive,
      streakAmt: (0.35 + 0.8 * highE + 0.35 * dropImpact) * highDrive,
      ledAmt: (0.45 + 0.65 * smoothE + 0.25 * dropImpact) * subDrive,
      tilesAmt: (0.5 + 0.55 * (0.5 * highE + 0.5 * subE)) * highDrive,
      heroAmt: (0.8 + 0.22 * smoothE),
      risoAmt: (0.75 + 0.3 * midE),
      chromeAmt: (0.65 + 0.45 * subE) * subDrive
    }
    for (const k of ['heroAmt', 'heroSize', 'heroTilt', 'ledAmt', 'ledCell', 'tilesAmt', 'tilesN', 'risoAmt', 'chromeAmt', 'prismAmt', 'liquidAmt', 'emberAmt', 'floorAmt', 'stringAmt', 'haloAmt', 'auroraAmt', 'ribbonAmt', 'causticAmt', 'eclipseAmt', 'inkAmt', 'streakAmt', 'bokehAmt', 'monolithAmt', 'halftone', 'scan']) {
      const base = look[k] || 0
      // reactive, but never so faint that a quiet passage turns into a blank wash (floor ~0.75)
      const mod = modFor[k] != null ? clamp(0.52 + 0.62 * modFor[k] * secScale, 0.7, 1.45) : 1
      U[k] = base * mod
    }
    U.ringAmt = accents.ring
    U.ringT = accents.ringT
    U.shutter = accents.shutter
    U.impact = accents.impact
    U.halftone = Math.max(U.halftone, accents.impact ? 0 : 0)
    // letterbox eases (slams open on drops)
    // frame-rate independent easing (same feel at 60, 120 or 144 Hz)
    this._lb = this._lb == null ? look.letterbox : this._lb + ((look.letterbox || 0) - this._lb) * ease(look.letterbox < this._lb ? 0.35 : 0.06)
    U.letterbox = this._lb
    const lyricOn = lm !== 'hidden'
    const busy = (look.heroAmt || 0) + (look.ledAmt || 0) + (look.tilesAmt || 0) + (look.washAmt || 0) + (look.chromeAmt || 0) + (look.risoAmt || 0)
    U.centerDim = lyricOn && lm !== 'flow' ? clamp(0.25 + busy * 0.4) : 0
    // composition: when lyrics share the frame with the album art, art glides right, text sets left
    const beside = lyricOn && lm !== 'flow' && (look.heroAmt || 0) > 0.3
    const tx = beside ? 0.73 : look.heroX ?? 0.5
    const ty = beside ? 0.5 : look.heroY ?? 0.52
    this._hp = this._hp || [tx, ty]
    this._hp[0] += (tx - this._hp[0]) * ease(0.1)
    this._hp[1] += (ty - this._hp[1]) * ease(0.1)
    U.heroPos = this._hp
    if (beside) U.heroSize = (look.heroSize || 0.42) * 0.82
    if (beside !== this._beside) {
      this._beside = beside
      this.lyrics.root.classList.toggle('beside-art', beside)
    }
    this.renderer.draw(U)
    this.motion.frame({
      t,
      dt: Math.min(0.05, (now - (this._mLast || now)) / 1000),
      m: look.motion || {},
      beatN: Math.max(0, beat.i),
      beat: beatPulse,
      kick,
      snareHit: feats.snare > 0.7 && (this._prevSnare || 0) <= 0.7,
      energy: feats.energy ?? feats.rms,
      pal: palette,
      info: { title: prog?.track?.title || '', artist: prog?.track?.artist || '', bpm: Math.round(prog?.analysis?.bpm || feats.bpm || 0), key: prog?.analysis?.key || '', world: WORLDS[this.world]?.label || '' },
      section: this.curSection || '',
      lyricOn,
      burst: accents.burst,
      blocks: accents.blocks,
      font: this.motionFont || "'Unbounded'"
    })
    this._mLast = now
    this._prevSnare = feats.snare

    // ------------------------------------------------ lyrics + hud
    this.lyrics.setMode(lm)
    this.lyrics.update(t, beatPulse, feats.vocal || 0)
    if (!this._hudAt || now - this._hudAt > 250) {
      this._hudAt = now
      if (duration > 0) {
        this.hud.cur.textContent = formatTime(t)
        this.hud.dur.textContent = formatTime(duration)
        this.hud.fill.style.transform = `scaleX(${clamp(t / duration).toFixed(4)})`
      }
      const playing = this.mode === 'live' ? prog?.playing !== false : prog?.stream ? prog.playing !== false : eng.active.playing
      if (playing !== this._hudPlaying) {
        this._hudPlaying = playing
        this.hud.play.innerHTML = icon(playing ? 'pause' : 'play')
      }
      const mixText = this.mixInfo?.label || ''
      if (mixText !== this._mixText) {
        this._mixText = mixText
        this.hud.mix.innerHTML = mixText ? `<span class="mix-dot"></span>${escapeHtml(mixText)}` : ''
        this.hud.mix.classList.toggle('on', !!mixText)
      }
    }
  }

  packBeams(b, slot, f, riser = 0, dropImpact = 0) {
    const arr = (this['_b' + slot] ||= new Float32Array(8))
    arr[0] = (b.amt || 0) * (0.65 + 0.45 * (f.energy ?? 0.5) + 0.35 * dropImpact)
    arr[1] = b.count || 6
    arr[2] = (b.spread || 1) * (1 - 0.35 * riser + 0.2 * dropImpact)
    arr[3] = b.sweep || 0.4
    arr[4] = (b.speed || 0.6) * (1 + 0.75 * riser + 0.35 * dropImpact)
    arr[5] = (b.width || 0.02) * (1 + 0.4 * (f.bass || 0) + 0.2 * dropImpact)
    arr[6] = b.rig || 0
    arr[7] = b.chase || 0
    return arr
  }
}
