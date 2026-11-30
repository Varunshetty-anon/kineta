// Aesthetic worlds. Each song gets ONE world (its visual identity); each section of the song
// draws recipes from that world's pool, so the show is cohesive but never repeats a frame.
// A "look" is a flat set of numbers the renderer blends, plus accent rules, motion-graphics
// intensities and the lyric presentation for that moment.

export const MOTION_KEYS = ['speed', 'slash', 'marks', 'ticker', 'rings', 'sparks', 'grid', 'blocks', 'frame']

export const BASE_LOOK = {
  coverAmt: 0.5, coverZoom: 1, coverSpin: 0.25, dark: 0.5, desat: 0,
  washAmt: 0, washAngle: 0, washSpeed: 0.3,
  horizonAmt: 0, horizonY: 0.22, sunrise: 0, spotAmt: 0, spotX: 0.5, spotY: 0.45,
  haze: 0.7, feedback: 0, fbZoom: 1, beamTint: 0.1,
  heroAmt: 0, heroSize: 0.42, heroTilt: 0, heroX: 0.5, heroY: 0.52,
  ledAmt: 0, ledCell: 46, tilesAmt: 0, tilesN: 3, risoAmt: 0, chromeAmt: 0,
  auroraAmt: 0, ribbonAmt: 0, causticAmt: 0, eclipseAmt: 0, inkAmt: 0, streakAmt: 0, bokehAmt: 0, monolithAmt: 0,
  prismAmt: 0, liquidAmt: 0, emberAmt: 0, floorAmt: 0,
  crowdAmt: 0, crowdPhones: 0, shot: 0, shotX: 0, shotY: 0, stringAmt: 0, haloAmt: 0,
  subDrive: 1, midDrive: 1, highDrive: 1, swellMode: 0,
  letterbox: 0, halftone: 0, scan: 0,
  beams: { amt: 0, count: 6, spread: 1.2, sweep: 0.4, speed: 0.6, width: 0.02, rig: 0, chase: 0 },
  punch: 0.4, shake: 0, chroma: 0.15, grain: 0.04, bloomAmt: 0.7, exposure: 1, master: 1,
  strobeMode: 'off', strobeAmt: 0,
  duoRate: 0, leakRate: 0, invertRate: 0, sliceOnCut: 0, ringOnHit: 0, impactRate: 0, shutterOnCut: 0,
  build: 0,
  motion: { speed: 0, slash: 0, marks: 0, ticker: 0, rings: 0, sparks: 0, grid: 0, blocks: 0, frame: 0 },
  lyric: 'line' // flow | line | impact | cinema | hidden
}

const R = (r, a, b) => a + (b - a) * r()
// beam rigs: 0 fan · 1 towers · 2 truss · 3 crossfire · 4 scanner · 5 god rays · 6 spot cones · 7 blinders · 8 laser sheet
const B = (r, rig, o = {}) => ({
  amt: o.amt ?? R(r, 0.6, 0.9),
  count: o.count ?? Math.round(R(r, 5, 11)),
  spread: o.spread ?? R(r, 0.9, 1.8),
  sweep: o.sweep ?? R(r, 0.25, 0.8),
  speed: o.speed ?? R(r, 0.4, 1.1),
  width: o.width ?? R(r, 0.014, 0.028),
  rig: Array.isArray(rig) ? r.pick(rig) : rig,
  chase: o.chase ?? 0
})
const M = (o) => ({ ...BASE_LOOK.motion, ...o })

