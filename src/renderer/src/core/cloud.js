// Cloud sync over Supabase (auth + PostgREST), local-first.
// - The app works fully offline; the cloud is a mirror + community layer.
// - Pull on connect, merge (newest wins per key), push changes debounced.
// - Shares discovered online tracks to a community catalog and reads the community "hot" list.
// Schema: /supabase/schema.sql. Config + session live in IndexedDB kv 'cloud' (this device only).
import { db } from './db.js'
import { bus } from './bus.js'

const K = window.kineta
const PUSH_DEBOUNCE_MS = 20000

const trackDoc = (t) => ({
  id: t.id,
  source: t.source,
  title: t.title,
  artist: t.artist,
  album: t.album || '',
  remoteId: t.remoteId || '',
  artistId: t.artistId || '',
  streamUrl: t.streamUrl || '',
  originalUrl: t.originalUrl || '',
  coverUrl: t.coverUrl || '',
  genreTags: t.genreTags || [],
  duration: t.duration || 0,
  liked: !!t.liked,
  plays: t.plays || 0,
  lastPlayed: t.lastPlayed || 0,
  bpm: t.bpm || 0,
  key: t.key || '',
  family: t.style?.family || ''
})

export function normalizeSupabaseUrl(raw) {
  let u = String(raw || '').trim().replace(/\/+$/, '')
  const dash = u.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i)
  if (dash) return `https://${dash[1]}.supabase.co`
  u = u.replace(/\/(rest|auth)\/v1.*$/i, '')
  return u
}

export class Cloud {
  constructor({ lib, taste, genome, getPrefs = null, applyPrefs = null }) {
    this.lib = lib
    this.taste = taste
    this.genome = genome
    this.getPrefs = getPrefs
    this.applyPrefs = applyPrefs
    this.cfg = null // { url, anonKey, email }
    this.session = null // { access_token, refresh_token, expires_at, user }
    this.status = 'off' // off | connecting | ready | error
    this.error = ''
    this.diag = { auth: 'idle', schema: 'idle', sync: 'idle' }
    this.dirty = new Set()
    this.pendingPlays = []
    this.lastPushed = {}
  }

  get ready() {
    return this.status === 'ready'
  }

  setStatus(s, err = '') {
    this.status = s
    this.error = err
    bus.emit('cloud:status', { status: s, error: err, user: this.session?.user, diag: { ...this.diag } })
  }

  async init() {
    const saved = await db.get('kv', 'cloud').catch(() => null)
    if (saved?.cfg?.url) {
      this.cfg = saved.cfg
      this.session = saved.session || null
      this.lastPushed = saved.lastPushed || {}
      this.connect().catch(() => {})
    }
    bus.on('track:update', (t) => {
      if (t.source === 'audius' || t.liked || t.plays) this.markDirty(`track:${t.id}`)
    })
    bus.on('taste:changed', () => this.markDirty('profile'))
    bus.on('taste:listen', (e) => {
      this.pendingPlays.push(e)
      this.markDirty('plays')
    })
  }

  persist() {
    return db.put('kv', 'cloud', { cfg: this.cfg, session: this.session, lastPushed: this.lastPushed })
  }

  // ---------------------------------------------------------------- http
  async http(method, path, { body = null, auth = true, prefer = null } = {}) {
    const headers = { apikey: this.cfg.anonKey, 'Content-Type': 'application/json' }
    if (auth && this.session?.access_token) headers.Authorization = `Bearer ${this.session.access_token}`
    if (prefer) headers.Prefer = prefer
    let res = await K.request({ method, url: `${this.cfg.url}${path}`, headers, body })
    if (res.status === 401 && auth && this.session?.refresh_token) {
      await this.refresh()
      headers.Authorization = `Bearer ${this.session.access_token}`
      res = await K.request({ method, url: `${this.cfg.url}${path}`, headers, body })
    }
    return res
  }

  async refresh() {
    const res = await K.request({
      method: 'POST',
      url: `${this.cfg.url}/auth/v1/token?grant_type=refresh_token`,
      headers: { apikey: this.cfg.anonKey, 'Content-Type': 'application/json' },
      body: { refresh_token: this.session.refresh_token }
    })
    if (!res.ok || !res.data?.access_token) throw new Error(res.data?.msg || res.data?.error_description || 'Session expired')
    this.setSession(res.data)
  }

