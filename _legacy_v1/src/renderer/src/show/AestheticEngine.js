import { getPaletteById } from './palette/PaletteLibrary.js'
import { SongDNAProfiler } from './SongDNAProfiler.js'

/**
 * AestheticEngine — Cohesive Song-Level Art Direction & Aesthetic Worlds
 *
 * Replaces chaotic random scene switching with ONE intentional, song-specific
 * Aesthetic Pack inspired by Gawx Art graphic motion, Shonen Anime Impact edits,
 * Afterlife monolith lighting, 35mm cinema, and Risograph print textures.
 */

export const AESTHETIC_WORLDS = {
  GAWX_POP_ART: {
    id: 'GAWX_POP_ART',
    label: 'Gawx Pop Graphic',
    primaryPaletteId: 'gawx-tangerine',
    climaxPaletteId: 'gawx-cobalt-pop',
    motionStyle: 'GAWX_POP',
    letterboxRatio: 0.055,
    halftone: 0.38,
    impactFrames: false,
    lyricTheme: 'GAWX_INK',
    scenes: {
      intro: 'COLOR_WASH',
      calm: 'LIQUID_INK_BLOOM',
      groove: 'PLASMA_RIBBONS',
      build: 'COMPRESSION',
      drop: 'CONCERT_BLINDERS',
      peak: 'HYPER_PULSE_CORE',
      breakdown: 'SILHOUETTE',
      outro: 'RELEASE'
    },
    lasers: {
      calm: 'ARENA_SPOTLIGHTS',
      groove: 'BEAM_FAN',
      drop: 'CHASER_ARCS'
    }
  },

  SHONEN_IMPACT_EDIT: {
    id: 'SHONEN_IMPACT_EDIT',
    label: 'Shonen Impact Edit',
    primaryPaletteId: 'shonen-crimson',
    climaxPaletteId: 'ink-overdrive',
    motionStyle: 'SHONEN_ANIME',
    letterboxRatio: 0.1,
    halftone: 0.16,
    impactFrames: true,
    lyricTheme: 'ANIME_WHIP',
    scenes: {
      intro: 'DARK_VOID',
      calm: 'SHADOW_FIELD',
      groove: 'FRACTURE',
      build: 'TENSION_HOLD',
      drop: 'HORIZON_BREAK',
      peak: 'VELOCITY_STREAKS',
      breakdown: 'SCREEN_COLLAPSE',
      outro: 'RELEASE'
    },
    lasers: {
      calm: 'SINGLE_SCAN',
      groove: 'SYMMETRY_CATHEDRAL',
      drop: 'SNARE_CROSS_SLASH'
    }
  },

  AFTERLIFE_MONOLITH: {
    id: 'AFTERLIFE_MONOLITH',
    label: 'Afterlife Monolith',
    primaryPaletteId: 'afterlife-monolith',
    climaxPaletteId: 'obsidian-ice',
    motionStyle: 'MONOLITH_BEAM',
    letterboxRatio: 0.08,
    halftone: 0.0,
    impactFrames: false,
    lyricTheme: 'MONOLITH_EXCLUSION',
    scenes: {
      intro: 'DARK_VOID',
      calm: 'HORIZON_GLOW',
      groove: 'LASER_HAZE_CHAMBER',
      build: 'ASCENSION_FIELD',
      drop: 'SCREEN_EXPANSION',
      peak: 'STADIUM_STROBE_SHUTTER',
      breakdown: 'ECLIPSE_CORONA',
      outro: 'OPEN_FIELD'
    },
    lasers: {
      calm: 'LIQUID_SKY',
      groove: 'BEAM_TUNNEL',
      drop: 'CROSSFIRE'
    }
  },

  TOKYO_CYBER_AMV: {
    id: 'TOKYO_CYBER_AMV',
    label: 'Tokyo Cyber AMV',
    primaryPaletteId: 'tokyo-cyber-amv',
    climaxPaletteId: 'hyper-acid',
    motionStyle: 'CYBER_ANIME',
    letterboxRatio: 0.075,
    halftone: 0.12,
    impactFrames: true,
    lyricTheme: 'CYBER_HUD',
    scenes: {
      intro: 'CYBER_SCANLINES',
      calm: 'CHROMA_WAVE_INTERFERENCE',
      groove: 'PRISM_CAUSTICS',
      build: 'COMPRESSION',
      drop: 'NEON_HEARTBEAT_GRID',
      peak: 'HYPER_PULSE_CORE',
      breakdown: 'SCREEN_COLLAPSE',
      outro: 'DIGITAL_SUNRISE'
    },
    lasers: {
      calm: 'SINGLE_SCAN',
      groove: 'DOUBLE_HELIX_SWEEP',
      drop: 'GRID_PULSE'
    }
  },

  VELVET_35MM_CINEMA: {
    id: 'VELVET_35MM_CINEMA',
    label: 'Velvet 35mm Cinema',
    primaryPaletteId: 'velvet-35mm',
    climaxPaletteId: 'golden-hour',
    motionStyle: 'CINEMA_35MM',
    letterboxRatio: 0.115,
    halftone: 0.0,
    impactFrames: false,
    lyricTheme: 'CINEMA_EDITORIAL',
    scenes: {
      intro: 'LIGHT_BREATHING',
      calm: 'AURORA_CURTAIN',
      groove: 'SOLAR_FLARE_CINEMA',
      build: 'HORIZON_GLOW',
      drop: 'PRISM_CAUSTICS',
      peak: 'DIGITAL_SUNRISE',
      breakdown: 'ECLIPSE_CORONA',
      outro: 'RELEASE'
    },
    lasers: {
      calm: 'OFF',
      groove: 'ARENA_SPOTLIGHTS',
      drop: 'LIQUID_SKY'
    }
  },

  NOIR_808_CHROME: {
    id: 'NOIR_808_CHROME',
    label: 'Noir 808 Chrome',
    primaryPaletteId: 'noir-808-chrome',
    climaxPaletteId: 'chrome-midnight',
    motionStyle: 'GAWX_NOIR',
    letterboxRatio: 0.095,
    halftone: 0.22,
    impactFrames: true,
    lyricTheme: 'CHROME_BOLD',
    scenes: {
      intro: 'DARK_VOID',
      calm: 'SILHOUETTE',
      groove: 'MOLTEN_GOLD',
      build: 'COMPRESSION',
      drop: 'DIAMOND_SHUTTER',
      peak: 'CONCERT_BLINDERS',
      breakdown: 'SHADOW_FIELD',
      outro: 'RELEASE'
    },
    lasers: {
      calm: 'ARENA_SPOTLIGHTS',
      groove: 'SYMMETRY_CATHEDRAL',
      drop: 'CROSSFIRE'
    }
  },

  RISOGRAPH_INDIE_PAPER: {
    id: 'RISOGRAPH_INDIE_PAPER',
    label: 'Risograph Indie Paper',
    primaryPaletteId: 'risograph-paper',
    climaxPaletteId: 'honey-oak',
    motionStyle: 'RISO_PAPER',
    letterboxRatio: 0.06,
    halftone: 0.44,
    impactFrames: false,
    lyricTheme: 'HANDWRITTEN_WARM',
    scenes: {
      intro: 'WARM_GLOW_START',
      calm: 'LIQUID_INK_BLOOM',
      groove: 'COLOR_WASH',
      build: 'OPEN_FIELD',
      drop: 'SOLAR_FLARE_CINEMA',
      peak: 'DIGITAL_SUNRISE',
      breakdown: 'LIGHT_BREATHING',
      outro: 'RELEASE'
    },
    lasers: {
      calm: 'OFF',
      groove: 'ARENA_SPOTLIGHTS',
      drop: 'BEAM_FAN'
    }
  },

  EUPHORIA_MAINSTAGE: {
    id: 'EUPHORIA_MAINSTAGE',
    label: 'Euphoria Mainstage',
    primaryPaletteId: 'euphoria-mainstage',
    climaxPaletteId: 'aurora-pop',
    motionStyle: 'GAWX_POP',
    letterboxRatio: 0.06,
    halftone: 0.14,
    impactFrames: false,
    lyricTheme: 'EDITORIAL_PUNCH',
    scenes: {
      intro: 'AURORA_CURTAIN',
      calm: 'PLASMA_RIBBONS',
      groove: 'PRISM_CAUSTICS',
      build: 'ASCENSION_FIELD',
      drop: 'PULSE_WALL',
      peak: 'STARBURST_DROP',
      breakdown: 'SCREEN_COLLAPSE',
      outro: 'RELEASE'
    },
    lasers: {
      calm: 'LIQUID_SKY',
      groove: 'BEAM_SWEEP',
      drop: 'STARBURST_CROWN'
    }
  }
}

