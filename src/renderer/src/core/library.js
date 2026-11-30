import { db } from './db.js'
import { bus } from './bus.js'
import { mediaUrl, todayKey, normTitle } from './util.js'
import { dailyCrates, search as audiusSearch, JUNK_TITLE } from '../sources/audius.js'
import { classify, familyFromTags } from '../analysis/style.js'
import { fetchLyrics } from '../lyrics/fetch.js'

const K = window.kineta

async function itunesLookup(track) {
  if (!K?.json) return null
  const q = `${normTitle(track.title)} ${track.primaryArtist || track.artist.split(/[;,&]/)[0]}`.trim()
  const r = await K.json(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=5`)
  const res = r.ok ? r.data?.results || [] : []
  const nt = normTitle(track.title)
  const hit = res.find((x) => normTitle(x.trackName).includes(nt) || nt.includes(normTitle(x.trackName))) || null
  if (!hit) return null
  return {
    genre: hit.primaryGenreName || '',
    artwork: (hit.artworkUrl100 || '').replace('100x100bb', '1000x1000bb'),
    album: hit.collectionName || ''
  }
}

export class Library {
  constructor(engine) {
    this.engine = engine
    this.tracks = new Map()
    this.queue = []
    this.busy = false
    this.worker = null
    this.jobs = new Map()
    this.audioCache = new Map() // id -> AudioBuffer (LRU of 3)
    this.prefs = { folders: [], liked: [] }
  }

  async init() {
    const saved = await db.all('tracks').catch(() => [])
    for (const t of saved) this.tracks.set(t.id, t)
    this.prefs = (await db.get('kv', 'prefs').catch(() => null)) || { folders: [], liked: [] }
    // anything that was mid-analysis when the app closed goes back to the queue
    for (const t of this.tracks.values()) if (t.state === 'analyzing' || t.state === 'queued') t.state = 'new'
    // drop non-music items that slipped in before the quality filter existed
    for (const t of [...this.tracks.values()]) {
      const NOT_MUSIC = /(^|[\\/ _.()-])(sfx|fx|sound ?effects?|samples?|stems?|one.?shots?|foley|ringtones?|asset|assets|ambien(ce|t loop)|risers?|swoosh|whoosh|woosh|stingers?|notification|alert|voice ?memo|recording|podcast|audiobook|tutorial)([\\/ _.()-]|$)/i
      const notMusic = t.source === 'local' && (NOT_MUSIC.test(t.path || '') || NOT_MUSIC.test(t.title || '') || (t.duration > 0 && t.duration < 90))
      if (notMusic || (t.source === 'audius' && !t.liked && (JUNK_TITLE.test(t.title) || ((t.favorites || 0) < 3 && (t.plays || 0) < 150)))) {
        this.tracks.delete(t.id)
        db.del('tracks', t.id).catch(() => {})
        db.del('analysis', t.id).catch(() => {})
      }
    }
    bus.emit('library:changed')
  }

  savePrefs() {
    return db.put('kv', 'prefs', this.prefs)
  }

  all() {
    return [...this.tracks.values()]
  }
  get(id) {
    return this.tracks.get(id)
  }

  async upsert(t, { silent = false } = {}) {
    const prev = this.tracks.get(t.id)
    const merged = prev ? { ...prev, ...t, state: prev.state, analysisV: prev.analysisV, style: prev.style, bpm: prev.bpm, key: prev.key, camelot: prev.camelot, lyricsKind: prev.lyricsKind, liked: prev.liked, plays: prev.plays, addedAt: prev.addedAt } : { state: 'new', addedAt: Date.now(), plays: 0, ...t }
    this.tracks.set(t.id, merged)
    await db.put('tracks', t.id, merged).catch(() => {})
    if (!silent) bus.emit('track:update', merged)
    return merged
  }

  async patch(id, p) {
    const t = this.tracks.get(id)
    if (!t) return
    Object.assign(t, p)
    await db.put('tracks', id, t).catch(() => {})
    bus.emit('track:update', t)
    return t
  }

  // ------------------------------------------------------------------ local files
  async scanDefaults() {
    if (!K) return
    const defaults = await K.defaultFolders()
    const folders = [...new Set([...(defaults || []), ...(this.prefs.folders || [])])]
    await this.scan(folders)
  }

  async addFolder() {
    const [f] = (await K.pick('folder')) || []
    if (!f) return
    if (!this.prefs.folders.includes(f)) this.prefs.folders.push(f)
    await this.savePrefs()
    await this.scan([f])
  }

  async addFiles() {
    const files = await K.pick('files')
    if (files?.length) await this.scan(files)
  }

  async scan(targets) {
    if (!K || !targets.length) return
    bus.emit('status', 'Scanning your music')
    const known = {}
    for (const t of this.tracks.values()) if (t.path) known[t.path] = t.mtime
    const found = await K.scan(targets, known)
    let added = 0
    for (const m of found) {
      if (m.unchanged) continue
      const t = await this.upsert({ ...m, coverSrc: m.coverPath ? mediaUrl(m.coverPath) : '' }, { silent: true })
      added++
      this.enrich(t)
    }
    bus.emit('status', null)
    bus.emit('library:changed')
    for (const t of this.all()) if (t.source === 'local' && t.state !== 'ready') this.enqueue(t)
    return added
  }

  async enrich(t) {
    if (t.enriched) return
    try {
      const info = await itunesLookup(t)
      const patch = { enriched: true }
      if (info) {
        if (info.genre && !t.genreTags?.length) patch.genreTags = [info.genre]
        if (!t.coverPath && info.artwork) {
          const r = await K.cacheFetch(info.artwork, `art-${t.id}`, 'cover')
          if (r.ok) patch.coverSrc = mediaUrl(r.path)
        }
        if (!t.album && info.album) patch.album = info.album
      }
      await this.patch(t.id, patch)
    } catch (err) {
      console.warn('[library] enrich failed', err)
    }
  }

  // ------------------------------------------------------------------ discovery
  async refreshDiscovery(force = false) {
    const day = todayKey()
    const last = await db.get('kv', 'discovery-day').catch(() => null)
    if (!force && last === day && this.all().some((t) => t.source === 'audius')) return 0
    bus.emit('status', 'Finding new music')
    const weights = this.taste ? { ...this.tasteWeights(), ...this.taste.crateWeights() } : this.tasteWeights()
    const items = await dailyCrates(7, weights).catch(() => [])
    let n = 0
    for (const it of items) {
      if (this.tracks.has(it.id)) continue
      await this.upsert({ ...it, freshDay: day, coverSrc: '' }, { silent: true })
      n++
    }
    await db.put('kv', 'discovery-day', day)
    bus.emit('status', null)
    bus.emit('library:changed')
    // pre-build shows for the freshest picks so DJ mode always has material
    const fresh = this.all().filter((t) => t.source === 'audius' && t.freshDay === day && t.state !== 'ready')
    fresh.slice(0, 14).forEach((t) => this.enqueue(t))
    return n
  }

  async searchOnline(q) {
    const res = await audiusSearch(q, 24).catch(() => [])
    return res.map((r) => this.tracks.get(r.id) || { ...r, state: 'new', transient: true })
  }

  tasteWeights() {
    const w = {}
    for (const t of this.all()) {
      const c = t.crate || familyFromTags(t.genreTags) || t.style?.family
      if (!c) continue
      w[c] = (w[c] || 1) + (t.liked ? 1 : 0) + Math.min(3, (t.plays || 0) * 0.3)
    }
    return w
  }

  // ------------------------------------------------------------------ covers
  async ensureCover(t) {
    if (t.coverSrc) return t.coverSrc
    if (t.coverUrl && K) {
      const r = await K.cacheFetch(t.coverUrl, `art-${t.id}`, 'cover')
      if (r.ok) {
        const src = mediaUrl(r.path)
        if (!t.transient) await this.patch(t.id, { coverSrc: src })
        else t.coverSrc = src
        return src
      }
      return t.coverUrl
    }
    return ''
  }

  // ------------------------------------------------------------------ audio
  async loadBytes(t) {
    if (t.source === 'local') return await K.readFile(t.path)
    if (t.source === 'cloud' && !t.mediaPath) {
      // a song from your own files on another device: fetch it once from your private cloud storage
      const url = await this.cloud?.mediaUrl(t.cloudMedia)
      if (!url) throw new Error('timeout: cloud not ready')
      const r = await K.cacheFetch(url, `cloud-${t.id}`, 'media')
      if (!r.ok) throw new Error(r.error || 'download failed')
      await this.patch(t.id, { mediaPath: r.path })
      return await K.readFile(r.path)
    }
    let path = t.mediaPath
    if (!path) {
      let r = t.originalUrl ? await K.cacheFetch(t.originalUrl, `orig-${t.id}`, 'media') : { ok: false }
      if (!r.ok) r = await K.cacheFetch(t.streamUrl, `stream-${t.id}`, 'media')
      if (!r.ok) throw new Error(r.error || 'download failed')
      path = r.path
      if (!t.transient) await this.patch(t.id, { mediaPath: path })
      else t.mediaPath = path
    }
    return await K.readFile(path)
  }

  async loadBuffer(t) {
    if (this.audioCache.has(t.id)) {
      const b = this.audioCache.get(t.id)
      this.audioCache.delete(t.id)
      this.audioCache.set(t.id, b)
      return b
    }
    const bytes = await this.loadBytes(t)
    let buffer
    try {
      buffer = await this.engine.decode(bytes)
    } catch (err) {
      console.warn('[library] decode failed, falling back to streaming element', err)
      return null
    }
    this.audioCache.set(t.id, buffer)
    while (this.audioCache.size > 3) this.audioCache.delete(this.audioCache.keys().next().value)
    return buffer
  }

  mediaElementFor(t) {
    const a = new Audio()
    a.crossOrigin = 'anonymous'
    a.preload = 'auto'
    a.src = t.source === 'local' ? mediaUrl(t.path) : mediaUrl(t.mediaPath)
    return a
  }

  // ------------------------------------------------------------------ analysis
  getWorker() {
    if (!this.worker) {
      this.worker = new Worker(new URL('../analysis/worker.js', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e) => {
        const job = this.jobs.get(e.data.id)
        if (!job) return
        if (e.data.type === 'progress') job.onProgress?.(e.data.p, e.data.stage)
        else if (e.data.type === 'done') {
          this.jobs.delete(e.data.id)
          job.resolve(e.data.result)
        } else if (e.data.type === 'error') {
          this.jobs.delete(e.data.id)
          job.reject(new Error(e.data.error))
        }
      }
    }
    return this.worker
  }

  runWorker(pcm, sr, opts, onProgress) {
    const id = Math.random().toString(36).slice(2)
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject, onProgress })
      this.getWorker().postMessage({ id, pcm, sr, opts }, [pcm.buffer])
    })
  }

  enqueue(t, priority = false) {
    if (!t || t.state === 'ready' || t.transient) return
    if (this.queue.includes(t.id)) {
      if (priority) {
        this.queue = this.queue.filter((x) => x !== t.id)
        this.queue.unshift(t.id)
      }
      return
    }
    if (priority) this.queue.unshift(t.id)
    else this.queue.push(t.id)
    if (t.state !== 'analyzing') this.patch(t.id, { state: 'queued', progress: 0 })
    this.drain()
  }

  async drain() {
    if (this.busy) return
    this.busy = true
    while (this.queue.length) {
      const id = this.queue.shift()
      const t = this.tracks.get(id)
      if (!t || t.state === 'ready') continue
      try {
        await this.analyze(t)
      } catch (err) {
        const msg = String(err?.message || err)
        // rate limits / server hiccups / timeouts are not the song's fault: back off and retry later
        // (Audius answers 429 when a network sends too many downloads at once)
        if (/HTTP (429|5\d\d)|timeout|timed out|ECONNRESET|ETIMEDOUT|net::ERR/i.test(msg) && (t.retries || 0) < 5) {
          const retries = (t.retries || 0) + 1
          const wait = Math.min(30 * 60e3, 60e3 * 2 ** (retries - 1))
          console.warn('[library] will retry', t.title, msg, `in ${Math.round(wait / 1000)} s`)
          await this.patch(t.id, { state: 'new', retries, progress: 0 })
          setTimeout(() => this.enqueue(this.tracks.get(t.id)), wait)
          continue
        }
        console.error('[library] analysis failed', t.title, err)
        await this.patch(t.id, { state: 'error', error: msg })
      }
    }
    this.busy = false
    bus.emit('library:idle')
  }

  async getAnalysis(id) {
    return await db.get('analysis', id).catch(() => null)
  }

  // Full pipeline: bytes -> decode -> analysis -> lyrics -> style. Track becomes "show ready".
  async analyze(t, onProgress) {
    const report = (p, stage) => {
      const progress = Math.round(p * 100)
      if (Math.abs(progress - (t.progress || 0)) >= 2 || p >= 1) {
        t.progress = progress
        t.stage = stage
        bus.emit('track:progress', t)
      }
      onProgress?.(p, stage)
    }
    await this.patch(t.id, { state: 'analyzing', progress: 0 })
    report(0.02, 'loading')
    const buffer = await this.loadBuffer(t)
    if (!buffer) throw new Error('This file could not be decoded')
    report(0.08, 'decoding')
    const pcm = await this.engine.analysisPcm(buffer)
    const hintBpm = t.tagBpm || 0
    const analysis = await this.runWorker(pcm, 22050, { hintBpm }, (p, stage) => report(0.1 + p * 0.78, stage))
    report(0.9, 'lyrics')
    const lyr = await fetchLyrics(t, buffer.duration).catch(() => ({ kind: 'none', lines: [] }))
    const style = classify(t, analysis)
    analysis.trackId = t.id
    await db.put('analysis', t.id, analysis)
    await this.patch(t.id, {
      state: 'ready',
      progress: 100,
      analysisV: analysis.version,
      duration: buffer.duration,
      bpm: Math.round(analysis.bpm),
      key: analysis.key,
      camelot: analysis.camelot,
      style,
      lyricsKind: lyr.kind,
      energy: analysis.features.arousal,
      sections: analysis.sections.map((s) => ({ start: s.start, end: s.end, type: s.type, isPeak: s.isPeak })),
      wave: analysis.wave,
      readyAt: Date.now()
    })
    report(1, 'ready')
    return analysis
  }

  toggleLike(id) {
    const t = this.tracks.get(id)
    if (!t) return
    this.taste?.like(t, !t.liked)
    this.patch(id, { liked: !t.liked })
  }

  markPlayed(id) {
    const t = this.tracks.get(id)
    if (t) this.patch(id, { plays: (t.plays || 0) + 1, lastPlayed: Date.now() })
  }
}