  setSession(d) {
    this.session = {
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: Date.now() + (d.expires_in || 3600) * 1000,
      user: { id: d.user?.id, email: d.user?.email || '', anonymous: !!d.user?.is_anonymous }
    }
    this.persist()
  }

  // ---------------------------------------------------------------- connect
  // cfg: { url, anonKey, email?, password? } -> password is used once and never stored
  async configure({ url, anonKey, email = '', password = '' }) {
    this.cfg = { url: normalizeSupabaseUrl(url), anonKey: anonKey.trim(), email: email.trim() }
    this.session = null
    this.diag = { auth: 'idle', schema: 'idle', sync: 'idle' }
    await this.persist()
    return this.connect(password)
  }

  async signIn(password) {
    const { email } = this.cfg
    const base = { apikey: this.cfg.anonKey, 'Content-Type': 'application/json' }
    if (email && password) {
      let res = await K.request({ method: 'POST', url: `${this.cfg.url}/auth/v1/token?grant_type=password`, headers: base, body: { email, password } })
      if (!res.ok) res = await K.request({ method: 'POST', url: `${this.cfg.url}/auth/v1/signup`, headers: base, body: { email, password } })
      if (!res.ok || !res.data?.access_token) {
        const msg = res.data?.msg || res.data?.error_description || res.data?.message || res.text || `HTTP ${res.status}`
        throw new Error(/confirm/i.test(msg) || (res.ok && !res.data?.access_token) ? 'Check your inbox to confirm the email, then connect again' : msg)
      }
      this.setSession(res.data)
      return
    }
    const res = await K.request({ method: 'POST', url: `${this.cfg.url}/auth/v1/signup`, headers: base, body: {} })
    if (!res.ok || !res.data?.access_token) {
      const msg = res.data?.msg || res.data?.message || res.text || `HTTP ${res.status}`
      throw new Error(/anonymous/i.test(msg) ? 'Enter email + password above or send a Magic Link (anonymous sign-ins are disabled)' : msg)
    }
    this.setSession(res.data)
  }

  async sendMagicLink(email) {
    const url = normalizeSupabaseUrl(this.cfg?.url)
    const anonKey = (this.cfg?.anonKey || '').trim()
    const cleanEmail = String(email || '').trim()
    if (!url || !anonKey) return { ok: false, error: 'Configure Supabase Server URL and key first' }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return { ok: false, error: 'Enter a valid email address first' }
    const res = await K.request({
      method: 'POST',
      url: `${url}/auth/v1/otp`,
      headers: { apikey: anonKey, 'Content-Type': 'application/json' },
      body: { email: cleanEmail, create_user: true }
    })
    if (!res?.ok) {
      const msg = res?.data?.msg || res?.data?.message || res?.text || `HTTP ${res?.status || 'offline'}`
      return { ok: false, error: msg }
    }
    return { ok: true }
  }

  async connect(password = '') {
    if (!this.cfg?.url || !this.cfg?.anonKey) return
    this.cfg.url = normalizeSupabaseUrl(this.cfg.url)
    this.diag = { auth: 'pending', schema: 'idle', sync: 'idle' }
    this.setStatus('connecting')
    try {
      try {
        if (!this.session || password) await this.signIn(password)
        else if (Date.now() > (this.session.expires_at || 0) - 60000) await this.refresh()
        this.diag.auth = 'ok'
      } catch (authErr) {
        this.diag.auth = 'error'
        throw authErr
      }
      // schema check doubles as a connectivity test
      this.diag.schema = 'pending'
      this.setStatus('connecting')
      const probe = await this.http('GET', '/rest/v1/kineta_profiles?select=user_id&limit=1')
      if (!probe.ok) {
        this.diag.schema = 'error'
        const msg = probe.data?.message || probe.text || `HTTP ${probe.status}`
        throw new Error(/relation|does not exist|schema cache/i.test(msg) ? 'Run supabase/schema.sql in SQL Editor first (use Copy SQL below)' : msg)
      }
      this.diag.schema = 'ok'
      this.diag.sync = 'pending'
      this.setStatus('connecting')
      await this.pull()
      this.diag.sync = 'ok'
      this.setStatus('ready')
      this.markDirty('profile')
      clearInterval(this.refreshTimer)
      this.refreshTimer = setInterval(() => this.refresh().catch(() => {}), 45 * 60 * 1000)
    } catch (err) {
      console.warn('[cloud] connect failed', err)
      this.setStatus('error', err.message || String(err))
    }
  }

