// Single-stream DJ & Artist Concert mixer for Spotify tracks.
// Spotify permits one active stream per account, so two Spotify tracks cannot overlap on dual decks.
// Instead, StreamDJMixer plans phrase-aligned cue points on each song's lyric/energy section map, pre-builds
// the incoming song's designed show + AI brief ahead of time, ramps volume + show filter into the phrase boundary,
// starts the incoming track directly at its phrase-aligned `position_ms` inPoint, and reveals the new stage on beat.
import { cuePoints } from './planner.js'
import { prepareStreamProgram, learnStream } from '../core/streamPrep.js'
import { playInKineta, playerPosition, playerControls, playerInfo } from '../sources/spotifyPlayer.js'
import { playOnSpotify, currentlyPlaying, spotifyRemoteControls } from '../sources/spotify.js'
import { bus } from '../core/bus.js'
import { clamp, normTitle } from '../core/util.js'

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
  if (best != null) return best
  for (let i = 0; i < db.length; i++) if (db[i] >= t - 0.02) return db[i]
  return t
}

export class StreamDJMixer {
  constructor(engine, show, getSpLib) {
    this.engine = engine
    this.show = show
    this.getSpLib = getSpLib
    this.plan = null
    this.byId = new Map()
    this.artistGenres = new Map()
    this.progs = new Map()
    this.i = 0
    this.state = 'idle'
    this.current = null
    this.nextProg = null
    this.preparing = null
    this.pending = null
    this.timer = 0
    this.pollTimer = 0
    this.learnTimer = 0
    this.learn = null
    this.playMode = 'remote' // 'inapp' | 'remote'
    this.lastRemoteVolAt = 0
    this.lastRemoteVol = -1
    this.clockState = { pos: 0, perf: 0, playing: false, sid: null }
  }

  get running() {
    return this.state !== 'idle'
  }

  track(i) {
    const s = this.plan?.steps?.[i]
    return s ? this.byId.get(s.id) || null : null
  }

  _attachCues(prog, i) {
    if (!prog?.analysis) throw new Error('stream program missing analysis')
    const dur = prog.duration || 180
    if (this.plan?.archetype === 'concert' || this.plan?.vibe === 'concert') {
      // Concerts play the full song from the start and hand over cleanly in the final outro bars
      prog.cues = { inPoint: 0, outPoint: Math.max(30, dur - Math.min(10, dur * 0.07)) }
      return prog
    }
    const inMix = this.plan.steps[i - 1]?.mix || { type: 'fade', bars: 4 }
    const outMix = this.plan.steps[i]?.mix || { type: 'fade', bars: 8 }
    const tt = { ...prog.track, bpm: prog.analysis.bpm, duration: dur, sections: prog.analysis.sections }
    const inPoint = phraseDownbeat(prog.analysis, cuePoints(tt, inMix, this.plan?.archetype).inPoint, tt.bpm)
    const outPoint = phraseDownbeat(prog.analysis, cuePoints(tt, outMix, this.plan?.archetype, inPoint).outPoint, tt.bpm)
    prog.cues = { inPoint, outPoint }
    return prog
  }

  _bindClock(prog) {
    prog.playing = true
    prog.clock = () => {
      if (this.current !== prog) return prog.cues?.inPoint || 0
      if (this.playMode === 'inapp') {
        const p = playerPosition()
        if (p && p.track?.id === prog.track.sid) {
          prog.playing = !p.paused
          return p.posMs / 1000
        }
      }
      const c = this.clockState
      if (c.sid !== prog.track.sid) return prog.cues?.inPoint || 0
      prog.playing = c.playing
      return c.playing ? c.pos + (performance.now() - c.perf) / 1000 : c.pos
    }
    return prog
  }

  async prepare(i) {
    const t = this.track(i)
    if (!t) return null
    if (this.progs.has(t.id)) return this.progs.get(t.id)
    const avoid = [this.current?.director?.world, this.nextProg?.director?.world]
    const p = prepareStreamProgram(t, {
      avoidWorlds: avoid,
      preferredWorlds: this.plan?.worlds || null,
      stage: this.plan?.stage || null,
      artistGenres: this.artistGenres
    }).then((prog) => this._bindClock(this._attachCues(prog, i)))
    this.progs.set(t.id, p)
    p.catch(() => this.progs.delete(t.id))
    return p
  }

