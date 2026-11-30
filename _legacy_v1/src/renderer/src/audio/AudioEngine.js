/**
 * AudioEngine — Dual-Deck Beatmatched Web Audio DJ Engine & Multi-Band Analyzer
 *
 * Owns a single persistent AudioContext (never recreated).
 * Supports single-track playback, Live System Audio loopback, and seamless
 * Deck A <-> Deck B beatmatched DJ mixing with High-Pass sweep & EQ Bass Swap.
 */

export const AudioState = {
  IDLE: 'IDLE',
  LOADING: 'LOADING',
  READY: 'READY',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED'
}

export const AudioMode = {
  LIBRARY: 'LIBRARY',
  LIVE: 'LIVE'
}

export class AudioEngine {
  constructor() {
    this._ctx = new (window.AudioContext || window.webkitAudioContext)({
      sampleRate: 44100
    })
    this._ctx.suspend()

    this._state = AudioState.IDLE
    this._mode = AudioMode.LIBRARY
    this._listeners = new Set()

    // Master bus: Decks -> MasterGain -> Analyser -> OutputGain -> Destination
    this._gainNode = this._ctx.createGain()
    this._analyserNode = this._ctx.createAnalyser()
    this._analyserNode.fftSize = 2048
    this._analyserNode.smoothingTimeConstant = 0.25

    this._outputGainNode = this._ctx.createGain()
    this._gainNode.connect(this._analyserNode)
    this._analyserNode.connect(this._outputGainNode)
    this._outputGainNode.connect(this._ctx.destination)

    // Dual DJ Decks (A & B)
    this._decks = [this._createDeck('A'), this._createDeck('B')]
    this._activeDeckIdx = 0

    // DJ Mix transition state
    this._mixState = {
      active: false,
      startTimeCtx: 0,
      duration: 0,
      outgoingIdx: 0,
      incomingIdx: 1,
      bassSwapped: false,
      timerId: null
    }

    this._freqData = new Uint8Array(this._analyserNode.frequencyBinCount)
    this._prevFreqData = new Uint8Array(this._analyserNode.frequencyBinCount)
    this._timeData = new Float32Array(this._analyserNode.fftSize)

    this._mediaStream = null
    this._mediaSourceNode = null

    this._volume = 1.0
    this._prevSubBass = 0
    this._prevHighMid = 0
  }

  _createDeck(label) {
    const lowEq = this._ctx.createBiquadFilter()
    lowEq.type = 'lowshelf'
    lowEq.frequency.value = 220
    lowEq.gain.value = 0

    const filter = this._ctx.createBiquadFilter()
    filter.type = 'highpass'
    filter.frequency.value = 20
    filter.Q.value = 0.85

    const gain = this._ctx.createGain()
    gain.gain.value = 1.0

    lowEq.connect(filter)
    filter.connect(gain)
    gain.connect(this._gainNode)

    return {
      label,
      sourceNode: null,
      lowEq,
      filter,
      gain,
      audioBuffer: null,
      startOffset: 0,
      startTimeCtx: 0,
      duration: 0,
      playbackRate: 1.0,
      rateStart: 1.0,
      rateEnd: 1.0,
      rateRampDuration: 0
    }
  }

  get _activeDeck() {
    return this._decks[this._activeDeckIdx]
  }

  // --- Public Getters ---
  get state() { return this._state }
  get mode() { return this._mode }
  get context() { return this._ctx }
  get analyser() { return this._analyserNode }
  get duration() { return this._activeDeck.duration }
  get volume() { return this._volume }
  get sampleRate() { return this._ctx.sampleRate }
  get activeDeckLabel() { return this._activeDeck.label }
  get isMixing() { return this._mixState.active }

  get mixProgress() {
    if (!this._mixState.active) return 0
    const elapsed = this._ctx.currentTime - this._mixState.startTimeCtx
    return Math.max(0, Math.min(1, elapsed / Math.max(0.1, this._mixState.duration)))
  }

  get mixBassSwapped() {
    if (!this._mixState.active) return false
    return this.mixProgress >= 0.5
  }

