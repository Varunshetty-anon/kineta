// DJ Set Studio — the "today's DJ show" producer.
// - Builds the NEXT set in the background (plan + one stage design for the whole set + AI show briefs for every
//   track), takes as long as it needs, then notifies "New DJ set ready".
// - A set only rotates after you have watched it through (reached the last track). Leaving early keeps it.
// - Learns which kinds of sets you finish (Beta/Thompson sampling per set type): early on it varies genres,
//   over time it leans into what you love, but ~1 in 5 sets is still "something different".
// - Artist concert sets: when the library holds enough songs by one artist, the studio can stage a concert
//   (full songs, headliner stage design, no DJ tricks).
import { planSet, filterCandidates, ARCHETYPES, VIBES } from './planner.js'
import { prepareProgram } from '../core/prepare.js'
import { prepareStreamProgram, streamPoolFromSpotify } from '../core/streamPrep.js'
import { requestBrief, cachedBrief } from '../ai/brief.js'
import { groq } from '../ai/groq.js'
import { WORLDS } from '../show/scenes.js'
import { db } from '../core/db.js'
import { bus } from '../core/bus.js'
import { rng, hashString, clamp, normTitle, todayKey } from '../core/util.js'

// headliner stage designs (grounded in each artist's real live / video language; see ai/vocab.js ART_BIBLE)
export const ARTIST_STAGES = {
  'the weeknd': { worlds: ['noir', 'afterlife'], grade: { dark: 0.82, desat: 0.15, bloom: 0.5 }, look: 'red monochrome noir, smoke, one hard beam' },
  'arijit singh': { worlds: ['velvet', 'aurora'], grade: { dark: 0.62, grain: 0.07, bloom: 0.55 }, look: 'warm tungsten, haze, single spot, film grain' },
  'anirudh ravichander': { worlds: ['festival', 'shonen'], grade: { dark: 0.55, bloom: 0.7 }, look: 'LED wall energy, embers, punchy cuts' },
  anirudh: { worlds: ['festival', 'shonen'], grade: { dark: 0.55, bloom: 0.7 }, look: 'LED wall energy, embers, punchy cuts' },
  coldplay: { worlds: ['euphoria', 'festival'], grade: { dark: 0.42, bloom: 0.75 }, look: 'colour is the theme, wristband light, confetti hues' },
  'kanye west': { worlds: ['afterlife', 'noir'], grade: { dark: 0.86, desat: 0.5, bloom: 0.45 }, look: 'stark, one light source, monolith' },
  ye: { worlds: ['afterlife', 'noir'], grade: { dark: 0.86, desat: 0.5, bloom: 0.45 }, look: 'stark, one light source, monolith' },
  'travis scott': { worlds: ['noir', 'shonen'], grade: { dark: 0.8, bloom: 0.6 }, look: 'dark red-orange, smoke, strobes on the 808' },
  'kendrick lamar': { worlds: ['riso', 'noir'], grade: { dark: 0.72, desat: 0.45, bloom: 0.45 }, look: 'editorial, black and white, words carry it' },
  'billie eilish': { worlds: ['noir', 'aurora'], grade: { dark: 0.84, desat: 0.2, bloom: 0.5 }, look: 'dark, intimate, deep green accents' },
  'a.r. rahman': { worlds: ['aurora', 'velvet'], grade: { dark: 0.6, bloom: 0.6 }, look: 'luminous, orchestral swells' },
  'diljit dosanjh': { worlds: ['festival', 'gawx'], grade: { dark: 0.5, bloom: 0.65 }, look: 'bhangra stage, warm colour, celebration' },
  'taylor swift': { worlds: ['euphoria', 'gawx'], grade: { dark: 0.5, bloom: 0.7 }, look: 'era-by-era colour stories' },
  drake: { worlds: ['noir', 'velvet'], grade: { dark: 0.75, bloom: 0.55 }, look: 'night city, warm amber, moody' }
}

