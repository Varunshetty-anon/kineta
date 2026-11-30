// Fast AI tagger: labels library tracks in batches of 10 with mood words, language,
// visual scene, and a 7D vibe vector used by taste v3, Automix and DJ.
import { groq } from './groq.js'
import { clamp } from '../core/util.js'

const VIBE_KEYS = ['valence', 'arousal', 'darkness', 'danceability', 'romance', 'aggression', 'spirituality']

const SYSTEM = `You tag songs for a music visualizer's taste & mood engine.
For each song return compact moods (2-4 words), ISO language code (en, pa, hi, es, ja, ko, ar, ...), a 1-line visual scene, and 0..1 scores for valence, arousal, darkness, danceability, romance, aggression, spirituality.
Reply ONLY with JSON: { "items": [ { "id": "...", "moods": ["..."], "lang": "en", "scene": "...", "vibe": { "valence": 0.5, ... } } ] }.`

export class AiTagger {
  constructor() {
    this.timer = 0
    this.busy = false
  }

  async tagBatch(tracks, lib) {
    if (!groq.ready || !groq.canSpend('fast') || this.busy) return 0
    const todo = (tracks || []).filter((t) => t && t.ai?.v !== 1 && !t.transient).slice(0, 10)
    if (!todo.length) return 0
    this.busy = true
    try {
      const payload = todo.map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        album: t.album || '',
        genres: (t.genreTags || []).slice(0, 3),
        bpm: t.bpm || 0
      }))
      const res = await groq.chatJSON('fast', SYSTEM, JSON.stringify({ tracks: payload }), { maxTokens: 1400, temperature: 0.3 })
      const byId = new Map((Array.isArray(res?.items) ? res.items : []).map((x) => [x?.id, x]))
      let tagged = 0
      for (const t of todo) {
        const item = byId.get(t.id)
        if (!item) {
          await lib.patch(t.id, { ai: { v: 1, skipped: true } })
          continue
        }
        const vibe = {}
        for (const k of VIBE_KEYS) {
          const val = Number(item.vibe?.[k])
          vibe[k] = Number.isFinite(val) ? clamp(Math.round(val * 100) / 100, 0, 1) : 0.5
        }
        await lib.patch(t.id, {
          ai: {
            v: 1,
            moods: Array.isArray(item.moods) ? item.moods.slice(0, 4).map((m) => String(m).slice(0, 24)) : [],
            lang: String(item.lang || 'en').slice(0, 10),
            scene: String(item.scene || '').slice(0, 120),
            vibe
          }
        })
        tagged++
      }
      return tagged
    } catch (err) {
      console.warn('[ai:tagger]', err?.message || err)
      return 0
    } finally {
      this.busy = false
    }
  }

  schedule(lib) {
    clearTimeout(this.timer)
    if (!groq.ready || !groq.canSpend('fast') || !lib) return
    this.timer = setTimeout(async () => {
      const todo = lib.all().filter((t) => t.ai?.v !== 1 && !t.transient)
      if (!todo.length) return
      await this.tagBatch(todo, lib)
      if (lib.all().some((t) => t.ai?.v !== 1 && !t.transient) && groq.ready && groq.canSpend('fast')) {
        this.schedule(lib)
      }
    }, 12000)
  }
}

export const tagger = new AiTagger()