// Map invalid shorthand scene aliases cleanly to verified FIELD_STATE_NAMES
const SCENE_ALIAS_FIX = {
  WARM_GLOW_START: 'HORIZON_GLOW',
  STARBURST_DROP: 'CONCERT_BLINDERS'
}

function mixRgb(a, b, w) {
  return [
    Number((a[0] * w + b[0] * (1 - w)).toFixed(3)),
    Number((a[1] * w + b[1] * (1 - w)).toFixed(3)),
    Number((a[2] * w + b[2] * (1 - w)).toFixed(3))
  ]
}

function rgbNormToHex(rgb) {
  const c = (v) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0')
  return `#${c(rgb[0])}${c(rgb[1])}${c(rgb[2])}`
}

function blendPalettes(coverPal, basePal, coverWeight = 0.62) {
  if (!coverPal || !Array.isArray(coverPal.c1)) return basePal
  const c1 = mixRgb(coverPal.c1, basePal.c1, coverWeight)
  const c2 = mixRgb(coverPal.c2, basePal.c2, coverWeight)
  const c3 = mixRgb(coverPal.c3 || [1, 1, 1], basePal.c3, coverWeight * 0.7)
  const c4 = mixRgb(coverPal.c4 || [0.04, 0.04, 0.06], basePal.c4, coverWeight * 0.8)
  return {
    ...basePal,
    id: `${basePal.id}-${coverPal.id}`,
    name: coverPal.name ? `${basePal.name} × ${coverPal.name}` : basePal.name,
    c1,
    c2,
    c3,
    c4,
    hex1: rgbNormToHex(c1),
    hex2: rgbNormToHex(c2),
    hex3: rgbNormToHex(c3),
    hex4: rgbNormToHex(c4)
  }
}

