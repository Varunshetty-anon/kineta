/**
 * SharedState — Reactive shared state read by all renderers at 60fps
 */

export class SharedState {
  constructor() {
    // Audio playback state
    this.mode = 'LIBRARY' // 'LIBRARY' or 'LIVE'
    this.isPlaying = false
    this.currentTime = 0
    this.duration = 0

    // Raw + normalized multi-band audio features
    this.rms = 0
    this.subBass = 0
    this.bass = 0
    this.lowMid = 0
    this.vocalMid = 0
    this.mid = 0
    this.highMid = 0
    this.treble = 0
    this.intensity = 0
    this.spectralCentroid = 0
    this.spectralFlux = 0
    this.spectralContrast = 0
    this.vocalPresence = 0

    // Normalized 0..1 bands
    this.normRms = 0
    this.normSubBass = 0
    this.normBass = 0
    this.normLowMid = 0
    this.normVocalMid = 0
    this.normMid = 0
    this.normHighMid = 0
    this.normTreble = 0
    this.normFlux = 0

    // Beat & onset tracking
    this.beatPhase = 0 // 0-1 within current beat
    this.barPhase = 0 // 0-1 within 4-beat bar
    this.bpm = 120
    this.onBeat = false
    this.onOnset = false
    this.kickHit = 0 // 1 -> 0 fast pulse on kick
    this.snareHit = 0 // 1 -> 0 fast pulse on snare/clap
    this.kickEnv = 0 // Smooth spring-damped kick envelope for shaders
    this.snareEnv = 0 // Smooth spring-damped snare envelope for shaders
    this.beatCount = 0
    this.beatPulse = 0 // decays 1 -> 0 over beat

    // Monotonic forward musical flow integrators (prevents sin() phase reversal jitter!)
    this.flowTime = 0
    this.bassFlowTime = 0
    this.smoothSubBass = 0
    this.smoothBass = 0
    this.smoothMid = 0
    this.smoothVocal = 0
    this.smoothTreble = 0

    // Rolling normalization stats (for live + realtime boost)
    this.stats = {
      subBassMax: 0.05,
      bassMax: 0.05,
      lowMidMax: 0.05,
      vocalMidMax: 0.05,
      midMax: 0.05,
      highMidMax: 0.05,
      trebleMax: 0.05,
      rmsMax: 0.05,
      fluxMax: 0.05
    }

    // Show choreography & Aesthetic Pack state
    this.activeCue = null
    this.genre = 'POP'
    this.aestheticId = 'EUPHORIA_MAINSTAGE'
    this.aestheticLabel = 'Euphoria Mainstage'
    this.motionStyle = 'GAWX_POP'
    this.lyricTheme = 'EDITORIAL_PUNCH'
    this.letterboxTarget = 0.06
    this.halftoneTarget = 0.0
    this.impactFramesEnabled = false
    this.sectionType = 'Intro'
    this.fieldState = 'COLOR_WASH'
    this.prevFieldState = 'COLOR_WASH'
    this.transitionProgress = 1.0
    this.laserState = 'OFF'
    this.atmosphereMode = 1 // 0: none, 1: bokeh, 2: sunbeam mist, 3: godrays, 4: anamorphic flare
    this.signatureMoment = null
    this.lyricMode = 'FULL_KINETIC' // 'FULL_KINETIC' | 'CALM_STORY' | 'ANTICIPATION' | 'HIDDEN'
    this.lyricStyle = 'PUNCH_IN'

    // DJ Mix live status
    this.djMixing = false
    this.djMixProgress = 0
    this.djOutPalette = null
    this.djTargetPalette = null

    // Per-cue seeded variation parameters (100+ visual variants)
    this.variation = {
      seed: 1,
      speed: 1.0,
      angle: 0.0,
      density: 1.0,
      fixtureMask: 0b111111
    }

    // Active 4-color concert palette
    this.palette = [
      [0.0, 0.94, 1.0],
      [1.0, 0.0, 0.43],
      [1.0, 1.0, 1.0],
      [0.03, 0.02, 0.09]
    ]
    this.paletteHex = ['#00f0ff', '#ff006e', '#ffffff', '#080518']

    // Post FX cinematic edit parameters
    this.postFx = {
      zoomPunch: 0,
      chromaAmount: 0,
      shakeX: 0,
      shakeY: 0,
      grainAmount: 0.045,
      lightLeak: 0,
      glitchAmount: 0,
      speedBlur: 0,
      invertFlash: 0,
      halftoneAmount: 0,
      impactFrame: 0
    }

    // Lyric emphasis pulse (0..1) & focal background dimming
    this.lyricAccent = 0
    this.lyricActive = false
    this.centerDim = 0
    this.lyricState = null
  }

