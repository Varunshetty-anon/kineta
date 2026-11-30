import { cuePoints, tempoRatio, clampRate } from './planner.js'
import { DJPerformer } from './performer.js'
import { prepareProgram } from '../core/prepare.js'
import { bus } from '../core/bus.js'
import { clamp } from '../core/util.js'

const dB = (v) => v // biquad gain is already in dB

function nextDownbeat(analysis, t) {
  const db = analysis?.downbeats || []
  for (let i = 0; i < db.length; i++) if (db[i] >= t - 0.02) return db[i]
  return t
}

function phraseDownbeat(analysis, t, bpm = 120) {
  const db = analysis?.downbeats || []
  const barLen = (60 / (bpm || 120)) * 4
  let best = null
  let bestDist = Infinity
  for (let i = 0; i < db.length; i += 4) {
    const d = Math.abs(db[i] - t)
    if (d <= barLen * 1.5 && d < bestDist) {
      best = db[i]
      bestDist = d
    }
  }
  return best != null ? best : nextDownbeat(analysis, t)
}

// context time at which deck reaches track-time T (deck must be playing a buffer)
function ctxTimeOf(deck, T) {
  return deck.anchorCtx + (T - deck.anchorOffset) / deck.rate
}

export class DJMixer {
  constructor(engine, lib, show) {
    this.engine = engine
    this.lib = lib
    this.show = show
    this.performer = new DJPerformer(engine)
    this.plan = null
    this.i = 0
    this.progs = new Map()
    this.timer = 0
    this.state = 'idle'
    this.pending = null
    this.preparing = null
    this.history = []
    this.onDeckEnded = (deck) => {
      if (this.state === 'idle' || this.state === 'handoff' || deck !== this.engine.active) return
      if (this.state !== 'mixing') this.forceNext()
    }
    bus.on('deck:ended', this.onDeckEnded)
  }

  get running() {
    return this.state !== 'idle'
  }

  track(i) {
    const s = this.plan?.steps[i]
    return s ? this.lib.get(s.id) : null
  }

  _attachCues(prog, i) {
    if (!prog?.buffer || !prog?.analysis) throw new Error('not mixable')
    const inMix = this.plan.steps[i - 1]?.mix || { type: 'fade', bars: 4 }
    const outMix = this.plan.steps[i]?.mix || { type: 'fade', bars: 8 }
    const tt = { ...prog.track, bpm: prog.analysis.bpm, duration: prog.duration, sections: prog.analysis.sections }
    const inPoint = phraseDownbeat(prog.analysis, cuePoints(tt, inMix, this.plan?.archetype).inPoint, tt.bpm)
    const outPoint = phraseDownbeat(prog.analysis, cuePoints(tt, outMix, this.plan?.archetype, inPoint).outPoint, tt.bpm)
    prog.cues = { inPoint, outPoint }
    return prog
  }

  async prepare(i) {
    const t = this.track(i)
    if (!t) return null
    if (this.progs.has(t.id)) return this.progs.get(t.id)
    const avoid = [this.current?.director?.world, this.nextProg?.director?.world]
    const p = prepareProgram(this.lib, t, { avoidWorlds: avoid, preferredWorlds: this.plan?.worlds || null, stage: this.plan?.stage || null }).then((prog) => this._attachCues(prog, i))
    this.progs.set(t.id, p)
    p.catch(() => this.progs.delete(t.id))
    return p
  }

  async start(plan, preloaded = null) {
    this.stop()
    this.plan = plan
    this.i = 0
    this.state = 'starting'
    await this.engine.resume()
    if (preloaded?.buffer && preloaded?.analysis && preloaded.track?.id === plan.steps[0]?.id) {
      this._attachCues(preloaded, 0)
      this.progs.set(preloaded.track.id, Promise.resolve(preloaded))
    }
    let prog = null
    while (this.i < plan.steps.length && !prog) {
      prog = await this.prepare(this.i).catch(() => null)
      if (!prog) this.i++
    }
    if (!prog) {
      this.state = 'idle'
      throw new Error('No playable tracks in this set')
    }
    const deck = this.engine.active
    deck.load({ track: prog.track, buffer: prog.buffer, analysis: prog.analysis })
    this.show.setProgram(this.engine.activeIndex, prog)
    const when = this.engine.ctx.currentTime + 0.08
    deck.fader.gain.setValueAtTime(0, when)
    deck.fader.gain.linearRampToValueAtTime(1, when + 2)
    deck.play(prog.cues.inPoint, when)
    this.current = prog
    this.state = 'playing'
    this.lib.markPlayed(prog.track.id)
    this.performer.planForTrack(prog, plan.archetype, plan.moves)
    bus.emit('dj:track', { index: this.i, prog })
    this.prepare(this.i + 1).catch(() => {})
    this.timer = setInterval(() => this.tick(), 80)
  }

