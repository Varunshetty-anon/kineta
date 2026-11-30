// Daily AI evolution: once per day asks the smart model to invent fresh visual recipes
// (inside safe shader ranges) and lyric animation presets (CSS variable tuples).
import { groq } from './groq.js'
import { vocabularyText, ELEMENT_NOTES } from './vocab.js'
import { memory } from './memory.js'
import { WORLDS } from '../show/scenes.js'
import { db } from '../core/db.js'
import { clamp, todayKey } from '../core/util.js'

const VALID_SECTIONS = new Set(['intro', 'verse', 'build', 'drop', 'break'])

const SYSTEM = `You evolve a music visualizer's visual and typographic vocabulary once per day.
Study what worked in recent shows and invent:
1) 3 new visual recipes ("recipes"): each targets a world + section, picks at most 3 visual elements (0..1) + optional beams { rig: 0..8, amt: 0..1 }.
2) 2 new lyric animation presets ("lyricPresets"): { "name": "short-kebab", "y": -40..40, "blur": 0..12, "scale": 0.85..1.18, "track": -0.04..0.14, "glow": 0..0.12 }.
Taste rules (the owner rejects "AI slop"): no neon, no heavy glow, no rainbow colour, no generic sparkle. Presets should feel like
real title design (A24 / Apple Music lyrics / concert captions): motion comes from timing, focus pulls, tracking and weight,
not from glow. Recipes: restraint, at most 3 elements, nothing that would look like a stock screensaver.
Reply ONLY with JSON: { "recipes": [...], "lyricPresets": [...] }.`

export async function evolveDaily(genome, force = false) {
  if (!groq.ready || !groq.canSpend('smart') || !genome) return null
  const day = todayKey()
  if (!force) {
    const last = await db.get('kv', 'ai-evolve-day').catch(() => null)
    if (last?.day === day) return null
  }
  const topLearned = Object.entries(genome.state?.learned || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
  const memGood = memory.entries.filter((e) => e.score >= 0.25).slice(0, 4).map((e) => `${e.world} (${e.family}): ${e.read}`)
  const memBad = memory.entries.filter((e) => e.score <= -0.3).slice(0, 4).map((e) => `${e.world} (${e.family}): ${e.read}`)
  try {
    const raw = await groq.chatJSON(
      'smart',
      SYSTEM,
      `${vocabularyText()}\nTOP LEARNED:\n${JSON.stringify(topLearned)}\nLIKED SHOWS:\n${JSON.stringify(memGood)}\nRE-ROLLED/AVOID:\n${JSON.stringify(memBad)}`,
      { maxTokens: 1200, temperature: 0.85 }
    )
    const recipes = []
    for (const r of Array.isArray(raw?.recipes) ? raw.recipes.slice(0, 4) : []) {
      if (!WORLDS[r?.world] || !VALID_SECTIONS.has(r?.section) || !r?.look || typeof r.look !== 'object') continue
      const els = Object.entries(r.look)
        .filter(([k]) => ELEMENT_NOTES[k] != null)
        .map(([k, v]) => [k, clamp(Number(v) || 0, 0, 1)])
        .filter(([, v]) => v > 0.02)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
      if (!els.length) continue
      const look = Object.fromEntries(els)
      if (r.look.beams && typeof r.look.beams === 'object') {
        look.beams = {
          rig: clamp(Math.round(Number(r.look.beams.rig) || 0), 0, 8),
          amt: clamp(Number(r.look.beams.amt) || 0.5, 0, 1)
        }
      }
      recipes.push({ world: r.world, section: r.section, look })
    }

    const lyricPresets = []
    for (const p of Array.isArray(raw?.lyricPresets) ? raw.lyricPresets.slice(0, 3) : []) {
      const slug = String(p?.name || 'evo')
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 20)
      if (!slug) continue
      lyricPresets.push({
        id: `custom:${slug}`,
        y: Math.round(clamp(Number(p.y) || 0, -40, 40)),
        blur: Math.round(clamp(Number(p.blur) || 4, 0, 12)),
        scale: Number(clamp(Number(p.scale) || 0.94, 0.85, 1.18).toFixed(2)),
        track: Number(clamp(Number(p.track) || 0, -0.04, 0.14).toFixed(3)),
        glow: Number(clamp(Number(p.glow) || 0, 0, 0.12).toFixed(2))
      })
    }

    if (recipes.length || lyricPresets.length) {
      genome.addAiEvolution(recipes, lyricPresets)
      await db.put('kv', 'ai-evolve-day', { day, recipes: recipes.length, presets: lyricPresets.length })
    }
    return { recipes, lyricPresets }
  } catch (err) {
    console.warn('[ai:evolve]', err?.message || err)
    return null
  }
}
