// AI show director: one strict JSON "show brief" per song, used by show/director.js as constraints.
// The model gets a compact dossier of the song (metadata + our own audio analysis + lyric excerpt + cover colours)
// and the engine's vocabulary; it answers like a concert visual director / lyric-video editor would.
import { groq } from './groq.js'
import { vocabularyText, WORLD_NOTES, ELEMENT_NOTES, MOMENT_FX, SECTIONS, ART_BIBLE } from './vocab.js'
import { memory } from './memory.js'
import { runMusicAnalyst, runStageChoreographer, runLyricTypographer } from './specialists.js'
import { WORLDS } from '../show/scenes.js'
import { genome } from '../show/genome.js'
import { db } from '../core/db.js'
import { clamp, hashString } from '../core/util.js'

export const BRIEF_V = 5 // bump when the schema or vocabulary changes -> old cached briefs are ignored

const SCRIPTS = [
  ['hi', /[ऀ-ॿ]/, 'Devanagari (Hindi/Marathi/Nepali)'],
  ['pa', /[਀-੿]/, 'Gurmukhi (Punjabi)'],
  ['bn', /[ঀ-৿]/, 'Bengali'],
  ['ta', /[஀-௿]/, 'Tamil'],
  ['te', /[ఀ-౿]/, 'Telugu'],
  ['kn', /[ಀ-೿]/, 'Kannada'],
  ['ml', /[ഀ-ൿ]/, 'Malayalam'],
  ['ar', /[؀-ۿ]/, 'Arabic script (Arabic/Urdu)'],
  ['ko', /[가-힯]/, 'Hangul (Korean)'],
  ['ja', /[぀-ヿ]/, 'Japanese kana'],
  ['zh', /[一-鿿]/, 'Han (Chinese)']
]
export function scriptOf(text) {
  for (const [code, re, name] of SCRIPTS) if (re.test(text || '')) return { code, name }
  return { code: 'latin', name: 'Latin' }
}

const hex = (c) => '#' + (c || [0, 0, 0]).map((x) => Math.round(clamp(x) * 255).toString(16).padStart(2, '0')).join('')
const r2 = (x) => (x == null || Number.isNaN(x) ? null : Math.round(x * 100) / 100)

// everything the model needs to "hear" the song, in ~600 tokens
export function dossier(prog) {
  const t = prog.track
  const A = prog.analysis || {}
  const f = A.features || {}
  const lines = prog.timeline?.lines || []
  const lyricText = lines.map((l) => l.words.map((w) => w.text).join('').trim())
  const uniq = [...new Set(lyricText)].filter(Boolean)
  const excerpt = []
  let chars = 0
  for (const l of uniq) {
    if (chars > 700) break
    excerpt.push(l)
    chars += l.length
  }
  const counts = {}
  for (const l of lyricText) counts[l] = (counts[l] || 0) + 1
  const hook = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  const sc = scriptOf(lyricText.join(' ') + ' ' + t.title)
  return {
    title: t.title,
    artist: t.artist,
    album: t.album || '',
    genreTags: (t.genreTags || []).slice(0, 4),
    styleFamily: prog.style?.family || '',
    script: sc.name,
    bpm: Math.round(A.bpm || 0),
    key: A.key || '',
    duration: Math.round(prog.duration || A.duration || 0),
    sound: {
      energy: r2(f.arousal),
      valence: r2(f.valence),
      brightness: r2(f.brightness),
      bassHeavy: r2(clamp((f.bassRatio || 0) / 25)),
      percussive: r2(f.percussive),
      dynamics: r2(f.dynamics)
    },
    sections: (A.sections || []).slice(0, 18).map((s) => ({ t: Math.round(s.start), type: s.type, energy: r2(s.level ?? s.energy), peak: !!s.isPeak })),
    lyrics: lines.length ? { lines: lines.length, hook: hook && hook[1] > 1 ? hook[0] : '', excerpt } : null,
    coverColours: prog.palette?.show ? [hex(prog.palette.show.c0), hex(prog.palette.show.c1), hex(prog.palette.show.c2), hex(prog.palette.show.c3)] : []
  }
}

