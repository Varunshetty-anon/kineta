/**
 * RenderLoop — Zero-Lag Playback Conductor, Onset Trigger Engine & Unified Camera FX
 */

export class RenderLoop {
  constructor(sharedState, fieldRenderer) {
    this._state = sharedState
    this._fieldRenderer = fieldRenderer
    this._laserRenderer = null
    this._motionRenderer = null
    this._lyricRenderer = null
    this._postFxRenderer = null

    this._laserCanvasEl = null
    this._motionCanvasEl = null
    this._lyricLayerEl = null

    this._showDirector = null
    this._audioEngine = null
    this._beatGrid = []
    this._onsets = []
    this._envelopes = null

    this._running = false
    this._rafId = null
    this._showActive = false
    this._startTime = performance.now() / 1000
    this._lastFrameTime = this._startTime
    this._frameCount = 0

    this._lastCue = null
    this._lastBeatIndex = -1
    this._lastOnsetCursor = 0
    this._prevSyncTime = 0
    this._manualOverrideUntil = 0
    this._onHudUpdate = null

    this._transition = {
      active: false,
      fromField: null,
      toField: null,
      startTime: 0,
      duration: 0
    }

    this._loop = this._loop.bind(this)
  }

  setLaserRenderer(renderer, canvasEl = null) {
    this._laserRenderer = renderer
    this._laserCanvasEl = canvasEl
  }

  setMotionRenderer(renderer, canvasEl = null) {
    this._motionRenderer = renderer
    this._motionCanvasEl = canvasEl
  }

  setLyricRenderer(renderer, layerEl = null) {
    this._lyricRenderer = renderer
    this._lyricLayerEl = layerEl
  }

  setPostFxRenderer(renderer) {
    this._postFxRenderer = renderer
  }

  setShowDirector(director) {
    this._showDirector = director
  }

  setAudioEngine(engine) {
    this._audioEngine = engine
  }

  setBeatGrid(grid) {
    this._beatGrid = Array.isArray(grid) ? grid : []
    this._lastBeatIndex = -1
    this._lastCue = null
  }

  setTrackAnalysis(analysis) {
    this._beatGrid = Array.isArray(analysis?.beatGrid) ? analysis.beatGrid : []
    this._onsets = Array.isArray(analysis?.onsets) ? analysis.onsets : []
    this._envelopes = analysis?.playbackEnvelopes || null
    this._lastBeatIndex = -1
    this._lastOnsetCursor = 0
    this._prevSyncTime = 0
    this._lastCue = null
    this._manualOverrideUntil = 0
  }

  onHudUpdate(cb) {
    this._onHudUpdate = cb
  }

  cycleNextScene() {
    if (!this._showDirector) return
    const next = this._showDirector.getRandomScenePair(this._state.genre)
    this._transition.active = true
    this._transition.fromField = this._state.fieldState
    this._transition.toField = next.fieldState
    this._transition.startTime = this._prevSyncTime
    this._transition.duration = 0.55
    this._state.laserState = next.laserState
    if (next.palette) {
      this._state.palette = [next.palette.c1, next.palette.c2, next.palette.c3, next.palette.c4]
      this._state.paletteHex = [next.palette.hex1, next.palette.hex2, next.palette.hex3, next.palette.hex4]
    }
    this._state.postFx.zoomPunch = 0.055
    this._state.postFx.chromaAmount = 1.6
    this._manualOverrideUntil = performance.now() / 1000 + 5.0
  }

  triggerManualDrop() {
    if (!this._showDirector) return
    const next = this._showDirector.getRandomScenePair(this._state.genre)
    this._state.sectionType = 'Drop'
    this._state.lyricMode = 'HIDDEN'
    this._state.letterboxTarget = 0.0
    this._state.prevFieldState = this._state.fieldState
    this._state.fieldState = 'HYPER_PULSE_CORE'
    this._state.transitionProgress = 1.0
    this._state.laserState = next.laserState === 'OFF' ? 'CROSSFIRE' : next.laserState
    this._state.triggerKick(1.0)
    this._state.triggerSnare(1.0)
    this._state.postFx.zoomPunch = 0.1
    this._state.postFx.chromaAmount = 3.2
    this._state.postFx.glitchAmount = 0.8
    this._state.postFx.speedBlur = 0.85
    this._state.postFx.lightLeak = 0.75
    this._state.postFx.impactFrame = 0.9
    this._manualOverrideUntil = performance.now() / 1000 + 4.5
  }

