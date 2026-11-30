// Taste engine: learns what you like from how you listen.
// Signals: full listens (+), early skips (-), likes (++), replays (+), DJ skips (-), time of day.
// Every feature (artist, genre tag, style family, tempo band, energy band, mood) carries an
// affinity that decays with a 45-day half-life, so the profile follows you as you change.
import { db } from './db.js'
import { bus } from './bus.js'
import { familyFromTags } from '../analysis/style.js'
import { clamp } from './util.js'

const HALF_LIFE_DAYS = 45
const DAY = 86400000

function features(t) {
  const f = []
  const fam = t.style?.family || familyFromTags([...(t.genreTags || []), t.crate || ''])
  if (fam) f.push(['fam', fam])
  for (const g of t.genreTags || []) if (g) f.push(['tag', String(g).toLowerCase()])
  if (t.crate) f.push(['crate', t.crate])
  const artists = String(t.artist || '')
    .split(/\s*(?:;|,|&|\bfeat\.?|\bft\.?|\bx\b)\s*/i)
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean)
  for (const a of artists.slice(0, 4)) f.push(['artist', a])
  if (t.bpm) f.push(['bpm', String(Math.round(t.bpm / 10) * 10)])
  if (t.energy != null) f.push(['energy', String(Math.round(t.energy * 4))])
  if (t.style?.valence != null) f.push(['mood', String(Math.round(t.style.valence * 3))])
  if (t.key) f.push(['mode', /m$/.test(t.key) ? 'minor' : 'major'])
  return f
}

const WEIGHTS = { fam: 1.0, tag: 0.6, crate: 0.5, artist: 1.4, bpm: 0.35, energy: 0.45, mood: 0.35, mode: 0.15 }

