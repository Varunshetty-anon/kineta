// Live mid-track DJ performer: schedules sample-accurate filter risers, beat mutes, loop rolls,
// dub echo throws, warm LP swells, and 2-deck mashup teases between tracks' inPoint and outPoint.
import { tempoRatio, clampRate } from './planner.js'
import { clamp, rng, hashString } from '../core/util.js'

function nextDownbeat(analysis, t) {
  const db = analysis?.downbeats || []
  for (let i = 0; i < db.length; i++) if (db[i] >= t - 0.02) return db[i]
  return t
}

function ctxTimeOf(deck, T) {
  return deck.anchorCtx + (T - deck.anchorOffset) / deck.rate
}

export class DJPerformer {
  constructor(engine) {
    this.engine = engine
    this.events = []
    this.activeRoll = null
    this.teasing = false
  }

  planForTrack(prog, archetype = 'mainstage', movesAllowed = ['filter_riser', 'dub_throw']) {
    this.clear()
    if (!prog?.analysis?.sections?.length) return
    const A = prog.analysis
    const { inPoint, outPoint } = prog.cues || { inPoint: 0, outPoint: prog.duration }
    const span = outPoint - inPoint
    if (span < 28) return

    const beatLen = 60 / (A.bpm || 120)
    const barLen = beatLen * 4
    const r = rng(hashString(`${prog.track?.id}:${archetype}:${Math.round(inPoint)}`))
    const secs = A.sections
    const allow = new Set(movesAllowed)
    const evs = []
    let lastAt = inPoint + 7

    // 1. Pre-drop / build moments -> filter riser, loop roll, or beat mute
    for (const sec of secs) {
      if ((sec.type !== 'drop' && sec.type !== 'chorus') || sec.start <= lastAt + 6 || sec.start >= outPoint - 8) continue
      const dropStart = nextDownbeat(A, sec.start)
      const candidates = ['filter_riser', 'loop_roll', 'beat_mute'].filter((m) => allow.has(m))
      if (!candidates.length) continue
      const move = r.pick(candidates)
      if (move === 'filter_riser' && dropStart - 2 * barLen > lastAt) {
        evs.push({ kind: 'filter_riser', t: dropStart - 2 * barLen, endT: dropStart, beatLen, barLen, triggered: false })
        lastAt = dropStart + 4
      } else if (move === 'loop_roll' && dropStart - barLen > lastAt) {
        evs.push({ kind: 'loop_roll', t: dropStart - barLen, endT: dropStart, beatLen, barLen, triggered: false })
        lastAt = dropStart + 4
      } else if (move === 'beat_mute' && dropStart - beatLen * 1.1 > lastAt) {
        evs.push({ kind: 'beat_mute', t: dropStart - beatLen, endT: dropStart, beatLen, barLen, triggered: false })
        lastAt = dropStart + 4
      }
    }

    // 2. Dub throw or LP swell mid-groove
    const midWindow = inPoint + span * 0.42
    if (midWindow > lastAt + 5 && midWindow < outPoint - 18) {
      if (allow.has('lp_swell')) {
        evs.push({ kind: 'lp_swell', t: midWindow, endT: midWindow + 3.5 * barLen, beatLen, barLen, triggered: false })
      } else if (allow.has('dub_throw')) {
        const hitT = nextDownbeat(A, midWindow)
        evs.push({ kind: 'dub_throw', t: hitT - beatLen * 1.5, endT: hitT + beatLen, beatLen, barLen, triggered: false })
      }
    }

    // 3. 2-deck live vocal/hook tease ~12 bars before outPoint
    const teaseStart = nextDownbeat(A, outPoint - 11 * barLen)
    if (allow.has('vocal_tease') && teaseStart > inPoint + 14 && outPoint - teaseStart >= 6 * barLen) {
      evs.push({ kind: 'vocal_tease', t: teaseStart, endT: teaseStart + 4 * barLen, beatLen, barLen, triggered: false })
    }

    evs.sort((a, b) => a.t - b.t)
    this.events = evs.slice(0, 4)
  }

