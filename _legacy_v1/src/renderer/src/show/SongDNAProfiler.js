/**
 * SongDNAProfiler — Dynamic Acoustic Song-DNA & Anti-Repetition Scene Synthesizer
 *
 * Profiles every song's acoustic texture (warmth, intimacy, aggression, euphoria,
 * space, dropContrast) and enforces strict genre-pure shader & optical lighting
 * compatibility (e.g., never putting hard club lasers or harsh glitches on
 * Romantic / Acoustic songs), while tracking recent recipes in an anti-repetition
 * ledger so every newly downloaded track receives a fresh, custom visual world.
 */

const LEDGER_KEY = 'kineta_scene_ledger_v1'
const MAX_LEDGER = 20

const GENRE_SAFE_POOLS = {
  ROMANTIC: {
    intro: ['LIGHT_BREATHING', 'HORIZON_GLOW', 'COLOR_WASH'],
    calm: ['AURORA_CURTAIN', 'LIGHT_BREATHING', 'LIQUID_INK_BLOOM', 'SILHOUETTE'],
    groove: ['SOLAR_FLARE_CINEMA', 'COLOR_WASH', 'AURORA_CURTAIN', 'OPEN_FIELD'],
    build: ['HORIZON_GLOW', 'OPEN_FIELD', 'RELEASE'],
    drop: ['SOLAR_FLARE_CINEMA', 'PRISM_CAUSTICS', 'DIGITAL_SUNRISE', 'AURORA_CURTAIN'],
    peak: ['DIGITAL_SUNRISE', 'SOLAR_FLARE_CINEMA', 'PRISM_CAUSTICS'],
    breakdown: ['ECLIPSE_CORONA', 'LIGHT_BREATHING', 'AURORA_CURTAIN'],
    outro: ['RELEASE', 'LIGHT_BREATHING'],
    optics: { calm: 'OFF', groove: 'ANAMORPHIC_BOKEH', drop: 'WARM_HALATION_SWEEP' }
  },
  ACOUSTIC: {
    intro: ['HORIZON_GLOW', 'LIGHT_BREATHING', 'OPEN_FIELD'],
    calm: ['LIQUID_INK_BLOOM', 'LIGHT_BREATHING', 'RELEASE'],
    groove: ['COLOR_WASH', 'SOLAR_FLARE_CINEMA', 'OPEN_FIELD'],
    build: ['HORIZON_GLOW', 'ASCENSION_FIELD'],
    drop: ['DIGITAL_SUNRISE', 'SOLAR_FLARE_CINEMA', 'COLOR_WASH'],
    peak: ['DIGITAL_SUNRISE', 'OPEN_FIELD'],
    breakdown: ['LIGHT_BREATHING', 'RELEASE'],
    outro: ['RELEASE', 'HORIZON_GLOW'],
    optics: { calm: 'OFF', groove: 'SUNBEAM_CAUSTICS', drop: 'WARM_STAGE_WASH' }
  },
  HIP_HOP: {
    intro: ['DARK_VOID', 'SHADOW_FIELD', 'SILHOUETTE'],
    calm: ['SILHOUETTE', 'SHADOW_FIELD', 'ECLIPSE_CORONA'],
    groove: ['MOLTEN_GOLD', 'PLASMA_RIBBONS', 'COMPRESSION', 'CHROMA_WAVE_INTERFERENCE'],
    build: ['COMPRESSION', 'TENSION_HOLD'],
    drop: ['DIAMOND_SHUTTER', 'CONCERT_BLINDERS', 'PULSE_WALL', 'HYPER_PULSE_CORE'],
    peak: ['CONCERT_BLINDERS', 'HYPER_PULSE_CORE', 'SCREEN_EXPANSION'],
    breakdown: ['SHADOW_FIELD', 'SILHOUETTE', 'ECLIPSE_CORONA'],
    outro: ['RELEASE', 'DARK_VOID'],
    optics: { calm: 'OFF', groove: 'STAGE_HAZE_CONES', drop: 'BLINDER_RIMS' }
  },
  ROCK: {
    intro: ['DARK_VOID', 'SHADOW_FIELD', 'HORIZON_GLOW'],
    calm: ['SHADOW_FIELD', 'ECLIPSE_CORONA', 'SILHOUETTE'],
    groove: ['FRACTURE', 'VELOCITY_STREAKS', 'MOLTEN_GOLD', 'COMPRESSION'],
    build: ['TENSION_HOLD', 'COMPRESSION', 'ASCENSION_FIELD'],
    drop: ['HORIZON_BREAK', 'VELOCITY_STREAKS', 'CONCERT_BLINDERS', 'SCREEN_EXPANSION'],
    peak: ['VELOCITY_STREAKS', 'HORIZON_BREAK', 'STADIUM_STROBE_SHUTTER'],
    breakdown: ['SCREEN_COLLAPSE', 'SHADOW_FIELD', 'ECLIPSE_CORONA'],
    outro: ['RELEASE', 'HORIZON_GLOW'],
    optics: { calm: 'OFF', groove: 'ARENA_SPOTLIGHTS', drop: 'CATHEDRAL_GODRAYS' }
  },
  POP: {
    intro: ['AURORA_CURTAIN', 'COLOR_WASH', 'LIGHT_BREATHING'],
    calm: ['PLASMA_RIBBONS', 'LIQUID_INK_BLOOM', 'AURORA_CURTAIN', 'COLOR_WASH'],
    groove: ['PRISM_CAUSTICS', 'PLASMA_RIBBONS', 'CHROMA_WAVE_INTERFERENCE', 'SOLAR_FLARE_CINEMA'],
    build: ['ASCENSION_FIELD', 'HORIZON_GLOW', 'COMPRESSION'],
    drop: ['PULSE_WALL', 'CONCERT_BLINDERS', 'PRISM_CAUSTICS', 'HYPER_PULSE_CORE'],
    peak: ['CONCERT_BLINDERS', 'DIGITAL_SUNRISE', 'HYPER_PULSE_CORE'],
    breakdown: ['SCREEN_COLLAPSE', 'AURORA_CURTAIN', 'LIGHT_BREATHING'],
    outro: ['RELEASE', 'OPEN_FIELD'],
    optics: { calm: 'OFF', groove: 'ANAMORPHIC_BOKEH', drop: 'FESTIVAL_SHEETS' }
  },
  ELECTRONIC: {
    intro: ['DARK_VOID', 'HORIZON_GLOW', 'CYBER_SCANLINES', 'LASER_HAZE_CHAMBER'],
    calm: ['CHROMA_WAVE_INTERFERENCE', 'ECLIPSE_CORONA', 'HORIZON_GLOW', 'LASER_HAZE_CHAMBER'],
    groove: ['LASER_HAZE_CHAMBER', 'PRISM_CAUSTICS', 'PLASMA_RIBBONS', 'CYBER_SCANLINES'],
    build: ['ASCENSION_FIELD', 'COMPRESSION', 'TENSION_HOLD'],
    drop: ['HYPER_PULSE_CORE', 'NEON_HEARTBEAT_GRID', 'SCREEN_EXPANSION', 'DIAMOND_SHUTTER', 'STADIUM_STROBE_SHUTTER'],
    peak: ['STADIUM_STROBE_SHUTTER', 'HYPER_PULSE_CORE', 'CONCERT_BLINDERS'],
    breakdown: ['ECLIPSE_CORONA', 'SCREEN_COLLAPSE', 'HORIZON_GLOW'],
    outro: ['OPEN_FIELD', 'DIGITAL_SUNRISE'],
    optics: { calm: 'OFF', groove: 'ARENA_SPOTLIGHTS', drop: 'FESTIVAL_SHEETS' }
  }
}

