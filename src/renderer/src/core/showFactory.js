// Show factory: keeps Kineta ahead of the listener.
// - Every few hours re-reads the user's Spotify (top, liked, artists) so taste, picks and sets follow them.
// - Prepares a designed show (lyrics timeline + song structure + AI brief) for their Spotify favourites, one at a time,
//   only while no show is on screen, within a daily AI budget; notifies when a batch is ready.
// Library songs (own files / Audius) are built by the analysis queue + DJ studio as before.
import { bus } from './bus.js'
import { db } from './db.js'
import { todayKey } from './util.js'

const SYNC_EVERY_MS = 3 * 60 * 60 * 1000
const DAILY_DESIGNS = 24
const NOTIFY_EVERY = 8

export class ShowFactory {
  constructor(app) {
    this.app = app
    this.queue = []
    this.running = false
    this.readyIds = new Set()
    this.sinceNotify = 0
  }

  async start() {
    const st = (await db.get('kv', 'factory').catch(() => null)) || {}
    this.readyIds = new Set(st.ready || [])
    this.app.spReady = this.readyIds
    clearInterval(this.syncTimer)
    this.syncTimer = setInterval(() => this.syncSpotify(), SYNC_EVERY_MS)
    window.addEventListener('focus', () => {
      if (Date.now() - (this.lastSync || 0) > SYNC_EVERY_MS) this.syncSpotify()
    })
    bus.on('spotify:library', () => this.plan())
    await this.plan()
  }

  save() {
    db.put('kv', 'factory', { ready: [...this.readyIds].slice(-2000), day: this.day, designed: this.designed }).catch(() => {})
  }

  // quietly refresh the user's Spotify world (no UI, no interruptions)
  async syncSpotify() {
    this.lastSync = Date.now()
    const sp = await import('../sources/spotify.js')
    if (!(await sp.getSpotifyPkceStatus().catch(() => null))?.connected) return
    const r = await sp.refreshSpotifyPkce({ lib: this.app.lib, taste: this.app.taste }).catch(() => null)
    if (r?.ok) {
      this.app.spLib = await sp.getSpotifyLibrary().catch(() => this.app.spLib)
      if (this.app.view?.name === 'home') this.app.renderHome()
    }
  }

  async plan() {
    const sp = await import('../sources/spotify.js')
    const L = await sp.getSpotifyLibrary().catch(() => null)
    if (!L) return
    const seen = new Set()
    const order = [...(L.top || []), ...(L.liked || []), ...(L.related || [])].filter((t) => t?.sid && !seen.has(t.sid) && seen.add(t.sid))
    this.queue = order.filter((t) => !this.readyIds.has(t.sid))
    this.run()
  }

  async run() {
    if (this.running) return
    this.running = true
    const st = (await db.get('kv', 'factory').catch(() => null)) || {}
    this.day = todayKey()
    this.designed = st.day === this.day ? st.designed || 0 : 0
    const { prepareStreamProgram } = await import('./streamPrep.js')
    try {
      while (this.queue.length) {
        // never compete with a playing show for CPU / network
        while (this.app.show?.isOpen) await new Promise((r) => setTimeout(r, 5000))
        const t = this.queue.shift()
        try {
          // over today's AI budget: still prepare structure + lyrics (cheap); the AI design follows tomorrow
          const prog = await prepareStreamProgram(t, { brief: this.designed < DAILY_DESIGNS })
          if (prog?.brief) this.designed++
          this.readyIds.add(t.sid)
          this.sinceNotify++
          this.save()
          bus.emit('factory:ready', t)
          if (this.sinceNotify >= NOTIFY_EVERY) this.notify()
        } catch (err) {
          console.warn('[factory]', t.title, err?.message || err)
        }
        await new Promise((r) => setTimeout(r, 1500))
      }
    } finally {
      if (this.sinceNotify) this.notify()
      this.running = false
    }
  }

  notify() {
    const n = this.sinceNotify
    this.sinceNotify = 0
    if (!n) return
    const text = `${n} of your Spotify songs have their shows ready`
    this.app.toast?.(text)
    try {
      if (document.hidden && 'Notification' in window) new Notification('Shows ready', { body: text, silent: true })
    } catch {
      /* notifications unavailable */
    }
  }
}