const SYSTEM = `You are the visual director of a concert-grade music visualizer and lyric-video engine.
For each song you write a SHOW BRIEF: the look a world-class tour visual team or lyric-video editor would design
for exactly this song, using only the engine's vocabulary. Principles:
- Match the song's real identity: genre, language and culture, era, mood, lyrics' meaning, and the artist's visual world.
  A Punjabi/Bollywood love ballad is warm, filmic, intimate (velvet/aurora), not a rave. A drill track is dark and hard.
  Melodic techno is minimal and dark. Bhangra/Latin is celebratory. Devotional music is luminous and calm.
- Restraint is premium: at most 3 elements per section (2 in calm parts). Cheap = everything at once, rainbow colours,
  random glitch on a slow song, lasers on a ballad.
- Typography must feel designed: one lyric style + one layout per section; impact mode only for short punchy hooks in
  high-energy parts; cinema or line for storytelling verses; hidden for instrumental drops.
- Build tension: calmer intro/verse, a build that rises, the drop/chorus as the payoff, a breathing break, a gentle outro.
- Moments: 2-6 hand-placed hits at real section starts or peaks from the section map (seconds), never random.
Reply with ONE JSON object only.`

function schemaText() {
  return `JSON schema:
{
 "read": "one sentence: what this song is and how it should feel",
 "references": ["max 3 real-world visual references, e.g. 'Arijit Singh live, warm tungsten + haze'"],
 "world": "<world key>",
 "font": "sans|serif|display",
 "grade": { "dark": 0..1, "desat": 0..0.6, "grain": 0..0.12, "bloom": 0.3..0.85 },
 "sections": {
   "<one of ${SECTIONS.join('|')}>": {
     "elements": { "<element key>": 0..1 },
     "beams": { "rig": 0..8, "amt": 0..1 } | null,
     "strobe": "off|beat|snare|eighth",
     "motion": { "<motion key>": 0..1 },
     "camera": { "punch": 0..1.5, "shake": 0..1 },
     "lyric": { "mode": "line|impact|cinema|flow|hidden", "style": "<style from the chosen world>", "layout": "<layout from the chosen world>" }
   }
 },
 "emphasis": ["hook words or short phrases to emphasise, copied exactly from the lyrics"],
 "moments": [ { "t": seconds, "fx": "${MOMENT_FX.join('|')}", "why": "short" } ],
 "avoid": ["things that would look wrong for this song"]
}
Give sections for every section type that appears in the section map.`
}

export function buildPrompt(prog) {
  const d = dossier(prog)
  const fam = d.styleFamily
  const ex = memory.exemplars(fam, scriptOf(d.title + ' ' + (d.lyrics?.excerpt || []).join(' ')).code)
  const learned = ex.good.length || ex.bad.length
    ? `\nWHAT THIS LISTENER RESPONDED TO (learned from watch time):\n${ex.good.map((g) => `+ kept watching: ${g}`).join('\n')}${ex.bad.length ? '\n' + ex.bad.map((b) => `- skipped / re-rolled: ${b}`).join('\n') : ''}\n`
    : ''
  return `${ART_BIBLE}
${vocabularyText()}
${schemaText()}
${learned}
SONG DOSSIER:
${JSON.stringify(d)}`
}

