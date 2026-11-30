// Live song loader: keeps the library alive without you lifting a finger.
// Every cycle it pulls fresh tracks (trending per genre, underground, related artists of what
// you love, top tracks of artists you replay), ranks them with the taste engine, adds the best
// ones and pre-builds their shows in the background within a daily budget.
import { db } from './db.js'
import { bus } from './bus.js'
import { todayKey, normTitle } from './util.js'
import { dailyCrates, underground, relatedArtists, artistTop, search as audiusSearch } from '../sources/audius.js'
import { isLikelyBootleg } from '../sources/spotify.js'
import { groq } from '../ai/groq.js'
import { runTasteCurator } from '../ai/specialists.js'

const CYCLE_MS = 75 * 60 * 1000
const FIRST_DELAY_MS = 8 * 1000
const DAILY_BUILD_BUDGET = 72
const PER_CYCLE_ADD = 24

export class Feeder {
  constructor(lib, taste) {
    this.lib = lib
    this.taste = taste
    this.timer = 0
    this.soonTimer = 0
    this.running = false
    this.lastReadyCount = 0
  }

  start() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.cycle(), FIRST_DELAY_MS)
    // announce batches of newly ready songs
    bus.on('library:idle', () => this.announce())
    bus.on('spotify:updated', () => this.triggerSoon())
  }

  triggerSoon(delayMs = 4000) {
    clearTimeout(this.soonTimer)
    this.soonTimer = setTimeout(() => this.cycle().catch(() => {}), delayMs)
  }

  async discoverNow() {
    if (groq.ready) await runTasteCurator(this.taste, true).catch(() => null)
    return this.cycle(true)
  }

  async budget() {
    const st = (await db.get('kv', 'feeder').catch(() => null)) || {}
    if (st.day !== todayKey()) return { day: todayKey(), built: 0, cycles: 0 }
    return st
  }

  async cycle(manual = false) {
    if (this.running) return { added: 0, building: 0 }
    this.running = true
    try {
      const st = await this.budget()
      const lib = this.lib
      const taste = this.taste
      // keep the online crate fresh and bounded: forget stale tracks you never touched
      const cutoff = new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10)
      for (const t of lib.all()) {
        if (t.source === 'audius' && !t.liked && !(t.plays > 0) && (t.freshDay || '') < cutoff) {
          lib.tracks.delete(t.id)
          db.del('tracks', t.id).catch(() => {})
          db.del('analysis', t.id).catch(() => {})
        }
      }
      if (!manual && lib.all().filter((t) => t.source === 'audius').length > 400) {
        bus.emit('feeder:cycle', { added: 0, building: 0 })
        return { added: 0, building: 0 }
      }
      // 1. gather candidates from several angles (Spotify taste + AI curator + crates + related)
      const curator = groq.ready ? await runTasteCurator(taste, manual).catch(() => null) : null
      const cw = { ...(taste.crateWeightsForNow ? taste.crateWeightsForNow() : taste.crateWeights()) }
      for (const [k, b] of Object.entries(curator?.crateBoosts || {})) cw[k] = (cw[k] || 1) * b
      const jobs = [dailyCrates(5, cw), underground(16)]
      const known = taste.topSpotifyQueries?.(25) || []
      // Spotify artists you love: only their verified official Audius accounts (never re-uploads)
      for (const sq of known.slice(0, 4)) {
        const want = normTitle(String(sq).split(/\s+\+\s+|,/)[0])
        jobs.push(audiusSearch(sq, 6).then((hits) => hits.filter((h) => h.verified && normTitle(h.artist) === want)))
      }
      // Spotify tags + Taste Islands + AI Curator scene queries (bootleg-filtered)
      for (const dq of taste.spotifyDiscoveryQueries?.(6) || []) {
        jobs.push(audiusSearch(dq, 6).then((hits) => hits.filter((h) => !isLikelyBootleg(h, known))))
      }
      // what other Kineta listeners actually play (community catalog, when cloud sync is on)
      if (this.cloud?.ready) jobs.push(this.cloud.communityHot(20))
      // artists you actually like on Audius -> their related artists' top tracks + their own top tracks
      const loved = lib
        .all()
        .filter((t) => t.source === 'audius' && t.artistId && (t.liked || taste.score(t) > 0.25))
        .sort((a, b) => taste.score(b) - taste.score(a))
        .slice(0, 3)
      for (const t of loved) {
        jobs.push(artistTop(t.artistId, 3))
        jobs.push(
          relatedArtists(t.artistId, 4).then(async (ids) => (await Promise.all(ids.slice(0, 3).map((id) => artistTop(id, 2)))).flat())
        )
      }
      const found = (await Promise.allSettled(jobs)).flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
      const fresh = []
      const seen = new Set()
      for (const t of found) {
        if (!t || seen.has(t.id) || lib.get(t.id)) continue
        seen.add(t.id)
        fresh.push(t)
      }
      // 2. rank: taste first, then popularity, with a little exploration
      const ranked = fresh
        .map((t) => ({ t, s: taste.score(t) * 2 + Math.log10(1 + (t.plays || 0)) * 0.12 + Math.random() * 0.35 }))
        .sort((a, b) => b.s - a.s)
        .slice(0, PER_CYCLE_ADD)
      const day = todayKey()
      for (const { t } of ranked) await lib.upsert({ ...t, freshDay: day, coverSrc: '' }, { silent: true })
      if (ranked.length) bus.emit('library:changed')
      // 3. pre-build shows for the best of them, within today's budget
      const room = Math.max(0, DAILY_BUILD_BUDGET - (st.built || 0))
      // every song the loader adds gets its own show built (within today's budget)
      const toBuild = ranked.slice(0, room).map((x) => lib.get(x.t.id)).filter(Boolean)
      toBuild.forEach((t) => lib.enqueue(t))
      await db.put('kv', 'feeder', { day, built: (st.built || 0) + toBuild.length, cycles: (st.cycles || 0) + 1, at: Date.now() })
      bus.emit('feeder:cycle', { added: ranked.length, building: toBuild.length })
      return { added: ranked.length, building: toBuild.length }
    } catch (err) {
      console.warn('[feeder] cycle failed', err)
      return { added: 0, building: 0 }
    } finally {
      this.running = false
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.cycle(), CYCLE_MS)
    }
  }

  announce() {
    const ready = this.lib.all().filter((t) => t.state === 'ready').length
    if (!this.lastReadyCount) {
      this.lastReadyCount = ready
      return
    }
    const gained = ready - this.lastReadyCount
    if (gained >= 4) {
      this.lastReadyCount = ready
      bus.emit('feeder:ready', gained)
    }
  }
}