  async _setVolume(v, force = false) {
    const clamped = clamp(v, 0, 1)
    if (this.playMode === 'inapp' && playerInfo().deviceId) {
      await playerControls.setVolume(clamped * 0.9)
      return
    }
    const now = performance.now()
    const pct = Math.round(clamped * 100)
    if (!force && (now - this.lastRemoteVolAt < 650 || Math.abs(pct - this.lastRemoteVol) < 6)) return
    this.lastRemoteVolAt = now
    this.lastRemoteVol = pct
    spotifyRemoteControls.setVolume(pct).catch(() => {})
  }

  async _startTrackAudio(prog, inPointSec = 0) {
    const posMs = Math.max(0, Math.round(inPointSec * 1000))
    const sid = prog.track.sid
    this.clockState = { pos: inPointSec, perf: performance.now(), playing: true, sid }
    prog.playing = true
    const inApp = await playInKineta(prog.track.uri, posMs).catch(() => ({ ok: false }))
    if (inApp.ok) {
      this.playMode = 'inapp'
      await playerControls.setVolume(0.9)
      return { ok: true, mode: 'inapp' }
    }
    this.playMode = 'remote'
    const rem = await playOnSpotify(prog.track, { positionMs: posMs }).catch(() => ({ ok: false }))
    this.clockState = { pos: inPointSec, perf: performance.now(), playing: true, sid }
    return { ok: !!rem?.ok, mode: rem?.mode || 'remote' }
  }

  _startLearn(prog) {
    this._flushLearn().catch(() => {})
    if (!prog?.track?.sid) return
    this.learn = { sid: prog.track.sid, samples: [], bpms: [], firstKick: null, duration: prog.duration || 180 }
  }

  async _flushLearn() {
    const L = this.learn
    this.learn = null
    if (!L || L.samples.length < 24 || !L.duration) return
    const span = L.samples[L.samples.length - 1].t - L.samples[0].t
    if (span < Math.min(40, L.duration * 0.35)) return
    const bpms = L.bpms.slice().sort((a, b) => a - b)
    await learnStream(L.sid, L.samples, bpms[Math.floor(bpms.length / 2)] || null, L.firstKick).catch(() => {})
  }

  async start(plan, preloaded = null) {
    this.stop()
    this.plan = plan
    this.byId.clear()
    this.artistGenres.clear()
    const spLib = this.getSpLib?.() || {}
    for (const a of spLib.artists || []) {
      const k = normTitle(a?.name || '')
      if (k && a.genres?.length) this.artistGenres.set(k, a.genres)
    }
    for (const t of plan.streamTracks || []) this.byId.set(t.id, t)
    this.i = 0
    this.state = 'starting'
    await this.engine.resume()
    // Capture system audio for realtime beat/band reactivity when available; synthetic envelopes cover fallback
    if (!this.engine.isLive) {
      await this.engine.startLive().catch(() => {})
    }
    if (preloaded?.stream && preloaded.track?.id === plan.steps[0]?.id) {
      this._bindClock(this._attachCues(preloaded, 0))
      this.progs.set(preloaded.track.id, Promise.resolve(preloaded))
    }
    let prog = null
    while (this.i < plan.steps.length && !prog) {
      prog = await this.prepare(this.i).catch(() => null)
      if (!prog) this.i++
    }
    if (!prog) {
      this.state = 'idle'
      throw new Error('No playable Spotify tracks in this set')
    }
    this.current = prog
    this.show.setProgram(this.engine.activeIndex, prog)
    await this._startTrackAudio(prog, prog.cues.inPoint)
    await this._setVolume(1, true)
    this._startLearn(prog)
    this.state = 'playing'
    bus.emit('dj:track', { index: this.i, prog })
    this.prepare(this.i + 1).catch(() => {})

    this.pollTimer = setInterval(() => this._pollRemote(), 950)
    this.learnTimer = setInterval(() => {
      if (!this.running || !this.learn || !this.current?.playing) return
      const f = this.show.realtime?.out || {}
      const t = this.current.clock()
      if (f.rms >= 0.003) {
        this.learn.samples.push({ t, e: f.energy || f.rms || 0 })
        if (t > 16 && f.bpm) this.learn.bpms.push(f.bpm)
        if (this.learn.firstKick == null && f.kickOnset && t > 2) this.learn.firstKick = t
      }
    }, 250)
    this.timer = setInterval(() => this.tick(), 100)
  }

