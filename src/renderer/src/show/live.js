import { makeLook } from './scenes.js'
import { blendLooks } from './director.js'
import { rng, clamp } from '../core/util.js'

// Reactive director for system audio: tracks energy states with hysteresis,
// detects builds and drops causally and rotates looks on phrase-length timers.
export class LiveDirector {
  constructor(family = 'club') {
    this.family = family
    this.r = rng(Date.now() & 0xffff)
    this.state = 'verse'
    this.since = performance.now()
    this.look = makeLook(family, 'intro', this.r, { level: 0.4 })
    this.prevLook = this.look
    this.fadeStart = 0
    this.fade = 2
    this.hist = []
    this.accent = { flash: 0, slice: 0, duo: 0 }
  }

  setFamily(f) {
    if (f && f !== this.family) {
      this.family = f
      this.switchTo(this.state, 1.2)
    }
  }

  switchTo(state, fade, ctx = {}) {
    this.prevLook = this.currentLook ?? this.look
    this.state = state
    this.look = makeLook(this.family, state, this.r, { level: ctx.level ?? 0.7, isPeak: ctx.isPeak })
    this.fadeStart = performance.now()
    this.fade = fade
    this.since = performance.now()
  }

  sample(f) {
    const now = performance.now()
    this.hist.push({ t: now, e: f.energy, b: f.bass, h: f.high })
    while (this.hist.length && now - this.hist[0].t > 8000) this.hist.shift()
    const ago = (ms) => this.hist.find((x) => now - x.t <= ms) || this.hist[0]
    const e4 = ago(4000)
    const beatLen = 60 / (f.bpm || 120)
    const phraseMs = beatLen * 32 * 1000
    const held = now - this.since
    const rel = f.energy / Math.max(0.05, f.energyLong || 0.3)

    // drop: sudden energy+bass jump after a quieter stretch
    if (held > 1500 && e4 && f.energy > e4.e * 1.55 && f.bass > 0.6 && this.state !== 'drop') {
      this.switchTo('drop', 0, { level: 1, isPeak: rel > 1.3 })
      this.accent.flash = 1
      this.accent.slice = 0.35
    } else if (held > 3000 && this.state !== 'build' && e4 && f.high > e4.h * 1.25 && f.bass < 0.45 && rel > 0.8) {
      this.switchTo('build', 0.6, { level: 0.6 })
    } else if (held > 2500 && this.state === 'drop' && rel < 0.7) {
      this.switchTo('break', 1.5, { level: 0.4 })
    } else if (held > 2500 && this.state === 'build' && held > phraseMs * 0.75) {
      this.switchTo('verse', 0.8)
    } else if (held > phraseMs) {
      const st = rel > 1.15 ? 'chorus' : rel < 0.75 ? 'break' : 'verse'
      this.switchTo(st, this.family === 'soul' || this.family === 'ambient' ? 3 : 0.8, { level: clamp(rel - 0.3) })
    }
    const p = this.fade <= 0 ? 1 : clamp((now - this.fadeStart) / (this.fade * 1000))
    const from = this.prevLook.beamsA ? this.prevLook : { ...this.prevLook, beamsA: this.prevLook.beams, beamsB: { ...this.prevLook.beams, amt: 0 } }
    const look = p >= 1 ? { ...this.look, beamsA: this.look.beams, beamsB: { ...this.look.beams, amt: 0 } } : blendLooks(from, this.look, p)
    if (this.state === 'build') look.build = clamp(held / (phraseMs * 0.5))
    this.currentLook = look
    // accents decay
    const dec = Math.exp(-1 / 20)
    const out = { flash: this.accent.flash, slice: this.accent.slice, duo: this.accent.duo }
    this.accent.flash *= dec
    this.accent.slice *= dec * 0.9
    this.accent.duo *= dec
    if (look.duoRate && f.kickOnset && this.r() < look.duoRate * 0.12) this.accent.duo = 1
    const riser = this.state === 'build' ? look.build || 0 : 0
    const dropImpact = clamp(this.accent.flash * 0.85, 0, 1)
    return { look, state: this.state, accents: out, riser, dropImpact, secProgress: 0.5 }
  }
}
