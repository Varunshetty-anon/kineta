/**
 * PaletteLibrary — Curated Art-Direction & Genre Color Palettes
 *
 * Designed for cohesive cinema & editorial aesthetics:
 *   c1: Primary hero wash / graphic accent
 *   c2: Secondary contrast / rim light
 *   c3: Highlight / kinetic ink / flash
 *   c4: Deep stage floor / shadow tint
 */

function hexToRgb(hex) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
  return result
    ? [
        parseInt(result[1], 16) / 255,
        parseInt(result[2], 16) / 255,
        parseInt(result[3], 16) / 255
      ]
    : [0, 0, 0]
}

const rawPalettes = [
  // --- ELECTRONIC / MONOLITH / CYBER (0 - 3) ---
  { id: 'afterlife-monolith', name: 'Afterlife Monolith', genre: 'ELECTRONIC', c1: '#38bdf8', c2: '#6366f1', c3: '#f8fafc', c4: '#040711' },
  { id: 'tokyo-cyber-amv', name: 'Tokyo Cyber AMV', genre: 'ELECTRONIC', c1: '#00f5d4', c2: '#ff2a85', c3: '#fef08a', c4: '#060312' },
  { id: 'hyper-acid', name: 'Acid Club', genre: 'ELECTRONIC', c1: '#22c55e', c2: '#0ea5e9', c3: '#eaff7b', c4: '#050b0e' },
  { id: 'obsidian-ice', name: 'Obsidian Ice', genre: 'ELECTRONIC', c1: '#60a5fa', c2: '#a855f7', c3: '#ffffff', c4: '#05050a' },

  // --- ROCK / SHONEN IMPACT (4 - 7) ---
  { id: 'shonen-crimson', name: 'Shonen Impact', genre: 'ROCK', c1: '#ef4444', c2: '#f97316', c3: '#ffffff', c4: '#0a0304' },
  { id: 'ink-overdrive', name: 'Manga Ink Strobe', genre: 'ROCK', c1: '#f8fafc', c2: '#dc2626', c3: '#94a3b8', c4: '#070709' },
  { id: 'molten-amber', name: 'Molten Voltage', genre: 'ROCK', c1: '#f59e0b', c2: '#b91c1c', c3: '#fffbeb', c4: '#0e0503' },
  { id: 'steel-crimson', name: 'Steel & Ember', genre: 'ROCK', c1: '#e11d48', c2: '#64748b', c3: '#f1f5f9', c4: '#090608' },

  // --- ROMANTIC / 35MM CINEMA (8 - 11) ---
  { id: 'velvet-35mm', name: 'Velvet 35mm', genre: 'ROMANTIC', c1: '#fb7185', c2: '#7c3aed', c3: '#fde68a', c4: '#100616' },
  { id: 'golden-hour', name: '35mm Golden Hour', genre: 'ROMANTIC', c1: '#f472b6', c2: '#fb923c', c3: '#fef3c7', c4: '#140914' },
  { id: 'moonlit-plum', name: 'Moonlit Plum', genre: 'ROMANTIC', c1: '#c084fc', c2: '#f43f5e', c3: '#fff1f2', c4: '#0d0614' },
  { id: 'silk-horizon', name: 'Silk Horizon', genre: 'ROMANTIC', c1: '#fda4af', c2: '#4f46e5', c3: '#fff7ed', c4: '#0a0816' },

  // --- HIP_HOP / NOIR 808 / GAWX (12 - 15) ---
  { id: 'noir-808-chrome', name: 'Noir 808 Chrome', genre: 'HIP_HOP', c1: '#9333ea', c2: '#f59e0b', c3: '#f8fafc', c4: '#07040e' },
  { id: 'gawx-cobalt-pop', name: 'Gawx Cobalt Pop', genre: 'HIP_HOP', c1: '#3b82f6', c2: '#facc15', c3: '#fb7185', c4: '#070a18' },
  { id: 'emerald-808', name: 'Emerald 808', genre: 'HIP_HOP', c1: '#10b981', c2: '#4338ca', c3: '#fde047', c4: '#040a0e' },
  { id: 'chrome-midnight', name: 'Chrome Midnight', genre: 'HIP_HOP', c1: '#6366f1', c2: '#ec4899', c3: '#f8fafc', c4: '#060611' },

  // --- POP / EUPHORIA / GAWX POP ART (16 - 19) ---
  { id: 'euphoria-mainstage', name: 'Euphoria Mainstage', genre: 'POP', c1: '#06b6d4', c2: '#ec4899', c3: '#fde047', c4: '#090614' },
  { id: 'gawx-tangerine', name: 'Gawx Tangerine', genre: 'POP', c1: '#fb923c', c2: '#2563eb', c3: '#bef264', c4: '#0b0a14' },
  { id: 'miami-sunrise', name: 'Sunset Pop', genre: 'POP', c1: '#f97316', c2: '#e11d48', c3: '#38bdf8', c4: '#100412' },
  { id: 'aurora-pop', name: 'Aurora Prism', genre: 'POP', c1: '#22d3ee', c2: '#a855f7', c3: '#a3e635', c4: '#060914' },

  // --- ACOUSTIC / RISOGRAPH PAPER (20 - 23) ---
  { id: 'risograph-paper', name: 'Risograph Ochre', genre: 'ACOUSTIC', c1: '#eab308', c2: '#0d9488', c3: '#fef9c3', c4: '#120e09' },
  { id: 'warm-tungsten', name: 'Warm Tungsten', genre: 'ACOUSTIC', c1: '#f59e0b', c2: '#0284c7', c3: '#fef3c7', c4: '#110b06' },
  { id: 'honey-oak', name: 'Terracotta Folk', genre: 'ACOUSTIC', c1: '#e07a5f', c2: '#3d5a80', c3: '#f4f1de', c4: '#120d0a' },
  { id: 'misty-stage', name: 'Nordic Indigo', genre: 'ACOUSTIC', c1: '#7dd3fc', c2: '#fb923c', c3: '#f8fafc', c4: '#090e14' }
]

export const PaletteLibrary = rawPalettes.map((p) => ({
  id: p.id,
  name: p.name,
  genre: p.genre,
  hex1: p.c1,
  hex2: p.c2,
  hex3: p.c3,
  hex4: p.c4,
  c1: hexToRgb(p.c1),
  c2: hexToRgb(p.c2),
  c3: hexToRgb(p.c3),
  c4: hexToRgb(p.c4)
}))

export function getPaletteById(id) {
  return PaletteLibrary.find((p) => p.id === id) || PaletteLibrary[0]
}

export function getPalettesForGenre(genre) {
  const matched = PaletteLibrary.filter((p) => p.genre === genre)
  if (matched.length > 0) return matched
  return PaletteLibrary.filter((p) => p.genre === 'POP')
}
