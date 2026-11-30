// In-context learning memory for the AI show director: tracks watch time, likes, skips & re-rolls
// per brief, returning the best and worst past exemplars per family + script for future prompts.
import { db } from '../core/db.js'
import { clamp } from '../core/util.js'

const MAX_ENTRIES = 160

export class AiMemory {
  constructor() {
    this.entries = []
  }

  async load() {
    const saved = await db.get('kv', 'ai-memory').catch(() => null)
    if (Array.isArray(saved?.entries)) this.entries = saved.entries.slice(0, MAX_ENTRIES)
  }

  save() {
    clearTimeout(this._t)
    this._t = setTimeout(() => db.put('kv', 'ai-memory', { entries: this.entries }).catch(() => {}), 500)
  }

  record({ brief, track, watched = 0, duration = 180, exitedEarly = false, rerolled = false, liked = false } = {}) {
    if (!brief?.read || (watched < 4 && !rerolled)) return
    const frac = clamp(watched / Math.max(30, duration))
    let score = (frac - 0.4) * 1.2
    if (liked) score += 0.6
    if (exitedEarly && watched < 25) score -= 0.65
    if (rerolled) score -= 0.9
    score = clamp(Math.round(score * 100) / 100, -1.5, 1.5)

    const id = track?.id || `${brief.world}:${brief.read.slice(0, 24)}`
    const idx = this.entries.findIndex((e) => e.trackId === id && e.world === brief.world)
    const entry = {
      trackId: id,
      title: track?.title || '',
      artist: track?.artist || '',
      family: brief.family || '',
      lang: brief.lang || 'latin',
      world: brief.world,
      read: brief.read,
      avoid: brief.avoid || [],
      score,
      at: Date.now()
    }
    if (idx >= 0) this.entries[idx] = entry
    else this.entries.unshift(entry)
    this.entries = this.entries.slice(0, MAX_ENTRIES)
    this.save()
  }

  exemplars(family, lang = 'latin') {
    const pool = this.entries.filter((e) => !family || e.family === family || e.lang === lang)
    const ranked = pool
      .map((e) => ({ e, s: e.score + (e.lang === lang ? 0.15 : 0) + (e.family === family ? 0.15 : 0) }))
      .sort((a, b) => b.s - a.s)
    const good = ranked
      .filter((x) => x.e.score >= 0.25)
      .slice(0, 3)
      .map(({ e }) => `${e.title} — ${e.artist} [${e.world}]: ${e.read}`)
    const bad = ranked
      .slice()
      .reverse()
      .filter((x) => x.e.score <= -0.3)
      .slice(0, 3)
      .map(({ e }) => `${e.title} [${e.world}]: ${e.read}`)
    return { good, bad }
  }
}

export const memory = new AiMemory()
