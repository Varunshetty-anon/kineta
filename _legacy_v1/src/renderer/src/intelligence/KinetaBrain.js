import { SongDNAProfiler } from '../show/SongDNAProfiler.js'
import { AestheticEngine } from '../show/AestheticEngine.js'
import { ShowDirector } from '../show/ShowDirector.js'

/**
 * KinetaBrain — Contextual Self-Training Aesthetic & Waveform Intelligence Engine
 *
 * Persists learned aesthetic weights via Electron Desktop IPC (`kineta-brain-v1.json`)
 * or `localStorage`, and fuses:
 * 1. Waveform contours & spectral dynamics (`crestFactor`, `warmthRatio`, `harmonicSustainAvg`)
 * 2. Cloud producer tags (`cloudMood`, `cloudBpm`)
 * 3. Lyric semantic mood (`INTIMATE_VELVET`, `MELANCHOLY_NOIR`, `EUPHORIC_LIFT`, `KINETIC_POWER`, `ORGANIC_EARTH`)
 * 4. Learned user bandit feedback weights + strict anti-repetition scene memory
 */

const STORAGE_KEY = 'kineta_brain_weights_v1'

const DEFAULT_BRAIN_STATE = {
  trainedTrackCount: 0,
  positiveFeedbackCount: 0,
  userWarmthBias: 0, // -0.25 .. +0.25
  userIntensityBias: 0, // -0.25 .. +0.25
  moodSceneAffinity: {}, // { "MOOD:SCENE": floatWeight }
  recentBlueprints: []
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v))
}

function shiftRgbTemp(rgb, warmthDelta = 0) {
  if (!Array.isArray(rgb)) return rgb
  const r = clamp(rgb[0] + warmthDelta * 0.14, 0, 1)
  const g = clamp(rgb[1] + warmthDelta * 0.03, 0, 1)
  const b = clamp(rgb[2] - warmthDelta * 0.14, 0, 1)
  return [Number(r.toFixed(3)), Number(g.toFixed(3)), Number(b.toFixed(3))]
}

function adjustPaletteMood(pal, warmthDelta = 0) {
  if (!pal || Math.abs(warmthDelta) < 0.02) return pal
  const toHex = (c) =>
    Math.max(0, Math.min(255, Math.round(c * 255)))
      .toString(16)
      .padStart(2, '0')
  const c1 = shiftRgbTemp(pal.c1, warmthDelta)
  const c2 = shiftRgbTemp(pal.c2, warmthDelta)
  const c3 = pal.c3
  const c4 = pal.c4
  return {
    ...pal,
    c1,
    c2,
    c3,
    c4,
    hex1: `#${toHex(c1[0])}${toHex(c1[1])}${toHex(c1[2])}`,
    hex2: `#${toHex(c2[0])}${toHex(c2[1])}${toHex(c2[2])}`
  }
}

export class KinetaBrain {
  constructor() {
    this._state = { ...DEFAULT_BRAIN_STATE, moodSceneAffinity: {}, recentBlueprints: [] }
    this._loaded = false
  }

  get trainedCount() {
    return (this._state.trainedTrackCount || 0) + (this._state.positiveFeedbackCount || 0)
  }