// strict validation: unknown keys dropped, numbers clamped, styles must exist in the chosen world
export function validateBrief(raw, prog) {
  if (!raw || typeof raw !== 'object') return null
  const world = WORLDS[raw.world] ? raw.world : null
  if (!world) return null
  const W = WORLDS[world]
  const num = (v, a, b) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, a, b) : null)
  const out = {
    v: BRIEF_V,
    world,
    read: String(raw.read || '').slice(0, 240),
    references: (Array.isArray(raw.references) ? raw.references : []).slice(0, 3).map((s) => String(s).slice(0, 120)),
    font: ['sans', 'serif', 'display'].includes(raw.font) ? raw.font : null,
    grade: {},
    reactivity: {
      subDrive: num(raw.reactivity?.subDrive, 0.4, 1.6) ?? 1,
      midDrive: num(raw.reactivity?.midDrive, 0.4, 1.6) ?? 1,
      highDrive: num(raw.reactivity?.highDrive, 0.4, 1.6) ?? 1,
      swellMode: typeof raw.reactivity?.swellMode === 'boolean' ? raw.reactivity.swellMode : !!prog?.style?.swellMode
    },
    sections: {},
    emphasis: (Array.isArray(raw.emphasis) ? raw.emphasis : []).slice(0, 12).map((s) => String(s).slice(0, 40)),
    moments: [],
    avoid: (Array.isArray(raw.avoid) ? raw.avoid : []).slice(0, 6).map((s) => String(s).slice(0, 80))
  }
  const g = raw.grade || {}
  for (const [k, a, b] of [['dark', 0, 1], ['desat', 0, 0.6], ['grain', 0, 0.12], ['bloom', 0.3, 0.85]]) {
    const v = num(g[k], a, b)
    if (v != null) out.grade[k] = v
  }
  const motionKeys = ['speed', 'slash', 'marks', 'ticker', 'rings', 'sparks', 'grid', 'blocks', 'frame']
  const layouts = new Set(W.layouts)
  for (const [type, s] of Object.entries(raw.sections || {})) {
    if (!SECTIONS.includes(type) || !s || typeof s !== 'object') continue
    const sec = {}
    if (s.elements && typeof s.elements === 'object') {
      const els = Object.entries(s.elements)
        .filter(([k]) => ELEMENT_NOTES[k] != null)
        .map(([k, v]) => [k, num(v, 0, 1)])
        .filter(([, v]) => v != null)
      const cover = els.find(([k]) => k === 'coverAmt')
      const major = els.filter(([k]) => k !== 'coverAmt' && k !== 'crowdAmt').sort((a, b) => b[1] - a[1]).slice(0, 3)
      sec.elements = Object.fromEntries([...major, ...(cover ? [cover] : [])])
    }
    if (s.beams === null) sec.beams = null
    else if (s.beams && typeof s.beams === 'object') {
      const rig = Math.round(num(s.beams.rig, 0, 8) ?? 0)
      sec.beams = { rig, amt: num(s.beams.amt, 0, 1) ?? 0.6 }
    }
    if (['off', 'beat', 'snare', 'eighth'].includes(s.strobe)) sec.strobe = s.strobe
    if (s.motion && typeof s.motion === 'object') {
      sec.motion = {}
      for (const k of motionKeys) {
        const v = num(s.motion[k], 0, 1)
        if (v != null) sec.motion[k] = v
      }
    }
    if (s.camera && typeof s.camera === 'object') sec.camera = { punch: num(s.camera.punch, 0, 1.5) ?? undefined, shake: num(s.camera.shake, 0, 1) ?? undefined }
    if (s.lyric && typeof s.lyric === 'object') {
      const mode = ['line', 'impact', 'cinema', 'flow', 'hidden'].includes(s.lyric.mode) ? s.lyric.mode : null
      const pool = mode === 'impact' ? W.impactStyles : W.lineStyles
      const validStyle = pool.includes(s.lyric.style) || (mode !== 'impact' && Boolean(genome.customStyle(s.lyric.style)))
      sec.lyric = {
        mode,
        style: validStyle ? s.lyric.style : null,
        layout: layouts.has(s.lyric.layout) ? s.lyric.layout : null
      }
    }
    out.sections[type] = sec
  }
  const dur = prog?.duration || 600
  for (const m of Array.isArray(raw.moments) ? raw.moments.slice(0, 8) : []) {
    const t = num(m?.t, 0, dur)
    if (t != null && MOMENT_FX.includes(m.fx)) out.moments.push({ t, fx: m.fx, why: String(m.why || '').slice(0, 60) })
  }
  if (!Object.keys(out.sections).length) return null
  return slopCritic(out, prog, raw)
}