  start() {
    if (this._running) return
    this._running = true
    this._lastFrameTime = performance.now() / 1000
    this._rafId = requestAnimationFrame(this._loop)
  }

  stop() {
    this._running = false
    if (this._rafId) {
      cancelAnimationFrame(this._rafId)
      this._rafId = null
    }
  }

  setShowActive(active) {
    if (active && !this._showActive) {
      this._startTime = performance.now() / 1000
      this._frameCount = 0
      this._lastBeatIndex = -1
    }
    this._showActive = active
    if (typeof window !== 'undefined') window.__showActive = active
  }

  _sampleEnvelopeAt(timeSec) {
    const env = this._envelopes
    if (!env || !env.fps || !env.rms || env.rms.length === 0) return null

    const pos = Math.max(0, timeSec * env.fps)
    const idx = Math.min(env.rms.length - 1, Math.floor(pos))
    const nextIdx = Math.min(env.rms.length - 1, idx + 1)
    const frac = pos - idx
    const lerpAt = (arr) => arr[idx] + (arr[nextIdx] - arr[idx]) * frac

    return {
      rms: lerpAt(env.rms),
      subBass: lerpAt(env.subBass),
      bass: lerpAt(env.bass),
      mid: (lerpAt(env.bass) + lerpAt(env.vocalMid)) * 0.5,
      vocalMid: lerpAt(env.vocalMid),
      treble: lerpAt(env.treble),
      flux: lerpAt(env.flux)
    }
  }

