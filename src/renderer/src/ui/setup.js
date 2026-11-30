// First-run setup, right after sign-in + Spotify: takes its time to do it properly, then opens the app.
//   1. reads the user's Spotify (already imported by connect)       -> counts
//   2. finds full-quality, legally playable versions                -> own files matched to Spotify likes,
//                                                                       official artist uploads on Audius
//   3. adds music they'll love                                        -> AI curator + taste-matched discoveries
//   4. builds the first shows                                         -> full-quality download, analysis, AI show brief
// Progress is honest (driven by real work) and shown typographically: a counted percentage, a hairline bar,
// the four stages, and a mosaic where each song's cover appears the moment its show is ready. No spinners, no glow.
import { bus } from '../core/bus.js'
import { escapeHtml, normTitle } from '../core/util.js'
import { icon } from './icons.js'
import { prepareProgram } from '../core/prepare.js'
import { requestBrief, cachedBrief } from '../ai/brief.js'
import { groq } from '../ai/groq.js'
import { getSpotifyLibrary } from '../sources/spotify.js'

const TARGET = 14 // shows built before the app opens (the rest keep building in the background)
const DESIGN = 6 // of those, how many get an AI show brief up front
const $ = (s, r = document) => r.querySelector(s)

export async function runSetup(app, spotify = null) {
  if (document.querySelector('.setup')) return
  const el = document.createElement('div')
  el.className = 'setup'
  el.innerHTML = `
    <div class="su-wash"></div>
    <div class="su-inner">
      <div class="su-left">
        <div class="su-kicker">Setting up your Kineta</div>
        <div class="su-pct"><span class="su-num">0</span><small>%</small></div>
        <div class="su-bar"><i></i></div>
        <ol class="su-stages">
          <li data-s="read"><b>Reading your Spotify</b><em></em></li>
          <li data-s="find"><b>Finding full-quality versions</b><em></em></li>
          <li data-s="add"><b>Adding music you'll love</b><em></em></li>
          <li data-s="build"><b>Building your first shows</b><em></em></li>
        </ol>
        <div class="su-now"></div>
        <button class="link su-bg">Continue in the background</button>
      </div>
      <div class="su-mosaic"></div>
    </div>`
  document.body.appendChild(el)

  let shown = 0
  let target = 0
  const setPct = (p) => {
    target = Math.max(target, Math.min(100, p))
  }
  // count the number smoothly toward the real progress (never jumps, never runs ahead of the work)
  const tick = () => {
    if (!el.isConnected) return
    shown += (target - shown) * 0.08
    $('.su-num', el).textContent = Math.floor(shown + 0.001)
    $('.su-bar i', el).style.transform = `scaleX(${(shown / 100).toFixed(4)})`
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  const stage = (s, state, note = '') => {
    const li = $(`[data-s="${s}"]`, el)
    if (!li) return
    li.className = state
    if (note) $('em', li).textContent = note
  }
  const now = (txt) => ($('.su-now', el).textContent = txt || '')
  const mosaic = $('.su-mosaic', el)
  const addCover = (t) => {
    const src = t.coverSrc || t.coverUrl
    if (!src || mosaic.querySelector(`[data-id="${CSS.escape(t.id)}"]`)) return
    const d = document.createElement('div')
    d.className = 'su-tile'
    d.dataset.id = t.id
    d.innerHTML = `<img src="${escapeHtml(src)}" alt=""><span>${escapeHtml(t.title)}</span>`
    mosaic.appendChild(d)
    $('.su-wash', el).style.backgroundImage = `url("${src}")`
  }

  let backgrounded = false
  const finish = (label) => {
    el.querySelector('.su-inner').classList.add('done')
    now('')
    $('.su-bg', el).outerHTML = `<button class="pill-btn su-go">${icon('play', 15)}<span>${escapeHtml(label)}</span></button>`
    $('.su-go', el).onclick = close
  }
  const close = () => {
    el.classList.add('out')
    setTimeout(() => el.remove(), 320)
    app.render?.()
  }
  $('.su-bg', el).onclick = () => {
    backgrounded = true
    close()
    app.toast?.('Your shows keep building in the background')
  }

  // ---- 1. read
  stage('read', 'on')
  const L = (await getSpotifyLibrary().catch(() => null)) || {}
  const liked = L.liked?.length || 0
  const top = L.top?.length || 0
  stage('read', 'done', spotify || liked || top ? `${liked} liked · ${top} top tracks · ${L.artists?.length || 0} artists` : 'Not connected')
  setPct(10)

  // ---- 2. find full-quality versions: your own files that are on your Spotify, official uploads on Audius
  stage('find', 'on')
  now('Matching your Spotify with songs you own and official artist uploads')
  const spKeys = new Set([...(L.liked || []), ...(L.top || [])].map((t) => normTitle(t.title)))
  let own = 0
  for (const t of app.lib.all()) {
    if (t.source === 'local' && spKeys.has(normTitle(t.title))) {
      if (!t.liked) await app.lib.patch(t.id, { liked: true })
      own++
    }
  }
  const official = app.lib.all().filter((t) => t.source === 'audius' && t.freshDay && t.verified).length
  stage('find', 'done', `${own} from your files · ${official} official uploads`)
  setPct(22)

  // ---- 3. add music they'll love (AI curator + taste-matched discoveries)
  stage('add', 'on')
  now(groq.ready ? 'The AI engine is picking music around your taste' : 'Picking music around your taste')
  const before = app.lib.all().length
  await Promise.race([app.feeder?.discoverNow?.().catch(() => null), new Promise((r) => setTimeout(r, 45000))])
  const added = Math.max(0, app.lib.all().length - before)
  stage('add', 'done', `${added} new songs added`)
  setPct(35)

  // ---- 4. build the first shows: best-matching songs first
  stage('build', 'on')
  const pool = app.lib
    .all()
    .filter((t) => t.state !== 'error' && (t.source === 'local' || t.source === 'audius' || t.source === 'cloud'))
    .map((t) => ({ t, s: app.taste.score(t) + (t.liked ? 0.6 : 0) + (t.source === 'local' ? 0.3 : 0) + (t.state === 'ready' ? 0.2 : 0) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, TARGET)
    .map((x) => x.t)
  const ids = new Set(pool.map((t) => t.id))
  for (const t of pool) {
    if (t.state === 'ready') addCover(t)
    else app.lib.enqueue(t, true)
  }
  const readyCount = () => pool.filter((t) => app.lib.get(t.id)?.state === 'ready').length
  const doneCount = () => pool.filter((t) => ['ready', 'error'].includes(app.lib.get(t.id)?.state)).length
  const designed = new Set()
  let designing = false
  const update = async (t) => {
    if (!t || !ids.has(t.id)) return
    if (t.state === 'analyzing') now(`Building the show for ${t.title}`)
    if (t.state === 'ready') addCover(t)
    const r = readyCount()
    stage('build', 'on', `${r} of ${pool.length} shows ready`)
    setPct(35 + (doneCount() / Math.max(1, pool.length)) * (groq.ready ? 50 : 65))
    // AI show briefs for the first few ready songs (one at a time)
    if (groq.ready && !designing && designed.size < DESIGN) {
      const next = pool.map((x) => app.lib.get(x.id)).find((x) => x?.state === 'ready' && !designed.has(x.id))
      if (next) {
        designing = true
        designed.add(next.id)
        try {
          if (!(await cachedBrief(next.id))) {
            now(`Designing the show for ${next.title}`)
            const prog = await prepareProgram(app.lib, next)
            await requestBrief(prog)
          }
        } catch {
          /* the show still works without a brief */
        }
        designing = false
        setPct(35 + (doneCount() / Math.max(1, pool.length)) * 50 + (designed.size / DESIGN) * 15)
        update(app.lib.get(next.id))
      }
    }
    if (doneCount() >= pool.length && (!groq.ready || designed.size >= Math.min(DESIGN, readyCount())) && !designing) complete()
  }
  let completed = false
  const complete = () => {
    if (completed) return
    completed = true
    offs.forEach((f) => f())
    setPct(100)
    stage('build', 'done', `${readyCount()} shows ready`)
    if (backgrounded) app.toast?.(`${readyCount()} shows ready`)
    else finish('Start listening')
  }
  const offs = [bus.on('track:update', update), bus.on('track:progress', update)]
  update(pool[0])
  if (!pool.length) complete()
  // never trap the user: after 8 minutes open with whatever is ready (the rest continues in the background)
  setTimeout(complete, 8 * 60 * 1000)
}