// ------------------------------------------------------------------ worlds
export const WORLDS = {
  euphoria: {
    label: 'Mainstage',
    fonts: { flow: "'Space Grotesk'", line: "'Unbounded'", impact: "'Unbounded'", cinema: "'Space Grotesk'" },
    upper: false,
    lineStyles: ['rise', 'split', 'kicker', 'outline'],
    impactStyles: ['slam', 'stackslam', 'outlinefill'],
    layouts: ['center', 'center', 'lower'],
    base: { dark: 0.68, haze: 0.85, coverAmt: 0.2, bloomAmt: 0.95, grain: 0.035, beamTint: 0.12 },
    motion: M({ rings: 0.45, sparks: 0.35, frame: 0.15 }),
    signature: 'whiteout',
    sections: {
      intro: [
        (r) => ({ horizonAmt: 0.55, horizonY: R(r, 0.16, 0.3), beams: B(r, 4, { amt: 0.45, count: 1, speed: 0.35, width: 0.03 }), lyric: 'line' }),
        (r) => ({ heroAmt: 0.85, heroSize: R(r, 0.3, 0.38), beams: B(r, 5, { amt: 0.5, count: 7 }), coverAmt: 0.35, lyric: 'line' })
      ],
      verse: [
        (r) => ({ washAmt: R(r, 0.08, 0.2), beams: B(r, 2, { amt: 0.5, speed: R(r, 0.3, 0.6) }) }),
        (r) => ({ ledAmt: 0.35, ledCell: R(r, 36, 60), beams: B(r, 1, { amt: 0.45 }) }),
        (r) => ({ beams: B(r, 6, { amt: 0.8, count: 4, spread: R(r, 0.8, 1.4) }), spotAmt: 0.2 })
      ],
      build: [
        (r) => ({ dark: 0.85, horizonAmt: 0.45, build: 1, beams: B(r, 4, { amt: 0.55, count: 2 }), strobeMode: 'eighth', strobeAmt: 0.35, feedback: 0.25 }),
        (r) => ({ dark: 0.82, build: 1, beams: B(r, 0, { amt: 0.55, spread: 0.5, sweep: 0.2, chase: 0.7 }), strobeMode: 'eighth', strobeAmt: 0.3, motion: M({ rings: 0.3, grid: 0.2 }) })
      ],
      drop: [
        (r) => ({ coverAmt: 0.12, washAmt: R(r, 0.15, 0.3), washSpeed: R(r, 0.6, 1.4), washAngle: R(r, 0, 6.28), emberAmt: 0.55, floorAmt: 0.45, beams: B(r, 0, { amt: 1, count: Math.round(R(r, 9, 14)), sweep: R(r, 0.5, 1), speed: R(r, 0.8, 1.6) }), strobeMode: 'beat', strobeAmt: 0.4 }),
        (r) => ({ beams: B(r, 3, { amt: 0.95, count: 12 }), ringOnHit: 0.5, floorAmt: 0.5, strobeMode: 'beat', strobeAmt: 0.3 }),
        (r) => ({ ledAmt: 0.7, ledCell: R(r, 30, 44), beams: B(r, 8, { amt: 0.9, spread: R(r, 0.5, 1) }), streakAmt: 0.35 }),
        (r) => ({ beams: B(r, 7, { amt: 1, count: 8 }), washAmt: 0.25, ringOnHit: 0.4, strobeMode: 'beat', strobeAmt: 0.25 }),
        (r) => ({ heroAmt: 0.75, heroSize: 0.36, beams: B(r, 5, { amt: 0.9, count: 9 }), strobeMode: 'beat', strobeAmt: 0.25 })
      ],
      break: [
        (r) => ({ coverAmt: R(r, 0.55, 0.75), dark: 0.45, bokehAmt: 0.5, beams: B(r, 2, { amt: 0.2, speed: 0.25, count: 4 }), lyric: 'flow' }),
        (r) => ({ heroAmt: 0.8, heroSize: 0.34, coverAmt: 0.45, beams: B(r, 5, { amt: 0.55, count: 6 }), lyric: 'line' })
      ]
    }
  },

  afterlife: {
    label: 'Monolith',
    fonts: { flow: "'Space Grotesk'", line: "'Space Grotesk'", impact: "'Unbounded'", cinema: "'Space Grotesk'" },
    upper: true,
    lineStyles: ['blur', 'kicker', 'typewriter'],
    impactStyles: ['outlinefill', 'slam'],
    layouts: ['lower', 'center', 'left'],
    base: { dark: 0.86, haze: 0.9, coverAmt: 0.1, bloomAmt: 1.05, grain: 0.05, scan: 0.08, desat: 0.3, beamTint: 0.35 },
    motion: M({ marks: 0.35, grid: 0.15, frame: 0.25 }),
    signature: 'eclipse',
    sections: {
      intro: [
        (r) => ({ monolithAmt: 0.8, horizonAmt: 0.35, horizonY: 0.12, letterbox: 0.8 }),
        (r) => ({ eclipseAmt: 0.6, letterbox: 0.7, beams: B(r, 5, { amt: 0.35, count: 5 }) })
      ],
      verse: [
        (r) => ({ monolithAmt: 0.7, beams: B(r, 5, { amt: 0.45, count: 6 }) }),
        (r) => ({ beams: B(r, 8, { amt: 0.7, spread: R(r, 0.3, 0.8) }), horizonAmt: 0.25 }),
        (r) => ({ eclipseAmt: 0.75, beams: B(r, 6, { amt: 0.6, count: 3 }) })
      ],
      build: [
        (r) => ({ eclipseAmt: 0.85, build: 1, beams: B(r, 4, { amt: 0.5, count: 1 }), strobeMode: 'eighth', strobeAmt: 0.25 }),
        (r) => ({ monolithAmt: 1, build: 1, strobeMode: 'eighth', strobeAmt: 0.3, motion: M({ marks: 0.5, grid: 0.4 }) })
      ],
      drop: [
        (r) => ({ eclipseAmt: 1, floorAmt: 0.6, beams: B(r, 0, { amt: 0.9, count: 12, width: 0.012 }), ringOnHit: 0.5, strobeMode: 'beat', strobeAmt: 0.3 }),
        (r) => ({ liquidAmt: 0.5, beams: B(r, 8, { amt: 1, spread: R(r, 0.6, 1.2) }), monolithAmt: 0.6, floorAmt: 0.55, strobeMode: 'beat', strobeAmt: 0.25 }),
        (r) => ({ monolithAmt: 0.9, beams: B(r, 3, { amt: 0.85, count: 8, width: 0.012 }), strobeMode: 'beat', strobeAmt: 0.3 }),
        (r) => ({ beams: B(r, 7, { amt: 0.9, count: 6 }), eclipseAmt: 0.6, ringOnHit: 0.4 })
      ],
      break: [
        (r) => ({ auroraAmt: 0.45, monolithAmt: 0.5, letterbox: 0.6, lyric: 'line' }),
        (r) => ({ causticAmt: 0.25, beams: B(r, 5, { amt: 0.5, count: 6 }), letterbox: 0.6 })
      ]
    }
  },

  tokyo: {
    label: 'Cyber AMV',
    fonts: { flow: "'Space Grotesk'", line: "'Space Grotesk'", impact: "'Unbounded'", cinema: "'Space Grotesk'" },
    upper: true,
    lineStyles: ['glitch', 'scramble', 'typewriter', 'split'],
    impactStyles: ['skew', 'knockout', 'slam'],
    layouts: ['center', 'left', 'lower'],
    base: { dark: 0.62, haze: 0.5, coverAmt: 0.3, scan: 0.28, chroma: 0.35, grain: 0.05, bloomAmt: 0.85 },
    motion: M({ ticker: 0.55, marks: 0.7, grid: 0.45, blocks: 0.45, speed: 0.25 }),
    signature: 'glitch',
    sections: {
      intro: [
        (r) => ({ ledAmt: 0.65, ledCell: R(r, 40, 64), scan: 0.4 }),
        (r) => ({ heroAmt: 0.85, heroSize: 0.36, heroTilt: 1, coverAmt: 0.4, motion: M({ marks: 0.8, grid: 0.6 }) })
      ],
      verse: [
        (r) => ({ ledAmt: 0.45, beams: B(r, 2, { amt: 0.35 }) }),
        (r) => ({ tilesAmt: 0.55, tilesN: Math.round(R(r, 3, 5)), scan: 0.3 }),
        (r) => ({ streakAmt: 0.45, coverAmt: 0.45 })
      ],
      build: [
        (r) => ({ streakAmt: 0.7, build: 0.8, beams: B(r, 4, { amt: 0.4, count: 1 }), strobeMode: 'eighth', strobeAmt: 0.3, motion: M({ speed: 0.6, grid: 0.6, marks: 0.8 }) }),
        (r) => ({ ledAmt: 0.7, build: 1, strobeMode: 'eighth', strobeAmt: 0.25 })
      ],
      drop: [
        (r) => ({ ledAmt: 1, ledCell: R(r, 28, 40), strobeMode: 'beat', strobeAmt: 0.35, sliceOnCut: 1, duoRate: 0.15 }),
        (r) => ({ streakAmt: 0.8, beams: B(r, 0, { amt: 0.8, count: 10 }), duoRate: 0.3, chroma: 0.6 }),
        (r) => ({ tilesAmt: 0.85, tilesN: Math.round(R(r, 3, 6)), beams: B(r, 3, { amt: 0.7 }), ringOnHit: 0.4 }),
        (r) => ({ heroAmt: 0.8, heroSize: 0.4, heroTilt: 1, streakAmt: 0.5, strobeMode: 'beat', strobeAmt: 0.3 })
      ],
      break: [
        (r) => ({ heroAmt: 0.75, heroSize: 0.34, bokehAmt: 0.4, lyric: 'flow' }),
        (r) => ({ coverAmt: 0.65, scan: 0.35, ledAmt: 0.25, lyric: 'line' })
      ]
    }
  },

  shonen: {
    label: 'Impact Edit',
    fonts: { flow: "'Inter'", line: "'Anton'", impact: "'Anton'", cinema: "'Inter'" },
    upper: true,
    lineStyles: ['rise', 'stack', 'glitch', 'kicker'],
    impactStyles: ['skew', 'slam', 'stackslam'],
    layouts: ['center', 'left', 'center'],
    base: { dark: 0.66, haze: 0.55, coverAmt: 0.45, chroma: 0.4, grain: 0.07, punch: 1.2, shake: 0.5, bloomAmt: 0.8 },
    motion: M({ speed: 0.75, slash: 0.7, blocks: 0.45, sparks: 0.5 }),
    signature: 'impact',
    sections: {
      intro: [
        (r) => ({ spotAmt: 0.5, halftone: 0.15 }),
        (r) => ({ heroAmt: 0.85, heroSize: 0.4, heroTilt: 1, halftone: 0.25, coverAmt: 0.35 })
      ],
      verse: [
        (r) => ({ spotAmt: 0.55, halftone: 0.18, beams: B(r, 1, { amt: 0.25, count: 4 }) }),
        (r) => ({ chromeAmt: 0.4, beams: B(r, 1, { amt: 0.35 }) }),
        (r) => ({ heroAmt: 0.7, heroX: 0.32, heroSize: 0.36, heroTilt: 1, halftone: 0.2 })
      ],
      build: [
        (r) => ({ streakAmt: 0.6, build: 0.8, motion: M({ speed: 0.9, slash: 0.5 }) }),
        (r) => ({ beams: B(r, 4, { amt: 0.4, count: 1 }), build: 1, duoRate: 0.2, strobeMode: 'eighth', strobeAmt: 0.2 })
      ],
      drop: [
        (r) => ({ duoRate: 0.5, impactRate: 0.35, punch: 1.6, halftone: 0.2, streakAmt: 0.4, spotAmt: 0.45, beams: B(r, 1, { amt: 0.55, count: 6 }) }),
        (r) => ({ streakAmt: 0.7, beams: B(r, 3, { amt: 0.8 }), halftone: 0.25, impactRate: 0.2 }),
        (r) => ({ tilesAmt: 0.75, tilesN: 3, strobeMode: 'snare', strobeAmt: 0.35, impactRate: 0.25 }),
        (r) => ({ heroAmt: 0.8, heroSize: 0.44, heroTilt: 1, streakAmt: 0.5, duoRate: 0.3 })
      ],
      break: [
        (r) => ({ heroAmt: 0.7, heroSize: 0.36, halftone: 0.3, lyric: 'line' }),
        (r) => ({ coverAmt: 0.7, spotAmt: 0.4, lyric: 'flow' })
      ]
    }
  },

  gawx: {
    label: 'Pop Art',
    fonts: { flow: "'Inter'", line: "'Unbounded'", impact: "'Unbounded'", cinema: "'Fraunces'" },
    upper: false,
    lineStyles: ['kicker', 'rise', 'wave', 'outline', 'stack'],
    impactStyles: ['knockout', 'slam', 'stackslam'],
    layouts: ['center', 'left', 'lower', 'center'],
    base: { dark: 0.45, haze: 0.4, coverAmt: 0.6, bloomAmt: 0.85, grain: 0.04 },
    motion: M({ blocks: 0.7, ticker: 0.55, marks: 0.55, rings: 0.55, sparks: 0.5 }),
    signature: 'blocks',
    sections: {
      intro: [
        (r) => ({ heroAmt: 1, heroSize: R(r, 0.44, 0.52), coverAmt: 0.45 }),
        (r) => ({ tilesAmt: 0.5, tilesN: 3, coverAmt: 0.5 })
      ],
      verse: [
        (r) => ({ heroAmt: 0.9, heroX: r() < 0.5 ? 0.3 : 0.7, heroSize: 0.4, washAmt: 0.12 }),
        (r) => ({ tilesAmt: 0.55, tilesN: Math.round(R(r, 3, 5)), spotAmt: 0.2 }),
        (r) => ({ coverAmt: 0.75, ribbonAmt: 0.35, washAmt: 0.1 })
      ],
      build: [
        (r) => ({ heroAmt: 0.9, heroSize: 0.42, build: 0.6, strobeMode: 'eighth', strobeAmt: 0.18, motion: M({ rings: 0.8, marks: 0.6 }) }),
        (r) => ({ tilesAmt: 0.6, build: 0.7, sunrise: 0.3 })
      ],
      drop: [
        (r) => ({ tilesAmt: 1, tilesN: Math.round(R(r, 3, 5)), duoRate: 0.4, punch: 0.9 }),
        (r) => ({ washAmt: 0.4, washAngle: R(r, 0, 6.28), beams: B(r, 0, { amt: 0.65 }), ringOnHit: 0.6, punch: 0.8 }),
        (r) => ({ heroAmt: 0.9, heroSize: 0.46, halftone: 0.3, strobeMode: 'beat', strobeAmt: 0.15, duoRate: 0.2 }),
        (r) => ({ coverAmt: 0.5, causticAmt: 0.3, washAmt: 0.25, ringOnHit: 0.5 })
      ],
      break: [
        (r) => ({ heroAmt: 0.85, heroSize: 0.4, bokehAmt: 0.35, lyric: 'flow' }),
        (r) => ({ coverAmt: 0.8, ribbonAmt: 0.4, lyric: 'line' })
      ]
    }
  },

  noir: {
    label: '808 Chrome',
    fonts: { flow: "'Inter'", line: "'Anton'", impact: "'Anton'", cinema: "'Inter'" },
    upper: true,
    lineStyles: ['rise', 'chrome', 'stack', 'kicker'],
    impactStyles: ['chromeslam', 'slam', 'skew'],
    layouts: ['center', 'lower', 'left'],
    base: { dark: 0.78, haze: 0.85, coverAmt: 0.25, desat: 0.4, grain: 0.08, punch: 1.2, shake: 0.6, chroma: 0.25, beamTint: 0.4 },
    motion: M({ slash: 0.4, marks: 0.3, frame: 0.2 }),
    signature: 'impact',
    sections: {
      intro: [
        (r) => ({ chromeAmt: 0.55, spotAmt: 0.4 }),
        (r) => ({ beams: B(r, 6, { amt: 0.7, count: 2 }), coverAmt: 0.3 })
      ],
      verse: [
        (r) => ({ chromeAmt: 0.45, beams: B(r, 6, { amt: 0.6, count: 3 }) }),
        (r) => ({ spotAmt: 0.55, beams: B(r, 1, { amt: 0.25, count: 4, speed: 0.3 }) }),
        (r) => ({ heroAmt: 0.65, heroSize: 0.34, chromeAmt: 0.3 })
      ],
      build: [(r) => ({ chromeAmt: 0.5, build: 0.8, beams: B(r, 4, { amt: 0.4, count: 1 }) })],
      drop: [
        (r) => ({ chromeAmt: 0.55, liquidAmt: 0.45, floorAmt: 0.5, beams: B(r, 3, { amt: 0.8 }), punch: 1.5 }),
        (r) => ({ beams: B(r, 6, { amt: 0.9, count: 5 }), emberAmt: 0.45, strobeMode: 'snare', strobeAmt: 0.3, impactRate: 0.25 }),
        (r) => ({ duoRate: 0.35, beams: B(r, 1, { amt: 0.7 }), punch: 1.4 })
      ],
      break: [(r) => ({ chromeAmt: 0.4, spotAmt: 0.45, lyric: 'flow' })]
    }
  },

  velvet: {
    label: '35mm Velvet',
    fonts: { flow: "'Fraunces'", line: "'Instrument Serif'", impact: "'Fraunces'", cinema: "'Instrument Serif'" },
    upper: false,
    lineStyles: ['blur', 'wave', 'rise'],
    impactStyles: ['outlinefill'],
    layouts: ['lower', 'center'],
    base: { coverAmt: 0.92, coverSpin: 0.1, dark: 0.5, haze: 0.4, bloomAmt: 1.15, feedback: 0.15, punch: 0.06, grain: 0.06, chroma: 0.05, letterbox: 0.65 },
    motion: M({ frame: 0.15 }),
    signature: 'leak',
    sections: {
      intro: [(r) => ({ bokehAmt: 0.3, lyric: 'cinema' }), (r) => ({ inkAmt: 0.3, lyric: 'cinema' })],
      verse: [
        (r) => ({ bokehAmt: R(r, 0.35, 0.55), lyric: r() < 0.5 ? 'cinema' : 'line' }),
        (r) => ({ heroAmt: 0.55, heroSize: 0.3, heroY: 0.55, inkAmt: 0.25, prismAmt: 0.35, lyric: 'flow' }),
        (r) => ({ horizonAmt: 0.2, horizonY: 0.25, floorAmt: 0.4, lyric: 'line' })
      ],
      build: [(r) => ({ sunrise: 0.4, bokehAmt: 0.3, lyric: 'line' })],
      drop: [
        (r) => ({ bokehAmt: 0.75, sunrise: 0.4, leakRate: 0.3, letterbox: 0.3, lyric: 'line' }),
        (r) => ({ inkAmt: 0.55, letterbox: 0.4, lyric: 'flow' }),
        (r) => ({ beams: B(r, 5, { amt: 0.35, count: 6, speed: 0.2 }), bokehAmt: 0.4, letterbox: 0.35, lyric: 'line' })
      ],
      break: [(r) => ({ inkAmt: 0.35, lyric: 'cinema' })]
    }
  },

  riso: {
    label: 'Riso Print',
    fonts: { flow: "'Fraunces'", line: "'Syne'", impact: "'Syne'", cinema: "'Fraunces'" },
    upper: false,
    lineStyles: ['typewriter', 'rise', 'wave', 'kicker'],
    impactStyles: ['outlinefill', 'slam'],
    layouts: ['left', 'center', 'lower'],
    base: { risoAmt: 0.75, coverAmt: 0.3, dark: 0.45, grain: 0.1, haze: 0.5, punch: 0.25, bloomAmt: 0.7 },
    motion: M({ marks: 0.5, frame: 0.4 }),
    signature: 'tiles',
    sections: {
      intro: [(r) => ({ risoAmt: 0.6, sunrise: 0.3 })],
      verse: [(r) => ({ risoAmt: 0.75 }), (r) => ({ risoAmt: 0.3, coverAmt: 0.7, halftone: 0.22 }), (r) => ({ risoAmt: 0.6, heroAmt: 0.6, heroSize: 0.32, heroX: 0.68 })],
      build: [(r) => ({ risoAmt: 0.7, horizonAmt: 0.35, build: 0.5 })],
      drop: [
        (r) => ({ risoAmt: 1, leakRate: 0.3, punch: 0.4 }),
        (r) => ({ tilesAmt: 0.5, tilesN: 3, risoAmt: 0.5 }),
        (r) => ({ risoAmt: 0.4, coverAmt: 0.6, beams: B(r, 5, { amt: 0.45, count: 6 }), halftone: 0.2 })
      ],
      break: [(r) => ({ risoAmt: 0.5, lyric: 'flow' })]
    }
  },

  aurora: {
    label: 'Dream',
    fonts: { flow: "'Instrument Serif'", line: "'Instrument Serif'", impact: "'Instrument Serif'", cinema: "'Instrument Serif'" },
    upper: false,
    lineStyles: ['blur', 'wave'],
    impactStyles: ['outlinefill'],
    layouts: ['lower', 'center'],
    base: { coverAmt: 0.8, coverSpin: 0.08, dark: 0.5, haze: 0.5, bloomAmt: 1.2, feedback: 0.22, punch: 0.02, chroma: 0.02 },
    motion: M({}),
    signature: 'none',
    sections: {
      intro: [(r) => ({ auroraAmt: 0.6, lyric: 'cinema' })],
      verse: [(r) => ({ auroraAmt: 0.75, lyric: 'cinema' }), (r) => ({ ribbonAmt: 0.5, lyric: 'cinema' }), (r) => ({ causticAmt: 0.35, lyric: 'line' })],
      build: [(r) => ({ auroraAmt: 0.8, sunrise: 0.3, lyric: 'line' })],
      drop: [(r) => ({ auroraAmt: 1, horizonAmt: 0.3, lyric: 'line' }), (r) => ({ ribbonAmt: 0.7, bokehAmt: 0.3, lyric: 'cinema' })],
      break: [(r) => ({ causticAmt: 0.3, auroraAmt: 0.4, lyric: 'cinema' })]
    }
  },

  festival: {
    label: 'Festival',
    fonts: { flow: "'Syne'", line: "'Syne'", impact: "'Syne'", cinema: "'Fraunces'" },
    upper: false,
    lineStyles: ['kicker', 'wave', 'rise', 'split'],
    impactStyles: ['slam', 'stackslam', 'knockout'],
    layouts: ['center', 'lower', 'left'],
    base: { coverAmt: 0.55, dark: 0.45, haze: 0.6, bloomAmt: 0.9, beamTint: 0.15, grain: 0.04 },
    motion: M({ blocks: 0.4, rings: 0.5, sparks: 0.5 }),
    signature: 'rings',
    sections: {
      intro: [(r) => ({ sunrise: 0.35, horizonAmt: 0.35 }), (r) => ({ heroAmt: 0.8, heroSize: 0.38, sunrise: 0.25 })],
      verse: [
        (r) => ({ washAmt: R(r, 0.15, 0.3), washAngle: R(r, 0, 6.28), causticAmt: 0.3 }),
        (r) => ({ heroAmt: 0.75, heroX: 0.3, heroSize: 0.36, washAmt: 0.15 }),
        (r) => ({ coverAmt: 0.7, ribbonAmt: 0.3 })
      ],
      build: [(r) => ({ build: 0.6, sunrise: 0.5, beams: B(r, 0, { amt: 0.45, spread: 0.8 }), strobeMode: 'eighth', strobeAmt: 0.2 })],
      drop: [
        (r) => ({ coverAmt: 0.35, washAmt: R(r, 0.35, 0.6), washSpeed: R(r, 0.5, 1.2), beams: B(r, 0, { amt: 0.8 }), duoRate: 0.18 }),
        (r) => ({ tilesAmt: 0.75, tilesN: 4, beams: B(r, 3, { amt: 0.6 }), ringOnHit: 0.5 }),
        (r) => ({ beams: B(r, 7, { amt: 0.9, count: 8 }), washAmt: 0.35, ringOnHit: 0.4, strobeMode: 'beat', strobeAmt: 0.2 })
      ],
      break: [(r) => ({ coverAmt: 0.8, causticAmt: 0.3, bokehAmt: 0.3, lyric: 'flow' })]
    }
  }
}