  _loop(timestamp) {
    this._rafId = requestAnimationFrame(this._loop)

    const time = timestamp / 1000
    const dt = Math.min(0.05, Math.max(0.001, time - this._lastFrameTime))
    this._lastFrameTime = time
    this._frameCount++

    if (!this._showActive) return

    const elapsed = time - this._startTime
    let currentTime = elapsed
    let isLive = false

    if (this._audioEngine) {
      this._state.djMixing = !!this._audioEngine.isMixing
      this._state.djMixProgress = this._audioEngine.mixProgress || 0

      if (this._audioEngine.mode === 'LIBRARY') {
        currentTime = this._audioEngine.truePlaybackTime
        this._state.mode = 'LIBRARY'
        this._state.currentTime = currentTime
      } else if (this._audioEngine.mode === 'LIVE') {
        isLive = true
        this._state.mode = 'LIVE'
        currentTime = elapsed
      }
    }

    const syncOffset = this._showDirector ? this._showDirector.syncOffset || 0 : 0
    const syncTime = Math.max(0, currentTime + syncOffset)

    if (!isLive && (syncTime < this._prevSyncTime - 0.15 || syncTime > this._prevSyncTime + 0.6)) {
      this._lastOnsetCursor = this._onsets.findIndex((o) => o.time >= syncTime)
      if (this._lastOnsetCursor === -1) this._lastOnsetCursor = this._onsets.length
      this._lastBeatIndex = -1
    }

    // 1. Pre-Analyzed Zero-Lag Onsets
    if (!isLive && this._onsets.length > 0 && this._audioEngine?.state === 'PLAYING') {
      while (
        this._lastOnsetCursor < this._onsets.length &&
        this._onsets[this._lastOnsetCursor].time <= syncTime
      ) {
        const onset = this._onsets[this._lastOnsetCursor]
        if (syncTime - onset.time < 0.12) {
          if (onset.type === 'kick') {
            this._state.triggerKick(Math.max(0.75, onset.strength))
            if (this._state.sectionType === 'Drop') {
              this._state.postFx.zoomPunch = Math.max(this._state.postFx.zoomPunch, 0.055 * onset.strength)
              this._state.postFx.shakeX = (Math.random() - 0.5) * 0.012 * onset.strength
              this._state.postFx.shakeY = (Math.random() - 0.5) * 0.012 * onset.strength
              if (this._state.impactFramesEnabled && this._state.beatCount % 8 === 0 && onset.strength > 0.8) {
                this._state.postFx.impactFrame = 0.85
              }
            }
          } else if (onset.type === 'snare') {
            this._state.triggerSnare(Math.max(0.7, onset.strength))
            this._state.postFx.chromaAmount = Math.max(
              this._state.postFx.chromaAmount,
              1.35 * onset.strength
            )
          }
        }
        this._lastOnsetCursor++
      }
    }

    // 2. Cohesive Aesthetic ShowDirector Timeline
    if (this._showDirector && time > this._manualOverrideUntil) {
      const activeCue = this._showDirector.getCueAt(syncTime)

      if (activeCue && activeCue !== this._lastCue && !isLive) {
        const pal = activeCue.palette
        this._state.activeCue = activeCue
        this._state.sectionType = activeCue.sectionType || 'Groove'
        this._state.lyricMode = activeCue.lyricMode || 'FULL_KINETIC'
        this._state.signatureMoment = activeCue.signatureMoment || null
        this._state.aestheticId = activeCue.aestheticId || this._state.aestheticId
        this._state.aestheticLabel = activeCue.aestheticLabel || this._state.aestheticLabel
        this._state.motionStyle = activeCue.motionStyle || this._state.motionStyle
        this._state.lyricTheme = activeCue.lyricTheme || this._state.lyricTheme
        this._state.letterboxTarget =
          activeCue.letterboxTarget !== undefined ? activeCue.letterboxTarget : 0.06
        this._state.halftoneTarget = activeCue.halftone || 0
        this._state.impactFramesEnabled = !!activeCue.impactFrames
        this._state.postFx.halftoneAmount = activeCue.halftone || 0
        this._state.variation = activeCue.variation || this._state.variation
        this._state.laserState = activeCue.laserState
        this._state.atmosphereMode = activeCue.atmosphereMode ?? 1

        if (pal) {
          this._state.palette = [pal.c1, pal.c2, pal.c3, pal.c4]
          this._state.paletteHex = [pal.hex1, pal.hex2, pal.hex3, pal.hex4]
        }

        if (activeCue.crossfadeIn <= 0.01) {
          this._state.prevFieldState = activeCue.fieldState
          this._state.fieldState = activeCue.fieldState
          this._state.transitionProgress = 1.0
          this._transition.active = false
        } else {
          this._transition.active = true
          this._transition.fromField = this._state.fieldState || 'DARK_VOID'
          this._transition.toField = activeCue.fieldState
          this._transition.startTime = syncTime
          this._transition.duration = activeCue.crossfadeIn
        }

        if (activeCue.postFxPreset === 'DROP_IMPACT') {
          this._state.postFx.zoomPunch = 0.095
          this._state.postFx.chromaAmount = 3.2
          this._state.postFx.glitchAmount = 0.78
          this._state.postFx.speedBlur = 0.85
          this._state.postFx.lightLeak = activeCue.signatureMoment ? 0.9 : 0.45
          this._state.postFx.invertFlash = activeCue.signatureMoment ? 0.55 : 0.18
          this._state.postFx.impactFrame = activeCue.impactFrames ? 0.92 : 0.0
          this._state.postFx.shakeX = (Math.random() - 0.5) * 0.022
          this._state.postFx.shakeY = (Math.random() - 0.5) * 0.022
        } else if (activeCue.postFxPreset === 'DROP_PUNCH') {
          this._state.postFx.zoomPunch = 0.065
          this._state.postFx.chromaAmount = 2.0
          this._state.postFx.glitchAmount = 0.42
          this._state.postFx.speedBlur = 0.5
        } else if (activeCue.postFxPreset === 'CINEMA_SWELL') {
          this._state.postFx.zoomPunch = 0.018
          this._state.postFx.lightLeak = 0.48
          this._state.postFx.chromaAmount = 0.2
          this._state.postFx.glitchAmount = 0
          this._state.postFx.impactFrame = 0
        }

        this._lastCue = activeCue
      }

      if (activeCue && !isLive) {
        const sampled = this._sampleEnvelopeAt(syncTime)
        const energy = sampled ? sampled.rms : this._state.normRms || 0.4
        this._state.intensity = Math.min(1, activeCue.intensity * 0.6 + energy * 0.55)
      }
    }

    // 3. Smooth Shader Crossfade
    if (this._transition.active && !isLive) {
      let t = (syncTime - this._transition.startTime) / Math.max(0.01, this._transition.duration)
      if (t >= 1.0) {
        t = 1.0
        this._transition.active = false
        this._state.fieldState = this._transition.toField
        this._state.prevFieldState = this._transition.toField
        this._state.transitionProgress = 1.0
      } else {
        this._state.prevFieldState = this._transition.fromField
        this._state.fieldState = this._transition.toField
        this._state.transitionProgress = t
      }
    }

    // 3b. Smooth DJ Crossfade Palette Blend
    if (
      this._state.djMixing &&
      Array.isArray(this._state.djOutPalette) &&
      Array.isArray(this._state.djTargetPalette)
    ) {
      const u = Math.min(1, Math.max(0, (this._state.djMixProgress || 0) * 2))
      this._state.palette = this._state.djOutPalette.map((outRgb, i) => {
        const tgt = this._state.djTargetPalette[i] || outRgb
        return [
          outRgb[0] + (tgt[0] - outRgb[0]) * u,
          outRgb[1] + (tgt[1] - outRgb[1]) * u,
          outRgb[2] + (tgt[2] - outRgb[2]) * u
        ]
      })
    }

    // 4. Exact Beat-Grid & Bar-Phase Tracking
    if (this._beatGrid.length > 1 && !isLive) {
      let nextIdx = -1
      for (let i = 0; i < this._beatGrid.length; i++) {
        if (this._beatGrid[i] > syncTime) {
          nextIdx = i
          break
        }
      }

      if (nextIdx > 0) {
        const nextBeat = this._beatGrid[nextIdx]
        const prevBeat = this._beatGrid[nextIdx - 1]
        const beatSpan = Math.max(0.1, nextBeat - prevBeat)
        const beatPhase = Math.max(0, Math.min(1, (syncTime - prevBeat) / beatSpan))
        this._state.beatPhase = beatPhase
        this._state.barPhase = (((nextIdx - 1) % 4) + beatPhase) / 4
        this._state.beatPulse = Math.pow(1.0 - beatPhase, 2.8)

        if (nextIdx - 1 !== this._lastBeatIndex) {
          this._lastBeatIndex = nextIdx - 1
          this._state.onBeat = true
          this._state.beatCount++
          this._triggerBeatEditFx()
        } else {
          this._state.onBeat = false
        }
      } else {
        this._state.beatPulse = Math.max(0, this._state.beatPulse - dt * 5.0)
        this._state.onBeat = false
      }
    } else if (isLive && this._state.onBeat) {
      this._triggerBeatEditFx()
    }

    // 5. Step Monotonic Flow Envelopes
    const pre = !isLive ? this._sampleEnvelopeAt(syncTime) : null
    const targetBands = pre
      ? {
          subBass: pre.subBass * 0.65 + (this._state.normSubBass || 0) * 0.35,
          bass: pre.bass * 0.65 + (this._state.normBass || 0) * 0.35,
          mid: pre.mid * 0.65 + (this._state.normMid || 0) * 0.35,
          vocalMid: pre.vocalMid * 0.65 + (this._state.normVocalMid || 0) * 0.35,
          treble: pre.treble * 0.65 + (this._state.normTreble || 0) * 0.35
        }
      : null

    this._state.stepEnvelopes(dt, targetBands)
    this._prevSyncTime = syncTime

    // 6. Update Lyric Stage first so shader center focal dimming knows if lyrics are active
    if (this._lyricRenderer) this._lyricRenderer.update(this._state, syncTime)
    const dimTarget = this._state.lyricActive && this._state.sectionType !== 'Drop' ? 0.38 : 0.0
    this._state.centerDim += (dimTarget - (this._state.centerDim || 0)) * Math.min(1, dt * 5.0)

    // 7. Render Layered Pipeline: WebGL Field -> PostFX -> Lasers -> Gawx/Anime Motion
    if (this._postFxRenderer) this._postFxRenderer.bind()
    if (this._fieldRenderer) this._fieldRenderer.render(this._state, elapsed)
    if (this._postFxRenderer) {
      this._postFxRenderer.unbind()
      this._postFxRenderer.render(this._state, elapsed)
    }
    if (this._laserRenderer) this._laserRenderer.render(this._state, elapsed)
    if (this._motionRenderer) this._motionRenderer.render(this._state, dt)

    this._syncDomCameraFx()

    if (this._onHudUpdate && this._frameCount % 6 === 0) {
      this._onHudUpdate(this._state, syncTime)
    }

    this._decayPostFx(dt)
  }