  // genre switch mid-set: throw the current track out on a beat-timed echo with a high-pass
  // sweep (what a DJ does when changing direction) instead of a dead stop; resolves when quiet.
  async handoff(sec = 2.6) {
    const playing = this.engine.decks.filter((d) => d.playing)
    if (this.state === 'idle' || !playing.length) return
    clearInterval(this.timer)
    this.timer = 0
    this.performer.clear()
    this.state = 'handoff'
    const now = this.engine.ctx.currentTime
    const bpm = this.current?.analysis?.bpm || 120
    for (const d of playing) {
      for (const p of [d.hp.frequency, d.echoSend.gain, d.fader.gain, d.delay.delayTime, d.feedback.gain]) p.cancelScheduledValues(now)
      d.delay.delayTime.setValueAtTime((60 / bpm) * 0.75, now)
      d.feedback.gain.setValueAtTime(0.55, now)
      d.hp.frequency.setValueAtTime(Math.max(12, d.hp.frequency.value), now)
      d.hp.frequency.exponentialRampToValueAtTime(1100, now + sec)
      d.echoSend.gain.setValueAtTime(d.echoSend.gain.value, now)
      d.echoSend.gain.linearRampToValueAtTime(0.8, now + sec * 0.45)
      d.fader.gain.setValueAtTime(d.fader.gain.value, now)
      d.fader.gain.linearRampToValueAtTime(0, now + sec)
    }
    this.show.mixInfo = null
    await new Promise((r) => setTimeout(r, sec * 1000))
    for (const d of playing) d.feedback.gain.setValueAtTime(0.45, this.engine.ctx.currentTime + 3)
  }

  stop() {
    clearInterval(this.timer)
    this.timer = 0
    this.performer.clear()
    for (const d of this.engine.decks) {
      d.stop()
      d.resetFx()
    }
    this.state = 'idle'
    this.pending = null
    this.show.mixInfo = null
    this.progs.clear()
  }

  async tick() {
    if (this.state === 'idle') return
    const eng = this.engine
    const cur = this.current
    const deck = eng.active
    if (!cur || !deck.playing) return
    const t = deck.rawTime
    const outT = cur.cues.outPoint
    // keep the next track ready well ahead of the mix
    if (this.state === 'playing' && t > outT - 60 && !this.nextProg && !this.preparing) {
      this.preparing = this.prepare(this.i + 1)
        .then((p) => (this.nextProg = p))
        .catch(async () => {
          // skip unplayable tracks
          this.plan.steps.splice(this.i + 1, 1)
          this.preparing = null
        })
        .finally(() => (this.preparing = null))
    }
    // tease the next record in the HUD a few bars before the mix
    if (this.state === 'playing' && this.nextProg && t >= outT - 24 && t < outT - 1.2 && !this.show.mixInfo) {
      this.show.mixInfo = { visual: 0, label: `Up next · ${this.nextProg.track.title}`, teaser: true }
    }
    if (this.state === 'playing' && this.nextProg && t >= outT - 1.2) {
      this.schedule(this.nextProg, cur.cues.outPoint, this.plan.steps[this.i].mix)
    } else if (this.state === 'playing' && !this.nextProg && t > deck.duration - 6 && this.i + 1 >= this.plan.steps.length) {
      // set finished
      this.state = 'ending'
      bus.emit('dj:end')
    }
    if (this.state === 'playing') {
      this.performer.update(deck, eng.other, cur, this.nextProg)
      const pfx = this.performer.sampleVisualFx(eng.ctx.currentTime)
      this.show.djFx = pfx
      // a live move (roll, sweep, tease) is the headline; "Up next" comes back when it ends
      if (pfx.label && (!this.show.mixInfo || (this.show.mixInfo.teaser && this.show.mixInfo.label !== pfx.label))) {
        this.show.mixInfo = { visual: 0, label: pfx.label, teaser: true }
      } else if (!pfx.label && this.show.mixInfo?.teaser && !this.show.mixInfo.label.startsWith('Up next')) {
        this.show.mixInfo = null
      }
    }
    if (this.state === 'mixing' && this.pending) this.updateMix()
  }

