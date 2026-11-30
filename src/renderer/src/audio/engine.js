import { bus } from '../core/bus.js'
import { clamp } from '../core/util.js'

// One AudioContext for the app lifetime. Two decks (A/B) for seamless DJ mixing.
// Deck clock is sample-accurate (AudioBufferSourceNode) and corrected for output latency,
// so lyrics + visuals line up with what actually leaves the speakers.

class Deck {
  constructor(engine, name) {
    this.engine = engine
    this.name = name
    const ctx = engine.ctx
    this.trim = ctx.createGain()
    this.low = ctx.createBiquadFilter()
    this.low.type = 'lowshelf'
    this.low.frequency.value = 180
    this.mid = ctx.createBiquadFilter()
    this.mid.type = 'peaking'
    this.mid.frequency.value = 1100
    this.mid.Q.value = 0.7
    this.high = ctx.createBiquadFilter()
    this.high.type = 'highshelf'
    this.high.frequency.value = 3800
    this.hp = ctx.createBiquadFilter()
    this.hp.type = 'highpass'
    this.hp.frequency.value = 12
    this.hp.Q.value = 0.9
    this.lp = ctx.createBiquadFilter()
    this.lp.type = 'lowpass'
    this.lp.frequency.value = 22000
    this.lp.Q.value = 0.9
    this.gate = ctx.createGain()
    this.gate.gain.value = 1
    this.fader = ctx.createGain()
    this.fader.gain.value = 1
    this.echoSend = ctx.createGain()
    this.echoSend.gain.value = 0
    this.delay = ctx.createDelay(4)
    this.delay.delayTime.value = 0.375
    this.feedback = ctx.createGain()
    this.feedback.gain.value = 0.45
    this.echoTone = ctx.createBiquadFilter()
    this.echoTone.type = 'bandpass'
    this.echoTone.frequency.value = 1400
    this.echoTone.Q.value = 0.5

    this.trim.connect(this.low)
    this.low.connect(this.mid)
    this.mid.connect(this.high)
    this.high.connect(this.hp)
    this.hp.connect(this.lp)
    this.lp.connect(this.gate)
    this.gate.connect(this.fader)
    this.fader.connect(engine.bus)
    this.lp.connect(this.echoSend)
    this.echoSend.connect(this.delay)
    this.delay.connect(this.echoTone)
    this.echoTone.connect(this.feedback)
    this.feedback.connect(this.delay)
    this.echoTone.connect(engine.bus)

    this.buffer = null
    this.element = null
    this.elementSource = null
    this.source = null
    this.track = null
    this.analysis = null
    this.playing = false
    this.rate = 1
    this.anchorOffset = 0
    this.anchorCtx = 0
    this.offset = 0
    this._manualStop = false
    this._elemAnchor = { t: 0, perf: 0 }
  }

  get duration() {
    if (this.buffer) return this.buffer.duration
    if (this.element) return this.element.duration || this.track?.duration || 0
    return 0
  }

  load({ track, buffer, element, analysis }) {
    this.stop()
    this.unloadElement()
    this.track = track
    this.analysis = analysis || null
    this.buffer = buffer || null
    if (element) {
      this.element = element
      element.preservesPitch = true
      this.elementSource = this.engine.ctx.createMediaElementSource(element)
      this.elementSource.connect(this.trim)
      element.onended = () => {
        if (this.playing) {
          this.playing = false
          bus.emit('deck:ended', this)
        }
      }
    }
    this.offset = 0
    this.rate = 1
    this.resetFx()
  }

  unloadElement() {
    if (this.element) {
      this.element.pause()
      this.element.onended = null
      try {
        this.elementSource?.disconnect()
      } catch {
        /* noop */
      }
      this.element.removeAttribute('src')
      this.element.load()
    }
    this.element = null
    this.elementSource = null
  }

  unload() {
    this.stop()
    this.unloadElement()
    this.buffer = null
    this.track = null
    this.analysis = null
  }

  resetFx(at) {
    const t = at ?? this.engine.ctx.currentTime
    for (const p of [this.low.gain, this.mid.gain, this.high.gain]) {
      p.cancelScheduledValues(t)
      p.setValueAtTime(0, t)
    }
    this.hp.frequency.cancelScheduledValues(t)
    this.hp.frequency.setValueAtTime(12, t)
    this.hp.Q.cancelScheduledValues(t)
    this.hp.Q.setValueAtTime(0.9, t)
    this.lp.frequency.cancelScheduledValues(t)
    this.lp.frequency.setValueAtTime(22000, t)
    this.lp.Q.cancelScheduledValues(t)
    this.lp.Q.setValueAtTime(0.9, t)
    this.gate.gain.cancelScheduledValues(t)
    this.gate.gain.setValueAtTime(1, t)
    this.echoSend.gain.cancelScheduledValues(t)
    this.echoSend.gain.setValueAtTime(0, t)
    this.fader.gain.cancelScheduledValues(t)
    this.fader.gain.setValueAtTime(1, t)
  }