  get currentTime() {
    if (this._mode === AudioMode.LIVE) return 0
    const d = this._activeDeck
    if (this._state === AudioState.PLAYING) {
      const t = this._ctx.currentTime - d.startTimeCtx
      if (t < 0) return d.startOffset
      let elapsedAudio = 0
      if (d.rateRampDuration > 0 && d.rateStart !== d.rateEnd) {
        const R = d.rateRampDuration
        if (t <= R) {
          elapsedAudio = d.rateStart * t + 0.5 * ((d.rateEnd - d.rateStart) / R) * t * t
        } else {
          elapsedAudio = 0.5 * (d.rateStart + d.rateEnd) * R + (t - R) * d.rateEnd
        }
      } else {
        elapsedAudio = t * (d.playbackRate || 1)
      }
      return Math.min(d.duration, d.startOffset + elapsedAudio)
    }
    return d.startOffset
  }

  get truePlaybackTime() {
    if (this._mode === AudioMode.LIVE) return 0
    const hwLatency = (this._ctx.outputLatency || 0) + (this._ctx.baseLatency || 0.02)
    return Math.max(0, this.currentTime - hwLatency)
  }

  onStateChange(callback) {
    this._listeners.add(callback)
    return () => this._listeners.delete(callback)
  }

  _setState(newState, reason = null) {
    const oldState = this._state
    this._state = newState
    this._listeners.forEach((cb) => cb(newState, oldState, reason))
  }

