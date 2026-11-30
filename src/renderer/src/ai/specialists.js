// Multi-specialist Groq AI pipeline: splits song comprehension, visual stage choreography,
// lyric typography, and taste curation into focused roles sized to the right model tier.
import { groq } from './groq.js'
import { vocabularyText, SECTIONS, MOMENT_FX, ART_BIBLE } from './vocab.js'
import { memory } from './memory.js'
import { genome } from '../show/genome.js'
import { WORLDS } from '../show/scenes.js'
import { db } from '../core/db.js'
import { bus } from '../core/bus.js'
import { clamp } from '../core/util.js'

const ANALYST_SYS = `You are a musicologist and sonic profiler. Analyze the song dossier and identify its true genre/subgenre, cultural context, instrumentation, sonic dynamics, and emotional arc.
Also suggest 3 short searchable scene/style queries for discovering similar independent music on Audius (e.g. "punjabi acoustic love", "melodic techno afterhours", "dark trap 808", "cinematic orchestra strings").
Reply ONLY with JSON:
{
  "subgenre": "concise genre/subgenre",
  "culture": "cultural/regional/language context",
  "profile": "rhythmic|orchestral|ballad|club|cinematic|aggressive|ambient",
  "instruments": ["key instruments or textures"],
  "emotionalArc": "1-sentence dynamic journey from intro -> peaks -> outro",
  "hookPhrases": ["max 4 key lyric phrases or words if lyrics exist"],
  "sceneQueries": ["3 concise discovery search queries"]
}`

const CHOREOGRAPHER_SYS = `You are the lighting and stage visual director of a concert-grade visualizer.
Given the song dossier + musicologist readout, design a cohesive SHOW BRIEF using ONLY the engine's vocabulary:
- Match real-world live tour / music-video staging for this specific subgenre, instrumentation, and culture.
- Restraint is premium: at most 3 elements per section (2 for calm/intimate moments). Never stack lasers on ballads or bright rave neon on orchestral scores.
- Specify "reactivity": { "subDrive": 0.4..1.6, "midDrive": 0.4..1.6, "highDrive": 0.4..1.6, "swellMode": true|false }. Use swellMode: true for orchestral, ambient, acoustic, and slow ballads; false for crisp percussive drops.
- Place 2-6 moments strictly at real section transitions or peaks (seconds).
Reply ONLY with ONE JSON object.`

const TYPOGRAPHER_SYS = `You are a kinetic lyric-video typographer (Spicy Lyrics / editorial concert captions quality).
Pick the font family ("sans" | "serif" | "display"), section-consistent lyric mode/style/layout from the chosen world's pools (or EVOLVED styles for non-impact sections), and up to 8 key emphasis words copied verbatim from the lyrics.
Principles: complex scripts (Gurmukhi, Devanagari, Arabic, Tamil, Japanese, Korean) read best with clean serif or sans, consistent placement per section, and "cinema" or "line" on storytelling verses, saving "impact" for short punchy choruses/drops.
Reply ONLY with JSON:
{
  "font": "sans|serif|display",
  "sectionLyrics": {
    "<section>": { "mode": "line|impact|cinema|flow|hidden", "style": "<style>", "layout": "<layout>" }
  },
  "emphasis": ["verbatim hook words"]
}`

const CURATOR_SYS = `You are a music recommendation curator finding independent tracks on Audius that genuinely match a listener's multi-genre Spotify taste (without recommending pirate/bootleg terms).
From their Taste Islands, Spotify artists, and tags, invent 8 fresh, specific Audius search queries covering all their distinct taste moods, plus crate weight boosts across: house, electronic, bass, hiphop, pop, rnb, latin, rock, chill.
Reply ONLY with JSON: { "queries": ["..."], "crateBoosts": { "crateId": 0.8..2.0 } }.`

function choreographerSchema() {
  return `JSON schema:
{
 "read": "one sentence: what this song is and how the stage should feel",
 "references": ["max 3 real-world visual tour/film references"],
 "world": "<world key>",
 "grade": { "dark": 0..1, "desat": 0..0.6, "grain": 0..0.12, "bloom": 0.3..0.85 },
 "reactivity": { "subDrive": 0.4..1.6, "midDrive": 0.4..1.6, "highDrive": 0.4..1.6, "swellMode": true|false },
 "sections": {
   "<one of ${SECTIONS.join('|')}>": {
     "elements": { "<element key>": 0..1 },
     "beams": { "rig": 0..8, "amt": 0..1 } | null,
     "strobe": "off|beat|snare|eighth",
     "motion": { "<motion key>": 0..1 },
     "camera": { "punch": 0..1.5, "shake": 0..1 },
     "lyric": { "mode": "line|impact|cinema|flow|hidden" }
   }
 },
 "moments": [ { "t": seconds, "fx": "${MOMENT_FX.join('|')}", "why": "short" } ],
 "avoid": ["things wrong for this song"]
}
Include entries in sections for every section type present in the song's sections map.`
}