  async init() {
    if (this._loaded) return
    let loaded = null
    try {
      if (typeof window !== 'undefined' && window.pulse?.loadBrain) {
        loaded = await window.pulse.loadBrain()
      } else if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (raw) loaded = JSON.parse(raw)
      }
    } catch {
      /* start fresh */
    }
    if (loaded && typeof loaded === 'object') {
      this._state = {
        ...DEFAULT_BRAIN_STATE,
        ...loaded,
        moodSceneAffinity: loaded.moodSceneAffinity || {},
        recentBlueprints: Array.isArray(loaded.recentBlueprints) ? loaded.recentBlueprints : []
      }
    }
    this._loaded = true
  }

  async _persist() {
    try {
      if (typeof window !== 'undefined' && window.pulse?.saveBrain) {
        await window.pulse.saveBrain(this._state)
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this._state))
      }
    } catch {
      /* ignore */
    }
  }

  /**
   * Computes GPU Shader Atmosphere Mode (0..4) purely from genre, lyric mood, and DNA.
   * Zero Canvas polygons — rendered in-shader per pixel.
   */
  _selectAtmosphereMode(genre, lyricMood, dna) {
    if (genre === 'ROMANTIC' || lyricMood === 'INTIMATE_VELVET') return 1 // Soft Cinema Bokeh
    if (genre === 'ACOUSTIC' || lyricMood === 'ORGANIC_EARTH') return 2 // Warm Sunbeam Mist
    if (lyricMood === 'EUPHORIC_LIFT' || genre === 'POP') return 4 // Anamorphic Lens Streak
    if (genre === 'ROCK' || genre === 'ELECTRONIC') return dna.aggression > 0.55 ? 3 : 4 // Volumetric God-Rays / Flares
    if (genre === 'HIP_HOP') return 2
    return 1
  }

  /**
   * Fuses Waveform, Cloud Metadata, Lyric Mood & Bandit Weights into a Bespoke Visual Blueprint.
   */
  synthesizeShowBlueprint(track = {}, analysisData = {}, genreResult = 'POP', coverTheme = null, lyrics = null, sections = []) {
    const genre = typeof genreResult === 'string' ? genreResult : genreResult?.genre || 'POP'
    const stats = analysisData?.stats || {}
    const lyricMood = lyrics?.mood || { lyricThemeMood: 'NEUTRAL', lyricEnergy: 0.5, sentimentWarmth: 0.5 }
    const seed = Math.abs(
      String(track.title || 'K')
        .split('')
        .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 17)
    )

    // Cross-modulate genre aesthetics with Cover Palette + Cloud Mood + Lyric Sentiment
    const basePack = AestheticEngine.selectForTrack(
      stats,
      genre,
      seed,
      coverTheme?.concertPalette || null
    )

    const cloudMood = String(track.cloudMood || '').toLowerCase()
    let warmthShift = (lyricMood.sentimentWarmth - 0.5) * 0.7 + (this._state.userWarmthBias || 0)
    if (/(warm|love|chill|romantic|dream|sunny)/.test(cloudMood)) warmthShift += 0.25
    if (/(dark|sad|aggressive|brooding|melancholy)/.test(cloudMood)) warmthShift -= 0.28
    warmthShift = clamp(warmthShift, -0.5, 0.5)

    const tunedPrimary = adjustPaletteMood(basePack.primaryPalette, warmthShift)
    const tunedClimax = adjustPaletteMood(basePack.climaxPalette, warmthShift * 0.7)

    // Pick scenes boosted by learned contextual bandit affinity & waveform sustain
    const pool = SongDNAProfiler.getPoolForGenre(genre)
    const sustain = stats.harmonicSustainAvg ?? 0.5
    const pickBest = (candidates, fallback, slot) => {
      let best = fallback
      let bestScore = -Infinity
      for (let i = 0; i < candidates.length; i++) {
        const sc = candidates[i]
        const key = `${lyricMood.lyricThemeMood}:${sc}`
        const aff = this._state.moodSceneAffinity[key] || 0
        const recentPenalty = this._state.recentBlueprints.includes(`${slot}:${sc}`) ? 1.8 : 0
        const waveformFit =
          sustain > 0.55 && /(AURORA|BREATH|INK|CAUSTICS|SOLAR)/.test(sc)
            ? 0.9
            : sustain <= 0.55 && /(PLASMA|MOLTEN|PULSE|CONCERT)/.test(sc)
              ? 0.9
              : 0.2
        const total = aff + waveformFit - recentPenalty + ((seed + i * 19) % 10) * 0.05
        if (total > bestScore) {
          bestScore = total
          best = sc
        }
      }
      return best
    }

    const learnedScenes = {
      ...basePack.scenes,
      calm: pickBest(pool.calm, basePack.scenes.calm, 'calm'),
      groove: pickBest(pool.groove, basePack.scenes.groove, 'groove'),
      drop: pickBest(pool.drop, basePack.scenes.drop, 'drop')
    }

    const dna = basePack.dna || { warmth: 0.5, intimacy: 0.5, aggression: 0.5, euphoria: 0.5 }
    const atmosphereMode = this._selectAtmosphereMode(genre, lyricMood.lyricThemeMood, dna)

    const aesthetic = {
      ...basePack,
      scenes: learnedScenes,
      primaryPalette: tunedPrimary,
      climaxPalette: tunedClimax,
      atmosphereMode,
      lyricMood: lyricMood.lyricThemeMood,
      cloudMood: track.cloudMood || '',
      baseSpeed: clamp(
        (basePack.baseSpeed || 0.8) + (lyricMood.lyricEnergy - 0.5) * 0.16 + (this._state.userIntensityBias || 0),
        0.48,
        1.25
      )
    }

    // Track recent blueprint slots so consecutive songs avoid repetition
    this._state.trainedTrackCount = (this._state.trainedTrackCount || 0) + 1
    this._state.recentBlueprints.push(`calm:${learnedScenes.calm}`, `groove:${learnedScenes.groove}`, `drop:${learnedScenes.drop}`)
    while (this._state.recentBlueprints.length > 18) this._state.recentBlueprints.shift()

    // Generate timeline via ShowDirector bound to learned Aesthetic + Song Sections
    const director = new ShowDirector({ palette: [] })
    const timeline = director.generateCues(
      sections,
      genreResult,
      seed,
      analysisData.beatGrid || [],
      aesthetic
    )

    // Annotate cues with in-shader GPU atmosphereMode & lyric-density restraint
    const lyricLines = lyrics?.lines || []
    for (const cue of timeline) {
      cue.atmosphereMode = cue.sectionType === 'Drop' && aesthetic.gentle ? 1 : atmosphereMode
      const overlappingVocals = lyricLines.filter(
        (l) => l.endTime > cue.startTime && l.startTime < cue.endTime
      ).length
      if (overlappingVocals > 0 && cue.sectionType !== 'Drop') {
        // Keep vocal storytelling velvety & unhurried
        cue.variation.speed = Number((cue.variation.speed * 0.85).toFixed(2))
      }
    }

    this._persist()
    return { aesthetic, timeline }
  }

  /**
   * Self-Training Bandit Update: reinforces scene/mood affinities & warmth/energy preferences
   * when user Likes a song, plays it cleanly to >60%, or opens Show Mode on it.
   */
  recordFeedback(track, signalType = 'PLAY_COMPLETE') {
    if (!track?.aesthetic) return
    const weight = signalType === 'LIKE' ? 0.45 : signalType === 'SHOW_OPEN' ? 0.3 : 0.2
    const mood = track.aesthetic.lyricMood || 'NEUTRAL'
    const scenes = track.aesthetic.scenes || {}

    for (const sc of [scenes.calm, scenes.groove, scenes.drop]) {
      if (!sc) continue
      const key = `${mood}:${sc}`
      this._state.moodSceneAffinity[key] = clamp((this._state.moodSceneAffinity[key] || 0) + weight, -1, 4.0)
    }

    const dna = track.aesthetic.dna || {}
    if (dna.warmth !== undefined) {
      this._state.userWarmthBias = clamp(
        (this._state.userWarmthBias || 0) * 0.9 + (dna.warmth - 0.5) * 0.08 * weight,
        -0.25,
        0.25
      )
    }
    if (dna.aggression !== undefined) {
      this._state.userIntensityBias = clamp(
        (this._state.userIntensityBias || 0) * 0.9 + (dna.aggression - 0.5) * 0.08 * weight,
        -0.25,
        0.25
      )
    }

    this._state.positiveFeedbackCount = (this._state.positiveFeedbackCount || 0) + 1
    this._persist()
  }
}
