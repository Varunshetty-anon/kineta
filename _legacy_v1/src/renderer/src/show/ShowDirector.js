import { PaletteLibrary } from './palette/PaletteLibrary.js'
import { AestheticEngine } from './AestheticEngine.js'
import { FIELD_STATE_NAMES } from './field/FieldRenderer.js'
import { LASER_MODES } from './laser/LaserRenderer.js'

/**
 * ShowDirector — Cohesive Aesthetic-Driven Concert & AMV Director
 *
 * Instead of picking random disconnected shaders every 4 seconds, ShowDirector locks
 * each track to ONE cohesive AestheticPack (from AestheticEngine), maintaining:
 * - 1 primary palette + 1 climax drop palette (zero visual whiplash)
 * - 1 coherent family of scenes mapped strictly to musical structure
 * - Bar/phrase-aligned smooth crossfades in verses and hard downbeat letterbox slams on Drops
 */

export class ShowDirector {
  constructor(sharedState) {
    this._state = sharedState
    this._cues = []
    this._aesthetic = null
    this._isLive = false

    this._liveLastSwitch = 0
    this._liveDropUntil = 0
    this._liveAestheticIdx = 0
    this._liveBaselineRms = 0.15

    this.syncOffset = 0.025
  }

  setTimeline(timeline, aesthetic = null) {
    this._cues = Array.isArray(timeline) ? timeline : []
    this._aesthetic = aesthetic
    this._isLive = false
  }

  get cues() {
    return this._cues
  }

  get aesthetic() {
    return this._aesthetic
  }

  setLiveMode(isLive) {
    this._isLive = isLive
    this._liveLastSwitch = 0
    this._liveDropUntil = 0
    if (isLive) {
      const pack = AestheticEngine.selectForTrack({ avgTempo: 124 }, 'ELECTRONIC', 101)
      this._applyAestheticToState(pack, 'Groove', pack.scenes.groove, pack.lasers.groove)
    }
  }

  _applyAestheticToState(pack, sectionType, fieldState, laserState) {
    const p = pack.primaryPalette || PaletteLibrary[0]
    this._state.genre = p.genre || 'ELECTRONIC'
    this._state.aestheticId = pack.id
    this._state.aestheticLabel = pack.label
    this._state.motionStyle = pack.motionStyle
    this._state.lyricTheme = pack.lyricTheme
    this._state.letterboxTarget = sectionType === 'Drop' ? 0 : pack.letterboxRatio
    this._state.halftoneTarget = pack.halftone
    this._state.impactFramesEnabled = !!pack.impactFrames
    this._state.sectionType = sectionType
    this._state.lyricMode = sectionType === 'Drop' ? 'HIDDEN' : 'FULL_KINETIC'
    this._state.fieldState = fieldState
    this._state.prevFieldState = fieldState
    this._state.laserState = laserState
    this._state.palette = [p.c1, p.c2, p.c3, p.c4]
    this._state.paletteHex = [p.hex1, p.hex2, p.hex3, p.hex4]
  }

  getCueAt(currentTime) {
    if (this._isLive) {
      this._updateAutoVJ(currentTime)
      return null
    }

    if (this._cues.length === 0) return null

    let low = 0
    let high = this._cues.length - 1
    let activeCue = this._cues[0]

    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      const cue = this._cues[mid]
      if (currentTime >= cue.startTime && currentTime < cue.endTime) {
        activeCue = cue
        break
      } else if (currentTime < cue.startTime) {
        high = mid - 1
      } else {
        low = mid + 1
        activeCue = cue
      }
    }