  updateFromAnalysis(frame, dt = 1 / 60) {
    if (!frame) return

    this.rms = frame.rms || 0
    this.subBass = frame.subBass ?? frame.bass ?? 0
    this.bass = frame.bass || 0
    this.lowMid = frame.lowMid ?? frame.mid ?? 0
    this.vocalMid = frame.vocalMid ?? frame.mid ?? 0
    this.mid = frame.mid || 0
    this.highMid = frame.highMid ?? frame.treble ?? 0
    this.treble = frame.treble || 0
    this.intensity = frame.intensity || 0
    this.spectralCentroid = frame.spectralCentroid || 0
    this.spectralFlux = frame.spectralFlux || 0
    this.spectralContrast = frame.spectralContrast || 0
    this.vocalPresence = frame.vocalPresence ?? this.vocalMid

    const decayRate = Math.pow(0.992, dt * 60)
    this.stats.subBassMax = Math.max(this.subBass, this.stats.subBassMax * decayRate, 0.02)
    this.stats.bassMax = Math.max(this.bass, this.stats.bassMax * decayRate, 0.02)
    this.stats.lowMidMax = Math.max(this.lowMid, this.stats.lowMidMax * decayRate, 0.02)
    this.stats.vocalMidMax = Math.max(this.vocalMid, this.stats.vocalMidMax * decayRate, 0.02)
    this.stats.midMax = Math.max(this.mid, this.stats.midMax * decayRate, 0.02)
    this.stats.highMidMax = Math.max(this.highMid, this.stats.highMidMax * decayRate, 0.02)
    this.stats.trebleMax = Math.max(this.treble, this.stats.trebleMax * decayRate, 0.02)
    this.stats.rmsMax = Math.max(this.rms, this.stats.rmsMax * decayRate, 0.02)
    this.stats.fluxMax = Math.max(this.spectralFlux, this.stats.fluxMax * decayRate, 0.02)

    this.normSubBass = Math.min(1, this.subBass / this.stats.subBassMax)
    this.normBass = Math.min(1, this.bass / this.stats.bassMax)
    this.normLowMid = Math.min(1, this.lowMid / this.stats.lowMidMax)
    this.normVocalMid = Math.min(1, this.vocalMid / this.stats.vocalMidMax)
    this.normMid = Math.min(1, this.mid / this.stats.midMax)
    this.normHighMid = Math.min(1, this.highMid / this.stats.highMidMax)
    this.normTreble = Math.min(1, this.treble / this.stats.trebleMax)
    this.normRms = Math.min(1, this.rms / this.stats.rmsMax)
    this.normFlux = Math.min(1, this.spectralFlux / this.stats.fluxMax)

    // Real-time kick / snare detection
    if (frame.kickHit) {
      this.kickHit = 1.0
      this.onOnset = true
    } else if (this.normSubBass > 0.84 && this.normFlux > 0.55 && this.kickHit < 0.25) {
      this.kickHit = 1.0
      this.onOnset = true
    } else {
      this.kickHit = Math.max(0, this.kickHit - dt * 6.5)
      this.onOnset = false
    }

    if (frame.snareHit) {
      this.snareHit = 1.0
    } else if (this.normHighMid > 0.78 && this.normFlux > 0.65 && this.snareHit < 0.2) {
      this.snareHit = 1.0
    } else {
      this.snareHit = Math.max(0, this.snareHit - dt * 7.5)
    }

    // Live-mode beat pulse fallback (Library mode overrides this with exact beatGrid)
    if (this.mode === 'LIVE') {
      if ((this.normBass > 0.85 || this.kickHit > 0.85) && this.beatPulse < 0.22) {
        this.beatPulse = 1.0
        this.onBeat = true
        this.beatCount++
      } else {
        this.onBeat = false
        this.beatPulse = Math.max(0, this.beatPulse - dt * 4.5)
      }
    }

    // Decay lyric emphasis accent
    if (this.lyricAccent > 0) {
      this.lyricAccent = Math.max(0, this.lyricAccent - dt * 4.0)
    }
  }