  update(deck, otherDeck, prog, nextProg) {
    if (!deck.playing || !this.events.length || !deck.buffer) return
    const t = deck.rawTime
    const ctx = this.engine.ctx
    const nowCtx = ctx.currentTime

    for (const ev of this.events) {
      if (ev.triggered || t < ev.t - 0.9 || t > ev.t + 0.5) continue
      ev.triggered = true
      const when = Math.max(nowCtx + 0.03, ctxTimeOf(deck, ev.t))
      const endWhen = Math.max(when + 0.15, ctxTimeOf(deck, ev.endT))
      ev.startCtx = when
      ev.stopCtx = endWhen
      const dur = endWhen - when

      if (ev.kind === 'filter_riser') {
        ev.label = 'Filter sweep'
        deck.hp.Q.setValueAtTime(2.3, when)
        deck.hp.frequency.setValueAtTime(20, when)
        deck.hp.frequency.exponentialRampToValueAtTime(920, endWhen - 0.02)
        deck.hp.frequency.setValueAtTime(12, endWhen)
        deck.hp.Q.setValueAtTime(0.9, endWhen)
        deck.low.gain.setValueAtTime(2.4, endWhen)
        deck.low.gain.linearRampToValueAtTime(0, endWhen + ev.beatLen * 2)
        deck.delay.delayTime.setValueAtTime(ev.beatLen * 0.5, when)
        deck.echoSend.gain.setValueAtTime(0, when)
        deck.echoSend.gain.linearRampToValueAtTime(0.42, endWhen - 0.02)
        deck.echoSend.gain.setValueAtTime(0, endWhen)
      } else if (ev.kind === 'beat_mute') {
        ev.label = 'Drop cut'
        deck.gate.gain.setValueAtTime(1, when - 0.005)
        deck.gate.gain.linearRampToValueAtTime(0.01, when + 0.01)
        deck.gate.gain.setValueAtTime(0.01, endWhen - 0.008)
        deck.gate.gain.linearRampToValueAtTime(1, endWhen)
        deck.low.gain.setValueAtTime(2.6, endWhen)
        deck.low.gain.linearRampToValueAtTime(0, endWhen + ev.beatLen * 2)
      } else if (ev.kind === 'loop_roll') {
        ev.label = 'Loop roll'
        // classic accelerating roll that fills the whole bar into the drop: 1 + 1/2+1/2 + 1/4x4 + 1/8x8 = 4 beats
        this.activeRoll = deck.scheduleStutterRoll(
          ev.beatLen,
          Math.max(0, ev.t),
          [1, 0.5, 0.5, 0.25, 0.25, 0.25, 0.25, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125],
          when
        )
      } else if (ev.kind === 'dub_throw') {
        ev.label = 'Dub throw'
        deck.delay.delayTime.setValueAtTime(clamp(ev.beatLen * 0.75, 0.12, 0.8), when)
        deck.feedback.gain.setValueAtTime(0.5, when)
        deck.echoSend.gain.setValueAtTime(0, when)
        deck.echoSend.gain.linearRampToValueAtTime(0.76, when + 0.08)
        deck.echoSend.gain.setValueAtTime(0.76, when + Math.min(dur * 0.65, ev.beatLen))
        deck.echoSend.gain.linearRampToValueAtTime(0, endWhen)
      } else if (ev.kind === 'lp_swell') {
        ev.label = 'Filter swell'
        deck.lp.Q.setValueAtTime(1.6, when)
        deck.lp.frequency.setValueAtTime(18000, when)
        deck.lp.frequency.exponentialRampToValueAtTime(1350, when + dur * 0.5)
        deck.lp.frequency.exponentialRampToValueAtTime(22000, endWhen)
        deck.lp.Q.setValueAtTime(0.9, endWhen)
      } else if (ev.kind === 'vocal_tease' && nextProg?.buffer && !otherDeck.playing && nextProg.analysis) {
        const aBpm = (prog.analysis.bpm || 120) * deck.rate
        const bBpm = nextProg.analysis.bpm || 120
        const raw = 1 / tempoRatio(aBpm, bBpm)
        if (Math.abs(Math.log2(raw)) <= 0.065) {
          ev.label = `Teasing · ${nextProg.track.title}`
          this.teasing = true
          otherDeck.load({ track: nextProg.track, buffer: nextProg.buffer, analysis: nextProg.analysis })
          otherDeck.rate = clampRate(raw)
          otherDeck.resetFx(nowCtx)
          otherDeck.low.gain.setValueAtTime(-26, when)
          otherDeck.hp.frequency.setValueAtTime(380, when)
          otherDeck.lp.frequency.setValueAtTime(3600, when)
          otherDeck.fader.gain.setValueAtTime(0, when)
          otherDeck.fader.gain.linearRampToValueAtTime(0.52, when + 0.45)
          otherDeck.fader.gain.setValueAtTime(0.52, endWhen - 0.6)
          otherDeck.fader.gain.linearRampToValueAtTime(0, endWhen)
          otherDeck.echoSend.gain.setValueAtTime(0, endWhen - 0.8)
          otherDeck.echoSend.gain.linearRampToValueAtTime(0.6, endWhen - 0.25)
          otherDeck.echoSend.gain.linearRampToValueAtTime(0, endWhen + 0.4)
          const secsB = nextProg.analysis.sections || []
          const dropB = secsB.find((s) => s.type === 'drop' || s.type === 'chorus')
          const teaseIn = nextDownbeat(nextProg.analysis, dropB ? dropB.start : 16)
          otherDeck.play(teaseIn, when)
          setTimeout(() => {
            if (this.teasing && otherDeck.playing) {
              otherDeck.stop()
              otherDeck.resetFx()
              this.teasing = false
            }
          }, Math.max(200, (endWhen - nowCtx + 0.5) * 1000))
        }
      }
    }
  }

  sampleVisualFx(ctxNow) {
    let djFilter = 0
    let djRoll = 0
    let label = ''
    for (const ev of this.events) {
      if (!ev.startCtx || ctxNow < ev.startCtx || ctxNow > ev.stopCtx) continue
      const u = clamp((ctxNow - ev.startCtx) / Math.max(0.1, ev.stopCtx - ev.startCtx))
      if (ev.kind === 'filter_riser') {
        djFilter = Math.max(djFilter, u)
        label = ev.label || 'Filter sweep'
      } else if (ev.kind === 'loop_roll') {
        djRoll = Math.max(djRoll, 0.35 + 0.65 * Math.abs(Math.sin(u * Math.PI * 10)))
        label = ev.label || 'Loop roll'
      } else if (ev.kind === 'lp_swell') {
        djFilter = Math.max(djFilter, Math.sin(u * Math.PI) * 0.65)
        label = ev.label || ''
      } else if (ev.kind === 'beat_mute') {
        djRoll = Math.max(djRoll, 0.85)
        label = ev.label || 'Drop cut'
      } else if (ev.kind === 'vocal_tease' && this.teasing) {
        label = ev.label || ''
      }
    }
    return { djFilter, djRoll, label }
  }

  clear() {
    this.events = []
    this.teasing = false
    if (this.activeRoll) {
      this.activeRoll.stopAll()
      this.activeRoll = null
    }
  }
}