  schedule(next, mixStartT, mix) {
    this.performer.clear()
    const eng = this.engine
    const ctx = eng.ctx
    const out = eng.active
    const inc = eng.other
    const A = this.current.analysis
    const B = next.analysis
    const aBpm = A.bpm * out.rate
    let rate = 1
    if (mix.stretch) {
      // tempoRatio = (B folded to half/double time) / A  ->  play B at 1/ratio
      const raw = 1 / tempoRatio(aBpm, B.bpm)
      rate = Math.abs(Math.log2(raw)) <= 0.085 ? clampRate(raw) : 1
    }
    let when = ctxTimeOf(out, nextDownbeat(A, mixStartT))
    if (when < ctx.currentTime + 0.06) when = ctxTimeOf(out, nextDownbeat(A, out.rawTime + 0.15))
    const barOut = (60 / aBpm) * 4
    const beatOut = 60 / aBpm
    inc.load({ track: next.track, buffer: next.buffer, analysis: next.analysis })
    inc.rate = rate
    inc.resetFx(ctx.currentTime)
    const L = mix.type === 'fade' ? Math.min(14, mix.bars * barOut) : mix.bars * barOut
    let swapAt = when
    let endAt = when + L
    const fo = out.fader.gain
    const fi = inc.fader.gain

    if (mix.type === 'blend') {
      const half = Math.max(1, Math.round(mix.bars / 2)) * barOut
      swapAt = when + half
      fi.setValueAtTime(0, when)
      fi.linearRampToValueAtTime(1, when + half * 0.85)
      inc.low.gain.setValueAtTime(dB(-26), when)
      inc.low.gain.setValueAtTime(0, swapAt)
      inc.high.gain.setValueAtTime(-6, when)
      inc.high.gain.linearRampToValueAtTime(0, swapAt)
      out.low.gain.setValueAtTime(0, when)
      out.low.gain.setValueAtTime(dB(-26), swapAt)
      fo.setValueAtTime(1, swapAt)
      fo.linearRampToValueAtTime(0, endAt)
      out.hp.frequency.setValueAtTime(12, swapAt + (endAt - swapAt) * 0.4)
      out.hp.frequency.exponentialRampToValueAtTime(320, endAt)
      inc.play(next.cues.inPoint, when)
    } else if (mix.type === 'drop_swap') {
      const half = Math.max(1, Math.round((mix.bars || 4) / 2)) * barOut
      swapAt = when + half
      fi.setValueAtTime(0, when)
      fi.linearRampToValueAtTime(1, swapAt)
      inc.hp.frequency.setValueAtTime(420, when)
      inc.hp.frequency.exponentialRampToValueAtTime(12, swapAt)
      inc.low.gain.setValueAtTime(-26, when)
      inc.low.gain.setValueAtTime(0, swapAt)
      out.hp.frequency.setValueAtTime(12, when)
      out.hp.frequency.exponentialRampToValueAtTime(950, swapAt)
      fo.setValueAtTime(1, swapAt - 0.04)
      fo.linearRampToValueAtTime(0, swapAt + 0.06)
      endAt = swapAt + beatOut * 2
      inc.play(next.cues.inPoint, when)
    } else if (mix.type === 'spinback') {
      fi.setValueAtTime(1, when + 0.42)
      out.vinylBrake(when, 0.42)
      swapAt = when + 0.42
      endAt = when + beatOut * 4
      inc.play(next.cues.inPoint, swapAt)
    } else if (mix.type === 'cut') {
      fi.setValueAtTime(1, when)
      out.delay.delayTime.setValueAtTime(beatOut * 0.75, when - 0.01)
      out.feedback.gain.setValueAtTime(0.52, when - 0.01)
      out.echoSend.gain.setValueAtTime(0, when - 0.01)
      out.echoSend.gain.linearRampToValueAtTime(0.9, when)
      out.echoSend.gain.setValueAtTime(0.9, when + beatOut * 1.5)
      out.echoSend.gain.linearRampToValueAtTime(0, when + beatOut * 2)
      fo.setValueAtTime(1, when - 0.005)
      fo.linearRampToValueAtTime(0, when + 0.025)
      endAt = when + beatOut * 6
      inc.play(next.cues.inPoint, when)
    } else if (mix.type === 'echo') {
      const startIn = when + 2 * barOut
      swapAt = startIn
      out.delay.delayTime.setValueAtTime(beatOut, when)
      out.feedback.gain.setValueAtTime(0.6, when)
      out.echoSend.gain.setValueAtTime(0, when)
      out.echoSend.gain.linearRampToValueAtTime(0.85, when + barOut)
      out.echoSend.gain.linearRampToValueAtTime(0, startIn + barOut)
      out.hp.frequency.setValueAtTime(12, when)
      out.hp.frequency.exponentialRampToValueAtTime(1100, startIn)
      fo.setValueAtTime(1, when)
      fo.linearRampToValueAtTime(0, startIn)
      fi.setValueAtTime(1, startIn)
      inc.low.gain.setValueAtTime(-14, startIn)
      inc.low.gain.linearRampToValueAtTime(0, startIn + barOut)
      endAt = startIn + barOut * 2
      inc.play(next.cues.inPoint, startIn)
    } else {
      // long filtered fade (soul / acoustic / ambient)
      swapAt = when + L * 0.5
      fi.setValueAtTime(0.0001, when)
      fi.exponentialRampToValueAtTime(1, when + L * 0.7)
      out.lp.frequency.setValueAtTime(22000, when)
      out.lp.frequency.exponentialRampToValueAtTime(700, endAt)
      fo.setValueAtTime(1, when + L * 0.3)
      fo.linearRampToValueAtTime(0, endAt)
      inc.play(next.cues.inPoint, when)
    }
    this.pending = { next, mix, when, swapAt, endAt, swapped: false, rate }
    this.state = 'mixing'
    const tag = { drop_swap: 'Drop swap', spinback: 'Spinback' }[mix.type]
    this.show.mixInfo = { visual: 0, label: `${tag ? tag + ' · ' : 'Mixing into '}${next.track.title}` }
    bus.emit('dj:mixing', { next, mix })
  }