  async disconnect() {
    clearInterval(this.refreshTimer)
    this.cfg = null
    this.session = null
    this.diag = { auth: 'idle', schema: 'idle', sync: 'idle' }
    await db.del('kv', 'cloud').catch(() => {})
    this.setStatus('off')
  }

  // ---------------------------------------------------------------- pull + merge
  async pull() {
    const uid = this.session.user.id
    const [prof, tracks] = await Promise.all([
      this.http('GET', `/rest/v1/kineta_profiles?select=*&user_id=eq.${uid}`),
      this.http('GET', '/rest/v1/kineta_tracks?select=track_id,data,updated_at&limit=5000')
    ])
    const p = prof.ok && Array.isArray(prof.data) ? prof.data[0] : null
    if (p) {
      this.mergeTaste(p.taste || {})
      this.mergeGenome(p.genome || {})
      if (p.prefs?.spotify) this.taste.mergeSpotify?.(p.prefs.spotify)
      if (p.prefs && this.applyPrefs) this.applyPrefs(p.prefs)
    }
    let imported = 0
    if (tracks.ok && Array.isArray(tracks.data)) {
      for (const row of tracks.data) {
        const d = row.data || {}
        const local = this.lib.get(row.track_id)
        if (local) {
          const patch = {}
          if (d.liked && !local.liked) patch.liked = true
          if ((d.plays || 0) > (local.plays || 0)) patch.plays = d.plays
          if ((d.lastPlayed || 0) > (local.lastPlayed || 0)) patch.lastPlayed = d.lastPlayed
          if (Object.keys(patch).length) await this.lib.patch(local.id, patch)
        } else if (d.source === 'audius' && d.streamUrl) {
          // songs you loved on another device come with you
          await this.lib.upsert({ ...d, id: row.track_id, coverSrc: '', state: 'new' }, { silent: true })
          imported++
        }
      }
    }
    if (imported) bus.emit('library:changed')
    bus.emit('cloud:pulled', { imported })
  }

  mergeTaste(remote) {
    const a = this.taste.aff
    for (const [k, v] of Object.entries(remote.aff || {})) if (!a[k] || (v?.t || 0) > (a[k].t || 0)) a[k] = v
    if (Array.isArray(remote.hours)) this.taste.hours = this.taste.hours.map((h, i) => Math.max(h, remote.hours[i] || 0))
    if (remote.daypartFam) {
      for (const [dp, map] of Object.entries(remote.daypartFam)) {
        this.taste.daypartFam[dp] ||= {}
        for (const [fam, val] of Object.entries(map || {})) {
          this.taste.daypartFam[dp][fam] = Math.max(this.taste.daypartFam[dp][fam] || 0, val || 0)
        }
      }
    }
    if (remote.sonic?.n && (!this.taste.sonic?.n || remote.sonic.n > this.taste.sonic.n)) {
      this.taste.sonic = { ...this.taste.sonic, ...remote.sonic }
    }
    if (Array.isArray(remote.islands) && remote.islands.length) {
      const merged = [...(this.taste.islands || [])]
      for (const r of remote.islands) {
        if (!Array.isArray(r?.center)) continue
        const dup = merged.find((l) => {
          const d = Math.hypot(...r.center.map((v, i) => v - (l.center?.[i] ?? 0.5)))
          return d < 0.35
        })
        if (dup) {
          if ((r.weight || 0) > (dup.weight || 0)) Object.assign(dup, r)
        } else {
          merged.push(r)
        }
      }
      this.taste.islands = merged.sort((a, b) => (b.weight || 0) - (a.weight || 0)).slice(0, 6)
    }
    this.taste.events = Math.max(this.taste.events, remote.events || 0)
    this.taste.save()
  }

  mergeGenome(remote) {
    const st = this.genome.state
    if ((remote.sessions || 0) > (st.sessions || 0)) {
      st.learned = { ...st.learned, ...(remote.learned || {}) }
      if (remote.bred && remote.day === st.day) st.bred = remote.bred
      st.sessions = remote.sessions
      st.nextId = Math.max(st.nextId || 1, remote.nextId || 1)
      this.genome.save()
    }
  }