// how a DJ set type looks across the whole set (2 worlds max, one grade) so the set feels like one show
const ARCH_GRADE = {
  techno: { dark: 0.86, desat: 0.3, bloom: 0.55 },
  hiphop: { dark: 0.76, bloom: 0.55 },
  mainstage: { dark: 0.6, bloom: 0.75 },
  house: { dark: 0.55, bloom: 0.62 },
  global: { dark: 0.5, bloom: 0.65 },
  bass: { dark: 0.8, bloom: 0.6 },
  chill: { dark: 0.62, grain: 0.07, bloom: 0.5 }
}

const primaryArtist = (s) => normTitle(String(s || '').split(/\s*(?:;|,|&|\bfeat\.?|\bft\.?|\bx\b|\bwith\b)\s*/i)[0] || '')
const hourFit = (key, h) => {
  if (key === 'concert') return 1.1
  if (h < 6) return key === 'chill' || key === 'techno' ? 1.5 : 0.8
  if (h < 14) return key === 'house' || key === 'chill' || key === 'global' ? 1.4 : 0.75
  if (h < 20) return key === 'house' || key === 'hiphop' || key === 'global' ? 1.3 : 0.9
  return key === 'techno' || key === 'mainstage' || key === 'hiphop' || key === 'bass' ? 1.45 : 0.85
}

export class DJStudio {
  constructor({ lib, taste, app }) {
    this.lib = lib
    this.taste = taste
    this.app = app
    this.state = { current: null, next: null, stats: {}, built: 0 }
    this.building = false
    this.session = null
  }

  async load() {
    const s = await db.get('kv', 'dj-studio').catch(() => null)
    if (s) this.state = { stats: {}, built: 0, ...s }
    bus.on('dj:track', ({ index }) => this.onTrack(index))
    bus.on('dj:end', () => this.onSetEnd(true))
    bus.on('spotify:library', () => {
      if (!this.state.current && !this.building) this.ensure().then(() => this.app.view?.name === 'home' && this.app.renderHome())
    })
  }

  save() {
    db.put('kv', 'dj-studio', this.state).catch(() => {})
  }

  ready() {
    return this.lib.all().filter((t) => t.state === 'ready')
  }

  async streamPool() {
    return await streamPoolFromSpotify(this.app?.spLib)
  }

  // ------------------------------------------------------------ choosing what kind of set to make
  concertCandidates(pool, spPool = []) {
    const group = (list, stream) => {
      const by = new Map()
      for (const t of list) {
        const a = primaryArtist(t.artist)
        if (!a || a.length < 2) continue
        if (!by.has(a)) by.set(a, [])
        by.get(a).push(t)
      }
      return [...by.entries()]
        .filter(([, ts]) => ts.length >= 4)
        .map(([artist, tracks]) => ({ artist, tracks, name: tracks[0].artist.split(/[;,&]/)[0].trim(), stream }))
    }
    const localCands = group(pool, false)
    const have = new Set(localCands.map((c) => c.artist))
    const spCands = group(spPool, true).filter((c) => !have.has(c.artist))
    return [...localCands, ...spCands]
  }