export class AestheticEngine {
  /**
   * Selects ONE cohesive, genre-pure Aesthetic World dynamically synthesized from
   * SongDNAProfiler acoustic traits, anti-repetition ledger, and album cover palette.
   */
  static selectForTrack(stats = {}, genreResult = 'POP', seed = 1337, coverPalette = null) {
    const genre = typeof genreResult === 'string' ? genreResult : genreResult?.genre || 'POP'
    const bpm = stats.avgTempo || 120
    const bass = stats.avgBassEnergy || 0.45
    const zcr = stats.avgZcrRaw || 0.05
    const vocal = stats.avgVocalRatio || 0.3
    const centroid = stats.avgSpectralCentroidHz || 1800

    let worldKey = 'EUPHORIA_MAINSTAGE'

    if (genre === 'ROCK') {
      worldKey = 'SHONEN_IMPACT_EDIT'
    } else if (genre === 'ROMANTIC') {
      worldKey = 'VELVET_35MM_CINEMA'
    } else if (genre === 'ACOUSTIC') {
      worldKey = 'RISOGRAPH_INDIE_PAPER'
    } else if (genre === 'HIP_HOP') {
      worldKey = centroid > 2100 || (seed % 3 === 0 && vocal > 0.32) ? 'GAWX_POP_ART' : 'NOIR_808_CHROME'
    } else if (genre === 'ELECTRONIC') {
      if (bpm >= 134 || zcr > 0.068) worldKey = 'TOKYO_CYBER_AMV'
      else if (bass > 0.48 && vocal < 0.32) worldKey = 'AFTERLIFE_MONOLITH'
      else worldKey = seed % 2 === 0 ? 'TOKYO_CYBER_AMV' : 'EUPHORIA_MAINSTAGE'
    } else {
      if (bpm < 104 || vocal > 0.38) worldKey = 'VELVET_35MM_CINEMA'
      else if (seed % 2 === 0) worldKey = 'GAWX_POP_ART'
      else worldKey = 'EUPHORIA_MAINSTAGE'
    }

    const base = AESTHETIC_WORLDS[worldKey] || AESTHETIC_WORLDS.EUPHORIA_MAINSTAGE
    const basePrimary = getPaletteById(base.primaryPaletteId)
    const baseClimax = getPaletteById(base.climaxPaletteId)
    const primaryPalette = blendPalettes(coverPalette, basePrimary, 0.65)
    const climaxPalette = blendPalettes(coverPalette, baseClimax, 0.52)

    // Dynamic per-song DNA scene synthesis + strict genre-pure optics
    const dnaProfile = SongDNAProfiler.analyzeDNA(stats, genre, seed)
    const resolvedScenes = {}
    for (const [k, sceneName] of Object.entries(dnaProfile.scenes)) {
      resolvedScenes[k] = SCENE_ALIAS_FIX[sceneName] || sceneName
    }

    return {
      ...base,
      genre,
      scenes: resolvedScenes,
      lasers: dnaProfile.optics,
      dna: dnaProfile.dna,
      gentle: dnaProfile.gentle,
      baseSpeed: dnaProfile.baseSpeed,
      letterboxRatio: dnaProfile.letterboxRatio,
      impactFrames: dnaProfile.impactFrames,
      halftone: dnaProfile.halftone,
      primaryPalette,
      climaxPalette,
      coverDriven: !!coverPalette,
      mutationSeed: Math.abs(seed) % 997
    }
  }
}
