// Automix: Spotify-informed vibe playlists & smooth end-to-end transitions for casual/playlist listening.
// Unlike DJ Mode (which cuts/performs tight club arcs), Automix plays full tracks end-to-end and
// crossfades smoothly across intros/outros using tempo, key, and taste affinity.
import { prepareProgram } from '../core/prepare.js'
import { tempoRatio, clampRate } from './planner.js'
import { familyFromTags } from '../analysis/style.js'
import { clamp } from '../core/util.js'

const famOf = (t) => t.style?.family || familyFromTags([...(t.genreTags || []), t.crate || '']) || 'pop'
const valOf = (t) => t.style?.valence ?? t.ai?.vibe?.valence ?? 0.5
const enOf = (t) => t.energy ?? t.style?.arousal ?? t.ai?.vibe?.arousal ?? 0.55
const darkOf = (t) => t.style?.darkness ?? t.ai?.vibe?.darkness ?? (1 - valOf(t)) * 0.7
const romOf = (t) => t.style?.romance ?? t.ai?.vibe?.romance ?? 0

// harmonic compatibility on the Camelot wheel (same key, +-1 step, relative major/minor are smooth)
function camelotDistScore(a, b) {
  if (!a || !b) return 0.5
  const na = parseInt(a, 10)
  const nb = parseInt(b, 10)
  const same = a.slice(-1) === b.slice(-1)
  const d = Math.min(Math.abs(na - nb), 12 - Math.abs(na - nb))
  if (d === 0) return same ? 1 : 0.85
  if (d === 1) return same ? 0.9 : 0.45
  if (d === 2) return same ? 0.5 : 0.25
  return 0.15
}

const SOFT = new Set(['soul', 'acoustic', 'ambient', 'orchestral'])
const vocalIn = (tl, a, b) => (tl?.lines || []).some((l) => l.end > a && l.start < b)

export function orderForAutomix(list) {
  if (list.length <= 2) return list.slice()
  const pool = list.slice()
  const ordered = [pool.shift()]
  while (pool.length) {
    const cur = ordered[ordered.length - 1]
    const curBpm = cur.bpm || cur.tagBpm || 120
    let bestIdx = 0
    let bestCost = Infinity
    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i]
      const cBpm = cand.bpm || cand.tagBpm || 120
      const dev = Math.abs(Math.log2(tempoRatio(curBpm, cBpm)))
      const key = 1 - camelotDistScore(cur.camelot, cand.camelot)
      const sameArtist = cur.artist && cand.artist && cur.artist === cand.artist ? 0.8 : 0
      const eDiff = Math.abs(enOf(cur) - enOf(cand))
      const readyBias = cand.state === 'ready' ? -0.15 : 0.2
      const cost = dev * 5 + key * 0.8 + eDiff * 1.2 + sameArtist + readyBias
      if (cost < bestCost) {
        bestCost = cost
        bestIdx = i
      }
    }
    ordered.push(pool.splice(bestIdx, 1)[0])
  }
  return ordered
}