  _triggerBeatEditFx() {
    const fx = this._state.postFx
    const isDrop = this._state.sectionType === 'Drop'
    const isCalm =
      this._state.sectionType === 'Breakdown' ||
      this._state.sectionType === 'Outro' ||
      this._state.genre === 'ROMANTIC' ||
      this._state.genre === 'ACOUSTIC'

    const inten = this._state.intensity || 0.6
    const lyricDamp = this._state.lyricActive && !isDrop ? 0.4 : 1.0

    if (isDrop && !isCalm) {
      fx.zoomPunch = Math.max(fx.zoomPunch, 0.05 + inten * 0.04)
      fx.chromaAmount = Math.max(fx.chromaAmount, 1.4 + inten * 1.4)
      fx.shakeX = (Math.random() - 0.5) * 0.014 * inten
      fx.shakeY = (Math.random() - 0.5) * 0.014 * inten
      if (this._state.beatCount % 4 === 0) {
        fx.speedBlur = Math.max(fx.speedBlur, 0.45)
        fx.glitchAmount = Math.max(fx.glitchAmount, 0.35)
      }
      if (this._state.beatCount % 16 === 0 && this._state.signatureMoment) {
        fx.lightLeak = Math.max(fx.lightLeak, 0.72)
      }
    } else if (!isCalm) {
      fx.zoomPunch = Math.max(fx.zoomPunch, (0.022 + inten * 0.02) * lyricDamp)
      fx.chromaAmount = Math.max(fx.chromaAmount, (0.45 + inten * 0.5) * lyricDamp)
    } else {
      fx.zoomPunch = Math.max(fx.zoomPunch, 0.012 * lyricDamp)
    }
  }