// Specialist 1 (fast): song identity, instrumentation, dynamic arc & discovery queries
export async function runMusicAnalyst(d, prog) {
  if (!groq.ready || !groq.canSpend('fast')) return null
  try {
    const compact = {
      title: d.title,
      artist: d.artist,
      album: d.album,
      genreTags: d.genreTags,
      styleFamily: d.styleFamily,
      script: d.script,
      bpm: d.bpm,
      key: d.key,
      sound: d.sound,
      sections: d.sections.slice(0, 12),
      lyrics: d.lyrics ? { hook: d.lyrics.hook, excerpt: (d.lyrics.excerpt || []).slice(0, 6) } : null
    }
    const raw = await groq.chatJSON('fast', ANALYST_SYS, JSON.stringify(compact), { maxTokens: 360, temperature: 0.45 })
    if (!raw || typeof raw !== 'object') return null
    const queries = Array.isArray(raw.sceneQueries)
      ? raw.sceneQueries.map((s) => String(s || '').trim()).filter((s) => s.length >= 3 && s.length <= 48).slice(0, 4)
      : []
    if (queries.length) bus.emit('ai:queries', queries)
    return {
      subgenre: String(raw.subgenre || prog?.style?.family || 'pop').slice(0, 60),
      culture: String(raw.culture || d.script || '').slice(0, 60),
      profile: String(raw.profile || '').slice(0, 32),
      instruments: Array.isArray(raw.instruments) ? raw.instruments.slice(0, 6).map((s) => String(s).slice(0, 30)) : [],
      emotionalArc: String(raw.emotionalArc || '').slice(0, 180),
      hookPhrases: Array.isArray(raw.hookPhrases) ? raw.hookPhrases.slice(0, 4).map((s) => String(s).slice(0, 40)) : [],
      sceneQueries: queries
    }
  } catch (err) {
    console.warn('[ai:analyst]', err?.message || err)
    return null
  }
}

// Specialist 2 (smart): stage architecture, lighting choreography & band reactivity
export async function runStageChoreographer(d, analyst, langCode) {
  if (!groq.ready || !groq.canSpend('smart')) return null
  const ex = memory.exemplars(d.styleFamily, langCode)
  const learned = ex.good.length || ex.bad.length
    ? `\nWHAT THIS LISTENER RESPONDED TO (watch-time memory):\n${ex.good.map((g) => `+ kept watching: ${g}`).join('\n')}${ex.bad.length ? '\n' + ex.bad.map((b) => `- skipped / re-rolled: ${b}`).join('\n') : ''}\n`
    : ''
  const prompt = `${ART_BIBLE}
${vocabularyText()}
${choreographerSchema()}
${learned}
MUSICOLOGIST READOUT:
${JSON.stringify(analyst || { subgenre: d.styleFamily, profile: d.styleFamily })}
SONG DOSSIER:
${JSON.stringify(d)}`
  return groq.chatJSON('smart', CHOREOGRAPHER_SYS, prompt, { maxTokens: 1450, temperature: 0.72 })
}

// Specialist 3 (fast): per-section lyric motion, style presets, layouts & emphasis words
export async function runLyricTypographer(d, analyst, worldKey) {
  if (!groq.ready || !groq.canSpend('fast') || !d.lyrics?.lines) return null
  const W = WORLDS[worldKey]
  if (!W) return null
  try {
    const evolved = Object.keys(genome.state?.aiStyles || {})
    const secTypes = [...new Set((d.sections || []).map((s) => s.type).filter(Boolean))]
    const payload = {
      title: d.title,
      script: d.script,
      world: worldKey,
      lineStyles: W.lineStyles,
      evolvedLineStyles: evolved,
      impactStyles: W.impactStyles,
      layouts: [...new Set(W.layouts)],
      sectionsNeeded: secTypes.length ? secTypes : ['verse', 'drop'],
      emotionalArc: analyst?.emotionalArc || '',
      hookPhrases: analyst?.hookPhrases || [],
      lyricHook: d.lyrics.hook || '',
      excerpt: (d.lyrics.excerpt || []).slice(0, 10)
    }
    const raw = await groq.chatJSON('fast', TYPOGRAPHER_SYS, JSON.stringify(payload), { maxTokens: 450, temperature: 0.55 })
    return raw && typeof raw === 'object' ? raw : null
  } catch (err) {
    console.warn('[ai:typographer]', err?.message || err)
    return null
  }
}

// Specialist 4 (fast): turns Spotify artists/tags & Taste Islands into fresh Audius search queries
export async function runTasteCurator(taste, force = false) {
  if (!groq.ready || !groq.canSpend('fast') || !taste) return null
  const cached = await db.get('kv', 'ai-curator').catch(() => null)
  if (!force && cached?.at && Date.now() - cached.at < 6 * 3600 * 1000 && Array.isArray(cached.queries)) {
    return cached
  }
  const hasSignals = (taste.islands?.length || 0) > 0 || (taste.topSpotifyQueries?.(1)?.length || 0) > 0 || Object.keys(taste.spotify?.tags || {}).length > 0
  if (!hasSignals) return null
  try {
    const profile = {
      spotifyArtists: taste.topSpotifyQueries?.(8) || [],
      spotifyTags: Object.entries(taste.spotify?.tags || {}).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k]) => k),
      islands: (taste.islands || []).map((i) => ({ fam: i.fam, weight: i.weight, v: i.center })),
      topGenres: taste.top?.('genre', 8).map(([g]) => g) || []
    }
    const raw = await groq.chatJSON('fast', CURATOR_SYS, JSON.stringify(profile), { maxTokens: 420, temperature: 0.5 })
    const queries = Array.isArray(raw?.queries)
      ? raw.queries.map((q) => String(q || '').trim()).filter((q) => q.length >= 3 && q.length <= 48).slice(0, 10)
      : []
    const crateBoosts = {}
    if (raw?.crateBoosts && typeof raw.crateBoosts === 'object') {
      for (const [k, v] of Object.entries(raw.crateBoosts)) {
        const n = Number(v)
        if (Number.isFinite(n)) crateBoosts[k] = clamp(n, 0.7, 2.0)
      }
    }
    const out = { queries, crateBoosts, at: Date.now() }
    if (queries.length) {
      taste.addAiQueries?.(queries)
      await db.put('kv', 'ai-curator', out).catch(() => {})
    }
    return out
  } catch (err) {
    console.warn('[ai:curator]', err?.message || err)
    return null
  }
}
