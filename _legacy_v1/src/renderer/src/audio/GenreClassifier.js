/**
 * GenreClassifier — Deep multi-feature + metadata-aware music classification
 */

const GENRE_PROFILES = {
  ELECTRONIC: {
    genre: 'ELECTRONIC',
    moodName: 'Electric / Club',
    dropAggression: 1.0,
    crossfadeScale: 0.7,
    lyricPool: 'Electronic'
  },
  ROCK: {
    genre: 'ROCK',
    moodName: 'Arena / Grit',
    dropAggression: 0.95,
    crossfadeScale: 0.65,
    lyricPool: 'Rock'
  },
  HIP_HOP: {
    genre: 'HIP_HOP',
    moodName: '808 / Heavy',
    dropAggression: 0.85,
    crossfadeScale: 0.85,
    lyricPool: 'Hip-Hop'
  },
  ROMANTIC: {
    genre: 'ROMANTIC',
    moodName: 'Velvet / Emotional',
    dropAggression: 0.35,
    crossfadeScale: 1.5,
    lyricPool: 'Melodic'
  },
  ACOUSTIC: {
    genre: 'ACOUSTIC',
    moodName: 'Warm / Intimate',
    dropAggression: 0.25,
    crossfadeScale: 1.6,
    lyricPool: 'Melodic'
  },
  POP: {
    genre: 'POP',
    moodName: 'Mainstage / Vibrant',
    dropAggression: 0.78,
    crossfadeScale: 1.0,
    lyricPool: 'Pop'
  }
}

export class GenreClassifier {
  static normalizeHint(rawHint) {
    if (!rawHint || typeof rawHint !== 'string') return null
    const h = rawHint.toUpperCase()
    if (
      h.includes('ELECTRO') ||
      h.includes('EDM') ||
      h.includes('DANCE') ||
      h.includes('HOUSE') ||
      h.includes('TECHNO') ||
      h.includes('TRANCE') ||
      h.includes('DUBSTEP')
    ) {
      return 'ELECTRONIC'
    }
    if (h.includes('HIP') || h.includes('RAP') || h.includes('TRAP') || h.includes('RNB') || h.includes('R&B')) {
      return 'HIP_HOP'
    }
    if (h.includes('ROCK') || h.includes('METAL') || h.includes('PUNK') || h.includes('ALT') || h.includes('GRUNGE')) {
      return 'ROCK'
    }
    if (h.includes('ROMANTIC') || h.includes('BALLAD') || h.includes('SOUL') || h.includes('AMBIENT') || h.includes('CHILL')) {
      return 'ROMANTIC'
    }
    if (h.includes('ACOUSTIC') || h.includes('FOLK') || h.includes('INDIE') || h.includes('JAZZ') || h.includes('LOUNGE')) {
      return 'ACOUSTIC'
    }
    if (h.includes('POP')) {
      return 'POP'
    }
    return null
  }

  static classify(stats = {}) {
    const {
      avgBassEnergy = 0.5,
      avgTempo = 120,
      avgSpectralCentroidHz = 1800,
      avgZcrRaw = 0.05,
      rmsVariance = 0.06,
      onsetDensity = 2.0,
      avgVocalRatio = 0.3,
      genreHint = null
    } = stats

    const normalizedHint = this.normalizeHint(genreHint)

    // Score each genre using acoustic signatures + gentle metadata tie-break
    const scores = {
      ELECTRONIC: 0,
      ROCK: 0,
      HIP_HOP: 0,
      ROMANTIC: 0,
      ACOUSTIC: 0,
      POP: 0.35
    }

    if (normalizedHint && scores[normalizedHint] !== undefined) {
      scores[normalizedHint] += 0.55
    }

    // Electronic / EDM: driving 118-150 BPM, strong bass & high onset punch
    if (avgTempo >= 118 && avgTempo <= 152) scores.ELECTRONIC += 0.4
    if (avgBassEnergy > 0.45 && onsetDensity > 2.2) scores.ELECTRONIC += 0.35
    if (avgSpectralCentroidHz > 2000) scores.ELECTRONIC += 0.2

    // Rock / Metal: high ZCR, gritty bright spectrum, strong transients
    if (avgZcrRaw > 0.075 && avgSpectralCentroidHz > 2100) scores.ROCK += 0.5
    if (avgTempo >= 110 && onsetDensity > 2.4) scores.ROCK += 0.25

    // Hip-Hop / Bass: sub-heavy, 70-114 BPM or half-time 130-150 with heavy bass
    if (avgBassEnergy > 0.48 && avgTempo < 116) scores.HIP_HOP += 0.5
    if (avgSpectralCentroidHz < 2200 && avgBassEnergy > 0.42) scores.HIP_HOP += 0.25

    // Romantic / Ambient: slow tempo, warm centroid, smoother dynamics
    if (avgTempo < 102 && avgSpectralCentroidHz < 2100) scores.ROMANTIC += 0.45
    if (rmsVariance < 0.075 && onsetDensity < 2.2) scores.ROMANTIC += 0.3

    // Acoustic / Lounge: warm low-ZCR, high vocal clarity, low onset density
    if (avgZcrRaw < 0.055 && onsetDensity < 1.9) scores.ACOUSTIC += 0.4
    if (avgVocalRatio > 0.28 && avgBassEnergy < 0.45) scores.ACOUSTIC += 0.3

    // Pop: balanced tempo & strong vocal mid ratio
    if (avgTempo >= 95 && avgTempo <= 132 && avgVocalRatio > 0.25) scores.POP += 0.35

    let bestGenre = 'POP'
    let bestScore = -1
    for (const [g, score] of Object.entries(scores)) {
      if (score > bestScore) {
        bestScore = score
        bestGenre = g
      }
    }

    const profile = GENRE_PROFILES[bestGenre] || GENRE_PROFILES.POP

    console.log('[GenreClassifier] Analysis:', {
      bpm: avgTempo.toFixed(1),
      centroidHz: avgSpectralCentroidHz.toFixed(0),
      bass: avgBassEnergy.toFixed(3),
      zcr: avgZcrRaw.toFixed(4),
      onsetDensity: onsetDensity.toFixed(2),
      hint: normalizedHint,
      classified: bestGenre
    })

    return {
      ...profile,
      confidence: Math.min(1, bestScore / 1.4)
    }
  }
}