  // ---------------------------------------------------------------- push
  markDirty(key) {
    this.dirty.add(key)
    if (!this.ready) return
    clearTimeout(this.pushTimer)
    this.pushTimer = setTimeout(() => this.push().catch((e) => console.warn('[cloud] push failed', e)), PUSH_DEBOUNCE_MS)
  }

  async push() {
    if (!this.ready) return
    const keys = [...this.dirty]
    this.dirty.clear()
    if (keys.includes('profile')) {
      const st = this.genome.state
      const res = await this.http('POST', '/rest/v1/kineta_profiles?on_conflict=user_id', {
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: [{
          user_id: this.session.user.id,
          taste: {
            aff: this.taste.aff,
            hours: this.taste.hours,
            events: this.taste.events,
            daypartFam: this.taste.daypartFam,
            sonic: this.taste.sonic,
            islands: this.taste.islands
          },
          genome: { day: st.day, learned: st.learned, bred: st.bred, sessions: st.sessions, nextId: st.nextId },
          prefs: {
            ...(this.getPrefs ? this.getPrefs() : {}),
            spotify: this.taste.exportSpotify?.() || null
          },
          device: navigator.userAgent.includes('Windows') ? 'windows' : 'desktop',
          updated_at: new Date().toISOString()
        }]
      })
      if (!res.ok) this.dirty.add('profile')
    }
    const trackRows = []
    for (const k of keys.filter((x) => x.startsWith('track:'))) {
      const t = this.lib.get(k.slice(6))
      if (!t || (t.source === 'local' && !t.liked && !t.plays)) continue
      const doc = trackDoc(t)
      const sig = JSON.stringify([doc.liked, doc.plays, doc.lastPlayed, doc.bpm])
      if (this.lastPushed[t.id] === sig) continue
      trackRows.push({ user_id: this.session.user.id, track_id: t.id, data: doc, updated_at: new Date().toISOString(), _sig: sig })
    }
    if (trackRows.length) {
      const res = await this.http('POST', '/rest/v1/kineta_tracks?on_conflict=user_id,track_id', {
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: trackRows.map(({ _sig, ...row }) => row)
      })
      if (res.ok) for (const r of trackRows) this.lastPushed[r.track_id] = r._sig
      // share discovered online tracks with the community catalog
      const shared = trackRows.filter((r) => r.data.source === 'audius')
      if (shared.length) {
        await this.http('POST', '/rest/v1/kineta_catalog?on_conflict=track_id', {
          prefer: 'resolution=ignore-duplicates,return=minimal',
          body: shared.map((r) => ({ track_id: r.track_id, source: 'audius', title: r.data.title, artist: r.data.artist, data: { ...r.data, liked: false, plays: 0, lastPlayed: 0 }, added_by: this.session.user.id }))
        })
      }
      this.persist()
    }
    if (keys.includes('plays') && this.pendingPlays.length) {
      const batch = this.pendingPlays.splice(0, 200)
      const res = await this.http('POST', '/rest/v1/kineta_plays', {
        prefer: 'return=minimal',
        body: batch.map((p) => ({ user_id: this.session.user.id, track_id: p.id, listened: p.listened, duration: p.duration, reason: p.reason, at: new Date(p.at).toISOString() }))
      })
      if (!res.ok) this.pendingPlays.unshift(...batch)
    }
    bus.emit('cloud:pushed')
  }

  // ---------------------------------------------------------------- community
  // what other Kineta listeners are actually playing right now (used by the live loader)
  async communityHot(limit = 30) {
    if (!this.ready) return []
    const hot = await this.http('POST', '/rest/v1/rpc/kineta_hot_tracks', { body: { lim: limit } })
    if (!hot.ok || !Array.isArray(hot.data) || !hot.data.length) return []
    const ids = hot.data.map((h) => `"${String(h.track_id).replace(/"/g, '')}"`).join(',')
    const cat = await this.http('GET', `/rest/v1/kineta_catalog?select=track_id,data&track_id=in.(${encodeURIComponent(ids)})`)
    if (!cat.ok || !Array.isArray(cat.data)) return []
    return cat.data.map((r) => ({ ...r.data, id: r.track_id, community: true })).filter((t) => t.streamUrl)
  }
}