    return activeCue
  }

  /**
   * Generates a cohesive, phrase-aligned show timeline strictly bound to the song's AestheticPack.
   */
  generateCues(sections, genreInput, trackSeed = 1337, beatGrid = [], aestheticPack = null) {
    const genre = typeof genreInput === 'string' ? genreInput : genreInput?.genre || 'POP'
    const pack =
      aestheticPack || AestheticEngine.selectForTrack({ avgTempo: 120 }, genre, trackSeed)
    this._aesthetic = pack

    const cues = []
    let cueCounter = 0

    const baseSpd = pack.baseSpeed || 0.9
    const makeVariation = (idx, sectionType) => {
      const s = (trackSeed * 31 + idx * 97) % 10000
      const isDrop = sectionType === 'Drop'
      return {
        seed: s,
        speed: isDrop ? baseSpd * (1.16 + (s % 4) * 0.05) : baseSpd * (0.85 + (s % 4) * 0.04),
        angle: ((s % 180) * Math.PI) / 180,
        density: 0.85 + (s % 4) * 0.12,
        fixtureMask: isDrop ? 0b11111111 : 0b00111111
      }
    }

    // Snap subdivision splits to 8-beat phrase downbeats for natural video editing cadence
    const findNextPhraseSplit = (tStart, tEnd, targetDur) => {
      const ideal = tStart + targetDur
      if (ideal >= tEnd - 1.5) return tEnd
      if (!beatGrid || beatGrid.length < 8) return ideal

      let bestBeat = ideal
      let bestDist = Infinity
      for (let b = 0; b < beatGrid.length; b += 8) {
        const bt = beatGrid[b]
        if (bt > tStart + 3.0 && bt < tEnd - 1.5) {
          const d = Math.abs(bt - ideal)
          if (d < bestDist) {
            bestDist = d
            bestBeat = bt
          }
        }
      }
      return bestDist < 2.8 ? bestBeat : ideal
    }

    let lastField = null

    const emitCue = (opts) => {
      const prevPalette = cues.length > 0 ? cues[cues.length - 1].palette : null
      const field =
        opts.fieldState === lastField && opts.altFieldState ? opts.altFieldState : opts.fieldState
      lastField = field

      // Keep palette coherent: use primaryPalette on calm/verse/build, climaxPalette on drops
      const palette = opts.useClimaxPalette ? pack.climaxPalette : pack.primaryPalette
      // If crossfading between identical palettes & fields, keep continuous smoothness
      const crossfadeIn =
        prevPalette && opts.crossfadeIn > 0 && prevPalette.id === palette.id
          ? opts.crossfadeIn
          : opts.crossfadeIn

      cues.push({
        startTime: opts.startTime,
        endTime: opts.endTime,
        sectionType: opts.sectionType,
        fieldState: field,
        laserState: opts.laserState,
        palette,
        crossfadeIn,
        intensity: opts.intensity,
        lyricMode: opts.lyricMode,
        postFxPreset: opts.postFxPreset,
        signatureMoment: opts.signatureMoment || null,
        aestheticId: pack.id,
        aestheticLabel: pack.label,
        motionStyle: pack.motionStyle,
        lyricTheme: pack.lyricTheme,
        letterboxTarget: opts.letterboxTarget,
        halftone: pack.halftone,
        impactFrames: pack.impactFrames,
        variation: makeVariation(cueCounter++, opts.sectionType)
      })
    }

    for (let i = 0; i < sections.length; i++) {
      const section = sections[i]
      const dur = section.endTime - section.startTime
      if (dur <= 0.05) continue
      const type = section.sectionType

      if (type === 'Intro') {
        emitCue({
          startTime: section.startTime,
          endTime: section.endTime,
          sectionType: 'Intro',
          fieldState: pack.scenes.intro,
          laserState: 'OFF',
          useClimaxPalette: false,
          crossfadeIn: 1.8,
          intensity: Math.max(0.32, section.intensity),
          lyricMode: 'CALM_STORY',
          postFxPreset: 'CALM',
          letterboxTarget: pack.letterboxRatio * 1.15
        })
        continue
      }

      if (type === 'Buildup') {
        emitCue({
          startTime: section.startTime,
          endTime: section.endTime,
          sectionType: 'Buildup',
          fieldState: pack.scenes.build,
          altFieldState: 'COMPRESSION',
          laserState: pack.lasers.groove,
          useClimaxPalette: false,
          crossfadeIn: 1.0,
          intensity: Math.max(0.65, section.intensity),
          lyricMode: 'ANTICIPATION',
          postFxPreset: 'BUILD_PEAK',
          letterboxTarget: pack.letterboxRatio * 1.35
        })
        continue
      }

      if (type === 'PreDrop') {
        const gentle = !!pack.gentle || genre === 'ROMANTIC' || genre === 'ACOUSTIC'
        emitCue({
          startTime: section.startTime,
          endTime: section.endTime,
          sectionType: 'PreDrop',
          fieldState: gentle ? pack.scenes.calm : 'NEGATIVE_SPACE',
          laserState: 'OFF',
          useClimaxPalette: false,
          crossfadeIn: gentle ? 0.8 : 0.0,
          intensity: gentle ? 0.42 : 0.22,
          lyricMode: gentle ? 'CALM_STORY' : 'HIDDEN',
          postFxPreset: gentle ? 'CALM' : 'VACUUM',
          letterboxTarget: gentle ? pack.letterboxRatio : Math.min(0.14, pack.letterboxRatio * 1.6)
        })
        continue
      }

      if (type === 'Drop') {
        const gentle = !!pack.gentle || genre === 'ROMANTIC' || genre === 'ACOUSTIC'
        if (gentle) {
          // Romantic / Acoustic climaxes swell organically with zero whiteout flashes or harsh cuts
          emitCue({
            startTime: section.startTime,
            endTime: section.endTime,
            sectionType: 'Drop',
            fieldState: section.isPeak ? pack.scenes.peak : pack.scenes.drop,
            altFieldState: pack.scenes.groove,
            laserState: pack.lasers.drop,
            useClimaxPalette: true,
            crossfadeIn: 1.4,
            intensity: Math.max(0.74, section.intensity),
            lyricMode: 'CALM_STORY',
            postFxPreset: 'CINEMA_SWELL',
            letterboxTarget: pack.letterboxRatio * 0.65
          })
          continue
        }

        // High-energy Drop: crisp impact opener -> climax drop scene
        if (section.isPeak && dur > 2.8) {
          const impactEnd = Math.min(section.endTime, section.startTime + 0.5)
          emitCue({
            startTime: section.startTime,
            endTime: impactEnd,
            sectionType: 'Drop',
            fieldState: pack.impactFrames ? 'HORIZON_BREAK' : 'WHITEOUT',
            laserState: pack.lasers.drop,
            useClimaxPalette: true,
            crossfadeIn: 0.0,
            intensity: 1.0,
            lyricMode: 'HIDDEN',
            postFxPreset: 'DROP_IMPACT',
            signatureMoment: pack.label,
            letterboxTarget: 0.0
          })
          emitCue({
            startTime: impactEnd,
            endTime: section.endTime,
            sectionType: 'Drop',
            fieldState: pack.scenes.peak,
            altFieldState: pack.scenes.drop,
            laserState: pack.lasers.drop,
            useClimaxPalette: true,
            crossfadeIn: 0.0,
            intensity: 1.0,
            lyricMode: 'HIDDEN',
            postFxPreset: 'DROP_PUNCH',
            signatureMoment: pack.label,
            letterboxTarget: 0.0
          })
        } else {
          let t = section.startTime
          let sub = 0
          while (t < section.endTime - 0.1) {
            const tEnd = findNextPhraseSplit(t, section.endTime, 8.0)
            emitCue({
              startTime: t,
              endTime: tEnd,
              sectionType: 'Drop',
              fieldState: sub % 2 === 0 ? pack.scenes.drop : pack.scenes.peak,
              altFieldState: pack.scenes.groove,
              laserState: sub % 2 === 0 ? pack.lasers.drop : pack.lasers.groove,
              useClimaxPalette: true,
              crossfadeIn: sub === 0 ? 0.0 : 0.45,
              intensity: Math.max(0.88, section.intensity),
              lyricMode: 'HIDDEN',
              postFxPreset: sub === 0 ? 'DROP_IMPACT' : 'DROP_PUNCH',
              letterboxTarget: 0.0
            })
            t = tEnd
            sub++
          }
        }
        continue
      }

      if (type === 'Breakdown') {
        emitCue({
          startTime: section.startTime,
          endTime: section.endTime,
          sectionType: 'Breakdown',
          fieldState: pack.scenes.breakdown,
          altFieldState: pack.scenes.calm,
          laserState: 'OFF',
          useClimaxPalette: false,
          crossfadeIn: 2.0,
          intensity: Math.max(0.38, section.intensity),
          lyricMode: 'CALM_STORY',
          postFxPreset: 'CALM',
          letterboxTarget: pack.letterboxRatio
        })
        continue
      }

      if (type === 'Outro' || type === 'End') {
        emitCue({
          startTime: section.startTime,
          endTime: section.endTime,
          sectionType: type,
          fieldState: type === 'End' ? 'BLACKOUT' : pack.scenes.outro,
          laserState: type === 'End' ? 'OFF' : pack.lasers.calm,
          useClimaxPalette: false,
          crossfadeIn: 1.8,
          intensity: type === 'End' ? 0.15 : 0.45,
          lyricMode: type === 'End' ? 'HIDDEN' : 'CALM_STORY',
          postFxPreset: 'CALM',
          letterboxTarget: pack.letterboxRatio * 1.25
        })
        continue
      }

      // Verse / Groove — smooth 12s+ phrase-aligned transitions; calm passes keep stage laser-free for vocal focus
      let t = section.startTime
      let sub = 0
      while (t < section.endTime - 0.1) {
        const tEnd = findNextPhraseSplit(t, section.endTime, 12.0)
        const useCalm = sub % 2 === 1
        emitCue({
          startTime: t,
          endTime: tEnd,
          sectionType: type,
          fieldState: useCalm ? pack.scenes.calm : pack.scenes.groove,
          altFieldState: pack.scenes.intro,
          laserState: useCalm ? 'OFF' : pack.lasers.groove,
          useClimaxPalette: false,
          crossfadeIn: 2.2,
          intensity: section.intensity,
          lyricMode: 'FULL_KINETIC',
          postFxPreset: 'GROOVE',
          letterboxTarget: pack.letterboxRatio
        })
        t = tEnd
        sub++
      }
    }

    if (cues.length === 0) {
      emitCue({
        startTime: 0,
        endTime: 300,
        sectionType: 'Groove',
        fieldState: pack.scenes.groove,
        laserState: pack.lasers.groove,
        useClimaxPalette: false,
        crossfadeIn: 0.8,
        intensity: 0.72,
        lyricMode: 'FULL_KINETIC',
        postFxPreset: 'GROOVE',
        letterboxTarget: pack.letterboxRatio
      })
    }

    return cues
  }

  getRandomScenePair(genre = 'ELECTRONIC') {
    const validFields = FIELD_STATE_NAMES.filter((f) => f !== 'BLACKOUT' && f !== 'NEGATIVE_SPACE')
    const nextField = validFields[Math.floor(Math.random() * validFields.length)]
    const nextLaser = LASER_MODES[Math.floor(Math.random() * LASER_MODES.length)]
    const pack = AestheticEngine.selectForTrack({ avgTempo: 125 }, genre, Math.floor(Math.random() * 1000))
    return { fieldState: nextField, laserState: nextLaser, palette: pack.climaxPalette }
  }

  _updateAutoVJ(time) {
    const st = this._state
    this._liveBaselineRms = this._liveBaselineRms * 0.992 + (st.normRms || 0) * 0.008

    const isDropHit =
      (st.kickHit > 0.84 || st.normBass > 0.9) &&
      st.normFlux > 0.52 &&
      time - this._liveLastSwitch > 3.0

    if (isDropHit) {
      this._liveLastSwitch = time
      this._liveDropUntil = time + 6.0
      const genres = ['ELECTRONIC', 'HIP_HOP', 'ROCK', 'POP']
      const g = genres[this._liveAestheticIdx++ % genres.length]
      const pack = AestheticEngine.selectForTrack({ avgTempo: 128, avgBassEnergy: 0.6 }, g, Math.floor(time))
      const p = pack.climaxPalette

      st.sectionType = 'Drop'
      st.letterboxTarget = 0
      st.aestheticId = pack.id
      st.aestheticLabel = pack.label
      st.motionStyle = pack.motionStyle
      st.halftoneTarget = pack.halftone
      st.impactFramesEnabled = pack.impactFrames
      st.prevFieldState = st.fieldState
      st.fieldState = pack.scenes.drop
      st.transitionProgress = 1.0
      st.laserState = pack.lasers.drop
      st.palette = [p.c1, p.c2, p.c3, p.c4]
      st.paletteHex = [p.hex1, p.hex2, p.hex3, p.hex4]
      st.postFx.zoomPunch = 0.08
      st.postFx.chromaAmount = 2.6
      st.postFx.impactFrame = pack.impactFrames ? 0.9 : 0
      return
    }

    if (time > this._liveDropUntil && time - this._liveLastSwitch > 8.5) {
      this._liveLastSwitch = time
      const calm = st.normRms < this._liveBaselineRms * 0.92
      const pack = AestheticEngine.selectForTrack({ avgTempo: 118 }, 'ELECTRONIC', Math.floor(time))
      const p = pack.primaryPalette

      st.sectionType = calm ? 'Breakdown' : 'Groove'
      st.letterboxTarget = pack.letterboxRatio
      st.prevFieldState = st.fieldState
      st.fieldState = calm ? pack.scenes.calm : pack.scenes.groove
      st.transitionProgress = 1.0
      st.laserState = calm ? pack.lasers.calm : pack.lasers.groove
      st.palette = [p.c1, p.c2, p.c3, p.c4]
      st.paletteHex = [p.hex1, p.hex2, p.hex3, p.hex4]
    }
  }
}
