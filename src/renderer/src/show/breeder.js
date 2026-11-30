// Scene breeder: the engine invents scenes instead of only replaying hand-written ones.
// A scene is a small genome of "genes" (visual elements + accents). New scenes are bred
// (a) daily per world/section by the style genome (random + mutations of the fittest), and
// (b) per song, biased by that song's own audio features, so every new track gets scenes
// made for it. Fitness comes from how long you actually watch them (see genome.js).

const R = (r, a, b) => a + (b - a) * r()

// gene -> partial look; `k` is section intensity 0..1
const GENES = {
  'beam:fan': (r, k) => ({ beams: { amt: 0.55 + 0.45 * k, count: Math.round(R(r, 6, 13)), spread: R(r, 0.9, 1.8), sweep: R(r, 0.3, 0.9), speed: R(r, 0.4, 1.4), width: R(r, 0.012, 0.026), rig: 0, chase: r() < 0.3 ? 0.6 : 0 } }),
  'beam:towers': (r, k) => ({ beams: { amt: 0.5 + 0.4 * k, count: Math.round(R(r, 6, 10)), spread: R(r, 0.8, 1.6), sweep: R(r, 0.3, 0.7), speed: R(r, 0.4, 1), width: R(r, 0.014, 0.026), rig: 1, chase: 0 } }),
  'beam:truss': (r, k) => ({ beams: { amt: 0.4 + 0.4 * k, count: Math.round(R(r, 4, 9)), spread: R(r, 0.6, 1.4), sweep: R(r, 0.2, 0.8), speed: R(r, 0.3, 0.9), width: R(r, 0.014, 0.03), rig: 2, chase: 0 } }),
  'beam:cross': (r, k) => ({ beams: { amt: 0.55 + 0.4 * k, count: Math.round(R(r, 8, 12)), spread: R(r, 0.8, 1.6), sweep: R(r, 0.3, 0.8), speed: R(r, 0.5, 1.2), width: R(r, 0.012, 0.024), rig: 3, chase: 0 } }),
  'beam:godrays': (r, k) => ({ beams: { amt: 0.35 + 0.5 * k, count: Math.round(R(r, 5, 9)), spread: R(r, 0.6, 1.6), sweep: R(r, 0.2, 0.6), speed: R(r, 0.2, 0.6), width: 0.02, rig: 5, chase: 0 } }),
  'beam:spots': (r, k) => ({ beams: { amt: 0.5 + 0.4 * k, count: Math.round(R(r, 2, 6)), spread: R(r, 0.8, 1.5), sweep: R(r, 0.2, 0.7), speed: R(r, 0.3, 0.8), width: 0.02, rig: 6, chase: 0 } }),
  'beam:blinders': (r, k) => ({ beams: { amt: 0.6 + 0.4 * k, count: Math.round(R(r, 5, 8)), spread: 1, sweep: 0.3, speed: 0.5, width: 0.02, rig: 7, chase: 0 } }),
  'beam:sheet': (r, k) => ({ beams: { amt: 0.55 + 0.45 * k, count: 8, spread: R(r, 0.4, 1.2), sweep: 0.5, speed: R(r, 0.4, 1), width: 0.02, rig: 8, chase: 0 } }),
  'beam:scanner': (r) => ({ beams: { amt: R(r, 0.35, 0.55), count: Math.round(R(r, 1, 2)), spread: 0.3, sweep: R(r, 0.5, 0.9), speed: R(r, 0.3, 0.6), width: 0.03, rig: 4, chase: 0 } }),
  hero: (r, k) => ({ heroAmt: R(r, 0.7, 1), heroSize: R(r, 0.3, 0.46), heroX: r() < 0.6 ? 0.5 : r() < 0.5 ? 0.32 : 0.68, heroTilt: r() < 0.4 ? 1 : 0 }),
  led: (r, k) => ({ ledAmt: 0.35 + 0.6 * k, ledCell: R(r, 28, 64) }),
  tiles: (r, k) => ({ tilesAmt: 0.4 + 0.55 * k, tilesN: Math.round(R(r, 3, 6)) }),
  riso: (r) => ({ risoAmt: R(r, 0.5, 0.9) }),
  chrome: (r) => ({ chromeAmt: R(r, 0.35, 0.6) }),
  aurora: (r, k) => ({ auroraAmt: 0.4 + 0.5 * k }),
  ribbons: (r, k) => ({ ribbonAmt: 0.3 + 0.4 * k }),
  caustics: (r) => ({ causticAmt: R(r, 0.2, 0.4) }),
  eclipse: (r, k) => ({ eclipseAmt: 0.55 + 0.45 * k }),
  ink: (r) => ({ inkAmt: R(r, 0.25, 0.55) }),
  streaks: (r, k) => ({ streakAmt: 0.3 + 0.5 * k }),
  bokeh: (r) => ({ bokehAmt: R(r, 0.3, 0.7) }),
  monolith: (r) => ({ monolithAmt: R(r, 0.6, 1) }),
  wash: (r, k) => ({ washAmt: 0.12 + 0.4 * k, washAngle: R(r, 0, 6.28), washSpeed: R(r, 0.3, 1.2) }),
  horizon: (r) => ({ horizonAmt: R(r, 0.25, 0.5), horizonY: R(r, 0.14, 0.3) }),
  sunrise: (r) => ({ sunrise: R(r, 0.25, 0.55) }),
  spot: (r) => ({ spotAmt: R(r, 0.3, 0.6) }),
  coverflow: (r) => ({ coverAmt: R(r, 0.55, 0.9) }),
  prism: (r) => ({ prismAmt: R(r, 0.35, 0.7) }),
  liquid: (r, k) => ({ liquidAmt: 0.35 + 0.4 * k }),
  embers: (r, k) => ({ emberAmt: 0.35 + 0.5 * k }),
  floor: (r) => ({ floorAmt: R(r, 0.4, 0.75) }),
  strings: (r, k) => ({ stringAmt: 0.42 + 0.48 * k }),
  halo: (r, k) => ({ haloAmt: 0.42 + 0.48 * k }),
  halftone: (r) => ({ halftone: R(r, 0.15, 0.3) }),
  scan: (r) => ({ scan: R(r, 0.15, 0.35) }),
  // accents (rules the conductor applies on the beat grid)
  'acc:duo': (r, k) => ({ duoRate: 0.15 + 0.35 * k }),
  'acc:ring': (r) => ({ ringOnHit: R(r, 0.3, 0.6) }),
  'acc:impact': (r) => ({ impactRate: R(r, 0.15, 0.35) }),
  'acc:strobe': (r, k) => ({ strobeMode: r() < 0.6 ? 'beat' : 'snare', strobeAmt: 0.15 + 0.3 * k }),
  'acc:leak': (r) => ({ leakRate: R(r, 0.2, 0.4) }),
  'acc:feedback': (r) => ({ feedback: R(r, 0.15, 0.3) })
}

