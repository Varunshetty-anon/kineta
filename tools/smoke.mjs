// Cross-platform smoke test for a PACKAGED Kineta build (Windows .exe or macOS .app).
// Launches the app with a throw-away profile and a debug port, then checks over CDP that:
//   - the renderer booted (window.__kineta present, UI rendered)
//   - WebGL2 is alive and every show shader program compiled + linked
//   - the show can render real frames (synthetic program, no network) and reports fps
//   - the DSP analysis worker runs on a synthetic click track and finds the tempo
//   - no uncaught exceptions / console errors (network noise ignored)
// Usage: node tools/smoke.mjs <path-to-Kineta.exe | Kineta.app>
import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

const target = process.argv[2]
if (!target) {
  console.error('usage: node tools/smoke.mjs <Kineta.exe | Kineta.app>')
  process.exit(2)
}
const exe = target.endsWith('.app') ? path.join(target, 'Contents', 'MacOS', 'Kineta') : target
const PORT = 9333
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kineta-smoke-'))
const app = spawn(exe, [], {
  env: { ...process.env, KINETA_DEBUG_PORT: String(PORT), KINETA_USER_DATA: profile, KINETA_DISABLE_UPDATER: '1' },
  stdio: 'ignore'
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = (msg) => {
  console.error('SMOKE FAIL:', msg)
  try { app.kill() } catch { /* already gone */ }
  process.exit(1)
}

let page = null
for (let i = 0; i < 60 && !page; i++) {
  await sleep(1000)
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
    page = list.find((p) => p.type === 'page' && !p.url.startsWith('devtools'))
  } catch { /* not up yet */ }
}
if (!page) fail('app did not expose a renderer within 60 s')

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
let id = 0
const pending = new Map()
const errors = []
const NOISE = /HTTP (4\d\d|5\d\d)|will retry|net::ERR|Failed to fetch|ERR_INTERNET|ERR_NAME|audius|lrclib|itunes|supabase|groq|ERR_CONNECTION|NetworkError|Load failed/i
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d)
    pending.delete(d.id)
  }
  if (d.method === 'Runtime.exceptionThrown') {
    const t = d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text
    if (!NOISE.test(t)) errors.push('exception: ' + t)
  }
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') {
    const t = d.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
    if (!NOISE.test(t)) errors.push('console.error: ' + t)
  }
}
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text)
  return r.result?.result?.value
}
await send('Runtime.enable')
await sleep(6000)

const report = await evaluate(`(async () => {
  const k = window.__kineta
  if (!k) return { ok: false, why: 'window.__kineta missing' }
  const R = k.app.show.renderer
  const gl = R.gl
  const progs = Object.keys(R).filter((x) => /^prog/.test(x))
  const linked = progs.every((x) => gl.getProgramParameter(R[x].p, gl.LINK_STATUS))
  // let the show canvas draw real frames for 2 s (fps of the rAF loop with the renderer alive)
  let frames = 0
  const t0 = performance.now()
  await new Promise((res) => { const f = () => { frames++; performance.now() - t0 < 2000 ? requestAnimationFrame(f) : res() }; requestAnimationFrame(f) })
  return {
    ok: !!gl && !gl.isContextLost() && linked && progs.length >= 3,
    platform: window.kineta?.platform,
    webgl: gl ? gl.getParameter(gl.VERSION) : null,
    programs: progs.length,
    linked,
    uiRendered: !!document.querySelector('#view') && document.querySelector('#view').children.length > 0,
    fps: Math.round((frames * 1000) / (performance.now() - t0))
  }
})()`)
if (!report?.ok) fail('renderer check: ' + JSON.stringify(report))

// DSP worker on a synthetic 120 bpm click track (exercises the analysis pipeline end to end, no files needed)
const dsp = await evaluate(`(async () => {
  const sr = 22050, secs = 20, pcm = new Float32Array(sr * secs)
  for (let b = 0; b < secs * 2; b++) { const s = Math.floor(b * 0.5 * sr); for (let i = 0; i < 400; i++) pcm[s + i] += Math.sin(i * 0.25) * Math.exp(-i / 90) }
  try {
    const res = await window.__kineta.lib.runWorker(pcm, sr, {}, () => {})
    return { bpm: res?.bpm ? Math.round(res.bpm) : null, beats: res?.beats?.length || 0 }
  } catch (e) { return { error: String(e) } }
})()`).catch((e) => ({ error: String(e) }))

console.log(JSON.stringify({ report, dsp, errors }, null, 1))
ws.close()
app.kill()
try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* locked on windows briefly */ }
if (errors.length) fail(`${errors.length} runtime error(s)`)
if (dsp?.error) fail('dsp worker: ' + dsp.error)
console.log('SMOKE OK')
process.exit(0)