export function buildAutomixPlaylists(tracks, taste) {
  const usable = (tracks || []).filter((t) => (t.duration || 120) >= 75 && t.state !== 'error')
  if (!usable.length) return []

  const hasSpotify = (taste?.spotify?.tracks?.length || 0) > 0
  const defs = [
    {
      id: 'spotify-dna',
      title: hasSpotify ? 'Spotify DNA' : 'Tuned For You',
      subtitle: hasSpotify
        ? 'Built from what you play on Spotify and here'
        : 'Ranked by your listening habits and time of day',
      score: (t) => (taste?.score(t) || 0) * 2 + (t.liked ? 0.45 : 0) + (t.state === 'ready' ? 0.25 : 0),
      filter: () => true
    },
    {
      id: 'night-drive',
      title: 'Night Drive',
      subtitle: 'Moody synths, nocturnal bass and late-hour grooves',
      filter: (t) => ['club', 'bass', 'soul', 'pop'].includes(famOf(t)) && (valOf(t) <= 0.58 || darkOf(t) >= 0.5),
      score: (t) => (1 - valOf(t)) * 0.55 + darkOf(t) * 0.4 + (taste?.score(t) || 0)
    },
    {
      id: 'high-voltage',
      title: 'High Voltage',
      subtitle: 'Peak-energy electronic, bass and anthemic drops',
      filter: (t) => ['club', 'bass', 'rock', 'pop'].includes(famOf(t)) && enOf(t) >= 0.55,
      score: (t) => enOf(t) + (taste?.score(t) || 0) * 0.8
    },
    {
      id: 'velvet-hours',
      title: 'Velvet Hours',
      subtitle: 'Warm R&B, soul and unhurried acoustic cuts',
      filter: (t) => ['soul', 'acoustic', 'ambient', 'pop'].includes(famOf(t)) && enOf(t) <= 0.58,
      score: (t) => (1 - enOf(t)) + romOf(t) * 0.45 + (taste?.score(t) || 0) * 0.8
    },
    {
      id: 'cypher-bounce',
      title: '808 & Bounce',
      subtitle: 'Hip-hop, trap and rhythm-forward grooves',
      filter: (t) => ['bass', 'world', 'pop'].includes(famOf(t)),
      score: (t) => (famOf(t) === 'bass' ? 0.9 : 0.4) + (taste?.score(t) || 0)
    },
    {
      id: 'golden-hour',
      title: 'Golden Hour',
      subtitle: 'Uplifting pop, indie dance and global rhythm',
      filter: (t) => ['pop', 'world', 'club', 'acoustic'].includes(famOf(t)) && valOf(t) >= 0.45,
      score: (t) => valOf(t) + (taste?.score(t) || 0)
    }
  ]

  const out = []
  for (const d of defs) {
    let picked = usable
      .filter(d.filter)
      .map((t) => ({ t, s: d.score(t) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 22)
      .map((x) => x.t)
    if (picked.length < 4 && d.id === 'spotify-dna') {
      picked = usable.slice(0, 20)
    }
    if (picked.length < 3) continue
    const ordered = orderForAutomix(picked)
    const bpms = ordered.map((t) => t.bpm).filter(Boolean)
    const minBpm = bpms.length ? Math.round(Math.min(...bpms)) : null
    const maxBpm = bpms.length ? Math.round(Math.max(...bpms)) : null
    out.push({
      id: d.id,
      title: d.title,
      subtitle: d.subtitle,
      tracks: ordered,
      mosaic: ordered.map((t) => t.coverSrc || t.coverUrl).filter(Boolean).slice(0, 4),
      bpmSpan: minBpm && maxBpm ? (minBpm === maxBpm ? `${minBpm} BPM` : `${minBpm}–${maxBpm} BPM`) : ''
    })
  }
  return out
}

function nextDownbeat(analysis, t) {
  const db = analysis?.downbeats || []
  for (let i = 0; i < db.length; i++) if (db[i] >= t - 0.02) return db[i]
  return t
}

function ctxTimeOf(deck, T) {
  return deck.anchorCtx + (T - deck.anchorOffset) / deck.rate
}

export class AutomixController {
  constructor({ engine, lib, app, show }) {
    this.engine = engine
    this.lib = lib
    this.app = app
    this.show = show
    this.enabled = false
    this.timer = 0
    this.preparingId = null
    this.nextProg = null
    this.mixing = null
    this.glide = null // slow return to the track's native tempo after a tempo-matched blend
  }

  setEnabled(on) {
    this.enabled = !!on
    if (!this.enabled) this.cancelTransition()
  }

  cancelTransition() {
    this.glide = null
    this.preparingId = null
    this.nextProg = null
    if (this.mixing) {
      this.mixing = null
      this.show.mixInfo = null
    }
  }

  start() {
    clearInterval(this.timer)
    this.timer = setInterval(() => this.tick(), 140)
  }

  stop() {
    clearInterval(this.timer)
    this.timer = 0
    this.cancelTransition()
  }

  _nextQueueEntry() {
    const app = this.app
    if (!app.queue.length || app.queue.length < 2) return null
    const idx = (app.qi + 1) % app.queue.length
    const id = app.queue[idx]
    const track = this.lib.get(id)
    if (!track || track.id === app.prog?.track?.id) return null
    return { idx, track }
  }

  // where to start mixing out: on an 8-bar phrase boundary near the end (outro start if there is one),
  // with a mix length that suits the music (long smooth blends for club, gentle 8-bar fades for soft songs)
  _outPointFor(prog, dur) {
    const A = prog?.analysis
    const bpm = A?.bpm || prog?.track?.bpm || 120
    const barLen = (60 / bpm) * 4
    const fam = prog?.style?.family || 'pop'
    const soft = SOFT.has(fam) || (A?.features?.arousal ?? 0.5) < 0.42
    const bars = soft ? 8 : fam === 'club' ? 8 : 4
    const mixSec = clamp(barLen * bars, 6, soft ? 16 : 18)
    const secs = A?.sections || []
    const db = A?.downbeats || []
    const latest = dur - mixSec - 1
    const outro = secs.find((s) => s.type === 'outro' && s.start <= latest && dur - s.start <= 40)
    let target = outro ? outro.start : latest
    if (db.length > 8) {
      // snap to the last phrase start (every 8 bars from the first downbeat) at or before the target
      let best = null
      for (let i = 0; i < db.length; i += 8) if (db[i] <= target && db[i] >= dur - 60) best = db[i]
      if (best != null) target = best
    }
    return { outPoint: Math.min(dur - 4, Math.max(0, target)), mixSec }
  }

  async tick() {
    const app = this.app
    if (!this.enabled || app.mode !== 'track' || !app.prog) return
    const deck = this.engine.active
    if (!deck.playing) return
    const dur = deck.duration
    if (!(dur > 24)) return

    if (this.mixing) {
      this._updateMix()
      return
    }
    if (this.glide) this._updateGlide(deck)

    const t = deck.rawTime
    const { outPoint, mixSec } = this._outPointFor(app.prog, dur)
    const nextEntry = this._nextQueueEntry()
    if (!nextEntry) return
    // queue changed (or a stale prep) -> drop it
    if (this.nextProg && this.nextProg.prog.track.id !== nextEntry.track.id) this.nextProg = null

    if (t >= outPoint - 28 && !this.nextProg && this.preparingId !== nextEntry.track.id && this.failedId !== nextEntry.track.id) {
      this.preparingId = nextEntry.track.id
      prepareProgram(this.lib, nextEntry.track)
        .then((p) => {
          if (this.preparingId === nextEntry.track.id && this.enabled && app.mode === 'track') {
            this.nextProg = { prog: p, qi: nextEntry.idx }
          }
        })
        .catch(() => {
          this.failedId = nextEntry.track.id // don't hammer a track that can't load; normal end-of-track advance takes over
        })
        .finally(() => {
          if (this.preparingId === nextEntry.track.id) this.preparingId = null
        })
    }

    if (this.nextProg && t >= outPoint - 18 && t < outPoint - 1.0 && !this.show.mixInfo) {
      this.show.mixInfo = { visual: 0, label: `Automix · ${this.nextProg.prog.track.title}`, teaser: true }
    }

    if (this.nextProg && t >= outPoint - 0.8) {
      this._schedule(this.nextProg.prog, this.nextProg.qi, outPoint, mixSec)
    }
  }

  _schedule(nextProg, nextQi, outPoint, mixSecIn) {
    let mixSec = mixSecIn
    const eng = this.engine
    const ctx = eng.ctx
    const out = eng.active
    const inc = eng.other
    const A = this.app.prog.analysis
    const B = nextProg.analysis

    // Buffer-backed paths align to exact downbeat; element paths crossfade smoothly immediately
    let when = ctx.currentTime + 0.08
    if (out.buffer && !out.element && A) {
      const targetCtx = ctxTimeOf(out, nextDownbeat(A, outPoint))
      if (targetCtx >= ctx.currentTime + 0.06 && targetCtx <= ctx.currentTime + 4) when = targetCtx
    }

    const secsB = B?.sections || []
    const barB = (60 / (B?.bpm || 120)) * 4
    // start the incoming on its first downbeat (skips leading silence); long intros start 4 bars before they end
    let inPoint = B?.downbeats?.[0] != null && B.downbeats[0] < 6 ? B.downbeats[0] : 0
    if (secsB[0]?.type === 'intro' && secsB[0].end > 18) {
      inPoint = Math.min(8, Math.max(inPoint, secsB[0].end - 4 * barB))
    }

    let rate = 1
    let beatMatched = false
    if (out.buffer && nextProg.buffer && A?.bpm && B?.bpm) {
      const raw = 1 / tempoRatio(A.bpm * out.rate, B.bpm)
      if (Math.abs(Math.log2(raw)) <= 0.055) {
        rate = clampRate(raw)
        beatMatched = true
      }
    }
    // two vocals on top of each other sound like a mistake: keep the overlap short when both are singing
    const outT = outPoint
    if (vocalIn(this.app.prog?.timeline, outT, outT + mixSec) && vocalIn(nextProg.timeline, inPoint, inPoint + mixSec)) mixSec = Math.min(mixSec, 6)
    // tempos too far apart to beat-match: a short filtered fade instead of a long blend that would flam
    if (!beatMatched) mixSec = Math.min(mixSec, 7)

    inc.load({ track: nextProg.track, buffer: nextProg.buffer, element: nextProg.element, analysis: B })
    inc.rate = rate
    inc.resetFx(ctx.currentTime)

    const swapAt = when + mixSec * 0.5
    const endAt = when + mixSec

    this.glide = null
    for (const p of [out.fader.gain, out.low.gain, out.hp.frequency]) p.cancelScheduledValues(when)
    inc.fader.gain.setValueAtTime(0, when)
    inc.fader.gain.linearRampToValueAtTime(1, when + mixSec * 0.72)
    // bass swap on the half-way downbeat, ~60 ms glide so it never clicks
    inc.low.gain.setValueAtTime(-20, when)
    inc.low.gain.setTargetAtTime(0, swapAt, 0.02)
    out.low.gain.setValueAtTime(0, when)
    out.low.gain.setTargetAtTime(-20, swapAt, 0.02)
    out.fader.gain.setValueAtTime(1, swapAt * 0.35 + when * 0.65)
    out.fader.gain.linearRampToValueAtTime(0, endAt)
    out.hp.frequency.setValueAtTime(12, swapAt)
    out.hp.frequency.exponentialRampToValueAtTime(240, endAt)

    inc.play(inPoint, when)
    this.mixing = { nextProg, nextQi, when, swapAt, endAt, swapped: false }
    this.nextProg = null
    this.preparingId = null
    this.show.mixInfo = { visual: 0, label: `Automix · ${nextProg.track.title}` }
  }

  _updateGlide(deck) {
    const G = this.glide
    const k = clamp((performance.now() - G.t0) / G.dur)
    const r = G.from + (1 - G.from) * k
    if (Math.abs(r - deck.rate) > 0.0006 || k >= 1) deck.setRate(k >= 1 ? 1 : r)
    if (k >= 1) this.glide = null
  }

  _updateMix() {
    const eng = this.engine
    const now = eng.audibleCtxTime()
    const M = this.mixing
    const v = clamp((now - M.when) / Math.max(0.1, M.endAt - M.when))
    const s = v * v * (3 - 2 * v)
    if (!M.swapped && now >= M.swapAt) {
      M.swapped = true
      eng.swap()
      this.app.prog = M.nextProg
      this.app.qi = M.nextQi
      this.lib.markPlayed(M.nextProg.track.id)
      this.app.taste.endListen('ended')
      this.app.taste.startListen(M.nextProg.track)
      this.show.setProgram(eng.activeIndex, M.nextProg)
      this.app.setNowPlaying(M.nextProg.track, M.nextProg)
    }
    if (this.show.mixInfo) this.show.mixInfo.visual = M.swapped ? 1 - s : s
    if (now >= M.endAt + 0.25) {
      const old = eng.other
      old.stop()
      old.resetFx()
      eng.active.resetFx(eng.ctx.currentTime)
      // never snap the pitch back: glide to native tempo over ~24 s (sub-0.1% steps are inaudible)
      if (Math.abs(eng.active.rate - 1) > 0.002) this.glide = { from: eng.active.rate, t0: performance.now(), dur: 24000 }
      this.show.mixInfo = null
      this.mixing = null
    }
  }
}