// Deterministic critic (no tokens, can't hallucinate): enforces the art-direction bible on whatever the model said.
// Soft songs lose lasers / strobes / glitch; calm sections stay at 2 layers; lava-lamp ink and glow stay rare;
// moments must sit near real section starts; neon-ish worlds need a reason.
export function slopCritic(b, prog, raw = {}) {
  const f = prog?.analysis?.features || {}
  const text = `${b.read} ${(b.references || []).join(' ')} ${raw?.analysis?.subgenre || ''} ${(prog?.track?.genreTags || []).join(' ')}`.toLowerCase()
  const soft = (f.arousal ?? 0.5) < 0.42 || /ballad|romance|romantic|love|devotional|sufi|ambient|acoustic|orchestral|lullaby|ghazal/.test(text)
  const neonOk = /neon|cyber|synthwave|vaporwave|tokyo|hyperpop|phonk|night ?city/.test(text)
  const notes = []
  if (b.world === 'tokyo' && !neonOk && soft) {
    b.world = 'velvet'
    notes.push('cyber world on a soft song -> velvet')
  }
  if (b.grade.bloom != null) b.grade.bloom = Math.min(b.grade.bloom, soft ? 0.6 : 0.8)
  for (const [type, s] of Object.entries(b.sections)) {
    const calm = ['intro', 'verse', 'break', 'outro'].includes(type)
    if (s.elements) {
      if (s.elements.inkAmt != null) s.elements.inkAmt = Math.min(s.elements.inkAmt, 0.35)
      const keys = Object.keys(s.elements).filter((k) => k !== 'coverAmt' && k !== 'crowdAmt')
      if (calm && keys.length > 2) {
        for (const k of keys.sort((a, c) => s.elements[a] - s.elements[c]).slice(0, keys.length - 2)) delete s.elements[k]
      }
    }
    if (soft) {
      if (s.beams && [3, 4, 7, 8].includes(s.beams.rig)) {
        s.beams = { rig: 5, amt: Math.min(0.55, s.beams.amt) } // lasers / blinders -> soft god rays
        notes.push(`${type}: lasers -> god rays`)
      }
      if (s.strobe && s.strobe !== 'off') s.strobe = 'off'
      if (s.camera) s.camera = { punch: Math.min(s.camera.punch ?? 0.2, 0.25), shake: 0 }
      if (s.motion) for (const k of ['speed', 'slash', 'ticker', 'blocks']) if (s.motion[k]) s.motion[k] = 0
    } else if (calm && s.strobe === 'eighth') s.strobe = 'off'
  }
  if (soft) b.moments = b.moments.filter((m) => !['slice', 'impact', 'blocks'].includes(m.fx))
  // moments must land within 1.5 s of a real section start (no invented timestamps)
  const starts = (prog?.analysis?.sections || []).map((s) => s.start)
  if (starts.length) {
    b.moments = b.moments
      .map((m) => {
        const near = starts.reduce((best, x) => (Math.abs(x - m.t) < Math.abs(best - m.t) ? x : best), starts[0])
        return Math.abs(near - m.t) <= 1.5 ? { ...m, t: near } : null
      })
      .filter(Boolean)
  }
  b.critic = notes
  return b
}

const cacheKey = (id) => `brief:${id}:${BRIEF_V}`
export async function cachedBrief(trackId) {
  return (await db.get('kv', cacheKey(trackId)).catch(() => null)) || null
}