const BG = ['hero', 'led', 'tiles', 'riso', 'chrome', 'coverflow', 'eclipse', 'monolith', 'aurora', 'prism', 'liquid', 'strings', 'halo']
const LIGHT = ['beam:fan', 'beam:towers', 'beam:truss', 'beam:cross', 'beam:godrays', 'beam:spots', 'beam:blinders', 'beam:sheet', 'beam:scanner']
const ACC = ['acc:duo', 'acc:ring', 'acc:impact', 'acc:strobe', 'acc:leak', 'acc:feedback']

// what each world is allowed to use (keeps genre purity: no strobes in velvet, no lasers in dream)
export const WORLD_GENES = {
  euphoria: ['beam:fan', 'beam:cross', 'beam:blinders', 'beam:sheet', 'beam:godrays', 'beam:truss', 'led', 'hero', 'halo', 'wash', 'streaks', 'horizon', 'bokeh', 'embers', 'floor', 'acc:ring', 'acc:strobe', 'acc:feedback'],
  afterlife: ['monolith', 'eclipse', 'halo', 'liquid', 'floor', 'strings', 'beam:sheet', 'beam:godrays', 'beam:spots', 'beam:fan', 'beam:blinders', 'beam:scanner', 'horizon', 'aurora', 'scan', 'acc:ring', 'acc:strobe'],
  tokyo: ['led', 'tiles', 'hero', 'streaks', 'liquid', 'prism', 'scan', 'beam:fan', 'beam:cross', 'beam:truss', 'coverflow', 'acc:duo', 'acc:strobe', 'acc:ring'],
  shonen: ['hero', 'tiles', 'chrome', 'coverflow', 'streaks', 'embers', 'halftone', 'spot', 'beam:towers', 'beam:cross', 'acc:duo', 'acc:impact', 'acc:strobe'],
  gawx: ['hero', 'tiles', 'coverflow', 'prism', 'wash', 'ribbons', 'caustics', 'halftone', 'beam:fan', 'bokeh', 'acc:duo', 'acc:ring', 'acc:leak'],
  noir: ['chrome', 'liquid', 'embers', 'floor', 'halo', 'spot', 'beam:spots', 'beam:towers', 'beam:cross', 'hero', 'coverflow', 'acc:impact', 'acc:duo', 'acc:strobe'],
  velvet: ['coverflow', 'bokeh', 'ink', 'prism', 'strings', 'floor', 'hero', 'sunrise', 'horizon', 'beam:godrays', 'acc:leak', 'acc:feedback'],
  riso: ['riso', 'coverflow', 'tiles', 'hero', 'strings', 'halftone', 'sunrise', 'horizon', 'beam:godrays', 'acc:leak'],
  aurora: ['aurora', 'ribbons', 'caustics', 'strings', 'halo', 'prism', 'coverflow', 'bokeh', 'horizon', 'sunrise', 'acc:feedback'],
  festival: ['wash', 'caustics', 'embers', 'floor', 'halo', 'tiles', 'hero', 'coverflow', 'sunrise', 'beam:fan', 'beam:cross', 'beam:blinders', 'ribbons', 'acc:ring', 'acc:duo', 'acc:leak']
}