  async _pollRemote() {
    if (!this.running || this.playMode === 'inapp' || !this.current) return
    const c = await currentlyPlaying().catch(() => null)
    if (!c || c.id !== this.current.track.sid) return
    const pos = (c.progressMs || 0) / 1000
    const nowPerf = performance.now() - Math.max(0, Date.now() - (c.at || Date.now()))
    const cur = this.clockState
    const predicted = cur.playing ? cur.pos + (nowPerf - cur.perf) / 1000 : cur.pos
    if (cur.sid !== c.id || cur.playing !== c.isPlaying || Math.abs(predicted - pos) > 0.16) {
      this.clockState = { pos, perf: nowPerf, playing: c.isPlaying, sid: c.id }
    }
  }

  async handoff(sec = 1.8) {
    if (this.state === 'idle') return
    clearInterval(this.timer)
    this.timer = 0
    this.state = 'handoff'
    const steps = 6
    for (let s = 1; s <= steps; s++) {
      const k = s / steps
      this.show.djFx = { djFilter: k * 0.85, djRoll: 0 }
      await this._setVolume(1 - k * 0.88, s === steps)
      await new Promise((r) => setTimeout(r, (sec * 1000) / steps))
    }
    this.show.djFx = { djFilter: 0, djRoll: 0 }
    this.show.mixInfo = null
  }

  stop(pauseAudio = true) {
    clearInterval(this.timer)
    clearInterval(this.pollTimer)
    clearInterval(this.learnTimer)
    this.timer = 0
    this.pollTimer = 0
    this.learnTimer = 0
    this._flushLearn().catch(() => {})
    if (pauseAudio && this.state !== 'idle') {
      if (this.playMode === 'inapp') playerControls.pause()
      else spotifyRemoteControls.pause().catch(() => {})
    }
    this.engine.stopLive()
    this.state = 'idle'
    this.current = null
    this.nextProg = null
    this.pending = null
    this.preparing = null
    this.show.mixInfo = null
    this.show.djFx = { djFilter: 0, djRoll: 0 }
    this.progs.clear()
  }

  togglePlay() {
    if (!this.current) return
    const nextPlaying = !this.current.playing
    this.current.playing = nextPlaying
    const pos = this.clockState.playing ? this.clockState.pos + (performance.now() - this.clockState.perf) / 1000 : this.clockState.pos
    this.clockState = { pos, perf: performance.now(), playing: nextPlaying, sid: this.current.track.sid }
    if (this.playMode === 'inapp') playerControls.toggle()
    else if (nextPlaying) spotifyRemoteControls.resume()
    else spotifyRemoteControls.pause()
  }

  seek(sec) {
    if (!this.current) return
    const clamped = clamp(sec, 0, Math.max(0, (this.current.duration || 180) - 1))
    this.clockState = { pos: clamped, perf: performance.now(), playing: this.current.playing !== false, sid: this.current.track.sid }
    if (this.playMode === 'inapp') playerControls.seek(clamped * 1000)
    else spotifyRemoteControls.seek(clamped * 1000)
  }