export function daypartOf(hour = new Date().getHours()) {
  if (hour >= 6 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  if (hour >= 18 && hour < 23) return 'evening'
  return 'night'
}

const primaryArtistOf = (s) =>
  String(s || '')
    .split(/\s*(?:;|,|&|\bfeat\.?|\bft\.?|\bx\b)\s*/i)[0]
    ?.trim()
    .toLowerCase() || ''

export class Taste {
  constructor() {
    this.aff = {} // "kind:value" -> { v, t }
    this.hours = new Array(24).fill(0) // when you listen, by hour
    this.daypartFam = { morning: {}, afternoon: {}, evening: {}, night: {} }
    this.sonic = { arousal: 0.55, valence: 0.5, bassRatio: 11, brightness: 0.5, percussive: 0.35, n: 0 }
    this.islands = [] // up to 6 distinct multi-mood taste clusters
    this.sessionAff = {} // in-memory short-term mood affinities
    this.spotify = { tracks: [], artists: {}, tags: {}, lastKey: '' }
    this.aiQueries = []
    this.events = 0
    this.session = null
  }

  async load() {
    const s = await db.get('kv', 'taste').catch(() => null)
    if (s) {
      Object.assign(this, {
        aff: s.aff || {},
        hours: s.hours || this.hours,
        daypartFam: s.daypartFam || this.daypartFam,
        sonic: s.sonic || this.sonic,
        islands: Array.isArray(s.islands) ? s.islands.slice(0, 6) : [],
        spotify: s.spotify ? { tracks: s.spotify.tracks || [], artists: s.spotify.artists || {}, tags: s.spotify.tags || {}, lastKey: s.spotify.lastKey || '' } : this.spotify,
        aiQueries: Array.isArray(s.aiQueries) ? s.aiQueries.slice(0, 24) : [],
        events: s.events || 0
      })
    }
  }

  save() {
    clearTimeout(this._saveT)
    this._saveT = setTimeout(
      () =>
        db
          .put('kv', 'taste', {
            aff: this.aff,
            hours: this.hours,
            daypartFam: this.daypartFam,
            sonic: this.sonic,
            islands: this.islands,
            spotify: this.spotify,
            aiQueries: this.aiQueries,
            events: this.events
          })
          .catch(() => {}),
      800
    )
  }

  decayed(key, now = Date.now()) {
    const a = this.aff[key]
    if (!a) return 0
    return a.v * Math.pow(0.5, (now - a.t) / (HALF_LIFE_DAYS * DAY))
  }

  bump(t, amount) {
    if (!t) return
    const now = Date.now()
    const hour = new Date().getHours()
    for (const [k, v] of features(t)) {
      const key = `${k}:${v}`
      const cur = this.decayed(key, now)
      const delta = amount * (WEIGHTS[k] || 0.3)
      this.aff[key] = { v: clamp(cur + delta, -6, 12), t: now }
      this.sessionAff[key] = clamp((this.sessionAff[key] || 0) * 0.94 + delta * 0.7, -4, 6)
    }
    const fam = t.style?.family || familyFromTags([...(t.genreTags || []), t.crate || ''])
    if (fam && amount > 0) {
      const dp = daypartOf(hour)
      this.daypartFam[dp] ||= {}
      this.daypartFam[dp][fam] = clamp((this.daypartFam[dp][fam] || 0) + amount * 0.35, 0, 25)
    }
    if (amount >= 0.8 && (t.style || t.ai?.vibe || t.energy != null)) {
      const a = 0.12
      const ar = t.style?.arousal ?? t.ai?.vibe?.arousal ?? t.energy ?? this.sonic.arousal
      const val = t.style?.valence ?? t.ai?.vibe?.valence ?? this.sonic.valence
      this.sonic = {
        arousal: this.sonic.arousal * (1 - a) + ar * a,
        valence: this.sonic.valence * (1 - a) + val * a,
        bassRatio: this.sonic.bassRatio * (1 - a) + (t.bassRatio ?? this.sonic.bassRatio) * a,
        brightness: this.sonic.brightness * (1 - a) + (t.brightness ?? this.sonic.brightness) * a,
        percussive: this.sonic.percussive * (1 - a) + (t.percussive ?? this.sonic.percussive) * a,
        n: (this.sonic.n || 0) + 1
      }
    }
    if (amount >= 0.6 && (t.style || t.ai?.vibe || t.energy != null)) this.updateIslands(t, amount)
    this.hours[hour] += Math.max(0, amount)
    this.events++
    this.save()
    bus.emit('taste:changed')
  }

  ingestSpotifyTrack({ title, artist, genreTags = [], bpm = 0 }, weight = 1.6) {
    if (!title) return false
    const key = `${title}::${artist || ''}`.toLowerCase()
    if (key === this.spotify.lastKey) return false
    this.spotify.lastKey = key
    const pa = primaryArtistOf(artist)
    if (pa) this.spotify.artists[pa] = Math.min(40, (this.spotify.artists[pa] || 0) + Math.max(0.5, weight))
    for (const g of genreTags || []) {
      const tg = String(g || '').trim().toLowerCase()
      if (tg) this.spotify.tags[tg] = Math.min(30, (this.spotify.tags[tg] || 0) + 1)
    }
    this.spotify.tracks.unshift({ title: String(title), artist: String(artist || ''), genre: genreTags?.[0] || '', at: Date.now() })
    if (this.spotify.tracks.length > 200) this.spotify.tracks.length = 200
    this.bump({ title, artist, genreTags, bpm }, weight)
    bus.emit('spotify:updated', this.spotify)
    return true
  }

  ingestSpotifyBatch(items = []) {
    let added = 0
    const prevLast = this.spotify.lastKey
    for (const it of items) {
      if (!it?.title) continue
      const pa = primaryArtistOf(it.artist)
      const w = clamp(Number(it.weight) || 1.1, 0.4, 3.0)
      if (pa) this.spotify.artists[pa] = Math.min(40, (this.spotify.artists[pa] || 0) + w * 0.7)
      for (const g of it.genreTags || []) {
        const tg = String(g || '').trim().toLowerCase()
        if (tg) this.spotify.tags[tg] = Math.min(30, (this.spotify.tags[tg] || 0) + 0.8)
      }
      if (!this.spotify.tracks.some((x) => x.title === it.title && x.artist === (it.artist || ''))) {
        this.spotify.tracks.unshift({ title: it.title, artist: it.artist || '', genre: it.genreTags?.[0] || '', at: Date.now() })
      }
      for (const [k, v] of features({ title: it.title, artist: it.artist, genreTags: it.genreTags || [] })) {
        const fk = `${k}:${v}`
        const now = Date.now()
        this.aff[fk] = { v: clamp(this.decayed(fk, now) + w * (WEIGHTS[k] || 0.3) * 0.65, -6, 12), t: now }
      }
      added++
    }
    if (this.spotify.tracks.length > 200) this.spotify.tracks.length = 200
    this.spotify.lastKey = prevLast
    if (added) {
      this.events += added
      this.save()
      bus.emit('taste:changed')
      bus.emit('spotify:updated', this.spotify)
    }
    return added
  }

  sonicFit(t) {
    if ((this.sonic?.n || 0) < 3) return 0
    const ar = t.style?.arousal ?? t.ai?.vibe?.arousal ?? t.energy
    const val = t.style?.valence ?? t.ai?.vibe?.valence
    if (ar == null && val == null) return 0
    const dAr = ar != null ? Math.abs(ar - this.sonic.arousal) : 0.25
    const dVal = val != null ? Math.abs(val - this.sonic.valence) : 0.25
    const closeness = 1 - (dAr * 0.6 + dVal * 0.4) * 1.4
    return clamp(closeness * 0.35, -0.25, 0.35)
  }

  vibeVec(t) {
    const st = t.style || {}
    const vb = t.ai?.vibe || {}
    const val = clamp(st.valence ?? vb.valence ?? 0.5, 0, 1)
    const ar = clamp(st.arousal ?? vb.arousal ?? t.energy ?? 0.5, 0, 1)
    const dark = clamp(st.darkness ?? vb.darkness ?? (1 - val) * 0.7, 0, 1)
    const dance = clamp(st.danceability ?? vb.danceability ?? t.percussive ?? 0.4, 0, 1)
    const rom = clamp(st.romance ?? vb.romance ?? 0, 0, 1)
    const agg = clamp(st.aggression ?? vb.aggression ?? 0, 0, 1)
    return [val, ar, dark, dance, rom, agg]
  }

  updateIslands(t, amount) {
    const vec = this.vibeVec(t)
    const fam = t.style?.family || familyFromTags([...(t.genreTags || []), t.crate || '']) || 'other'
    let bestIdx = -1
    let bestDist = Infinity
    for (let i = 0; i < this.islands.length; i++) {
      const c = this.islands[i].center
      let d2 = 0
      for (let j = 0; j < vec.length; j++) d2 += (vec[j] - (c[j] ?? 0.5)) ** 2
      const d = Math.sqrt(d2)
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    const nearest = bestIdx >= 0 ? this.islands[bestIdx] : null
    if (nearest && (bestDist < 0.45 || (bestDist < 0.68 && nearest.fam === fam))) {
      const a = clamp(0.18 / (1 + (nearest.count || 1) * 0.08), 0.05, 0.25)
      nearest.center = nearest.center.map((x, j) => Number((x * (1 - a) + vec[j] * a).toFixed(4)))
      nearest.count = (nearest.count || 1) + 1
      nearest.weight = Number(clamp((nearest.weight || 1) + amount * 0.35, 0.2, 20).toFixed(3))
      if (!nearest.fam || nearest.fam === 'other') nearest.fam = fam
      return
    }
    const entry = { center: vec.map((x) => Number(x.toFixed(4))), fam, weight: Number(clamp(amount, 0.5, 10).toFixed(3)), count: 1 }
    if (this.islands.length < 6) {
      this.islands.push(entry)
    } else if (amount >= 1.2) {
      let weakIdx = 0
      for (let i = 1; i < this.islands.length; i++) {
        if ((this.islands[i].weight || 0) < (this.islands[weakIdx].weight || 0)) weakIdx = i
      }
      this.islands[weakIdx] = entry
    } else if (nearest) {
      nearest.center = nearest.center.map((x, j) => Number((x * 0.92 + vec[j] * 0.08).toFixed(4)))
    }
  }

  islandFit(t) {
    if (!this.islands?.length || (!t.style && !t.ai?.vibe && t.energy == null)) return 0
    const vec = this.vibeVec(t)
    let best = -0.25
    for (const isl of this.islands) {
      const c = isl.center || []
      let d2 = 0
      for (let j = 0; j < vec.length; j++) d2 += (vec[j] - (c[j] ?? 0.5)) ** 2
      const d = Math.sqrt(d2)
      const sim = clamp(1 - d / 1.15, -0.3, 1)
      const wFactor = clamp(0.65 + (isl.weight || 1) * 0.05, 0.65, 1.08)
      const score = sim * wFactor
      if (score > best) best = score
    }
    return clamp(best * 0.38, -0.2, 0.42)
  }

  // ---- signals
  startListen(t) {
    this.endListen('switch')
    this.session = { t, started: Date.now(), listened: 0, last: performance.now() }
  }
  tick(playing) {
    const s = this.session
    if (!s) return
    const now = performance.now()
    if (playing) s.listened += (now - s.last) / 1000
    s.last = now
  }
  endListen(reason = 'stop') {
    const s = this.session
    this.session = null
    if (!s || !s.t) return
    const dur = s.t.duration || 180
    const frac = s.listened / dur
    if (s.listened < 4) return
    bus.emit('taste:listen', { id: s.t.id, listened: Math.round(s.listened), duration: Math.round(dur), reason, at: Date.now() })
    if (frac >= 0.8 || reason === 'ended') this.bump(s.t, 1)
    else if (s.listened < 30 && (reason === 'skip' || reason === 'switch')) this.bump(s.t, -0.6)
    else this.bump(s.t, frac * 0.8)
  }
  like(t, on) {
    this.bump(t, on ? 2.5 : -1.5)
  }
  djSkip(t) {
    this.bump(t, -0.5)
  }

  // ---- queries
  score(t) {
    let s = 0
    let w = 0
    const now = Date.now()
    for (const [k, v] of features(t)) {
      const key = `${k}:${v}`
      const wk = WEIGHTS[k] || 0.3
      const a = this.decayed(key, now) + (this.sessionAff[key] || 0) * 0.35
      s += a * wk
      w += wk
    }
    const base = w ? Math.tanh(s / (w * 1.5)) : 0
    const fam = t.style?.family || familyFromTags([...(t.genreTags || []), t.crate || ''])
    const dpBoost = fam ? Math.min(0.22, ((this.daypartFam[daypartOf()] || {})[fam] || 0) * 0.03) : 0
    const pa = primaryArtistOf(t.artist)
    const spotBoost = pa && this.spotify?.artists?.[pa] ? Math.min(0.35, this.spotify.artists[pa] * 0.05) : 0
    const islFit = this.islandFit(t)
    const fatigue = t.lastPlayed && now > t.lastPlayed ? -0.48 * Math.exp(-(now - t.lastPlayed) / (4 * 3600000)) : 0
    const unseenArtist = !pa || !this.aff['artist:' + pa]
    const explore = !(t.plays > 0) && islFit > 0.22 ? (unseenArtist ? 0.18 : 0.1) : 0
    return clamp(base + dpBoost + spotBoost + this.sonicFit(t) + islFit + fatigue + explore, -1, 1.45)
  }

  top(kind, n = 5) {
    const now = Date.now()
    return Object.keys(this.aff)
      .filter((k) => k.startsWith(kind + ':'))
      .map((k) => [k.slice(kind.length + 1), this.decayed(k, now)])
      .filter(([, v]) => v > 0.3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
  }

  crateWeights() {
    const w = {}
    for (const [c, v] of this.top('crate', 12)) w[c] = 1 + Math.min(1.5, v / 4)
    return w
  }

  crateWeightsForNow() {
    const w = this.crateWeights()
    const dp = this.daypartFam[daypartOf()] || {}
    const famMap = { club: 'electronic', bass: 'bass', pop: 'pop', soul: 'rnb', acoustic: 'chill', orchestral: 'chill', ambient: 'chill', world: 'latin', rock: 'rock' }
    for (const [fam, val] of Object.entries(dp)) {
      const crate = famMap[fam]
      if (crate) w[crate] = (w[crate] || 1) + Math.min(1.2, val * 0.12)
    }
    for (const [tag, val] of Object.entries(this.spotify?.tags || {})) {
      const fam = familyFromTags([tag])
      const crate = fam && famMap[fam]
      if (crate) w[crate] = (w[crate] || 1) + Math.min(0.9, val * 0.1)
    }
    return w
  }

  topSpotifyQueries(n = 4) {
    return Object.entries(this.spotify?.artists || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([artist]) => artist)
      .filter(Boolean)
  }

  addAiQueries(qs = []) {
    const clean = (Array.isArray(qs) ? qs : [])
      .map((q) => String(q || '').trim())
      .filter((q) => q.length >= 3 && q.length <= 48)
    if (!clean.length) return
    const next = [...clean]
    for (const old of this.aiQueries || []) {
      if (!next.some((x) => x.toLowerCase() === old.toLowerCase())) next.push(old)
    }
    this.aiQueries = next.slice(0, 24)
    this.save()
  }

  spotifyDiscoveryQueries(n = 10) {
    const out = []
    const push = (q) => {
      const s = String(q || '').trim()
      if (s.length >= 3 && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s)
    }
    for (const q of this.aiQueries || []) push(q)
    const tagRules = [
      [/(punjabi|hindi|bollywood|desi|indian|bhangra)/i, ['punjabi romantic', 'desi acoustic', 'bollywood chill']],
      [/(techno|trance|melodic|minimal)/i, ['melodic techno', 'deep hypnotic techno']],
      [/(house|deep|garage|disco)/i, ['deep house groove', 'organic house']],
      [/(hip.?hop|rap|trap|drill|808)/i, ['melodic trap beat', 'dark hip hop']],
      [/(r&b|soul|romantic|ballad|slow)/i, ['midnight rnb', 'neo soul ballad']],
      [/(orchestra|classical|symphon|score|soundtrack|string)/i, ['cinematic orchestral', 'modern strings score']],
      [/(rock|indie|alt|shoegaze|punk)/i, ['indie alternative rock', 'dream pop indie']],
      [/(latin|afro|reggaet|amapiano)/i, ['afrobeats groove', 'afro house']]
    ]
    const tags = Object.entries(this.spotify?.tags || {}).sort((a, b) => b[1] - a[1]).map(([k]) => k)
    for (const tg of tags.slice(0, 8)) {
      for (const [re, qs] of tagRules) if (re.test(tg)) qs.forEach(push)
      push(tg)
    }
    const famMap = {
      club: 'melodic house',
      bass: 'dark trap 808',
      pop: 'indie synth pop',
      rock: 'alternative indie rock',
      soul: 'late night rnb soul',
      acoustic: 'indie acoustic guitar',
      orchestral: 'cinematic orchestra score',
      ambient: 'ambient downtempo chill',
      world: 'afrobeats desi fusion'
    }
    for (const isl of this.islands || []) if (famMap[isl.fam]) push(famMap[isl.fam])
    return out.slice(0, n)
  }

  exportSpotify() {
    return {
      artists: this.spotify.artists || {},
      tags: this.spotify.tags || {},
      recent: (this.spotify.tracks || []).slice(0, 40)
    }
  }

  mergeSpotify(remote) {
    if (!remote) return
    for (const [a, v] of Object.entries(remote.artists || {})) {
      this.spotify.artists[a] = Math.max(this.spotify.artists[a] || 0, v || 0)
    }
    for (const [t, v] of Object.entries(remote.tags || {})) {
      this.spotify.tags[t] = Math.max(this.spotify.tags[t] || 0, v || 0)
    }
    for (const tr of remote.recent || []) {
      if (tr?.title && !this.spotify.tracks.some((x) => x.title === tr.title && x.artist === tr.artist)) {
        this.spotify.tracks.push(tr)
      }
    }
    this.spotify.tracks = this.spotify.tracks.slice(0, 200)
    this.save()
    bus.emit('spotify:updated', this.spotify)
  }

  get learned() {
    return this.events
  }
}