let inMemoryLedger = []

function loadLedger() {
  try {
    if (typeof localStorage === 'undefined') return inMemoryLedger
    const raw = localStorage.getItem(LEDGER_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return inMemoryLedger
  }
}

function pushToLedger(sig) {
  const list = loadLedger()
  list.push(sig)
  while (list.length > MAX_LEDGER) list.shift()
  inMemoryLedger = list
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LEDGER_KEY, JSON.stringify(list))
    }
  } catch {
    /* ignore */
  }
}

function clamp01(x) {
  return Math.max(0, Math.min(1, x))
}

export class SongDNAProfiler {
  static getPoolForGenre(genre = 'POP') {
    const g = String(genre || 'POP').toUpperCase()
    return GENRE_SAFE_POOLS[g] || GENRE_SAFE_POOLS.POP
  }

  static analyzeDNA(stats = {}, genreInput = 'POP', seed = 1337) {
    const genre = typeof genreInput === 'string' ? genreInput : genreInput?.genre || 'POP'
    const pool = this.getPoolForGenre(genre)

    const bpm = stats.avgTempo || 120
    const bass = clamp01(stats.avgBassEnergy ?? 0.45)
    const centroid = stats.avgSpectralCentroidHz ?? 1800
    const vocal = clamp01(stats.avgVocalRatio ?? 0.35)
    const crest = stats.crestFactor ?? 1.6
    const dynRange = clamp01(stats.dynamicRange ?? 0.5)
    const warmthRatio = stats.warmthRatio ?? 1.0
    const onsetDensity = stats.onsetDensity ?? 2.0

    const warmth = clamp01((warmthRatio - 0.5) * 0.45 + (1 - centroid / 4200) * 0.55)
    const intimacy = clamp01(vocal * 0.65 + (genre === 'ROMANTIC' || genre === 'ACOUSTIC' ? 0.35 : 0))
    const aggression = clamp01(
      (onsetDensity / 4.5) * 0.45 + ((stats.avgZcrRaw ?? 0.05) / 0.11) * 0.3 + bass * 0.25
    )
    const euphoria = clamp01((centroid / 3600) * 0.5 + (bpm / 145) * 0.35 + (1 - bass * 0.25) * 0.15)
    const space = clamp01(dynRange * 0.55 + Math.max(0, 1 - onsetDensity / 3.8) * 0.45)
    const dropContrast = clamp01((crest - 1.2) / 1.8)

    const dna = { warmth, intimacy, aggression, euphoria, space, dropContrast }
    const ledger = loadLedger()

    // Generate candidate (calm, groove, drop) combinations from genre-strict pool
    // and score by DNA fit minus recent-usage penalty so every track feels custom built.
    const candidates = []
    for (let ci = 0; ci < pool.calm.length; ci++) {
      for (let gi = 0; gi < pool.groove.length; gi++) {
        for (let di = 0; di < pool.drop.length; di++) {
          const calm = pool.calm[ci]
          const groove = pool.groove[gi]
          const drop = pool.drop[di]
          if (calm === groove || groove === drop) continue

          const sig = `${genre}:${calm}:${groove}:${drop}`
          const recentIdx = ledger.lastIndexOf(sig)
          const reusePenalty = recentIdx === -1 ? 0 : 12.0 - (ledger.length - 1 - recentIdx) * 0.55

          // Deterministic subtle tie-break from acoustic traits + song seed
          const hash = Math.abs(seed * 31 + ci * 17 + gi * 53 + di * 97)
          const traitBias =
            (intimacy > 0.55 && calm.includes('BREATH') ? 1.5 : 0) +
            (aggression > 0.55 && drop.includes('BLINDER') ? 1.4 : 0) +
            (warmth > 0.55 && groove.includes('SOLAR') ? 1.4 : 0) +
            (hash % 100) * 0.02

          candidates.push({
            calm,
            groove,
            drop,
            sig,
            score: traitBias - reusePenalty
          })
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score)
    const chosen = candidates[0] || {
      calm: pool.calm[0],
      groove: pool.groove[0],
      drop: pool.drop[0],
      sig: `${genre}:${pool.calm[0]}:${pool.groove[0]}:${pool.drop[0]}`
    }

    pushToLedger(chosen.sig)

    const h = Math.abs(seed + Math.round(centroid) + Math.round(bpm * 10))
    const intro = pool.intro[h % pool.intro.length]
    const build = pool.build[(h >> 2) % pool.build.length]
    const peak = pool.peak[(h >> 3) % pool.peak.length]
    const breakdown = pool.breakdown[(h >> 4) % pool.breakdown.length]
    const outro = pool.outro[(h >> 5) % pool.outro.length]

    const gentle = genre === 'ROMANTIC' || genre === 'ACOUSTIC'
    const baseSpeed = gentle ? 0.56 + warmth * 0.22 : 0.78 + aggression * 0.36

    return {
      dna,
      scenes: {
        intro,
        calm: chosen.calm,
        groove: chosen.groove,
        build,
        drop: chosen.drop,
        peak,
        breakdown,
        outro
      },
      optics: { ...pool.optics },
      baseSpeed: Number(baseSpeed.toFixed(2)),
      gentle,
      letterboxRatio: gentle ? 0.1 : 0.065 + space * 0.035,
      impactFrames: !gentle && (genre === 'ROCK' || aggression > 0.64),
      halftone: !gentle && genre === 'HIP_HOP' && warmth > 0.48 ? 0.24 : 0
    }
  }
}