// family -> candidate worlds (first = most natural)
export const FAMILY_WORLDS = {
  club: ['euphoria', 'afterlife', 'tokyo'],
  bass: ['shonen', 'noir', 'gawx'],
  pop: ['gawx', 'euphoria', 'tokyo'],
  rock: ['shonen', 'riso', 'noir'],
  soul: ['velvet', 'aurora'],
  acoustic: ['riso', 'velvet'],
  orchestral: ['aurora', 'velvet', 'afterlife', 'euphoria'],
  ambient: ['aurora', 'velvet'],
  world: ['festival', 'gawx', 'euphoria']
}

const SECTION_FALLBACK = { chorus: 'drop', outro: 'break', intro: 'break', verse: 'break', build: 'verse', break: 'verse' }

// hand-written seed recipes for a world/section, as {id, fn}; bred + song recipes are added by the director
export function recipesFor(worldKey, type) {
  const W = WORLDS[worldKey] || WORLDS.gawx
  let t = type
  for (let i = 0; i < 3 && !W.sections[t]; i++) t = SECTION_FALLBACK[t] || 'verse'
  const fns = W.sections[t] || W.sections.verse
  return { list: fns.map((fn, i) => ({ id: `h${i}`, fn })), key: `${worldKey}:${t}`, section: t }
}