  async tick() {
    if (this.state === 'idle' || this.state === 'handoff') return
    const cur = this.current
    if (!cur) return
    const t = cur.clock()
    const outT = cur.cues.outPoint
    const bpm = cur.analysis?.bpm || 120
    const leadSec = this.plan?.archetype === 'concert' ? 2.6 : clamp((60 / bpm) * 6, 2.2, 3.8)

    if (this.state === 'playing' && t > outT - 42 && !this.nextProg && !this.preparing && this.i + 1 < this.plan.steps.length) {
      this.preparing = this.prepare(this.i + 1)
        .then((p) => (this.nextProg = p))
        .catch(() => {
          this.plan.steps.splice(this.i + 1, 1)
        })
        .finally(() => (this.preparing = null))
    }

    if (this.state === 'playing' && this.nextProg && t >= outT - 20 && t < outT - leadSec && !this.show.mixInfo) {
      this.show.mixInfo = { visual: 0, label: `Up next · ${this.nextProg.track.title}`, teaser: true }
    }

    if (this.state === 'playing' && this.nextProg && t >= outT - leadSec) {
      this._beginHandover(this.nextProg, this.plan.steps[this.i]?.mix || { type: 'fade', bars: 4 }, leadSec)
    } else if (this.state === 'playing' && !this.nextProg && this.i + 1 >= this.plan.steps.length && t >= Math.max(outT, (cur.duration || 180) - 3)) {
      this.state = 'ending'
      this._setVolume(1, true).catch(() => {})
      bus.emit('dj:end')
    }

    if (this.state === 'mixing' && this.pending) {
      await this._updateHandover()
    }
  }

  _beginHandover(next, mix, leadSec) {
    const now = performance.now()
    const revealSec = 1.8
    this.show.setProgram(1 - this.engine.activeIndex, next)
    this.pending = {
      next,
      mix,
      startPerf: now,
      swapPerf: now + leadSec * 1000,
      endPerf: now + (leadSec + revealSec) * 1000,
      swapped: false,
      switching: false
    }
    this.state = 'mixing'
    const isConcert = this.plan?.archetype === 'concert'
    this.show.mixInfo = {
      visual: 0,
      label: isConcert ? `Next on stage · ${next.track.title}` : `Mixing into ${next.track.title}`
    }
    bus.emit('dj:mixing', { next, mix })
  }

  async _updateHandover() {
    const P = this.pending
    if (!P) return
    const now = performance.now()
    if (!P.swapped) {
      const p = clamp((now - P.startPerf) / Math.max(100, P.swapPerf - P.startPerf))
      const smooth = p * p * (3 - 2 * p)
      this.show.djFx = { djFilter: smooth * 0.82, djRoll: P.mix?.type === 'drop_swap' ? smooth * 0.3 : 0 }
      if (this.show.mixInfo) this.show.mixInfo.visual = smooth * 0.48
      await this._setVolume(1 - smooth * 0.84)
      if (now >= P.swapPerf && !P.switching) {
        P.switching = true
        await this._startTrackAudio(P.next, P.next.cues.inPoint)
        this.engine.swap()
        this.show.setProgram(this.engine.activeIndex, P.next)
        this.current = P.next
        this.i++
        this._startLearn(P.next)
        P.swapped = true
        P.swapDonePerf = performance.now()
        P.endPerf = P.swapDonePerf + 1700
        bus.emit('dj:track', { index: this.i, prog: P.next })
      }
      return
    }
    const r = clamp((now - P.swapDonePerf) / Math.max(100, P.endPerf - P.swapDonePerf))
    const smooth = r * r * (3 - 2 * r)
    this.show.djFx = { djFilter: (1 - smooth) * 0.82, djRoll: 0 }
    if (this.show.mixInfo) this.show.mixInfo.visual = (1 - smooth) * 0.48
    await this._setVolume(0.2 + smooth * 0.8, r >= 1)
    if (r >= 1) {
      this.show.djFx = { djFilter: 0, djRoll: 0 }
      this.show.mixInfo = null
      this.pending = null
      this.nextProg = null
      this.state = 'playing'
      this.prepare(this.i + 1).catch(() => {})
      const keep = new Set([this.track(this.i)?.id, this.track(this.i + 1)?.id].filter(Boolean))
      for (const [id] of this.progs) if (!keep.has(id)) this.progs.delete(id)
    }
  }

  async forceNext() {
    if (this.state !== 'playing') return
    const next = this.nextProg || (await this.prepare(this.i + 1).catch(() => null))
    if (!next) return
    this.nextProg = next
    this._beginHandover(next, { type: 'echo', bars: 2 }, 1.2)
  }
}
