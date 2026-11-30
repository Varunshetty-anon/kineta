// Style genome: the show engine's evolving taste.
// - Daily mutation: every day weights for worlds, recipes and text styles drift (seeded by date),
//   and one recipe per world + one text style get a "style of the day" boost -> new looks daily.
// - Learning: watch time per world/recipe/text style is fed back. Long watches reinforce,
//   quick exits suppress. Weights are bounded so nothing ever disappears completely.
import { db } from '../core/db.js'
import { rng, hashString, todayKey, clamp } from '../core/util.js'
import { WORLDS, FAMILY_WORLDS } from './scenes.js'
import { breedGenes, mutateGenes, genesToRecipe } from './breeder.js'

// anti-slop: evolved presets with these words in their name never get picked
const SLOP_NAME = /neon|glow|rainbow|sparkle|holo|vapor/i
const ALL_STYLES = ['rise', 'kicker', 'scramble', 'glitch', 'chrome', 'outline', 'wave', 'split', 'neon', 'typewriter', 'stack', 'blur']

export class Genome {
  constructor() {
    this.state = { day: '', w: {}, learned: {}, sessions: 0, styleOfDay: null, recipeOfDay: {}, bred: {}, aiStyles: {}, nextId: 1 }
  }

  async load() {
    const s = await db.get('kv', 'genome').catch(() => null)
    if (s) this.state = { ...this.state, ...s, aiStyles: s.aiStyles || {} }
    if (!this.state.bred || !Object.keys(this.state.bred).length) this.state.day = '' // first run: breed now
    this.evolve()
  }

  save() {
    clearTimeout(this._t)
    this._t = setTimeout(() => db.put('kv', 'genome', this.state).catch(() => {}), 600)
  }

  evolve() {
    const day = todayKey()
    if (this.state.day === day) return
    const r = rng(hashString(`genome:${day}`))
    const w = {}
    const jitter = () => Math.exp((r() - 0.5) * 0.7) // lognormal-ish drift
    const bred = this.state.bred || {}
    const L = this.state.learned
    for (const [wk, W] of Object.entries(WORLDS)) {
      w[`world:${wk}`] = jitter()
      bred[wk] = bred[wk] || {}
      for (const [sec, list] of Object.entries(W.sections)) {
        list.forEach((_, i) => (w[`recipe:${wk}:${sec}:h${i}`] = jitter()))
        // breeding: cull what you don't watch, keep winners, add a mutant of the best + a newborn
        let pop = (bred[wk][sec] || []).filter((b) => {
          const fit = L[`recipe:${wk}:${sec}:b${b.id}`] || 0
          const ageDays = (Date.now() - b.born) / 86400000
          return fit > -0.3 && (ageDays < 6 || fit > 0.25)
        })
        pop.sort((a, b) => (L[`recipe:${wk}:${sec}:b${b.id}`] || 0) - (L[`recipe:${wk}:${sec}:b${a.id}`] || 0))
        if (pop[0]) pop.push({ id: this.state.nextId++, genes: mutateGenes(wk, pop[0].genes, r), born: Date.now(), parent: pop[0].id })
        pop.push({ id: this.state.nextId++, genes: breedGenes(wk, sec, r), born: Date.now() })
        bred[wk][sec] = pop.slice(-5)
        for (const b of bred[wk][sec]) w[`recipe:${wk}:${sec}:b${b.id}`] = jitter() * ((Date.now() - b.born) / 86400000 < 1 ? 1.3 : 1)
      }
      const secs = Object.keys(W.sections)
      const sec = secs[Math.floor(r() * secs.length)]
      this.state.recipeOfDay[wk] = `${wk}:${sec}:h${Math.floor(r() * W.sections[sec].length)}`
    }
    this.state.bred = bred
    for (const s of ALL_STYLES) w[`style:${s}`] = jitter()
    this.state.styleOfDay = ALL_STYLES[Math.floor(r() * ALL_STYLES.length)]
    this.state.w = w
    this.state.day = day
    this.save()
  }

  weight(key) {
    const base = this.state.w[key] ?? (key.startsWith('recipe:') && /:s-/.test(key) ? 1.2 : 1)
    const learned = this.state.learned[key] ?? 0
    let v = base * Math.exp(clamp(learned, -1.6, 1.6))
    if (key === `style:${this.state.styleOfDay}`) v *= 1.6
    if (key.startsWith('recipe:') && Object.values(this.state.recipeOfDay).includes(key.slice(7))) v *= 1.7
    return v
  }