  updateMix() {
    const eng = this.engine
    const now = eng.audibleCtxTime()
    const P = this.pending
    let v
    if (P.mix.type === 'cut' || P.mix.type === 'spinback') v = now >= P.when ? 1 : 0
    else if (P.mix.type === 'echo') v = clamp((now - P.when) / Math.max(0.1, P.swapAt - P.when))
    else v = clamp((now - P.when) / Math.max(0.1, P.endAt - P.when))
    v = v * v * (3 - 2 * v)
    if (!P.swapped && now >= P.swapAt) {
      P.swapped = true
      eng.swap()
      this.show.setProgram(eng.activeIndex, P.next)
      this.current = P.next
      this.i++
      this.lib.markPlayed(P.next.track.id)
      this.performer.planForTrack(P.next, this.plan?.archetype, this.plan?.moves)
      bus.emit('dj:track', { index: this.i, prog: P.next })
    }
    // before the swap the show blends toward the incoming deck; after, back from the outgoing
    if (this.show.mixInfo) this.show.mixInfo.visual = P.swapped ? 1 - v : v
    if (now >= P.endAt + 0.2) {
      const old = eng.other
      old.stop()
      old.resetFx()
      eng.active.resetFx(eng.ctx.currentTime)
      this.show.mixInfo = null
      this.pending = null
      this.nextProg = null
      this.state = 'playing'
      this.glideTempo()
      this.prepare(this.i + 1).catch(() => {})
      // free memory of older programs
      for (const [id] of this.progs) {
        const keep = [this.track(this.i)?.id, this.track(this.i + 1)?.id]
        if (!keep.includes(id)) this.progs.delete(id)
      }
    }
  }

  glideTempo() {
    const deck = this.engine.active
    if (Math.abs(deck.rate - 1) < 0.002) return
    const A = this.current.analysis
    const start = deck.rate
    let k = 0
    const steps = 16
    const step = () => {
      if (this.state !== 'playing' || deck !== this.engine.active) return
      k++
      const t = deck.rawTime
      const nb = nextDownbeat(A, t + 0.05)
      const at = ctxTimeOf(deck, nb)
      deck.setRate(start + (1 - start) * (k / steps), at)
      if (k < steps) setTimeout(step, Math.max(200, (at - this.engine.ctx.currentTime) * 1000 + 300))
    }
    step()
  }

  async forceNext(preferredType = null) {
    if (this.state !== 'playing') return
    const next = this.nextProg || (await this.prepare(this.i + 1).catch(() => null))
    if (!next) return
    this.nextProg = next
    const deck = this.engine.active
    const A = this.current.analysis
    const t = deck.playing ? deck.rawTime : deck.duration
    const mix = { type: preferredType || (deck.playing ? 'echo' : 'cut'), bars: preferredType === 'drop_swap' ? 4 : 2, stretch: preferredType === 'drop_swap' }
    if (!deck.playing) {
      deck.play(Math.max(0, deck.duration - 1))
    }
    this.schedule(next, nextDownbeat(A, t + 0.4), mix)
  }
}