  async _extractArrayBuffer(source) {
    if (source instanceof ArrayBuffer) return source.slice(0)
    if (ArrayBuffer.isView(source)) {
      return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)
    }
    if (source && typeof source.arrayBuffer === 'function') {
      return await source.arrayBuffer()
    }
    throw new Error('Invalid audio source for AudioEngine')
  }

  _stopDeck(deck) {
    if (deck.sourceNode) {
      deck.sourceNode.onended = null
      try {
        deck.sourceNode.stop()
      } catch {
        /* already stopped */
      }
      deck.sourceNode.disconnect()
      deck.sourceNode = null
    }
    deck.startOffset = 0
    deck.playbackRate = 1.0
    deck.rateStart = 1.0
    deck.rateEnd = 1.0
    deck.rateRampDuration = 0
    const now = this._ctx.currentTime
    deck.lowEq.gain.cancelScheduledValues(now)
    deck.lowEq.gain.setValueAtTime(0, now)
    deck.filter.frequency.cancelScheduledValues(now)
    deck.filter.frequency.setValueAtTime(20, now)
    deck.gain.gain.cancelScheduledValues(now)
    deck.gain.gain.setValueAtTime(1.0, now)
  }

  _cancelMix() {
    if (this._mixState.timerId) {
      clearTimeout(this._mixState.timerId)
      this._mixState.timerId = null
    }
    this._mixState.active = false
  }

  // --- Library Mode: Load Single Track ---
  async loadTrack(source) {
    this._cancelMix()
    if (this._state === AudioState.PLAYING || this._state === AudioState.PAUSED) {
      this.stop()
    }
    this.teardown()
    this._mode = AudioMode.LIBRARY
    this._setState(AudioState.LOADING)

    try {
      await this._ctx.resume()
      const arrayBuffer = await this._extractArrayBuffer(source)
      const decoded = await this._ctx.decodeAudioData(arrayBuffer)
      const deck = this._activeDeck
      deck.audioBuffer = decoded
      deck.duration = decoded.duration
      deck.startOffset = 0
      deck.playbackRate = 1.0
      this._outputGainNode.gain.setValueAtTime(1.0, this._ctx.currentTime)
      this._gainNode.gain.setValueAtTime(this._volume, this._ctx.currentTime)
      this._setState(AudioState.READY)
      return decoded
    } catch (err) {
      console.error('[AudioEngine] Failed to load track:', err)
      this._setState(AudioState.IDLE)
      throw err
    }
  }

  /**
   * Dual-Deck Beat-Grid Phase-Locked DJ Transition:
   * - Decodes next track onto standby deck without interrupting current playback
   * - Phase-locks start time to next outgoing beat and incoming cue downbeat
   * - Integrates tempo ramp smoothly (0.93x-1.07x -> 1.0x)
   * - Performs 220Hz Low-Shelf Bass Swap & HPF sweep tuned per mode (DROP_SWAP vs PHRASE_BLEND)
   */
  async mixIntoNextTrack(
    nextSource,
    { fromBpm = 120, toBpm = 120, cueIn = 0, duration = 7.0, outBeatGrid = null, inBeatGrid = null, mode = 'PHRASE_BLEND' } = {}
  ) {
    if (this._mode === AudioMode.LIVE) return null
    if (this._mixState.active) {
      this._cancelMix()
      this._stopDeck(this._decks[1 - this._activeDeckIdx])
    }

    await this._ctx.resume()
    const arrayBuffer = await this._extractArrayBuffer(nextSource)
    const decoded = await this._ctx.decodeAudioData(arrayBuffer)

    const outIdx = this._activeDeckIdx
    const inIdx = 1 - outIdx
    const outDeck = this._decks[outIdx]
    const inDeck = this._decks[inIdx]

    this._stopDeck(inDeck)
    inDeck.audioBuffer = decoded
    inDeck.duration = decoded.duration

    let safeCue = Math.max(0, Math.min(cueIn, Math.max(0, decoded.duration - duration - 2)))
    if (Array.isArray(inBeatGrid) && inBeatGrid.length > 0) {
      let bestBeat = safeCue
      let bestDist = 0.45
      for (const b of inBeatGrid) {
        const dist = Math.abs(b - safeCue)
        if (dist < bestDist) {
          bestDist = dist
          bestBeat = b
        }
      }
      safeCue = Math.max(0, Math.min(bestBeat, Math.max(0, decoded.duration - duration - 2)))
    }
    inDeck.startOffset = safeCue

    // Beatmatch ratio (support direct or half/double-time match, gently clamped)
    let ratio = (fromBpm || 120) / Math.max(50, toBpm || 120)
    if (ratio > 1.45) ratio *= 0.5
    if (ratio < 0.68) ratio *= 2.0
    const startRate = mode === 'FILTER_WASH_CUT' ? 1.0 : Math.max(0.93, Math.min(1.07, ratio))

    // Snap launch to outgoing track's next beat in AudioContext clock time
    const curOutAudio = this.currentTime
    let phaseDelay = 0.03
    if (Array.isArray(outBeatGrid) && outBeatGrid.length > 0) {
      const nextOutBeat = outBeatGrid.find((b) => b >= curOutAudio + 0.035 && b <= curOutAudio + 0.72)
      if (nextOutBeat !== undefined) {
        phaseDelay = Math.max(0.03, (nextOutBeat - curOutAudio) / (outDeck.playbackRate || 1))
      }
    }

    const startCtx = this._ctx.currentTime + phaseDelay
    const safeDur = Math.max(2.0, Math.min(duration, Math.max(2.0, decoded.duration - safeCue - 1)))
    const mid = startCtx + safeDur * 0.5
    const end = startCtx + safeDur

    inDeck.playbackRate = startRate
    inDeck.rateStart = startRate
    inDeck.rateEnd = 1.0
    inDeck.rateRampDuration = safeDur

    // Setup incoming Deck source + EQ + HPF sweep
    const inSrc = this._ctx.createBufferSource()
    inSrc.buffer = decoded
    inSrc.playbackRate.setValueAtTime(startRate, startCtx)
    inSrc.playbackRate.linearRampToValueAtTime(1.0, end)
    inSrc.connect(inDeck.lowEq)
    inDeck.sourceNode = inSrc

    const swapWindow = mode === 'DROP_SWAP' ? 0.04 : 0.14
    const inHpfStart = mode === 'FILTER_WASH_CUT' ? 1200 : 750

    // Cut lows during entry, swap bass cleanly onto incoming downbeat midpoint
    inDeck.lowEq.gain.setValueAtTime(-24, startCtx)
    inDeck.lowEq.gain.setValueAtTime(-24, mid - swapWindow)
    inDeck.lowEq.gain.linearRampToValueAtTime(0, mid + swapWindow * 1.2)

    inDeck.filter.frequency.setValueAtTime(inHpfStart, startCtx)
    inDeck.filter.frequency.exponentialRampToValueAtTime(20, mode === 'DROP_SWAP' ? mid + 0.12 : mid + 0.4)

    inDeck.gain.gain.setValueAtTime(0.001, startCtx)
    inDeck.gain.gain.linearRampToValueAtTime(mode === 'DROP_SWAP' ? 0.82 : 0.72, mid)
    inDeck.gain.gain.linearRampToValueAtTime(1.0, end)

    // Outgoing deck: cut bass at midpoint, sweep HPF wash, fade out cleanly
    outDeck.lowEq.gain.setValueAtTime(0, startCtx)
    outDeck.lowEq.gain.setValueAtTime(0, mid - swapWindow)
    outDeck.lowEq.gain.linearRampToValueAtTime(-24, mid + swapWindow * 1.2)

    outDeck.filter.frequency.setValueAtTime(20, startCtx)
    outDeck.filter.frequency.setValueAtTime(20, mid)
    outDeck.filter.frequency.exponentialRampToValueAtTime(mode === 'FILTER_WASH_CUT' ? 1600 : 540, end)

    outDeck.gain.gain.cancelScheduledValues(startCtx)
    outDeck.gain.gain.setValueAtTime(outDeck.gain.gain.value, startCtx)
    outDeck.gain.gain.linearRampToValueAtTime(mode === 'DROP_SWAP' ? 0.48 : 0.68, mid)
    outDeck.gain.gain.linearRampToValueAtTime(0.0001, end)

    if (outDeck.sourceNode) outDeck.sourceNode.onended = null

    inSrc.onended = () => {
      if (this._activeDeckIdx === inIdx && this._state === AudioState.PLAYING) {
        inDeck.startOffset = 0
        this._setState(AudioState.READY, 'ENDED')
      }
    }

    inSrc.start(startCtx, safeCue)
    inDeck.startTimeCtx = startCtx

    const totalWaitMs = (phaseDelay + safeDur) * 1000
    const midWaitMs = (phaseDelay + safeDur * 0.5) * 1000

    this._mixState = {
      active: true,
      startTimeCtx: startCtx,
      duration: safeDur,
      outgoingIdx: outIdx,
      incomingIdx: inIdx,
      bassSwapped: false,
      timerId: setTimeout(() => {
        this._stopDeck(outDeck)
        inDeck.playbackRate = 1.0
        inDeck.rateStart = 1.0
        inDeck.rateEnd = 1.0
        inDeck.rateRampDuration = 0
        this._activeDeckIdx = inIdx
        this._mixState.active = false
        this._mixState.timerId = null
      }, totalWaitMs + 80)
    }

    // Switch active pointer at midpoint so HUD/RenderLoop/Lyrics follow incoming track after Bass Swap
    setTimeout(() => {
      if (this._mixState.active && this._mixState.incomingIdx === inIdx) {
        inDeck.playbackRate = 1.0
        this._activeDeckIdx = inIdx
      }
    }, midWaitMs)

    this._setState(AudioState.PLAYING, 'DJ_MIX_START')
    return { duration: safeDur, phaseDelay, midWaitMs, startRate, cueIn: safeCue, mode }
  }

  // --- Live Mode ---
  async startLiveCapture() {
    this._cancelMix()
    this.stop()
    this.teardown()
    this._mode = AudioMode.LIVE
    this._setState(AudioState.LOADING)

    try {
      await this._ctx.resume()
      this._mediaStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true
      })
      this._mediaSourceNode = this._ctx.createMediaStreamSource(this._mediaStream)
      this._mediaSourceNode.connect(this._gainNode)
      this._outputGainNode.gain.setValueAtTime(0.0, this._ctx.currentTime)
      this._setState(AudioState.PLAYING)
    } catch (err) {
      console.error('[AudioEngine] Failed to start live capture:', err)
      this._setState(AudioState.IDLE)
      throw err
    }
  }

  // --- Playback Controls ---
  play() {
    if (this._mode === AudioMode.LIVE) return
    const deck = this._activeDeck
    if (!deck.audioBuffer) {
      console.warn('[AudioEngine] No audio buffer loaded')
      return
    }
    if (this._state === AudioState.PLAYING) return

    this._ctx.resume()

    const src = this._ctx.createBufferSource()
    src.buffer = deck.audioBuffer
    src.connect(deck.lowEq)
    deck.sourceNode = src

    const now = this._ctx.currentTime
    deck.lowEq.gain.setValueAtTime(0, now)
    deck.filter.frequency.setValueAtTime(20, now)
    deck.gain.gain.setValueAtTime(1.0, now)
    this._gainNode.gain.setValueAtTime(0.01, now)
    this._gainNode.gain.linearRampToValueAtTime(this._volume, now + 0.1)

    src.onended = () => {
      if (this._state === AudioState.PLAYING && !this._mixState.active) {
        deck.startOffset = 0
        this._setState(AudioState.READY, 'ENDED')
      }
    }

    src.start(0, deck.startOffset)
    deck.startTimeCtx = now
    this._setState(AudioState.PLAYING)
  }

  pause() {
    if (this._state !== AudioState.PLAYING || this._mode === AudioMode.LIVE) return
    this._cancelMix()
    const deck = this._activeDeck
    const elapsed = (this._ctx.currentTime - deck.startTimeCtx) * (deck.playbackRate || 1)
    deck.startOffset = Math.min(deck.duration, deck.startOffset + elapsed)
    this._stopDeck(this._decks[1 - this._activeDeckIdx])
    if (deck.sourceNode) {
      deck.sourceNode.onended = null
      try {
        deck.sourceNode.stop()
      } catch {
        /* ok */
      }
      deck.sourceNode.disconnect()
      deck.sourceNode = null
    }
    this._setState(AudioState.PAUSED)
  }

  resume() {
    if (this._state !== AudioState.PAUSED) return
    this.play()
  }

  stop() {
    this._cancelMix()
    this._stopDeck(this._decks[0])
    this._stopDeck(this._decks[1])
    if (this._state !== AudioState.IDLE) {
      this._setState(this._activeDeck.audioBuffer ? AudioState.READY : AudioState.IDLE)
    }
  }

  fadeOutAndStop(fadeSec = 0.5) {
    return new Promise((resolve) => {
      if (this._state !== AudioState.PLAYING) {
        this.stop()
        resolve()
        return
      }
      const now = this._ctx.currentTime
      this._gainNode.gain.cancelScheduledValues(now)
      this._gainNode.gain.setValueAtTime(this._gainNode.gain.value, now)
      this._gainNode.gain.linearRampToValueAtTime(0.0001, now + fadeSec)
      setTimeout(() => {
        this.stop()
        this._gainNode.gain.setValueAtTime(this._volume, this._ctx.currentTime)
        resolve()
      }, fadeSec * 1000)
    })
  }

  seek(time) {
    if (this._mode === AudioMode.LIVE || !this._activeDeck.audioBuffer) return
    this._cancelMix()
    this._stopDeck(this._decks[1 - this._activeDeckIdx])
    const wasPlaying = this._state === AudioState.PLAYING
    if (wasPlaying) {
      this.pause()
    }
    this._activeDeck.startOffset = Math.max(0, Math.min(time, this._activeDeck.duration))
    if (wasPlaying) {
      this.play()
    }
  }

  setVolume(value) {
    this._volume = Math.max(0, Math.min(1, value))
    this._gainNode.gain.setValueAtTime(this._volume, this._ctx.currentTime)
  }

  teardown() {
    this._cancelMix()
    this._stopDeck(this._decks[0])
    this._stopDeck(this._decks[1])
    this._decks[0].audioBuffer = null
    this._decks[0].duration = 0
    this._decks[1].audioBuffer = null
    this._decks[1].duration = 0

    if (this._mediaSourceNode) {
      this._mediaSourceNode.disconnect()
      this._mediaSourceNode = null
    }
    if (this._mediaStream) {
      this._mediaStream.getTracks().forEach((track) => track.stop())
      this._mediaStream = null
    }
  }

  // --- Real-time Multi-band Analysis Frame ---
  getAnalysisFrame() {
    this._analyserNode.getByteFrequencyData(this._freqData)
    this._analyserNode.getFloatTimeDomainData(this._timeData)

    const binCount = this._analyserNode.frequencyBinCount
    const nyquist = this._ctx.sampleRate / 2
    const binWidth = nyquist / binCount

    const subEnd = Math.max(1, Math.floor(75 / binWidth))
    const bassEnd = Math.max(subEnd + 1, Math.floor(250 / binWidth))
    const lowMidEnd = Math.max(bassEnd + 1, Math.floor(800 / binWidth))
    const vocalMidEnd = Math.max(lowMidEnd + 1, Math.floor(3200 / binWidth))
    const highMidEnd = Math.max(vocalMidEnd + 1, Math.floor(7000 / binWidth))
    const trebleEnd = Math.min(binCount, Math.floor(16000 / binWidth))

    let subSum = 0,
      bassSum = 0,
      lowMidSum = 0,
      vocalSum = 0,
      highMidSum = 0,
      trebleSum = 0
    let fluxSum = 0
    let weightedFreqSum = 0
    let totalMag = 0

    for (let i = 0; i < binCount; i++) {
      const mag = this._freqData[i] / 255
      const prevMag = this._prevFreqData[i] / 255
      const diff = mag - prevMag
      if (diff > 0) fluxSum += diff

      weightedFreqSum += i * binWidth * mag
      totalMag += mag

      if (i < subEnd) subSum += mag
      else if (i < bassEnd) bassSum += mag
      else if (i < lowMidEnd) lowMidSum += mag
      else if (i < vocalMidEnd) vocalSum += mag
      else if (i < highMidEnd) highMidSum += mag
      else if (i < trebleEnd) trebleSum += mag
    }

    this._prevFreqData.set(this._freqData)

    const subBass = subSum / Math.max(1, subEnd)
    const bass = (subSum + bassSum) / Math.max(1, bassEnd)
    const lowMid = lowMidSum / Math.max(1, lowMidEnd - bassEnd)
    const vocalMid = vocalSum / Math.max(1, vocalMidEnd - lowMidEnd)
    const mid = (lowMid + vocalMid) * 0.5
    const highMid = highMidSum / Math.max(1, highMidEnd - vocalMidEnd)
    const treble = (highMid + trebleSum / Math.max(1, trebleEnd - highMidEnd)) * 0.5

    let rmsSum = 0
    for (let i = 0; i < this._timeData.length; i++) {
      rmsSum += this._timeData[i] * this._timeData[i]
    }
    const rms = Math.sqrt(rmsSum / this._timeData.length)
    const spectralCentroid = totalMag > 0.001 ? weightedFreqSum / totalMag : 0
    const spectralFlux = fluxSum / 24.0
    const vocalPresence = totalMag > 0.001 ? Math.min(1, (vocalSum / totalMag) * 2.5) : 0

    const kickHit = subBass - this._prevSubBass > 0.11 && subBass > 0.42
    const snareHit = highMid - this._prevHighMid > 0.1 && highMid > 0.3
    this._prevSubBass = subBass
    this._prevHighMid = highMid

    const intensity = Math.min(1, bass * 0.48 + mid * 0.27 + treble * 0.15 + rms * 0.45)

    return {
      subBass,
      bass,
      lowMid,
      vocalMid,
      mid,
      highMid,
      treble,
      rms,
      intensity,
      spectralCentroid,
      spectralFlux,
      vocalPresence,
      kickHit,
      snareHit,
      freqData: this._freqData,
      timeData: this._timeData
    }
  }
}