  /**
   * Spring-damped envelope & monotonic forward flowTime integrator.
   * Ensures visuals flow smoothly like a 60fps music video while snapping instantaneously on hits.
   */
  stepEnvelopes(dt, targetBands = null) {
    const tSub = targetBands?.subBass ?? this.normSubBass ?? 0
    const tBass = targetBands?.bass ?? this.normBass ?? 0
    const tMid = targetBands?.mid ?? this.normMid ?? 0
    const tVocal = targetBands?.vocalMid ?? this.normVocalMid ?? 0
    const tTreble = targetBands?.treble ?? this.normTreble ?? 0

    const follow = (cur, tgt) => {
      const rate = tgt > cur ? 24.0 : 7.5
      return cur + (tgt - cur) * Math.min(1, dt * rate)
    }

    this.smoothSubBass = follow(this.smoothSubBass, tSub)
    this.smoothBass = follow(this.smoothBass, tBass)
    this.smoothMid = follow(this.smoothMid, tMid)
    this.smoothVocal = follow(this.smoothVocal, tVocal)
    this.smoothTreble = follow(this.smoothTreble, tTreble)

    if (this.kickHit > this.kickEnv) this.kickEnv = this.kickHit
    else this.kickEnv = Math.max(0, this.kickEnv - dt * 5.2)

    if (this.snareHit > this.snareEnv) this.snareEnv = this.snareHit
    else this.snareEnv = Math.max(0, this.snareEnv - dt * 6.5)

    // Strictly monotonic forward flow time (never reverses!)
    const speedScale = 0.65 + this.smoothBass * 1.45 + (this.intensity || 0) * 0.75
    this.flowTime += dt * speedScale
    this.bassFlowTime += dt * (0.4 + this.kickEnv * 2.2 + this.beatPulse * 0.6)
  }

  triggerKick(strength = 1.0) {
    this.kickHit = Math.max(this.kickHit, strength)
    this.kickEnv = Math.max(this.kickEnv, strength)
    this.onOnset = true
  }

  triggerSnare(strength = 1.0) {
    this.snareHit = Math.max(this.snareHit, strength)
    this.snareEnv = Math.max(this.snareEnv, strength)
  }

  reset() {
    this.rms = 0
    this.subBass = 0
    this.bass = 0
    this.lowMid = 0
    this.vocalMid = 0
    this.mid = 0
    this.highMid = 0
    this.treble = 0
    this.intensity = 0
    this.spectralCentroid = 0
    this.spectralFlux = 0
    this.spectralContrast = 0
    this.vocalPresence = 0
    this.beatPhase = 0
    this.barPhase = 0
    this.onBeat = false
    this.onOnset = false
    this.kickHit = 0
    this.snareHit = 0
    this.kickEnv = 0
    this.snareEnv = 0
    this.beatCount = 0
    this.beatPulse = 0
    this.flowTime = 0
    this.bassFlowTime = 0
    this.smoothSubBass = 0
    this.smoothBass = 0
    this.smoothMid = 0
    this.smoothVocal = 0
    this.smoothTreble = 0
    this.lyricAccent = 0
    this.activeCue = null
    this.sectionType = 'Intro'
    this.fieldState = 'COLOR_WASH'
    this.prevFieldState = 'COLOR_WASH'
    this.transitionProgress = 1.0
    this.laserState = 'OFF'
    this.atmosphereMode = 1 // 0: none, 1: bokeh, 2: sunbeam mist, 3: godrays, 4: anamorphic flare
    this.signatureMoment = null
    this.lyricMode = 'FULL_KINETIC'
    this.postFx.zoomPunch = 0
    this.postFx.chromaAmount = 0
    this.postFx.shakeX = 0
    this.postFx.shakeY = 0
    this.postFx.lightLeak = 0
    this.postFx.glitchAmount = 0
    this.postFx.speedBlur = 0
    this.postFx.invertFlash = 0
  }
}