const inflight = new Map()
// ask the multi-specialist AI team for a brief (Analyst -> Choreographer + Typographer)
export function requestBrief(prog) {
  const id = prog?.track?.id
  if (!id || !prog.analysis) return Promise.resolve(null)
  if (inflight.has(id)) return inflight.get(id)
  const p = (async () => {
    const hit = await cachedBrief(id)
    if (hit) return hit
    if (!groq.ready) return null
    const d = dossier(prog)
    const langCode = scriptOf((prog.timeline?.lines || []).slice(0, 6).map((l) => l.words.map((w) => w.text).join('')).join(' ') + prog.track.title).code
    const analyst = await runMusicAnalyst(d, prog).catch(() => null)
    let raw = await runStageChoreographer(d, analyst, langCode).catch(() => null)
    if (!raw || !WORLDS[raw.world]) {
      raw = await groq.chatJSON('smart', SYSTEM, buildPrompt(prog), { maxTokens: 1700, temperature: 0.75 })
    }
    if (raw && WORLDS[raw.world] && d.lyrics?.lines) {
      const typo = await runLyricTypographer(d, analyst, raw.world).catch(() => null)
      if (typo) {
        if (typo.font) raw.font = typo.font
        if (Array.isArray(typo.emphasis) && typo.emphasis.length) raw.emphasis = typo.emphasis
        if (typo.sectionLyrics && typeof typo.sectionLyrics === 'object') {
          raw.sections = raw.sections || {}
          for (const [sec, lyr] of Object.entries(typo.sectionLyrics)) {
            if (raw.sections[sec] && lyr && typeof lyr === 'object') raw.sections[sec].lyric = lyr
          }
        }
      }
    }
    const brief = validateBrief(raw, prog)
    if (!brief) throw new Error('brief failed validation')
    if (analyst) brief.analysis = { subgenre: analyst.subgenre, profile: analyst.profile, emotionalArc: analyst.emotionalArc }
    brief.model = groq.cfg?.models?.smart || ''
    brief.at = Date.now()
    brief.family = prog.style?.family || ''
    brief.lang = langCode
    await db.put('kv', cacheKey(id), brief)
    return brief
  })().finally(() => inflight.delete(id))
  inflight.set(id, p)
  return p
}

export function describeWorld(k) {
  return WORLD_NOTES[k] || k
}


// Live mode (Spotify / any app): no audio analysis exists, so the song is identified by metadata + lyrics and the
// model designs a section-by-section brief that the LiveDirector follows. Same art-direction bible, same
// deterministic slop critic, cached per song (designed once).
const liveInflight = new Map()
export function requestLiveBrief({ key, title, artist, album = '', genre = '', duration = 0, lyrics = [] }) {
  const ck = `brief:live:${hashString(key)}:${BRIEF_V}`
  if (liveInflight.has(ck)) return liveInflight.get(ck)
  const p = (async () => {
    const hit = await db.get('kv', ck).catch(() => null)
    if (hit) return hit
    if (!groq.ready) return null
    const uniq = [...new Set(lyrics.filter(Boolean))].slice(0, 12)
    const d = {
      title,
      artist,
      album,
      genreTags: genre ? [genre] : [],
      script: scriptOf(uniq.join(' ') + ' ' + title).name,
      duration: Math.round(duration),
      lyrics: uniq.length ? { excerpt: uniq } : null
    }
    const prompt = `${ART_BIBLE}
${vocabularyText()}
${schemaText()}
LIVE MODE: there is no audio analysis; identify the song from its metadata and lyrics (you may know it) and give
sections for intro, verse, build, drop, chorus, break and outro. Leave "moments" empty.
SONG DOSSIER:
${JSON.stringify(d)}`
    const raw = await groq.chatJSON('smart', SYSTEM, prompt, { maxTokens: 1500, temperature: 0.7 })
    const brief = validateBrief(raw, { duration, analysis: { features: {}, sections: [] }, track: { genreTags: d.genreTags } })
    if (!brief) return null
    brief.live = true
    brief.at = Date.now()
    await db.put('kv', ck, brief)
    return brief
  })().finally(() => liveInflight.delete(ck))
  liveInflight.set(ck, p)
  return p
}