  _syncDomCameraFx() {
    const fx = this._state.postFx
    const tx = (fx.shakeX || 0) * 620
    const ty = (fx.shakeY || 0) * 620

    // Keep canvases transform-free (GPU PostFxRenderer already handles subpixel shake/zoom)
    // and only update CSS vars inside #lyric-layer so mix-blend-mode never isolates.
    if (this._lyricLayerEl) {
      this._lyricLayerEl.style.setProperty('--cam-tx', `${(tx * 0.35).toFixed(1)}px`)
      this._lyricLayerEl.style.setProperty('--cam-ty', `${(ty * 0.35).toFixed(1)}px`)
    }
  }

  _decayPostFx(dt) {
    const fx = this._state.postFx
    const fast = Math.min(1, dt * 11.5)
    const med = Math.min(1, dt * 7.5)
    const slow = Math.min(1, dt * 3.5)

    fx.zoomPunch *= 1 - fast
    if (fx.zoomPunch < 0.0008) fx.zoomPunch = 0

    fx.chromaAmount *= 1 - fast
    if (fx.chromaAmount < 0.005) fx.chromaAmount = 0

    fx.shakeX *= 1 - fast
    fx.shakeY *= 1 - fast
    if (Math.abs(fx.shakeX) < 0.0002) fx.shakeX = 0
    if (Math.abs(fx.shakeY) < 0.0002) fx.shakeY = 0

    fx.glitchAmount *= 1 - fast
    if (fx.glitchAmount < 0.005) fx.glitchAmount = 0

    fx.speedBlur *= 1 - med
    if (fx.speedBlur < 0.005) fx.speedBlur = 0

    fx.invertFlash *= 1 - dt * 18
    if (fx.invertFlash < 0.01) fx.invertFlash = 0

    fx.impactFrame *= 1 - Math.min(1, dt * 32)
    if (fx.impactFrame < 0.02) fx.impactFrame = 0

    fx.lightLeak *= 1 - slow
    if (fx.lightLeak < 0.005) fx.lightLeak = 0
  }

  get frameCount() { return this._frameCount }
  get isShowActive() { return this._showActive }
}