  vinylBrake(when, dur = 0.52) {
    if (!this.source || !this.playing) return
    const ctx = this.engine.ctx
    const w = Math.max(ctx.currentTime + 0.01, when)
    const d = Math.max(0.12, dur)
    try {
      this.source.playbackRate.cancelScheduledValues(w)
      this.source.playbackRate.setValueAtTime(Math.max(0.45, this.rate), w)
      this.source.playbackRate.exponentialRampToValueAtTime(0.08, w + d)
      this.fader.gain.setValueAtTime(1, w)
      this.fader.gain.linearRampToValueAtTime(0, w + d)
    } catch {
      /* noop */
    }
  }

  scheduleStutterRoll(beatLen, startTrackT, subdivs = [0.5, 0.5, 0.25, 0.25, 0.25, 0.25], whenCtx = null) {
    if (!this.buffer || !this.playing || !(beatLen > 0.1)) return null
    const ctx = this.engine.ctx
    const rate = Math.max(0.5, this.rate)
    const w0 = Math.max(ctx.currentTime + 0.02, whenCtx ?? ctx.currentTime + 0.02)
    const totalSec = subdivs.reduce((s, d) => s + (d * beatLen) / rate, 0)
    const offset = clamp(startTrackT, 0, Math.max(0, this.buffer.duration - 0.25))

    this.gate.gain.setValueAtTime(1, Math.max(ctx.currentTime, w0 - 0.005))
    this.gate.gain.linearRampToValueAtTime(0.005, w0)
    this.gate.gain.setValueAtTime(0.005, w0 + Math.max(0.02, totalSec - 0.006))
    this.gate.gain.linearRampToValueAtTime(1, w0 + totalSec)

    const slices = []
    let cursor = w0
    for (const d of subdivs) {
      const segTrackDur = Math.max(0.035, d * beatLen)
      const segCtxDur = segTrackDur / rate
      const src = ctx.createBufferSource()
      src.buffer = this.buffer
      src.playbackRate.value = rate
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.001, cursor)
      g.gain.linearRampToValueAtTime(1, cursor + 0.004)
      g.gain.setValueAtTime(1, cursor + Math.max(0.006, segCtxDur - 0.006))
      g.gain.linearRampToValueAtTime(0.001, cursor + segCtxDur)
      src.connect(g)
      g.connect(this.fader) // after the gate: the main source is ducked, the roll stays audible
      src.start(cursor, offset, segTrackDur + 0.01)
      src.stop(cursor + segCtxDur + 0.01)
      slices.push(src)
      cursor += segCtxDur
    }
    return {
      startCtx: w0,
      endCtx: cursor,
      stopAll: () => {
        for (const s of slices) {
          try {
            s.stop()
            s.disconnect()
          } catch {
            /* noop */
          }
        }
        try {
          const now = ctx.currentTime
          this.gate.gain.cancelScheduledValues(now)
          this.gate.gain.setValueAtTime(1, now)
        } catch {
          /* noop */
        }
      }
    }
  }

  // Start playback at context time `when` from track position `offset`
  play(offset = this.offset, when = this.engine.ctx.currentTime + 0.02) {
    const ctx = this.engine.ctx
    if (this.element) {
      this.element.currentTime = offset
      this.element.playbackRate = this.rate
      const delayMs = Math.max(0, (when - ctx.currentTime) * 1000)
      setTimeout(() => this.element?.play().catch((e) => console.warn(e)), delayMs)
      this.playing = true
      this._elemAnchor = { t: offset, perf: performance.now() + delayMs }
      return
    }
    if (!this.buffer) return
    this.stopSource()
    const src = ctx.createBufferSource()
    src.buffer = this.buffer
    src.playbackRate.value = this.rate
    src.connect(this.trim)
    src.onended = () => {
      if (this.source !== src) return
      if (!this._manualStop && this.playing) {
        this.playing = false
        this.offset = this.duration
        bus.emit('deck:ended', this)
      }
    }
    const off = clamp(offset, 0, Math.max(0, this.buffer.duration - 0.01))
    src.start(when, off)
    this.source = src
    this.anchorOffset = off
    this.anchorCtx = when
    this.playing = true
    this._manualStop = false
  }

  stopSource() {
    if (this.source) {
      this._manualStop = true
      try {
        this.source.onended = null
        this.source.stop()
      } catch {
        /* already stopped */
      }
      try {
        this.source.disconnect()
      } catch {
        /* noop */
      }
      this.source = null
    }
  }

  pause() {
    if (!this.playing) return
    this.offset = this.rawTime
    if (this.element) this.element.pause()
    this.stopSource()
    this.playing = false
  }

  stop() {
    this.pause()
    this.offset = 0
  }

  seek(t) {
    const was = this.playing
    this.pause()
    this.offset = clamp(t, 0, Math.max(0, this.duration - 0.05))
    if (was) this.play(this.offset)
  }

  setRate(r, at) {
    const ctx = this.engine.ctx
    const when = at ?? ctx.currentTime
    r = clamp(r, 0.5, 2)
    if (this.element) {
      this._elemAnchor = { t: this.element.currentTime, perf: performance.now() }
      this.element.playbackRate = r
      this.rate = r
      return
    }
    if (this.playing && this.source) {
      this.anchorOffset = this.timeAt(when)
      this.anchorCtx = when
      this.source.playbackRate.setValueAtTime(r, when)
    }
    this.rate = r
  }

  timeAt(ctxTime) {
    if (!this.playing) return this.offset
    if (this.element) {
      return this.element.currentTime
    }
    if (ctxTime < this.anchorCtx) return this.anchorOffset
    return this.anchorOffset + (ctxTime - this.anchorCtx) * this.rate
  }

  // position the listener hears right now
  get time() {
    if (this.element) {
      if (!this.playing) return this.element.currentTime
      // element clock is coarse; extrapolate between updates
      const ct = this.element.currentTime
      const now = performance.now()
      if (ct !== this._elemAnchor.t) this._elemAnchor = { t: ct, perf: now }
      return this._elemAnchor.t + ((now - this._elemAnchor.perf) / 1000) * this.rate - this.engine.outputLatency
    }
    return Math.max(0, this.timeAt(this.engine.audibleCtxTime()))
  }

  get rawTime() {
    if (this.element) return this.element.currentTime
    return this.timeAt(this.engine.ctx.currentTime)
  }
}

