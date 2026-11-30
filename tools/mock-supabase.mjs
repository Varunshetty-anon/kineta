// Minimal Supabase stand-in (auth + PostgREST subset) to exercise the Kineta cloud client.
import http from 'http'
const KEY = 'anon-test-key-0123456789abcdef'
const db = { profiles: {}, tracks: {}, plays: [], catalog: {} }
const log = []
let n = 0
const send = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(data === undefined ? '' : JSON.stringify(data))
}
http
  .createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const json = body ? JSON.parse(body) : null
    const u = new URL(req.url, 'http://x')
    log.push(`${req.method} ${u.pathname}${u.search} ${req.headers.prefer || ''}`)
    if (u.pathname === '/__log') return send(res, 200, { log, db })
    if (req.headers.apikey !== KEY) return send(res, 401, { message: 'Invalid API key' })
    if (u.pathname === '/auth/v1/signup' || u.pathname === '/auth/v1/token') {
      const id = '00000000-0000-0000-0000-00000000000' + (++n % 10)
      return send(res, 200, { access_token: `tok-${n}`, refresh_token: `ref-${n}`, expires_in: 3600, user: { id: 'u-1', email: json?.email || '', is_anonymous: !json?.email } })
    }
    if (!/^Bearer tok-/.test(req.headers.authorization || '')) return send(res, 401, { message: 'JWT expired' })
    const t = u.pathname.replace('/rest/v1/', '')
    if (t === 'kineta_profiles') {
      if (req.method === 'GET') return send(res, 200, Object.values(db.profiles))
      for (const r of json) db.profiles[r.user_id] = r
      return send(res, 201)
    }
    if (t === 'kineta_tracks') {
      if (req.method === 'GET') return send(res, 200, Object.values(db.tracks))
      for (const r of json) db.tracks[r.user_id + r.track_id] = r
      return send(res, 201)
    }
    if (t === 'kineta_plays') {
      db.plays.push(...json)
      return send(res, 201)
    }
    if (t === 'kineta_catalog') {
      if (req.method === 'GET') return send(res, 200, Object.values(db.catalog).map((c) => ({ track_id: c.track_id, data: c.data })))
      for (const r of json) db.catalog[r.track_id] ??= r
      return send(res, 201)
    }
    if (t === 'rpc/kineta_hot_tracks') return send(res, 200, Object.keys(db.catalog).slice(0, 3).map((id) => ({ track_id: id, listens: 5, listeners: 2 })))
    send(res, 404, { message: `relation "${t}" does not exist` })
  })
  .listen(54321, () => console.log('mock supabase on 54321'))