const SECTION_K = { intro: 0.3, verse: 0.5, build: 0.6, drop: 0.95, chorus: 0.8, break: 0.35, outro: 0.3 }

// make a new gene list for a world/section. bias: { gene: weight } (from song features)
export function breedGenes(worldKey, section, r, bias = {}) {
  const allowed = WORLD_GENES[worldKey] || WORLD_GENES.gawx
  const pick = (pool, n) => {
    const opts = pool.filter((g) => allowed.includes(g))
    const out = []
    for (let i = 0; i < n && opts.length; i++) {
      const g = r.weighted(opts.map((x) => [x, (bias[x] ?? 1) * (out.includes(x) ? 0 : 1)]))
      if (!out.includes(g)) out.push(g)
    }
    return out
  }
  const k = SECTION_K[section] ?? 0.5
  const genes = []
  genes.push(...pick(BG, r() < 0.25 ? 2 : 1))
  if (section !== 'break' || r() < 0.5) genes.push(...pick(LIGHT, 1))
  const soft = pick(['wash', 'horizon', 'sunrise', 'bokeh', 'ink', 'streaks', 'ribbons', 'caustics', 'spot', 'embers', 'floor', 'strings', 'halo', 'halftone', 'scan'], r() < 0.65 ? 1 : 0)
  genes.push(...soft)
  if (k > 0.55) genes.push(...pick(ACC, r() < 0.5 ? 2 : 1))
  return [...new Set(genes)]
}

// small mutation: swap one gene for another allowed one of the same kind
export function mutateGenes(worldKey, genes, r) {
  const allowed = WORLD_GENES[worldKey] || WORLD_GENES.gawx
  const g = genes.slice()
  const i = Math.floor(r() * g.length)
  const kind = (x) => (BG.includes(x) ? BG : LIGHT.includes(x) ? LIGHT : ACC.includes(x) ? ACC : null)
  const pool = (kind(g[i]) || allowed).filter((x) => allowed.includes(x) && !g.includes(x))
  if (pool.length) g[i] = pool[Math.floor(r() * pool.length)]
  return g
}

export function genesToRecipe(genes, section) {
  const k = SECTION_K[section] ?? 0.5
  return (r) => {
    let look = {}
    for (const g of genes) {
      const fn = GENES[g]
      if (fn) look = { ...look, ...fn(r, k), ...(look.beams && g.startsWith('beam:') ? {} : {}) }
    }
    if (section === 'build') look.build = 0.8
    if (section === 'break' || section === 'intro') look.lyric = look.heroAmt ? 'line' : 'flow'
    return look
  }
}

// song-specific gene bias from its analysis features
export function songBias(features = {}, analysis = {}) {
  const b = {}
  const bass = features.bassRatio || 10
  const bright = features.brightness ?? 0.5
  const arousal = features.arousal ?? 0.5
  const valence = features.valence ?? 0.5
  const perc = features.percussive ?? 0.3
  if (bass > 12) Object.assign(b, { monolith: 1.6, liquid: 1.4, floor: 1.3, 'beam:towers': 1.4, streaks: 1.3, 'acc:impact': 1.4 })
  if (bright > 0.6) Object.assign(b, { led: 1.5, prism: 1.4, caustics: 1.4, 'beam:sheet': 1.4, scan: 1.3 })
  if (valence > 0.55) Object.assign(b, { wash: 1.5, sunrise: 1.4, tiles: 1.3, embers: 1.3, 'acc:ring': 1.3 })
  if (valence < 0.4) Object.assign(b, { eclipse: 1.5, chrome: 1.4, liquid: 1.4, floor: 1.3, 'beam:spots': 1.4, spot: 1.3 })
  if (arousal > 0.65) Object.assign(b, { embers: 1.5, 'beam:fan': 1.4, 'beam:cross': 1.3, 'acc:strobe': 1.3, 'acc:duo': 1.3 })
  if (arousal < 0.4) Object.assign(b, { bokeh: 1.6, prism: 1.5, aurora: 1.5, ink: 1.4, coverflow: 1.4 })
  if (perc < 0.26 || (features.dynamics ?? 0.3) > 0.42) Object.assign(b, { strings: 1.75, halo: 1.55, aurora: 1.5, ribbons: 1.45 })
  if (perc > 0.45) Object.assign(b, { 'acc:impact': 1.5, halftone: 1.3 })
  if ((analysis.sections || []).filter((s) => s.type === 'drop' || s.type === 'chorus').length >= 1) b.halo = Math.max(b.halo || 1, 1.45)
  if ((analysis.sections || []).filter((s) => s.type === 'drop').length >= 2) b['beam:blinders'] = 1.4
  return b
}