  chooseKind(pool, seed, spPool = []) {
    const r = rng(hashString(`studio:${seed}`))
    const h = new Date().getHours()
    const last = this.state.current?.kind
    const opts = []
    if (pool.length >= 4) {
      for (const key of ARCHETYPES) if (filterCandidates(pool, key).length >= 5) opts.push({ kind: key, stream: false })
    } else if (spPool.length >= 4) {
      for (const key of ARCHETYPES) if (filterCandidates(spPool, key).length >= 4) opts.push({ kind: key, stream: true })
    }
    for (const c of this.concertCandidates(pool, spPool)) {
      opts.push({ kind: 'concert', artist: c.artist, name: c.name, tracks: c.tracks, stream: !!c.stream })
    }
    if (!opts.length) return { kind: 'mainstage', stream: pool.length < 4 && spPool.length >= 4 }
    const fam = this.lib.tasteWeights?.() || {}
    // Thompson-style draw from each kind's Beta(a, b) of "watched it through"
    const draw = (o) => {
      const key = o.kind === 'concert' ? `concert:${o.artist}` : o.kind
      const st = this.state.stats[key] || { a: 1, b: 1 }
      const mean = st.a / (st.a + st.b)
      const sd = Math.sqrt((st.a * st.b) / ((st.a + st.b) ** 2 * (st.a + st.b + 1)))
      let famTaste = 0
      for (const f of VIBES[o.kind]?.families || []) famTaste = Math.max(famTaste, fam[f] || 0)
      const spot = o.kind === 'concert' && ARTIST_STAGES[o.artist] ? 1.15 : 1
      return (mean + (r() * 2 - 1) * sd * 1.6) * hourFit(o.kind, h) * (1 + famTaste * 0.15) * spot * (o.kind === last ? 0.45 : 1)
    }
    const scored = opts.map((o) => ({ o, s: draw(o) })).sort((a, b) => b.s - a.s)
    // keep recommending other genres: 1 in 5 sets comes from outside the current favourites
    if (scored.length > 3 && r() < 0.2) {
      const pick = scored[2 + Math.floor(r() * (scored.length - 2))].o
      return { ...pick, explore: true }
    }
    return scored[0].o
  }

  // ------------------------------------------------------------ building a set
  stageFor(choice, seed) {
    const r = rng(hashString(`stage:${seed}`))
    if (choice.kind === 'concert') {
      const known = ARTIST_STAGES[choice.artist]
      if (known) return { worlds: known.worlds, grade: known.grade, look: known.look, headliner: choice.name }
      return null // unknown artist: the AI stage call (or the songs' own briefs) decides
    }
    const ws = (VIBES[choice.kind]?.worlds || ['euphoria']).slice()
    // two of the vibe's worlds, rotated per set so consecutive sets of one genre still look different
    const first = ws.splice(Math.floor(r() * ws.length), 1)[0]
    const second = ws.length ? ws[Math.floor(r() * ws.length)] : null
    return { worlds: second ? [first, second] : [first], grade: ARCH_GRADE[choice.kind] || null }
  }

  async aiStage(plan, choice, stage) {
    if (!groq.ready || !groq.canSpend('smart')) return stage
    const streamMap = new Map((plan.streamTracks || []).map((t) => [t.id, t]))
    const tracks = plan.steps.map((s) => this.lib.get(s.id) || streamMap.get(s.id)).filter(Boolean).slice(0, 14)
    const allowed = Object.keys(WORLDS)
    const sys = `You design the stage for a whole DJ set or concert in a music visualizer. One coherent show identity across all songs, like a real festival or tour production. Follow the art-direction rules: restraint, darkness, no neon unless the music is cyber, no glow haze. Reply ONLY with JSON:
{ "title": "short set title (max 5 words, no emojis)", "worlds": ["1-2 world keys from: ${allowed.join(', ')}"], "grade": { "dark": 0..1, "desat": 0..0.6, "grain": 0..0.1, "bloom": 0.3..0.8 }, "look": "one sentence stage concept" }`
    const user = JSON.stringify({
      type: choice.kind === 'concert' ? `concert by ${choice.name}` : VIBES[choice.kind]?.title,
      tracks: tracks.map((t) => `${t.title} - ${t.artist} (${Math.round(t.bpm || 0)} bpm, ${t.style?.family || ''})`),
      suggestedWorlds: stage?.worlds || null
    })
    try {
      const raw = await groq.chatJSON('smart', sys, user, { maxTokens: 300, temperature: 0.6 })
      const worlds = (Array.isArray(raw?.worlds) ? raw.worlds : []).filter((w) => WORLDS[w]).slice(0, 2)
      const g = raw?.grade || {}
      const n = (v, a, b) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, a, b) : undefined)
      const grade = { dark: n(g.dark, 0, 1), desat: n(g.desat, 0, 0.6), grain: n(g.grain, 0, 0.1), bloom: n(g.bloom, 0.3, 0.8) }
      for (const k of Object.keys(grade)) if (grade[k] == null) delete grade[k]
      const title = String(raw?.title || '').replace(/[^\p{L}\p{N}\s'&.-]/gu, '').trim().slice(0, 40)
      return {
        ...(stage || {}),
        worlds: stage?.worlds?.length ? stage.worlds : worlds.length ? worlds : ['euphoria'],
        grade: { ...(stage?.grade || {}), ...grade },
        look: stage?.look || String(raw?.look || '').slice(0, 140),
        aiTitle: title || null
      }
    } catch {
      return stage
    }
  }