  // pick a world for a song: family fit x song features x genome weight
  pickWorld(family, features, r, avoid = [], preferred = null) {
    const base = FAMILY_WORLDS[family] || FAMILY_WORLDS.pop
    const cands = preferred?.length ? [...new Set([...base, ...preferred])] : base
    const f = features || {}
    const fit = (wk, i) => {
      let s = 1 / (1 + i * 0.6)
      if (wk === 'afterlife') s *= (f.valence ?? 0.5) < 0.45 ? 1.6 : 0.6
      if (wk === 'euphoria') s *= (f.valence ?? 0.5) > 0.5 ? 1.4 : 0.8
      if (wk === 'tokyo') s *= (f.brightness ?? 0.5) > 0.6 || (f.onsetRate ?? 1) > 2.2 ? 1.4 : 0.7
      if (wk === 'shonen') s *= (f.arousal ?? 0.5) > 0.6 ? 1.5 : 0.7
      if (wk === 'noir') s *= (f.valence ?? 0.5) < 0.45 ? 1.4 : 0.7
      if (wk === 'riso') s *= (f.arousal ?? 0.5) < 0.6 ? 1.3 : 0.8
      if (wk === 'aurora') s *= (f.arousal ?? 0.5) < 0.35 ? 1.5 : 0.8
      if (preferred?.includes(wk)) s *= 2.4
      if (avoid.includes(wk)) s *= 0.35
      return s * this.weight(`world:${wk}`)
    }
    return r.weighted(cands.map((wk, i) => [wk, fit(wk, i)]))
  }

  // bred scenes for a world/section as recipes the director can use
  bredFor(worldKey, section) {
    return ((this.state.bred?.[worldKey] || {})[section] || []).map((b) => ({
      id: `b${b.id}`,
      fn: b.look ? () => ({ ...b.look }) : genesToRecipe(b.genes, section),
      genes: b.genes || []
    }))
  }

  customStyle(key) {
    return this.state.aiStyles?.[key] || null
  }

  addAiEvolution(recipes = [], lyricPresets = []) {
    const bred = (this.state.bred = this.state.bred || {})
    for (const rec of recipes) {
      bred[rec.world] = bred[rec.world] || {}
      const list = (bred[rec.world][rec.section] = bred[rec.world][rec.section] || [])
      const id = this.state.nextId++
      list.push({ id, look: rec.look, genes: Object.keys(rec.look), born: Date.now(), ai: true })
      bred[rec.world][rec.section] = list.slice(-6)
      this.state.w[`recipe:${rec.world}:${rec.section}:b${id}`] = 1.35
    }
    this.state.aiStyles = this.state.aiStyles || {}
    for (const p of lyricPresets) {
      if (SLOP_NAME.test(p.id)) continue // anti-slop: no neon / glow / rainbow presets
      this.state.aiStyles[p.id] = { y: p.y, blur: p.blur, scale: p.scale, track: p.track, glow: Math.min(0.12, p.glow || 0) }
      this.state.w[`style:${p.id}`] = 1.25
    }
    // Bound aiStyles map size cleanly
    const keys = Object.keys(this.state.aiStyles)
    for (const k of keys.slice(0, Math.max(0, keys.length - 8))) delete this.state.aiStyles[k]
    this.save()
  }

  pickRecipe(worldKey, section, list, r, excludeId = null, boost = {}) {
    const opts = list
      .filter((x) => x.id !== excludeId || list.length === 1)
      .map((x) => [x, this.weight(`recipe:${worldKey}:${section}:${x.id}`) * (boost[x.id] || 1)])
    return r.weighted(opts)
  }

  get bredCount() {
    let n = 0
    for (const w of Object.values(this.state.bred || {})) for (const l of Object.values(w)) n += l.length
    return n
  }

  pickStyle(pool, r, exclude = null) {
    const custom = Object.keys(this.state.aiStyles || {}).filter((k) => !SLOP_NAME.test(k))
    const full = custom.length && pool.length >= 3 ? [...pool, ...custom.slice(0, 2)] : pool
    const opts = full.filter((s) => s !== exclude || full.length === 1).map((s) => [s, this.weight(`style:${s}`) * (s.startsWith('custom:') ? 0.55 : 1)])
    return r.weighted(opts)
  }

  // feedback from a show session
  learn({ world, recipes = [], styles = [], watched = 0, duration = 1, exitedEarly = false, liked = false }) {
    const frac = clamp(watched / Math.max(30, duration))
    let delta = (frac - 0.45) * 0.5
    if (exitedEarly && watched < 25) delta = -0.35
    if (liked) delta += 0.4
    const L = this.state.learned
    const add = (k, d) => (L[k] = clamp((L[k] || 0) + d, -2, 2))
    if (world) add(`world:${world}`, delta)
    for (const k of recipes) add(`recipe:${k}`, delta * 0.6)
    for (const s of styles) add(`style:${s}`, delta * 0.4)
    this.state.sessions++
    this.save()
  }
}

export const genome = new Genome()