export class AudioEngine {
  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    const ctx = this.ctx
    this.bus = ctx.createGain()
    this.master = ctx.createGain()
    this.limiter = ctx.createDynamicsCompressor()
    this.limiter.threshold.value = -1.5
    this.limiter.knee.value = 2
    this.limiter.ratio.value = 14
    this.limiter.attack.value = 0.002
    this.limiter.release.value = 0.12
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 2048
    this.analyser.smoothingTimeConstant = 0.0
    this.bus.connect(this.limiter)
    this.limiter.connect(this.master)
    this.master.connect(ctx.destination)
    this.master.connect(this.analyser)
    this.decks = [new Deck(this, 'A'), new Deck(this, 'B')]
    this.activeIndex = 0
    this.liveStream = null
    this.liveSource = null
    this.volume = 0.9
    this.master.gain.value = this.volume
  }

  get active() {
    return this.decks[this.activeIndex]
  }
  get other() {
    return this.decks[1 - this.activeIndex]
  }
  swap() {
    this.activeIndex = 1 - this.activeIndex
  }

  get outputLatency() {
    return (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0)
  }

  // context time of the sample currently reaching the speakers
  audibleCtxTime() {
    const ts = this.ctx.getOutputTimestamp?.()
    if (ts && ts.contextTime > 0 && ts.performanceTime > 0) {
      const ahead = (performance.now() - ts.performanceTime) / 1000
      return ts.contextTime + Math.max(0, Math.min(0.25, ahead))
    }
    return this.ctx.currentTime - this.outputLatency
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume()
  }

  setVolume(v) {
    this.volume = clamp(v, 0, 1)
    this.master.gain.setTargetAtTime(this.volume * this.volume, this.ctx.currentTime, 0.03)
  }

  async decode(bytes) {
    const ab = bytes.buffer.byteLength === bytes.byteLength ? bytes.buffer : bytes.slice().buffer
    return await this.ctx.decodeAudioData(ab.slice ? ab.slice(0) : ab)
  }

  // mono 22.05 kHz copy for analysis
  async analysisPcm(buffer, sr = 22050) {
    const len = Math.ceil(buffer.duration * sr)
    const off = new OfflineAudioContext(1, len, sr)
    const src = off.createBufferSource()
    src.buffer = buffer
    src.connect(off.destination)
    src.start()
    const rendered = await off.startRendering()
    return new Float32Array(rendered.getChannelData(0))
  }

  async startLive() {
    await this.resume()
    this.stopLive()
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true })
    stream.getVideoTracks().forEach((t) => t.stop())
    if (!stream.getAudioTracks().length) throw new Error('No system audio track')
    this.liveStream = stream
    this.liveSource = this.ctx.createMediaStreamSource(stream)
    this.liveSource.connect(this.analyser)
    return true
  }

  stopLive() {
    try {
      this.liveSource?.disconnect()
    } catch {
      /* noop */
    }
    this.liveStream?.getTracks().forEach((t) => t.stop())
    this.liveStream = null
    this.liveSource = null
  }

  get isLive() {
    return !!this.liveSource
  }
}