  planFor(choice, pool, seed, history = [], spPool = []) {
    const day = todayKey()
    if (choice.kind === 'concert') {
      const plan = planSet(choice.tracks, { vibe: 'concert', day, gen: seed, history, length: Math.min(12, choice.tracks.length), score: (t) => this.taste.score(t) })
      if (!plan) return null
      // a concert: favourite song as the encore, full songs, soft 4-bar handovers (like a band between songs)
      const fav = [...choice.tracks].sort((a, b) => (b.liked ? 1 : 0) - (a.liked ? 1 : 0) || (b.plays || 0) - (a.plays || 0))[0]
      const ids = plan.steps.map((s) => s.id).filter((id) => id !== fav.id)
      ids.push(fav.id)
      plan.steps = ids.map((id) => ({ id, mix: { type: 'fade', bars: 4, stretch: false } }))
      plan.title = `${choice.name} · Live`
      plan.label = 'Concert'
      plan.headliner = choice.name
      if (choice.stream) {
        const byId = new Map(choice.tracks.map((t) => [t.id, t]))
        plan.stream = true
        plan.streamTracks = ids.map((id) => byId.get(id)).filter(Boolean)
      }
      return plan
    }
    const useStream = !!choice.stream
    const srcPool = useStream ? spPool : pool
    const plan = planSet(srcPool, {
      vibe: choice.kind,
      day,
      gen: seed,
      history,
      length: Math.min(14, srcPool.length),
      taste: this.lib.tasteWeights?.() || {},
      score: (t) => this.taste.score(t)
    })
    if (plan && useStream) {
      const byId = new Map(srcPool.map((t) => [t.id, t]))
      plan.stream = true
      plan.streamTracks = plan.steps.map((s) => byId.get(s.id)).filter(Boolean)
    }
    return plan
  }

  async buildSet() {
    if (this.building) return null
    const pool = this.ready()
    const spPool = await this.streamPool()
    if (pool.length < 4 && spPool.length < 4) return null
    this.building = true
    try {
      const seed = (this.state.built || 0) + 1
      const choice = this.chooseKind(pool, `${todayKey()}:${seed}`, spPool)
      const history = [this.state.current?.plan?.steps?.map((s) => s.id) || []]
      const plan = this.planFor(choice, pool, seed, history, spPool)
      if (!plan) return null
      let stage = this.stageFor(choice, `${seed}:${plan.id}`)
      stage = await this.aiStage(plan, choice, stage)
      if (stage?.aiTitle && choice.kind !== 'concert') plan.title = stage.aiTitle
      plan.stage = stage
      if (stage?.worlds?.length) plan.worlds = stage.worlds
      const set = { id: `set-${Date.now()}`, kind: choice.kind, artist: choice.artist || null, stream: !!plan.stream, explore: !!choice.explore, plan, ready: false, builtAt: Date.now(), reached: 0, completed: false }
      this.state.built = seed
      return set
    } finally {
      this.building = false
    }
  }