export function composeLook(worldKey, type, recipe, r, ctx = {}) {
  const W = WORLDS[worldKey] || WORLDS.gawx
  const fn = typeof recipe === 'function' ? recipe : recipe.fn
  const raw = fn(r, ctx)
  const look = { ...BASE_LOOK, ...W.base, ...raw }
  look.beams = { ...BASE_LOOK.beams, ...(raw.beams || {}) }
  look.motion = { ...BASE_LOOK.motion, ...W.motion, ...(raw.motion || {}) }
  if (!raw.lyric) look.lyric = type === 'drop' || type === 'chorus' ? 'impact' : 'line'
  const lv = ctx.level ?? 0.6
  look.beams.amt *= 0.75 + 0.35 * lv
  if (type === 'chorus') {
    look.strobeAmt *= 0.6
    look.beams.amt *= 0.85
  }
  if (type === 'outro') look.master = 0.85
  // drops slam the letterbox open
  if (type === 'drop' || type === 'chorus') look.letterbox = Math.min(look.letterbox, raw.letterbox ?? 0)
  return look
}

// kept for the live director: a look straight from a family + section
export function makeLook(family, type, r, ctx = {}) {
  const worlds = FAMILY_WORLDS[family] || FAMILY_WORLDS.pop
  const w = ctx.world || worlds[0]
  const { list } = recipesFor(w, type)
  return composeLook(w, type, list[Math.floor(r() * list.length)], r, ctx)
}

export const PHRASE_BARS = { euphoria: 8, afterlife: 8, tokyo: 4, shonen: 4, gawx: 8, noir: 8, velvet: 16, riso: 8, aurora: 16, festival: 8 }
export const ANTICIPATE = { euphoria: 1, afterlife: 1, tokyo: 1, shonen: 1, gawx: 0.5, noir: 1, velvet: 0, riso: 0.5, aurora: 0, festival: 1 }
export const FADE = { euphoria: 0.5, afterlife: 0.9, tokyo: 0.2, shonen: 0.15, gawx: 0.4, noir: 0.35, velvet: 2.6, riso: 0.8, aurora: 4, festival: 0.5 }