  // AI briefs for every track in the set, one at a time while the app is idle (decode + lyrics + brief)
  async prebuild(set) {
    if (!set || set.ready) return set
    if (groq.ready) {
      const streamMap = new Map((set.plan.streamTracks || []).map((t) => [t.id, t]))
      for (const st of set.plan.steps) {
        if (this.app.mode === 'dj' && this.state.current?.id === set.id) break // never compete with live playback
        // decoding + analysis while a show is on screen costs frames: wait until the show is closed
        while (this.app.show?.isOpen) await new Promise((r) => setTimeout(r, 4000))
        if (set.plan.stream) {
          const sp = streamMap.get(st.id)
          if (!sp || (await cachedBrief(sp.id))) continue
          try {
            await prepareStreamProgram(sp, { brief: true, preferredWorlds: set.plan.worlds || null, stage: set.plan.stage || null })
          } catch (err) {
            console.warn('[studio] stream brief', sp.title, err?.message || err)
          }
        } else {
          const t = this.lib.get(st.id)
          if (!t || (await cachedBrief(t.id))) continue
          try {
            const prog = await prepareProgram(this.lib, t, { preferredWorlds: set.plan.worlds || null, stage: set.plan.stage || null })
            await requestBrief(prog)
          } catch (err) {
            console.warn('[studio] brief', t.title, err?.message || err)
          }
        }
        await new Promise((r) => setTimeout(r, 1200))
      }
    }
    set.ready = true
    return set
  }

  // ------------------------------------------------------------ lifecycle
  async ensure() {
    const S = this.state
    if (!S.current) {
      const set = await this.buildSet()
      if (!set) return null
      set.ready = true // the first set plays right away; briefs fill in as tracks are prepared
      S.current = set
      this.save()
      this.prebuild(set).then(() => this.save())
    }
    if (S.current.completed && S.next?.ready) this.promote()
    if (!S.next && !this.building) this.buildNext()
    return S.current
  }

  async buildNext() {
    const set = await this.buildSet()
    if (!set) return
    this.state.next = set
    this.save()
    await this.prebuild(set)
    this.save()
    if (this.state.current?.completed) this.promote()
  }

  promote() {
    const S = this.state
    if (!S.next?.ready) return
    S.current = S.next
    S.next = null
    this.save()
    this.announce(S.current)
    this.buildNext()
  }

  announce(set) {
    const title = set.plan.title
    const kind = set.kind === 'concert' ? 'New concert ready' : 'New DJ set ready'
    this.app.toast?.(`${kind} · ${title}`, { label: 'Start', fn: () => this.app.startDJ('auto') }, 10000)
    try {
      if (document.hidden && 'Notification' in window) new Notification(kind, { body: title, silent: true })
    } catch {
      /* notifications unavailable */
    }
    bus.emit('studio:ready', set)
  }

  // ------------------------------------------------------------ learning from what you watch
  beginSession(set) {
    this.session = set ? { id: set.id, steps: set.plan.steps.length, reached: 0 } : null
  }

  onTrack(index) {
    const s = this.session
    if (!s) return
    s.reached = Math.max(s.reached, index + 1)
    const cur = this.state.current
    if (cur?.id === s.id) cur.reached = Math.max(cur.reached || 0, s.reached)
  }

  // natural end (dj:end) or user leaving (stopDJ)
  onSetEnd(natural) {
    const s = this.session
    if (!s) return
    this.session = null
    const frac = clamp((natural ? s.steps : s.reached - 0.5) / Math.max(1, s.steps))
    const cur = this.state.current
    const key = cur?.kind === 'concert' ? `concert:${cur.artist}` : cur?.kind
    if (key && frac > 0.05) {
      const st = this.state.stats[key] || { a: 1, b: 1 }
      st.a += frac
      st.b += 1 - frac
      this.state.stats[key] = st
    }
    if (cur?.id === s.id && (natural || frac >= 0.9)) {
      cur.completed = true
      if (this.state.next?.ready) this.promote()
      else if (!this.state.next) this.buildNext()
    }
    this.save()
  }

  summary() {
    const S = this.state
    return {
      current: S.current ? { title: S.current.plan.title, kind: S.current.kind, completed: S.current.completed, reached: S.current.reached, steps: S.current.plan.steps.length } : null,
      next: S.next ? { title: S.next.plan.title, kind: S.next.kind, ready: S.next.ready } : null,
      stats: S.stats
    }
  }
}
