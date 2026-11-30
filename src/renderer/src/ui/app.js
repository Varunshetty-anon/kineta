import { bus } from '../core/bus.js'
import { db } from '../core/db.js'
import { icon, logo } from './icons.js'
import { paletteFromImage } from './palette.js'
import { formatTime, escapeHtml, clamp, todayKey, hashString, debounce, normTitle } from '../core/util.js'
import { prepareProgram } from '../core/prepare.js'
import { prepareStreamProgram } from '../core/streamPrep.js'
import { LyricsFlow } from '../lyrics/flow.js'
import { buildTimeline } from '../lyrics/timeline.js'
import { fetchLyrics, parseUserLyrics } from '../lyrics/fetch.js'
import { planSet, VIBES } from '../dj/planner.js'
import { DJMixer } from '../dj/mixer.js'
import { StreamDJMixer } from '../dj/streamMixer.js'
import { buildAutomixPlaylists, AutomixController } from '../dj/automix.js'
import { importSpotifyUrl, importSpotifyJsonFile, connectSpotifyPkce, refreshSpotifyPkce, getSpotifyPkceStatus, disconnectSpotifyPkce, getSpotifyLibrary, spotifyRemoteControls } from '../sources/spotify.js'
import { playerControls, playerInfo } from '../sources/spotifyPlayer.js'
import { Director } from '../show/director.js'
import { genome } from '../show/genome.js'
import { groq } from '../ai/groq.js'
import { memory } from '../ai/memory.js'
import { LiveDirector } from '../show/live.js'
import { familyFromTags, FAMILIES } from '../analysis/style.js'
import { Show } from '../show/show.js'
import { DJStudio } from '../dj/studio.js'
import { showOnboarding, openAccount, refreshAccountUpdate, spotifyShelves, playSpotifyTrack } from './account.js'

const $ = (s, r = document) => r.querySelector(s)
const K = window.kineta

const FAMILY_ORDER = ['club', 'bass', 'pop', 'world', 'rock', 'soul', 'acoustic', 'orchestral', 'ambient']

export class App {
  constructor(engine, lib, taste) {
    this.engine = engine
    this.lib = lib
    this.taste = taste
    this.show = new Show($('#show'), engine)
    this.mixer = new DJMixer(engine, lib, this.show)
    this.streamMixer = new StreamDJMixer(engine, this.show, () => this.spLib)
    this.automix = new AutomixController({ engine, lib, app: this, show: this.show })
    this.automixOn = false
    this.view = { name: 'home' }
    this.back = []
    this.fwd = []
    this.queue = []
    this.qi = -1
    this.spQueue = []
    this.spQi = -1
    this.mode = 'idle' // idle | track | dj | live
    this.prog = null
    this.panelOn = true
    this.theme = null
    this.bgFlip = false
    this.loadingId = null
    this.spPkce = { connected: false, clientId: '', updatedAt: 0, lastCount: 0 }
    this.updateState = { state: 'idle', currentVersion: '', version: null, progress: 0, error: null }
  }

  get activeMixer() {
    return this.streamMixer.running ? this.streamMixer : this.mixer
  }

  async init() {
    document.body.classList.add('no-track')
    this.paintIcons()
    this.bindChrome()
    this.npLyrics = new LyricsFlow($('#np-lyrics'), { anchor: 0.3, onSeek: (t) => this.seekTo(t), className: 'compact' })
    bus.on('library:changed', debounce(() => this.render(), 120))
    bus.on('track:update', (t) => this.onTrackUpdate(t))
    bus.on('track:progress', (t) => this.onTrackProgress(t))
    bus.on('status', (s) => this.setStatus(s))
    bus.on('deck:ended', (deck) => this.onEnded(deck))
    bus.on('show:action', (a) => this.onShowAction(a))
    bus.on('show:seek', (f) => this.seekTo(f * (this.currentDuration() || 0)))
    bus.on('dj:track', ({ prog }) => this.onDjTrack(prog))
    bus.on('dj:switch', (v) => this.startDJ(v))
    bus.on('dj:end', () => this.toast('Set complete'))
    bus.on('library:idle', () => this.maybeAnnounceShow())
    bus.on('feeder:ready', (n) => this.onFreshReady(n))
    bus.on('spotify:updated', () => {
      if (this.view.name === 'automix') this.renderAutomix()
    })
    // DJ set studio: builds the next set ahead, rotates only after a set is watched through
    this.studio = new DJStudio({ lib: this.lib, taste: this.taste, app: this })
    await this.studio.load()
    bus.on('studio:ready', () => this.view.name === 'home' && this.renderHome())
    this.spLib = await getSpotifyLibrary().catch(() => null)
    bus.on('spotify:library', async () => {
      this.spLib = await getSpotifyLibrary().catch(() => null)
      if (this.view.name === 'home') this.renderHome()
    })
    const savedAm = await db.get('kv', 'automix').catch(() => null)
    this.setAutomix(!!savedAm?.on, false)
    this.automix.start()
    this.spPkce = await getSpotifyPkceStatus().catch(() => ({ connected: false, clientId: '', updatedAt: 0, lastCount: 0 }))
    K?.getUpdateStatus?.()
      .then((st) => st && this.onUpdateStatus(st))
      .catch(() => {})
    K?.onUpdateStatus?.((st) => this.onUpdateStatus(st))
    K?.onUpdateManualCheck?.(() => {
      this._manualUpdateCheck = true
    })
    K?.onFullscreen?.((v) => document.body.classList.toggle('is-fs', v))
    document.addEventListener(
      'error',
      (e) => {
        const img = e.target
        if (img?.tagName !== 'IMG' || img.dataset.failed) return
        img.dataset.failed = '1'
        if (img.closest('.card-art, .r-main, .mosaic-cell, .list-art')) {
          const fb = document.createElement('div')
          fb.className = img.closest('.r-main') ? 'r-fb' : 'art-fallback'
          fb.innerHTML = icon('music', img.closest('.r-main') ? 16 : 28)
          img.replaceWith(fb)
        } else img.style.visibility = 'hidden'
      },
      true
    )
    this.render()
    this.loop()
  }

  paintIcons() {
    document.querySelectorAll('.ic-slot').forEach((s) => (s.innerHTML = icon(s.dataset.ic, 18)))
    $('.brand').innerHTML = logo(26)
    $('.search-ic').innerHTML = icon('search', 16)
    $('[data-act=back]').innerHTML = icon('left', 18)
    $('[data-act=forward]').innerHTML = icon('right', 18)
    $('#btn-add').innerHTML = icon('plus', 16)
    $('#pl-prev').innerHTML = icon('prev', 18)
    $('#pl-next').innerHTML = icon('next', 18)
    $('#pl-play').innerHTML = icon('play', 18)
    $('#pl-like').innerHTML = icon('heart', 18)
    $('#pl-automix').innerHTML = icon('shuffle', 18)
    $('#pl-panel').innerHTML = icon('panel', 18)
    $('#pl-show').innerHTML = icon('expand', 18)
    $('#pl-vol').innerHTML = icon('volume', 18)
  }

  bindChrome() {
    document.addEventListener('click', (e) => {
      const nav = e.target.closest('[data-nav]')
      if (nav) return this.go({ name: nav.dataset.nav })
      const vibe = e.target.closest('[data-vibe]')
      if (vibe) return this.startDJ(vibe.dataset.vibe)
      const fam = e.target.closest('[data-family]')
      if (fam) return this.go({ name: 'family', family: fam.dataset.family })
    })
    $('[data-act=back]').onclick = () => {
      if (!this.back.length) return
      this.fwd.push(this.view)
      this.view = this.back.pop()
      this.render()
    }
    $('[data-act=forward]').onclick = () => {
      if (!this.fwd.length) return
      this.back.push(this.view)
      this.view = this.fwd.pop()
      this.render()
    }
    const search = $('#search')
    search.addEventListener(
      'input',
      debounce(() => {
        const q = search.value.trim()
        if (q) this.go({ name: 'search', q }, true)
        else if (this.view.name === 'search') this.go({ name: 'home' })
      }, 260)
    )
    $('#btn-add').onclick = (e) => this.menu(e.currentTarget, [
      ['Add a folder', () => this.lib.addFolder()],
      ['Add files', () => this.lib.addFiles()],
      ['Find new music', () => this.lib.refreshDiscovery(true)]
    ])
    $('#btn-dj').onclick = () => this.startDJ('auto')
    $('#btn-ai').onclick = () => openAccount(this)
    bus.on('ai:status', (s) => this.onAiStatus(s))
    bus.on('ai:brief', ({ trackId, brief }) => this.onAiBrief(trackId, brief))
    $('#btn-cloud').onclick = () => openAccount(this)
    bus.on('cloud:status', (s) => this.onCloudStatus(s))
    $('#btn-live').onclick = () => this.startLive()
    $('#pl-play').onclick = () => this.togglePlay()
    $('#pl-next').onclick = () => this.next()
    $('#pl-prev').onclick = () => this.prev()
    $('#pl-like').onclick = () => this.prog && this.lib.toggleLike(this.prog.track.id)
    $('#pl-automix').onclick = () => this.setAutomix(!this.automixOn)
    $('#pl-show').onclick = () => this.openShow()
    $('#pl-panel').onclick = () => {
      this.panelOn = !this.panelOn
      document.body.classList.toggle('no-panel', !this.panelOn)
      setTimeout(() => this.npLyrics.measure(), 350)
    }
    const vol = $('#pl-volume')
    vol.oninput = () => {
      const v = Number(vol.value)
      this.engine.setVolume(v)
      if (playerInfo().deviceId) playerControls.setVolume(v)
      $('#pl-vol').innerHTML = icon(v < 0.01 ? 'mute' : 'volume', 18)
    }
    $('#pl-vol').onclick = () => {
      vol.value = Number(vol.value) > 0.01 ? 0 : 0.9
      vol.oninput()
    }
    const bar = $('#pl-seekbar')
    bar.addEventListener('click', (e) => {
      const r = bar.getBoundingClientRect()
      this.seekTo(clamp((e.clientX - r.left) / r.width) * (this.currentDuration() || 0))
    })
    $('#lrc-input').addEventListener('change', (e) => this.loadUserLyrics(e.target.files?.[0]))
    $('#sp-json-input').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]
      if (!f) return
      this.toast('Importing Spotify history…')
      const res = await importSpotifyJsonFile(f, { lib: this.lib, taste: this.taste })
      $('#sp-json-input').value = ''
      if (!res?.ok) return this.toast(res?.error || 'Import failed')
      this.toast(`Imported ${res.count} Spotify plays · ${res.matched} new tracks added`)
      if (this.view.name === 'automix') this.renderAutomix()
    })
    window.addEventListener('keydown', (e) => this.onKey(e))
  }

  onKey(e) {
    if (e.target.tagName === 'INPUT' && e.target.type === 'text') return
    const showOpen = this.show.isOpen
    if (e.code === 'Space') {
      e.preventDefault()
      this.togglePlay()
    } else if (e.key === 'Escape' && showOpen) this.closeShow()
    else if (e.key === 'f' || e.key === 'F') showOpen ? K?.toggleFullscreen() : this.openShow()
    else if ((e.key === 'l' || e.key === 'L') && showOpen) this.show.setLyricsOn(!this.show.lyricsOn)
    else if (e.key === 'ArrowRight' && this.mode === 'track') this.seekTo(this.engine.active.time + 5)
    else if (e.key === 'ArrowLeft' && this.mode === 'track') this.seekTo(this.engine.active.time - 5)
    else if (e.key === 'n' || e.key === 'N') this.next()
    else if (e.key === '[' || e.key === ']') {
      this.show.offsetMs += e.key === ']' ? 40 : -40
      this.toast(`Sync ${this.show.offsetMs > 0 ? '+' : ''}${this.show.offsetMs} ms`)
    }
  }

  // ---------------------------------------------------------------- navigation
  go(v, replace = false) {
    if (!replace || this.view.name !== v.name) this.back.push(this.view)
    this.fwd = []
    this.view = v
    if (v.name !== 'search') $('#search').value = ''
    const v2 = $('#view')
    v2.classList.remove('anim')
    void v2.offsetWidth
    v2.classList.add('anim')
    this.render()
    v2.scrollTop = 0
    setTimeout(() => v2.classList.remove('anim'), 600)
  }

  // cache remote artwork locally in the background so every view loads instantly next time
  warmCovers() {
    if (this._warming) return
    const todo = this.lib.all().filter((t) => !t.coverSrc && t.coverUrl && !t._coverTried).slice(0, 30)
    if (!todo.length) return
    this._warming = true
    ;(async () => {
      for (const t of todo) {
        t._coverTried = true
        const src = await this.lib.ensureCover(t).catch(() => '')
        if (src) document.querySelectorAll(`[data-id="${CSS.escape(t.id)}"] img`).forEach((im) => (im.src = src))
      }
      this._warming = false
    })()
  }

  render() {
    setTimeout(() => this.warmCovers(), 400)
    document.querySelectorAll('.side-nav [data-nav]').forEach((b) => b.classList.toggle('on', b.dataset.nav === this.view.name))
    this.renderSidebar()
    const v = this.view
    if (v.name === 'home') this.renderHome()
    else if (v.name === 'library') this.renderList('Library', this.lib.all().sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)), { filters: true })
    else if (v.name === 'automix') this.renderAutomix()
    else if (v.name === 'discover') this.renderDiscover()
    else if (v.name === 'liked') this.renderList('Liked', this.lib.all().filter((t) => t.liked))
    else if (v.name === 'local') this.renderList('On this PC', this.lib.all().filter((t) => t.source === 'local'))
    else if (v.name === 'ready') this.renderList('Show ready', this.lib.all().filter((t) => t.state === 'ready'))
    else if (v.name === 'family') this.renderList(FAMILIES[v.family]?.label || 'Mix', this.lib.all().filter((t) => this.familyOf(t) === v.family))
    else if (v.name === 'search') this.renderSearch(v.q)
  }

  renderSidebar() {
    const all = this.lib.all()
    const ready = all.filter((t) => t.state === 'ready').length
    const items = [
      ['ready', 'sparkFill', 'Show ready', ready],
      ['local', 'folder', 'On this PC', all.filter((t) => t.source === 'local').length],
      ['discover', 'globe', 'Fresh today', all.filter((t) => t.freshDay === todayKey()).length]
    ]
    $('#side-list').innerHTML = items
      .map(([k, ic, label, n]) => `<button class="side-item${this.view.name === k ? ' on' : ''}" data-nav="${k}">${icon(ic, 16)}<span>${label}</span><em>${n}</em></button>`)
      .join('')
  }

  familyOf(t) {
    return t.style?.family || familyFromTags([...(t.genreTags || []), t.crate || '']) || null
  }

  // ---------------------------------------------------------------- views
  renderHome() {
    const all = this.lib.all()
    const ready = all.filter((t) => t.state === 'ready')
    const recent = all.filter((t) => t.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 12)
    const local = all.filter((t) => t.source === 'local')
    const fresh = all.filter((t) => t.freshDay === todayKey())
    const plan = this.studio?.state.current?.plan || this.todayPlan('auto')
    const streamMap = new Map((plan?.streamTracks || []).map((t) => [t.id, t]))
    const planTracks = plan ? plan.steps.map((s) => this.lib.get(s.id) || streamMap.get(s.id)).filter(Boolean) : []
    const mosaic = planTracks.slice(0, 4)
    const hasSp = Boolean(this.spLib?.top?.length || this.spLib?.liked?.length)
    const canStartDj = Boolean(plan || hasSp)
    const building = all.filter((t) => t.state === 'analyzing' || t.state === 'queued').length
    const fams = FAMILY_ORDER.filter((f) => ready.some((t) => this.familyOf(t) === f))
    const forYou = this.taste.learned > 2 ? ready.map((t) => [t, this.taste.score(t)]).filter(([, s]) => s > 0.02).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([t]) => t) : []

    $('#view').innerHTML = `
      <section class="hero">
        <div class="hero-card" id="hero-dj">
          <div class="mosaic">${[0, 1, 2, 3]
            .map((i) => {
              const t = mosaic[i] || (hasSp ? (this.spLib.top || this.spLib.liked)[i] : null)
              const src = t?.coverSrc || t?.coverUrl || t?.cover || ''
              return `<div class="mosaic-cell">${src ? `<img src="${src}" alt="">` : ''}</div>`
            })
            .join('')}</div>
          <div class="hero-meta">
            <div class="eyebrow">${plan ? escapeHtml(plan.label) + ' · Today' : building ? 'Building' : 'DJ'}</div>
            <h1>${plan ? escapeHtml(plan.title) : "Today's show"}</h1>
            <div class="hero-sub">${
              plan ? `${planTracks.length} tracks &middot; ${escapeHtml(this.planSummary(planTracks))}` : building ? `Preparing ${building} tracks` : hasSp ? 'Ready to mix your Spotify library' : 'Add music to start'
            }</div>
            <div class="hero-actions">
              <button class="play-btn lg" data-vibe="auto" ${canStartDj ? '' : 'disabled'} title="Start">${icon('play', 22)}</button>
              <div class="vibes">${Object.entries(VIBES)
                .filter(([k]) => k !== 'auto')
                .map(([k, v]) => `<button class="chip" data-vibe="${k}">${v.label}</button>`)
                .join('')}</div>
            </div>
          </div>
        </div>
      </section>
      ${forYou.length >= 4 ? this.shelf('Made for you', forYou) : ''}
      ${spotifyShelves(this)}
      ${recent.length ? this.shelf('Recently played', recent) : ''}
      ${local.length ? this.shelf('On this PC', local, 'local') : ''}
      ${fresh.length ? this.shelf('Fresh today', fresh.slice(0, 18), 'discover') : ''}
      ${fams.map((f) => this.shelf(FAMILIES[f].label, ready.filter((t) => this.familyOf(t) === f).slice(0, 14), null, f)).join('')}
      ${!all.length && !hasSp ? `<div class="empty"><p>Your library is empty.</p><button class="pill-btn" id="empty-add">${icon('folder', 16)}<span>Add a folder</span></button><button class="pill-btn ghost" id="empty-find">${icon('globe', 16)}<span>Find new music</span></button></div>` : ''}
    `
    $('#empty-add')?.addEventListener('click', () => this.lib.addFolder())
    $('#empty-find')?.addEventListener('click', () => this.lib.refreshDiscovery(true))
    this.bindCards()
  }

  planSummary(tracks) {
    const fams = {}
    for (const t of tracks) {
      const f = this.familyOf(t) || 'pop'
      fams[f] = (fams[f] || 0) + 1
    }
    return Object.entries(fams)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([f]) => FAMILIES[f]?.label)
      .join(', ')
  }

  shelf(title, tracks, nav = null, family = null) {
    const link = nav ? `<button class="link" data-nav="${nav}">Show all</button>` : family ? `<button class="link" data-family="${family}">Show all</button>` : ''
    return `<section class="shelf"><div class="shelf-head"><h2>${escapeHtml(title)}</h2>${link}</div>
      <div class="shelf-row">${tracks.map((t) => this.card(t)).join('')}</div></section>`
  }

  card(t) {
    const src = t.coverSrc || t.coverUrl || ''
    return `<div class="card" data-id="${t.id}">
      <div class="card-art">${src ? `<img loading="lazy" src="${src}" alt="">` : `<div class="art-fallback">${icon('music', 28)}</div>`}
        <button class="card-play" data-play="${t.id}" title="Play">${icon('play', 18)}</button>
        ${this.statusBadge(t)}
      </div>
      <div class="card-title">${escapeHtml(t.title)}</div>
      <div class="card-sub">${escapeHtml(t.artist)}</div>
    </div>`
  }

  statusBadge(t) {
    if (t.state === 'ready') return `<span class="badge ready" title="Show ready">${icon('sparkFill', 13)}</span>`
    if (t.state === 'analyzing') return `<span class="badge prog" style="--p:${(t.progress || 0) / 100}" title="Building show"><i></i></span>`
    if (t.state === 'queued') return `<span class="badge queued" title="Queued">${icon('spark', 13)}</span>`
    return ''
  }

  renderList(title, tracks, { filters = false, sub = '', extraAction = '' } = {}) {
    const f = this.view.filter || 'all'
    let list = tracks
    if (filters) {
      if (f === 'ready') list = list.filter((t) => t.state === 'ready')
      if (f === 'local') list = list.filter((t) => t.source === 'local')
      if (f === 'online') list = list.filter((t) => t.source !== 'local')
    }
    const lead = list.find((t) => t.coverSrc)
    $('#view').innerHTML = `
      <section class="list-hero">
        <div class="list-art">${lead ? `<img src="${lead.coverSrc}" alt="">` : icon('music', 40)}</div>
        <div>
          <h1>${escapeHtml(title)}</h1>
          <div class="hero-sub">${sub || `${list.length} tracks`}</div>
          <div class="hero-actions">
            <button class="play-btn lg" id="list-play" ${list.length ? '' : 'disabled'}>${icon('play', 22)}</button>
            ${extraAction}
            ${filters ? `<div class="vibes">${['all', 'ready', 'local', 'online']
              .map((k) => `<button class="chip${f === k ? ' on' : ''}" data-filter="${k}">${{ all: 'All', ready: 'Show ready', local: 'On this PC', online: 'Online' }[k]}</button>`)
              .join('')}</div>` : ''}
          </div>
        </div>
      </section>
      <div class="tracks">${list.map((t, i) => this.row(t, i)).join('') || '<div class="empty"><p>Nothing here yet.</p></div>'}</div>`
    $('#list-play')?.addEventListener('click', () => list[0] && this.playTrack(list[0], list))
    document.querySelectorAll('[data-filter]').forEach((b) =>
      b.addEventListener('click', () => {
        this.view = { ...this.view, filter: b.dataset.filter }
        this.render()
      })
    )
    this.bindRows(list)
  }

  row(t, i) {
    const playing = this.prog?.track.id === t.id
    const meta = [t.bpm ? `${t.bpm} BPM` : '', t.camelot || ''].filter(Boolean).join(' · ')
    const fam = this.familyOf(t)
    return `<div class="row${playing ? ' playing' : ''}" data-id="${t.id}">
      <div class="r-idx"><span class="n">${i + 1}</span><button class="r-play" data-play="${t.id}">${icon('play', 14)}</button><span class="eq"><i></i><i></i><i></i></span></div>
      <div class="r-main">
        ${t.coverSrc || t.coverUrl ? `<img loading="lazy" src="${t.coverSrc || t.coverUrl}" alt="">` : `<div class="r-fb">${icon('music', 16)}</div>`}
        <div><div class="r-title">${escapeHtml(t.title)}</div><div class="r-artist">${t.source === 'local' ? `<span class="src">${icon('folder', 11)}</span>` : ''}${escapeHtml(t.artist)}</div></div>
      </div>
      <div class="r-fam">${fam ? FAMILIES[fam]?.label : ''}</div>
      <div class="r-meta">${meta}</div>
      <div class="r-like"><button class="icon-btn sm${t.liked ? ' on' : ''}" data-like="${t.id}">${icon(t.liked ? 'heartFill' : 'heart', 15)}</button></div>
      <div class="r-dur">${formatTime(t.duration)}</div>
      <div class="r-state" data-state="${t.id}">${this.rowState(t)}</div>
    </div>`
  }

  rowState(t) {
    if (t.state === 'ready') return `<span class="st ready" title="Show ready">${icon('sparkFill', 14)}</span>`
    if (t.state === 'analyzing') return `<span class="st ring" style="--p:${(t.progress || 0) / 100}" title="${t.progress || 0}%"><i></i></span>`
    if (t.state === 'queued') return `<span class="st queued" title="Queued">${icon('spark', 14)}</span>`
    if (t.state === 'error') return `<span class="st err" title="${escapeHtml(t.error || 'Failed')}">!</span>`
    return `<button class="st build" data-build="${t.id}" title="Build show">${icon('spark', 14)}</button>`
  }

  bindRows(list) {
    const view = $('#view')
    view.querySelectorAll('.row').forEach((r) => {
      r.addEventListener('dblclick', () => {
        const t = this.lib.get(r.dataset.id) || list.find((x) => x.id === r.dataset.id)
        if (t) this.playTrack(t, list)
      })
      r.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        const t = this.lib.get(r.dataset.id)
        if (!t) return
        this.menu(r, [
          ['Play', () => this.playTrack(t, list)],
          ['Open show', () => this.playTrack(t, list, true)],
          ['Load lyrics file', () => {
            this.lyricsTarget = t
            $('#lrc-input').click()
          }],
          ...(t.state !== 'ready' ? [['Build show now', () => this.lib.enqueue(t, true)]] : [])
        ], e)
      })
    })
    view.querySelectorAll('[data-play]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        const t = this.lib.get(b.dataset.play) || list.find((x) => x.id === b.dataset.play)
        if (t) this.playTrack(t, list)
      })
    )
    view.querySelectorAll('[data-sp-play], .sp-card').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        playSpotifyTrack(this, b.dataset.spPlay || b.dataset.sp)
      })
    )
    view.querySelectorAll('[data-like]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        this.lib.toggleLike(b.dataset.like)
      })
    )
    view.querySelectorAll('[data-build]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        const t = this.lib.get(b.dataset.build)
        if (t) this.lib.enqueue(t, true)
      })
    )
  }

  bindCards() {
    const view = $('#view')
    const cards = [...view.querySelectorAll('.card:not(.sp-card)')]
    cards.forEach((c) => {
      c.addEventListener('click', (e) => {
        if (e.target.closest('[data-play]')) return
        const t = this.lib.get(c.dataset.id)
        const row = [...c.parentElement.querySelectorAll('.card:not(.sp-card)')].map((x) => this.lib.get(x.dataset.id)).filter(Boolean)
        if (t) this.playTrack(t, row)
      })
    })
    view.querySelectorAll('[data-play]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        const card = b.closest('.card')
        const row = [...card.parentElement.querySelectorAll('.card:not(.sp-card)')].map((x) => this.lib.get(x.dataset.id)).filter(Boolean)
        const t = this.lib.get(b.dataset.play)
        if (t) this.playTrack(t, row)
      })
    )
    // Spotify shelf cards on Home: play inside Kineta when DRM permits or seamlessly via Spotify app
    view.querySelectorAll('.sp-card').forEach((c) =>
      c.addEventListener('click', (e) => {
        e.stopPropagation()
        playSpotifyTrack(this, c.dataset.sp)
      })
    )
    view.querySelectorAll('[data-sp-play]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        playSpotifyTrack(this, b.dataset.spPlay)
      })
    )
  }

  async renderDiscover() {
    const all = this.lib.all().filter((t) => t.source === 'audius')
    const day = todayKey()
    const fresh = all.filter((t) => t.freshDay === day)
    const older = all.filter((t) => t.freshDay !== day)
    this.renderList('Discover', [...fresh, ...older], {
      sub: `Full-length tracks from independent artists &middot; tailored to your Spotify &amp; Kineta taste`,
      extraAction: `<button class="pill-btn ghost" id="disc-feed">${icon('spark', 14)}<span>Feed from taste</span></button>`
    })
    $('#disc-feed')?.addEventListener('click', async () => {
      const btn = $('#disc-feed')
      if (!this.feeder) return
      btn.disabled = true
      const res = await this.feeder.discoverNow().catch(() => ({ added: 0 }))
      btn.disabled = false
      this.toast(res?.added ? `Added ${res.added} taste-matched tracks` : 'Discovery checked · library up to date')
      if (this.view.name === 'discover') this.renderDiscover()
    })
  }

  renderAutomix() {
    const pls = buildAutomixPlaylists(this.lib.all(), this.taste)
    const spCount = this.taste.spotify?.tracks?.length || 0
    const spArtists = this.taste.topSpotifyQueries?.(3) || []
    const spSub = spCount
      ? `${spCount} tracks learned${spArtists.length ? ' · ' + spArtists.join(', ') : ''}`
      : 'Play music in Spotify on this PC or link a public playlist below'
    const mosaicHtml = (urls) =>
      [0, 1, 2, 3].map((i) => `<div>${urls[i] ? `<img loading="lazy" src="${escapeHtml(urls[i])}" alt="">` : ''}</div>`).join('')

    $('#view').innerHTML = `
      <section class="list-hero">
        <div class="list-art">${icon('shuffle', 42)}</div>
        <div>
          <div class="eyebrow">Playlist Automix</div>
          <h1>Automix</h1>
          <div class="hero-sub">Smooth end-to-end transitions for full tracks &middot; tuned from Spotify &amp; your taste</div>
          <div class="hero-actions">
            <button class="pill-btn ${this.automixOn ? '' : 'ghost'}" id="am-toggle">${icon('shuffle', 15)}<span>${this.automixOn ? 'Automix on' : 'Turn Automix on'}</span></button>
            <button class="pill-btn ghost" id="am-feed">${icon('spark', 14)}<span>Feed from taste</span></button>
          </div>
        </div>
      </section>
      <section class="am-spotify">
        <div class="am-sp-top">
          <span class="am-sp-dot"></span>
          <span class="am-sp-title">Spotify taste sync</span>
          <span class="am-sp-sub">${escapeHtml(spSub)}</span>
        </div>
        <div class="am-sp-import">
          <input id="sp-url" type="text" placeholder="Paste public Spotify playlist or album link" spellcheck="false" autocomplete="off" />
          <button class="pill-btn" id="sp-sync">${icon('globe', 14)}<span>Sync playlist</span></button>
          <button class="pill-btn ghost" id="sp-file">${icon('folder', 14)}<span>Import history</span></button>
        </div>
        <div class="am-sp-import">
          <input id="sp-client-id" type="text" value="${escapeHtml(this.spPkce?.clientId || '')}" placeholder="Spotify App Client ID (redirect: http://127.0.0.1:43827/callback)" spellcheck="false" autocomplete="off" />
          <button class="pill-btn ${this.spPkce?.connected ? 'ghost' : ''}" id="sp-pkce">${icon('spark', 14)}<span>${this.spPkce?.connected ? 'Sync Spotify API' : 'Connect Spotify API'}</span></button>
          <button class="pill-btn ghost sm" id="sp-cb-copy" title="Copy OAuth redirect URI">${icon('copy', 13)}<span>Callback</span></button>
          <button class="pill-btn ghost sm" id="sp-dev-open" title="Open Spotify Developer Dashboard">${icon('globe', 13)}<span>Spotify Dev</span></button>
          ${this.spPkce?.connected ? `<button class="pill-btn ghost" id="sp-pkce-off"><span>Disconnect</span></button>` : ''}
        </div>
      </section>
      <div class="am-grid">
        ${pls
          .map(
            (p) => `
          <div class="am-card" data-am="${p.id}">
            <div class="am-mosaic">${mosaicHtml(p.mosaic)}</div>
            <div class="am-meta">
              <div class="am-title">${escapeHtml(p.title)}</div>
              <div class="am-sub">${escapeHtml(p.subtitle)}</div>
              <div class="am-info">${p.tracks.length} tracks${p.bpmSpan ? ' &middot; ' + escapeHtml(p.bpmSpan) : ''}</div>
            </div>
            <button class="play-btn" title="Play with Automix">${icon('play', 18)}</button>
          </div>`
          )
          .join('') || '<div class="empty"><p>Add tracks or let discovery load to generate Automix playlists.</p></div>'}
      </div>`

    $('#am-toggle')?.addEventListener('click', () => {
      this.setAutomix(!this.automixOn)
      this.renderAutomix()
    })
    $('#am-feed')?.addEventListener('click', async () => {
      const btn = $('#am-feed')
      if (!this.feeder) return
      btn.disabled = true
      const res = await this.feeder.discoverNow().catch(() => ({ added: 0 }))
      btn.disabled = false
      this.toast(res?.added ? `Added ${res.added} taste-matched tracks` : 'Discovery checked · library up to date')
      this.renderAutomix()
    })
    $('#sp-cb-copy')?.addEventListener('click', async () => {
      await navigator.clipboard?.writeText('http://127.0.0.1:43827/callback').catch(() => {})
      this.toast('Callback URL copied · http://127.0.0.1:43827/callback')
    })
    $('#sp-dev-open')?.addEventListener('click', () => K?.openExternal?.('https://developer.spotify.com/dashboard'))
    $('#sp-sync')?.addEventListener('click', async () => {
      const url = $('#sp-url')?.value?.trim()
      if (!url) return
      const btn = $('#sp-sync')
      btn.disabled = true
      const res = await importSpotifyUrl(url, { lib: this.lib, taste: this.taste })
      btn.disabled = false
      if (!res?.ok) return this.toast(res?.error || 'Could not read Spotify link')
      this.toast(`Synced "${res.name}" (${res.count} songs · ${res.matched} new tracks)`)
      this.renderAutomix()
    })
    $('#sp-file')?.addEventListener('click', () => $('#sp-json-input')?.click())
    $('#sp-pkce')?.addEventListener('click', async () => {
      const btn = $('#sp-pkce')
      btn.disabled = true
      const cid = $('#sp-client-id')?.value?.trim()
      const res =
        this.spPkce?.connected && (!cid || cid === this.spPkce.clientId)
          ? await refreshSpotifyPkce({ lib: this.lib, taste: this.taste })
          : await connectSpotifyPkce(cid, { lib: this.lib, taste: this.taste })
      btn.disabled = false
      this.spPkce = await getSpotifyPkceStatus().catch(() => this.spPkce)
      if (!res?.ok) return this.toast(res?.error || 'Spotify API sync failed')
      this.toast(`Spotify API synced (${res.count} songs · ${res.matched} new tracks)`)
      this.renderAutomix()
    })
    $('#sp-pkce-off')?.addEventListener('click', async () => {
      await disconnectSpotifyPkce()
      this.spPkce = await getSpotifyPkceStatus().catch(() => ({ connected: false, clientId: '', updatedAt: 0, lastCount: 0 }))
      this.toast('Spotify API disconnected')
      this.renderAutomix()
    })
    $('#view')
      .querySelectorAll('.am-card')
      .forEach((card) => {
        card.addEventListener('click', () => {
          const pl = pls.find((x) => x.id === card.dataset.am)
          if (!pl?.tracks?.length) return
          this.setAutomix(true)
          const first = pl.tracks.find((t) => t.state === 'ready') || pl.tracks[0]
          this.playTrack(first, pl.tracks, false)
        })
      })
  }

  async renderSearch(q) {
    const nq = normTitle(q)
    const local = this.lib.all().filter((t) => normTitle(`${t.title} ${t.artist} ${t.album}`).includes(nq))
    this.renderList(`"${q}"`, local, { sub: 'Searching online…' })
    const online = await this.lib.searchOnline(q)
    if (this.view.name !== 'search' || this.view.q !== q) return
    const ids = new Set(local.map((t) => t.id))
    const merged = [...local, ...online.filter((t) => !ids.has(t.id))]
    for (const t of online) if (t.transient && t.coverUrl) this.lib.ensureCover(t).then(() => this.refreshRowArt(t))
    this.renderList(`"${q}"`, merged, { sub: `${merged.length} results` })
  }

  refreshRowArt(t) {
    const r = document.querySelector(`.row[data-id="${CSS.escape(t.id)}"] .r-fb`)
    if (r && t.coverSrc) r.outerHTML = `<img src="${t.coverSrc}" alt="">`
  }

  onTrackUpdate(t) {
    const st = document.querySelector(`[data-state="${CSS.escape(t.id)}"]`)
    if (st) st.innerHTML = this.rowState(t)
    const card = document.querySelector(`.card[data-id="${CSS.escape(t.id)}"] .card-art`)
    if (card) {
      card.querySelector('.badge')?.remove()
      card.insertAdjacentHTML('beforeend', this.statusBadge(t))
    }
    if (t.state === 'ready' && t.readyAt && Date.now() - t.readyAt < 2000) this.refreshSidebarSoon()
    if (this.prog?.track.id === t.id) this.updateLikeBtn()
  }

  refreshSidebarSoon = debounce(() => {
    this.renderSidebar()
    if (this.view.name === 'home') this.renderHome()
  }, 1200)

  onTrackProgress(t) {
    const st = document.querySelector(`[data-state="${CSS.escape(t.id)}"] .ring`)
    if (st) {
      st.style.setProperty('--p', (t.progress || 0) / 100)
      st.title = `${t.progress || 0}%`
    } else this.onTrackUpdate(t)
    const b = document.querySelector(`.card[data-id="${CSS.escape(t.id)}"] .badge.prog`)
    if (b) b.style.setProperty('--p', (t.progress || 0) / 100)
    this.setStatus(t.state === 'analyzing' ? `Building show · ${escapeHtml(t.title)} · ${t.progress || 0}%` : null, true)
  }

  setStatus(s, soft = false) {
    const el = $('#side-status')
    if (!s) {
      if (!soft || this.lib.busy === false) el.classList.remove('on')
      return
    }
    el.innerHTML = `<span class="spin"></span><span>${s}</span>`
    el.classList.add('on')
  }

  // ---------------------------------------------------------------- playback
  setAutomix(on, persist = true) {
    this.automixOn = !!on
    this.automix?.setEnabled(this.automixOn)
    $('#pl-automix')?.classList.toggle('on', this.automixOn)
    if (this.mode === 'track') $('#pl-mode').textContent = this.automixOn ? 'Automix' : ''
    if (persist) {
      db.put('kv', 'automix', { on: this.automixOn }).catch(() => {})
      this.cloud?.markDirty('profile')
    }
  }

  _cancelPendingSpotify() {
    this._spPlaySeq = (this._spPlaySeq || 0) + 1
    clearTimeout(this._spStartTimer)
  }

  currentDuration() {
    if (this.mode === 'live') return this.show.live?.duration || 0
    if (this.mode === 'dj' && this.streamMixer.running) return this.streamMixer.current?.duration || 0
    return this.engine.active.duration || 0
  }

  async playTrack(t, list = null, openShow = false) {
    this._cancelPendingSpotify()
    this.automix?.cancelTransition()
    if (this.mode === 'dj') this.stopDJ()
    if (this.mode === 'live') this.stopLive()
    playerControls.pause()
    if (list) {
      this.queue = list.map((x) => x.id)
      this.qi = this.queue.indexOf(t.id)
    }
    if (t.transient) t = await this.lib.upsert({ ...t, transient: false })
    this.loadingId = t.id
    document.body.classList.add('loading')
    this.setNowPlaying(t)
    try {
      await this.engine.resume()
      const prog = await prepareProgram(this.lib, t)
      if (this.loadingId !== t.id) return
      const deck = this.engine.active
      this.engine.other.stop()
      deck.load({ track: t, buffer: prog.buffer, element: prog.element, analysis: prog.analysis })
      this.prog = prog
      this.mode = 'track'
      this.show.setProgram(this.engine.activeIndex, prog)
      deck.play(0)
      this.lib.markPlayed(t.id)
      this.taste.startListen(t)
      this.setNowPlaying(t, prog)
      if (openShow) this.openShow()
    } catch (err) {
      console.error(err)
      this.toast(`Couldn't play ${t.title}`)
    } finally {
      document.body.classList.remove('loading')
    }
  }

  togglePlay() {
    if (this.mode === 'dj' && this.streamMixer.running) {
      this.streamMixer.togglePlay()
      return
    }
    if (this.mode === 'live') {
      const lp = this.show.live
      if (!lp) return
      const nextPlaying = lp.playing === false
      lp.playing = nextPlaying
      this._liveSetPlaying?.(nextPlaying)
      if (playerInfo().deviceId) playerControls.toggle()
      else if (this.spPkce?.connected) {
        if (nextPlaying) spotifyRemoteControls.resume()
        else spotifyRemoteControls.pause()
      }
      return
    }
    const d = this.engine.active
    if (!this.prog) {
      const first = this.lib.all().find((t) => t.state === 'ready') || this.lib.all()[0]
      if (first) this.playTrack(first, this.lib.all())
      else {
        const spFirst = this.spLib?.top?.[0] || this.spLib?.liked?.[0]
        if (spFirst) playSpotifyTrack(this, spFirst.sid)
      }
      return
    }
    this.engine.resume()
    if (d.playing) d.pause()
    else d.play(d.offset)
  }

  seekTo(t) {
    const sec = Math.max(0, t)
    if (this.mode === 'dj' && this.streamMixer.running) {
      this.streamMixer.seek(sec)
      return
    }
    if (this.mode === 'live') {
      this._liveSeek?.(sec)
      if (playerInfo().deviceId) playerControls.seek(sec * 1000)
      else if (this.spPkce?.connected) spotifyRemoteControls.seek(sec * 1000)
      return
    }
    if (this.mode !== 'track') return
    this.automix?.cancelTransition()
    this.engine.active.seek(sec)
  }

  next() {
    if (this.mode === 'dj') {
      if (this.prog) this.taste.djSkip(this.prog.track)
      return this.activeMixer.forceNext()
    }
    if (this.mode === 'live') {
      if (this.spQueue?.length && this.spQi >= 0) {
        this.spQi = (this.spQi + 1) % this.spQueue.length
        const nxt = this.spQueue[this.spQi]
        if (nxt?.sid) return playSpotifyTrack(this, nxt.sid, this.spQueue)
      }
      if (playerInfo().deviceId) return playerControls.next()
      if (this.spPkce?.connected) return spotifyRemoteControls.next()
      return
    }
    this.taste.endListen('skip')
    if (!this.queue.length) return
    this.qi = (this.qi + 1) % this.queue.length
    const t = this.lib.get(this.queue[this.qi])
    if (t) this.playTrack(t)
  }

  prev() {
    if (this.mode === 'live') {
      const cur = this.show.live?.clock?.() || 0
      if (cur > 4) return this.seekTo(0)
      if (this.spQueue?.length && this.spQi >= 0) {
        this.spQi = (this.spQi - 1 + this.spQueue.length) % this.spQueue.length
        const prv = this.spQueue[this.spQi]
        if (prv?.sid) return playSpotifyTrack(this, prv.sid, this.spQueue)
      }
      if (playerInfo().deviceId) return playerControls.prev()
      if (this.spPkce?.connected) return spotifyRemoteControls.prev()
      return
    }
    if (this.mode !== 'track') return
    if (this.engine.active.time > 4) return this.seekTo(0)
    if (!this.queue.length) return
    this.qi = (this.qi - 1 + this.queue.length) % this.queue.length
    const t = this.lib.get(this.queue[this.qi])
    if (t) this.playTrack(t)
  }

  onEnded(deck) {
    if (this.mode === 'track' && deck === this.engine.active) {
      this.taste.endListen('ended')
      this.next()
    }
  }

  setNowPlaying(t, prog = null) {
    document.body.classList.remove('no-track')
    $('#pl-title').textContent = t.title
    $('#pl-artist').textContent = t.artist
    $('#np-title').textContent = t.title
    $('#np-artist').textContent = t.artist
    const src = t.coverSrc || prog?.coverSrc || ''
    for (const id of ['#pl-art', '#np-art']) {
      $(id).src = src
      $(id).style.visibility = src ? 'visible' : 'hidden'
    }
    const tags = []
    const fam = this.familyOf(t)
    if (fam) tags.push(FAMILIES[fam].label)
    if (t.bpm) tags.push(`${t.bpm} BPM`)
    if (t.key) tags.push(t.key)
    if (t.source === 'local') tags.push(t.lossless ? `${t.codec || 'FLAC'} ${t.bitDepth || 16}-bit / ${((t.sampleRate || 44100) / 1000).toFixed(1)} kHz` : `${t.codec || ''} ${t.bitrate ? Math.round(t.bitrate / 1000) + ' kbps' : ''}`.trim())
    else if (t.quality) tags.push(t.quality)
    $('#np-tags').innerHTML = tags.map((x) => `<span>${escapeHtml(x)}</span>`).join('')
    this.updateLikeBtn()
    document.querySelectorAll('.row.playing').forEach((r) => r.classList.remove('playing'))
    document.querySelector(`.row[data-id="${CSS.escape(t.id)}"]`)?.classList.add('playing')
    this.applyTheme(t, src)
    if (prog) {
      this.npLyrics.setTimeline(prog.timeline)
      $('#np-panel').classList.toggle('no-lyrics', !prog.timeline)
      this.renderSeekSections(prog)
    }
  }

  updateLikeBtn() {
    const t = this.prog && this.lib.get(this.prog.track.id)
    $('#pl-like').innerHTML = icon(t?.liked ? 'heartFill' : 'heart', 18)
    $('#pl-like').classList.toggle('on', !!t?.liked)
  }

  renderSeekSections(prog) {
    const el = $('#pl-sections')
    const A = prog.analysis
    if (!A) return (el.innerHTML = '')
    const d = prog.duration || A.duration
    el.innerHTML = A.sections
      .filter((s) => s.type === 'drop' || s.type === 'chorus')
      .map((s) => `<i style="left:${(s.start / d) * 100}%;width:${((s.end - s.start) / d) * 100}%"></i>`)
      .join('')
  }

  async applyTheme(t, src) {
    const pal = await paletteFromImage(src, t.id)
    const root = document.documentElement
    for (const [k, v] of Object.entries(pal.cssVars)) root.style.setProperty(k, v)
    const layers = document.querySelectorAll('.bg-art')
    this.bgFlip = !this.bgFlip
    const on = layers[this.bgFlip ? 1 : 0]
    const off = layers[this.bgFlip ? 0 : 1]
    on.style.backgroundImage = src ? `url("${src}")` : 'none'
    on.classList.add('on')
    off.classList.remove('on')
  }

  // ---------------------------------------------------------------- show
  async openShow() {
    if (this.mode === 'idle') {
      const first = this.lib.all().find((t) => t.state === 'ready')
      if (!first) return this.toast('Add music to open a show')
      await this.playTrack(first, this.lib.all().filter((t) => t.state === 'ready'))
    }
    if (this.mode === 'track' && this.prog && !this.prog.analysis) {
      this.toast('Building the show for this song…')
      const t = this.prog.track
      this.lib.enqueue(t, true)
    }
    this.show.open(this.mode === 'idle' ? 'track' : this.mode)
    document.body.classList.add('show-open')
    K?.toggleFullscreen(true)
  }

  closeShow() {
    this._cancelPendingSpotify()
    this.show.close()
    document.body.classList.remove('show-open')
    K?.toggleFullscreen(false)
    if (this.mode === 'live') this.stopLive()
    if (this._pendingUpdateToast && this.updateState?.state === 'ready') {
      const ver = this.updateState.version
      this._pendingUpdateToast = null
      this._toastedUpdateVer = ver
      this.toast(`Kineta v${ver} ready`, { label: 'Install & restart', fn: () => this.installAppUpdate() }, 12000)
    }
  }

  onShowAction(a) {
    if (a === 'close') return this.closeShow()
    if (a === 'fs') return K?.toggleFullscreen()
    if (a === 'lyrics') return this.show.setLyricsOn(!this.show.lyricsOn)
    if (a === 'play') return this.togglePlay()
    if (a === 'next') return this.next()
    if (a === 'prev') return this.prev()
    if (a === 'dj-drop' && this.mode === 'dj') return this.activeMixer.forceNext('drop_swap')
    if (a === 'reroll') return this.rerollShow()
  }

  rerollShow() {
    const p = this.mode === 'live' ? this.show.live : this.prog
    if (!p?.analysis || !p?.director) return
    const prevWorld = p.director.world
    genome.learn({ world: prevWorld, watched: 10, duration: 180, exitedEarly: true })
    if (p.brief) memory.record({ brief: p.brief, track: p.track, watched: 8, duration: p.duration || 180, rerolled: true })
    p.brief = null
    p.fontOverride = null
    p.director = new Director({ analysis: p.analysis, style: p.style, timeline: p.timeline, track: p.track, avoidWorlds: [prevWorld] })
    if (this.mode === 'live') this.show.setLive(p)
    else this.show.applyProgram(p)
    this.toast(`Remix look · ${p.director.W?.label || p.director.world}`)
  }

  onAiBrief(trackId, brief) {
    const p = this.prog
    if (!p || p.track?.id !== trackId || p.brief) return
    p.brief = brief
    const fontPacks = {
      sans: { flow: "'Inter'", line: "'Space Grotesk'", impact: "'Unbounded'", cinema: "'Inter'" },
      serif: { flow: "'Fraunces'", line: "'Instrument Serif'", impact: "'Fraunces'", cinema: "'Instrument Serif'" },
      display: { flow: "'Space Grotesk'", line: "'Unbounded'", impact: "'Unbounded'", cinema: "'Space Grotesk'" }
    }
    p.fontOverride = brief?.font ? fontPacks[brief.font] || null : null
    p.director = new Director({ analysis: p.analysis, style: p.style, timeline: p.timeline, track: p.track, brief })
    if (!this.show.isOpen || this.engine.active.time < 8) {
      this.show.applyProgram(p)
    }
  }

  onAiStatus({ status, error, models }) {
    const lbl = { off: 'AI director', connecting: 'Connecting', ready: 'AI active', error: 'AI paused', budget: 'AI paused' }[status] || 'AI director'
    $('#ai-label').textContent = lbl
    $('#ai-dot').className = status
    const st = document.querySelector('.ai-panel .cp-status')
    if (st) {
      st.textContent =
        status === 'ready'
          ? `Connected · ${models?.smart || ''} / ${models?.fast || ''}`
          : error || lbl
    }
  }

  showOnboarding(step) {
    showOnboarding(this, step)
  }

  openAI() {
    document.querySelector('.ai-panel')?.remove()
    document.querySelector('.cloud-panel')?.remove()
    const g = groq
    const b = this.prog?.brief
    const memN = memory.entries?.length || 0
    const evoN = Object.keys(genome.state?.aiStyles || {}).length
    const fastM = g.cfg?.models?.fast || 'fast'
    const smartM = g.cfg?.models?.smart || 'smart'
    const p = document.createElement('div')
    p.className = 'cloud-panel ai-panel'
    p.innerHTML = `
      <div class="cp-head">${icon('spark', 18)}<span>AI show director (Groq)</span><button class="icon-btn sm cp-x">${icon('close', 14)}</button></div>
      <p class="cp-note">4-role specialist AI team: Musicologist, Stage Choreographer, Lyric Typographer, and Taste Curator. Your key stays on this device only.</p>
      <div class="ai-roles">
        <span class="ai-role"><b>Analyst</b><em>${escapeHtml(fastM)}</em></span>
        <span class="ai-role"><b>Choreographer</b><em>${escapeHtml(smartM)}</em></span>
        <span class="ai-role"><b>Typographer</b><em>${escapeHtml(fastM)}</em></span>
        <span class="ai-role"><b>Curator</b><em>${escapeHtml(fastM)}</em></span>
      </div>
      <div class="cp-steps">
        <button class="pill-btn ghost sm" id="ai-get-key">${icon('globe', 13)}<span>Get free Groq key</span></button>
      </div>
      <label>Groq API key<div class="cp-inline"><input id="ai-key" type="password" placeholder="gsk_..." value="${escapeHtml(g.cfg?.key || '')}"/><button class="pill-btn ghost sm" id="ai-paste"><span>Paste</span></button></div></label>
      ${b?.read ? `<div class="ai-brief-box"><strong>${escapeHtml(b.world)}</strong>${b.analysis?.subgenre ? ` · <em>${escapeHtml(b.analysis.subgenre)}</em>` : ''} · ${escapeHtml(b.read)}${b.references?.length ? `<div class="cp-note" style="margin-top:4px">${b.references.map(escapeHtml).join(' · ')}</div>` : ''}</div>` : ''}
      <div class="cp-status">${g.ready ? `Connected · ${escapeHtml(smartM)} + ${escapeHtml(fastM)} · ${memN} learned · ${evoN} evolved` : escapeHtml(g.error || '')}</div>
      <div class="cp-actions">
        ${g.cfg ? '<button class="pill-btn ghost ai-off">Disconnect</button>' : ''}
        <button class="pill-btn ai-go">Connect</button>
      </div>`
    document.body.appendChild(p)
    p.querySelector('.cp-x').onclick = () => p.remove()
    p.querySelector('#ai-get-key').onclick = () => K?.openExternal?.('https://console.groq.com/keys')
    p.querySelector('#ai-paste').onclick = async () => {
      const txt = (await navigator.clipboard?.readText().catch(() => '')) || ''
      if (txt.trim()) p.querySelector('#ai-key').value = txt.trim()
    }
    p.querySelector('.ai-off')?.addEventListener('click', async () => {
      await g.disconnect()
      p.remove()
    })
    p.querySelector('.ai-go').onclick = async () => {
      const key = p.querySelector('#ai-key').value.trim()
      if (key.length < 16) return (p.querySelector('.cp-status').textContent = 'Paste a valid Groq API key')
      const ok = await g.connect(key)
      if (ok) {
        this.toast('AI show director ready')
        p.remove()
      }
    }
  }

  // ---------------------------------------------------------------- DJ
  todayPlan(vibe = 'auto') {
    const day = todayKey()
    const key = `${day}:${vibe}`
    if (this._plans?.[key]) return this._plans[key]
    const ready = this.lib.all().filter((t) => t.state === 'ready')
    if (ready.length < 4) return null
    const plan = planSet(ready, {
      vibe,
      day,
      gen: this._planGen || 0,
      history: this.djHistory || [],
      recentArchetypes: this.recentArchs || [],
      length: Math.min(14, ready.length),
      taste: this.lib.tasteWeights(),
      score: (t) => this.taste.score(t)
    })
    if (!plan) return null
    // plans are cached for the day but refresh when the library grows a lot
    this._plans = this._plans || {}
    if (ready.length - (this._planSize?.[key] || 0) < 6 && this._plans[key]) return this._plans[key]
    this._plans[key] = plan
    this._planSize = { ...(this._planSize || {}), [key]: ready.length }
    return plan
  }

  async startDJ(vibe = 'auto') {
    if (this._djSwitching) return // ignore pill mashing while a handoff is in flight
    this._djSwitching = true
    try {
      await this._startDJ(vibe)
    } finally {
      this._djSwitching = false
    }
  }

  async _startDJ(vibe) {
    this._cancelPendingSpotify()
    this.automix?.cancelTransition()
    if (this.mode === 'live') this.stopLive()
    this._plans = {}
    this.djHistory = (await db.get('kv', 'dj-history').catch(() => null)) || []
    this.recentArchs = (await db.get('kv', 'dj-archs').catch(() => null)) || []
    let plan = null
    let studioSet = null
    const ready = this.lib.all().filter((t) => t.state === 'ready')
    const spPool = this.studio ? await this.studio.streamPool() : []

    if (vibe === 'auto' && this.studio) {
      // the studio's current set (rotates only after you have watched it through)
      studioSet = await this.studio.ensure()
      plan = studioSet?.plan || null
    } else if (vibe === 'concert' && this.studio) {
      const cands = this.studio.concertCandidates(ready, spPool)
      const pick = cands.sort((a, b) => b.tracks.reduce((s, t) => s + this.taste.score(t), 0) - a.tracks.reduce((s, t) => s + this.taste.score(t), 0))[0]
      if (!pick) {
        this.toast('A concert needs 4 songs by one artist in your library or Spotify')
        return
      }
      plan = this.studio.planFor({ kind: 'concert', ...pick }, ready, Date.now() % 1000, this.djHistory, spPool)
      if (plan) plan.stage = this.studio.stageFor({ kind: 'concert', ...pick }, plan.id)
      if (plan?.stage?.worlds) plan.worlds = plan.stage.worlds
    }
    if (!plan) plan = this.todayPlan(vibe)
    if (!plan && spPool.length >= 4) {
      plan = planSet(spPool, {
        vibe,
        day: todayKey(),
        gen: this._planGen || 0,
        history: this.djHistory || [],
        recentArchetypes: this.recentArchs || [],
        length: Math.min(14, spPool.length),
        taste: this.lib.tasteWeights(),
        score: (t) => this.taste.score(t)
      })
      if (plan) {
        const byId = new Map(spPool.map((t) => [t.id, t]))
        plan.stream = true
        plan.streamTracks = plan.steps.map((s) => byId.get(s.id)).filter(Boolean)
        if (this.studio) {
          plan.stage = this.studio.stageFor({ kind: plan.archetype }, plan.id)
          if (plan.stage?.worlds) plan.worlds = plan.stage.worlds
        }
      }
    }
    if (!plan) {
      this.toast('The DJ needs at least 4 show-ready or Spotify tracks')
      return
    }
    // already in a set: pre-prepare incoming genre track while handing off the active mixer for zero-gap drop
    let preloaded = null
    const prevMixer = this.streamMixer.running ? this.streamMixer : this.mixer.running ? this.mixer : null
    if (this.mode === 'dj' && prevMixer) {
      this.show.setDjMeta(plan.archetype, VIBES)
      let preloadP = Promise.resolve(null)
      if (plan.stream) {
        const firstSp = (plan.streamTracks || []).find((t) => t.id === plan.steps[0]?.id) || plan.streamTracks?.[0]
        if (firstSp) {
          preloadP = prepareStreamProgram(firstSp, { preferredWorlds: plan.worlds || null, stage: plan.stage || null }).catch(() => null)
        }
      } else {
        const firstTrack = this.lib.get(plan.steps[0]?.id)
        if (firstTrack) {
          preloadP = prepareProgram(this.lib, firstTrack, { preferredWorlds: plan.worlds || null, stage: plan.stage || null }).catch(() => null)
        }
      }
      ;[, preloaded] = await Promise.all([prevMixer.handoff(), preloadP])
      if (prevMixer === this.streamMixer && !plan.stream) this.streamMixer.stop(true)
      if (prevMixer === this.mixer && plan.stream) this.mixer.stop()
    }
    this.engine.decks.forEach((d) => d.stop())
    if (!plan.stream) {
      this.streamMixer.stop(true)
      playerControls.pause()
    } else {
      this.mixer.stop()
    }
    this.mode = 'dj'
    this.show.setDjMeta(plan.archetype, VIBES)
    this.show.open('dj')
    document.body.classList.add('show-open')
    K?.toggleFullscreen(true)
    try {
      this.studio?.beginSession(studioSet) // before start(): the first dj:track event must count
      const targetMixer = plan.stream ? this.streamMixer : this.mixer
      await targetMixer.start(plan, preloaded)
      const hist = [plan.steps.map((s) => s.id), ...this.djHistory].slice(0, 7)
      this.djHistory = hist
      db.put('kv', 'dj-history', hist)
      const archs = [plan.archetype, ...this.recentArchs].slice(0, 5)
      this.recentArchs = archs
      db.put('kv', 'dj-archs', archs)
      $('#pl-mode').textContent = `DJ · ${plan.title}`
    } catch (err) {
      console.error(err)
      this.toast('Could not start the DJ set')
      this.mode = 'idle'
      this.closeShow()
    }
  }

  stopDJ() {
    this.studio?.onSetEnd(false)
    this.mixer.stop()
    this.streamMixer.stop()
    this.mode = 'idle'
    $('#pl-mode').textContent = ''
  }

  onDjTrack(prog) {
    this.prog = prog
    this.taste.startListen(prog.track)
    this.setNowPlaying(prog.track, prog)
  }

  async maybeAnnounceShow() {
    // announce each studio set once (a new one only appears after the last was watched through)
    const set = await this.studio?.ensure()
    if (!set) return
    const last = await db.get('kv', 'toast-set').catch(() => null)
    if (last === set.id) return
    db.put('kv', 'toast-set', set.id)
    if (this.view.name === 'home') this.renderHome()
    this.toast(`${set.kind === 'concert' ? 'Concert' : "Today's DJ show"} · ${set.plan.title}`, { label: 'Start', fn: () => this.startDJ('auto') }, 9000)
  }

  onFreshReady(n) {
    this._planGen = (this._planGen || 0) + 1
    this._plans = {}
    if (this.view.name === 'home') this.renderHome()
    // new songs feed the NEXT set the studio builds; the current set never changes under you
    this.toast(`${n} new songs ready`)
  }

  // ---------------------------------------------------------------- Live
  async startLive({ spSeed = null } = {}) {
    if (this.mode === 'dj') this.stopDJ()
    this.engine.decks.forEach((d) => d.pause())
    try {
      await this.engine.startLive()
    } catch (err) {
      console.warn('[live] loopback unavailable:', err?.message || err)
      // For Spotify songs, the designed stream show + synced lyrics still run on the song's timeline
      if (!spSeed && !this.spPkce?.connected) {
        return this.toast(
          K?.platform === 'darwin'
            ? 'Allow Kineta in System Settings > Privacy > Screen & System Audio Recording'
            : 'System audio capture was blocked'
        )
      }
    }
    this.mode = 'live'
    const director = new LiveDirector('pop')
    const np = { title: '', artist: '', position: 0, updated: Date.now(), status: spSeed ? 'Playing' : 'Stopped' }
    const pal = await paletteFromImage('', 'live')
    const liveProg = {
      track: { id: 'live', title: spSeed?.title || 'Live', artist: spSeed?.artist || 'System audio' },
      director,
      palette: pal,
      coverImg: null,
      timeline: null,
      style: { family: 'pop' },
      playing: true,
      clock: () => (np.status === 'Playing' ? np.position + (Date.now() - np.updated) / 1000 : np.position),
      duration: spSeed?.durationMs ? spSeed.durationMs / 1000 : 0
    }
    this._liveSetPlaying = (playing) => {
      np.position = liveProg.clock()
      np.updated = Date.now()
      np.status = playing ? 'Playing' : 'Paused'
      liveProg.playing = playing
    }
    this._liveSeek = (sec) => {
      np.position = sec
      np.updated = Date.now()
    }
    this.show.setLive(liveProg)
    this.show.open('live')
    document.body.classList.add('show-open')
    K?.toggleFullscreen(true)
    // ---- what is playing + exactly where. Spotify (when connected) is the source of truth: exact track id, official
    // cover, millisecond position. Windows/macOS media info covers every other app. A generation counter drops
    // stale lookups, so a slow fetch for the previous song can never overwrite the current one.
    let gen = 0
    let lastKey = ''
    let spotifyAt = 0
    const setPosition = (pos, at, playing, dur) => {
      const predicted = np.status === 'Playing' ? np.position + (at - np.updated) / 1000 : np.position
      // keep the clock smooth: only snap when the real position has drifted (seek, pause, track change)
      if (np.status !== (playing ? 'Playing' : 'Paused') || Math.abs(predicted - pos) > 0.12) {
        np.position = pos
        np.updated = at
      }
      np.status = playing ? 'Playing' : 'Paused'
      liveProg.playing = playing
      if (dur) liveProg.duration = dur
    }
    // one identity per song whichever source reports it (Spotify API vs OS media info used to flip-flop)
    const songKey = (title, artist) => `${normTitle(title)}::${normTitle(String(artist || '').split(/[;,&]/)[0])}`
    // learning: while a streamed song plays, keep its energy per moment + tempo (numbers only) for its next show
    let learn = null
    const flushLearn = async () => {
      const L = learn
      learn = null
      if (!L || !L.samples.length || !L.duration) return
      const covered = (L.samples[L.samples.length - 1].t - L.samples[0].t) / L.duration
      if (covered < 0.7) return
      const bpms = L.bpms.sort((a, b) => a - b)
      const { learnStream } = await import('../core/streamPrep.js')
      await learnStream(L.sid, L.samples, bpms[Math.floor(bpms.length / 2)] || null, L.firstKick)
    }
    clearInterval(this.learnTimer)
    this.learnTimer = setInterval(() => {
      if (this.mode !== 'live' || !learn || np.status !== 'Playing') return
      const f = this.show.realtime?.out || {}
      if (f.rms < 0.003) return
      const t = liveProg.clock()
      learn.samples.push({ t, e: f.energy || f.rms || 0 })
      if (t > 20 && f.bpm) learn.bpms.push(f.bpm)
      if (learn.firstKick == null && f.kickOnset && t > 2) learn.firstKick = t
    }, 250)
    const applyTrack = async ({ title, artist, album = '', duration = 0, cover = '', sid = null, uri = '' }) => {
      const key = songKey(title, artist)
      if (key === lastKey || !title) return
      lastKey = key
      const my = ++gen
      flushLearn().catch(() => {})
      liveProg.stream = false
      liveProg.director = director
      if (sid) {
        // a Spotify song: build (or load the cached) designed show for it and run it on the song's timeline
        learn = { sid, samples: [], bpms: [], firstKick: null, duration }
        prepareStreamProgram({ sid, uri, title, artist, album, cover, durationMs: duration * 1000 })
          .then((prog) => {
            if (my !== gen || !prog) return
            Object.assign(liveProg, {
              track: prog.track,
              director: prog.director,
              analysis: prog.analysis,
              timeline: prog.timeline,
              palette: prog.palette,
              coverImg: prog.coverImg,
              coverSrc: prog.coverSrc,
              style: prog.style,
              brief: prog.brief,
              fontOverride: prog.fontOverride,
              stream: true
            })
            this.show.coverKey = null
            this.show.setLive(liveProg)
            this.setNowPlaying({ ...prog.track, coverSrc: prog.coverSrc }, null)
          })
          .catch((e) => console.warn('[stream] program', e?.message || e))
        return
      }
      const track = { id: `np-${hashString(key)}`, title, artist: artist || '', album, primaryArtist: (artist || '').split(/[;,&]/)[0].trim() }
      liveProg.track = track
      liveProg.timeline = null // never show the previous song's lyrics over a new song
      this.show.setLive(liveProg)
      const meta = await K.json(`https://itunes.apple.com/search?term=${encodeURIComponent(`${normTitle(title)} ${track.primaryArtist}`)}&media=music&entity=song&limit=3`).catch(() => null)
      if (my !== gen) return
      const hit = meta?.ok ? meta.data?.results?.[0] : null
      const art = cover || (hit?.artworkUrl100 ? hit.artworkUrl100.replace('100x100bb', '1000x1000bb') : '')
      let coverSrc = ''
      if (art) {
        const r = await K.cacheFetch(art, `np-art-${track.id}`, 'cover')
        if (r.ok) coverSrc = `kmedia://file/${encodeURIComponent(r.path)}`
      }
      if (my !== gen) return
      const fam = familyFromTags([hit?.primaryGenreName || '']) || 'pop'
      const palette = await paletteFromImage(coverSrc, track.id)
      const coverImg = await new Promise((res) => {
        if (!coverSrc) return res(null)
        const im = new Image()
        im.crossOrigin = 'anonymous'
        im.onload = () => res(im)
        im.onerror = () => res(null)
        im.src = coverSrc
      })
      const lyr = await fetchLyrics(track, duration).catch(() => null)
      if (my !== gen) return
      director.clearBrief()
      director.setFamily(fam)
      liveProg.style = { family: fam }
      // the AI designs this song's show (cached per song); applied when it arrives, if the song is still playing
      import('../ai/brief.js')
        .then(({ requestLiveBrief }) =>
          requestLiveBrief({ key, title, artist, album, genre: hit?.primaryGenreName || '', duration, lyrics: (lyr?.lines || []).map((l) => (l.text || l.words?.map((w) => w.text).join('') || '').trim()) })
        )
        .then((b) => b && my === gen && director.setBrief(b))
        .catch(() => {})
      liveProg.palette = palette
      liveProg.coverSrc = coverSrc
      liveProg.coverImg = coverImg
      liveProg.timeline = lyr?.lines?.length ? buildTimeline(lyr, { duration }) : null
      this.show.coverKey = null
      this.show.setLive(liveProg)
      this.setNowPlaying({ ...track, coverSrc }, null)
    }
    this._seedLiveTrack = (sp) => {
      if (!sp?.sid) return
      setPosition(0, Date.now(), true, (sp.durationMs || 180000) / 1000)
      applyTrack({ title: sp.title, artist: sp.artist, album: sp.album || '', duration: (sp.durationMs || 180000) / 1000, cover: sp.cover || '', sid: sp.sid, uri: sp.uri || `spotify:track:${sp.sid}` })
    }
    if (spSeed) this._seedLiveTrack(spSeed)
    // Spotify Web API: poll every 700 ms while live
    const sp = await import('../sources/spotify.js')
    clearInterval(this.spPoll)
    if ((await sp.getSpotifyPkceStatus().catch(() => null))?.connected) {
      const spp = await import('../sources/spotifyPlayer.js')
      const poll = async () => {
        if (this.mode !== 'live') return clearInterval(this.spPoll)
        // playing inside Kineta: read the in-app player directly (exact, no network)
        const inApp = spp.playerPosition()
        if (inApp) {
          spotifyAt = Date.now()
          setPosition(inApp.posMs / 1000, Date.now(), !inApp.paused, inApp.durMs / 1000)
          applyTrack({ title: inApp.track.title, artist: inApp.track.artist, album: inApp.track.album, duration: inApp.durMs / 1000, cover: inApp.track.cover, sid: inApp.track.id, uri: `spotify:track:${inApp.track.id}` })
          return
        }
        const c = await sp.currentlyPlaying().catch(() => null)
        if (!c) return
        spotifyAt = Date.now()
        setPosition(c.progressMs / 1000, c.at, c.isPlaying, c.durationMs / 1000)
        applyTrack({ title: c.title, artist: c.artist, album: c.album, duration: c.durationMs / 1000, cover: c.cover, sid: c.id, uri: c.uri })
      }
      poll()
      this.spPoll = setInterval(poll, 700)
    }
    if (K?.startNowPlaying) {
      await K.startNowPlaying()
      this.npOff?.()
      this.npOff = K.onNowPlaying(async (d) => {
        if (d.none || !d.title) return
        // Spotify's own feed is exact: for the Spotify app, OS media info is only a fallback when that feed is down
        if (/spotify/i.test(d.app || '') && Date.now() - spotifyAt < 12000) return
        setPosition(d.position || 0, d.updated || Date.now(), d.status === 'Playing', d.duration || 0)
        applyTrack({ title: d.title, artist: d.artist, album: d.album, duration: d.duration || 0 })
      })
    }
  }

  stopLive() {
    clearInterval(this.learnTimer)
    this.engine.stopLive()
    this.npOff?.()
    clearInterval(this.spPoll)
    this._seedLiveTrack = null
    this._liveSetPlaying = null
    this._liveSeek = null
    this.mode = 'idle'
  }

  // ---------------------------------------------------------------- in-app updates
  onUpdateStatus(st) {
    if (!st) return
    this.updateState = st
    refreshAccountUpdate(this)
    const dot = $('#cloud-dot')
    if (dot) dot.classList.toggle('has-update', st.state === 'ready')
    const btn = $('#btn-cloud')
    if (btn) {
      btn.title = st.state === 'ready' ? `Update v${st.version} ready — click to install` : 'Cloud sync'
    }
    if (st.state === 'ready' && st.version && this._toastedUpdateVer !== st.version) {
      this._manualUpdateCheck = false
      if (this.show.isOpen) {
        this._pendingUpdateToast = st.version
      } else if (document.querySelector('.account-panel')) {
        this._toastedUpdateVer = st.version
      } else {
        this._toastedUpdateVer = st.version
        this.toast(`Kineta v${st.version} ready`, { label: 'Install & restart', fn: () => this.installAppUpdate() }, 12000)
      }
    } else if (st.state === 'up-to-date' && this._manualUpdateCheck) {
      this._manualUpdateCheck = false
      this.toast(`Kineta v${st.currentVersion || '1.0.0'} is up to date`)
    } else if (st.state === 'error' && this._manualUpdateCheck) {
      this._manualUpdateCheck = false
      this.toast(st.error || 'Update check failed')
    }
  }

  async checkAppUpdate() {
    this._manualUpdateCheck = true
    await K?.checkForUpdates?.({ manual: true })
  }

  async installAppUpdate() {
    if (this.updateState?.state !== 'ready') return
    this.toast(`Installing Kineta v${this.updateState.version} · restarting…`, null, 8000)
    const res = await K?.installUpdate?.()
    if (res && !res.ok) this.toast(res.error || 'Could not start update installer')
  }

  // ---------------------------------------------------------------- cloud sync
  onCloudStatus({ status, error, user, diag }) {
    const label = { off: 'Account', 'signed-out': 'Sign in', connecting: 'Connecting', ready: this.cloud?.session?.user?.email?.split('@')[0] || 'Synced', error: 'Sync paused' }[status] || 'Account'
    $('#cloud-label').textContent = label
    $('#cloud-dot').className = this.updateState?.state === 'ready' ? `${status} has-update` : status
    const st = document.querySelector('.cloud-panel .cp-status')
    if (st) st.textContent = status === 'ready' ? `Connected${user?.email ? ' as ' + user.email : user?.anonymous ? ' (anonymous)' : ''}` : error || label
    const d = diag || this.cloud?.diag
    if (d) {
      for (const k of ['auth', 'schema', 'sync']) {
        const pill = document.querySelector(`.cloud-panel .cp-diag span[data-d="${k}"]`)
        if (pill) pill.className = d[k] || 'idle'
      }
    }
    if (status === 'ready' && this._cloudWanted) {
      this._cloudWanted = false
      this.toast('Cloud sync connected')
      document.querySelector('.cloud-panel')?.remove()
    }
  }

  openCloud() {
    document.querySelector('.cloud-panel')?.remove()
    document.querySelector('.ai-panel')?.remove()
    const c = this.cloud
    const d = c.diag || { auth: 'idle', schema: 'idle', sync: 'idle' }
    const hasServer = Boolean(c.cfg?.url && c.cfg?.anonKey)
    const p = document.createElement('div')
    p.className = 'cloud-panel'
    p.innerHTML = `
      <div class="cp-head">${icon('cloud', 18)}<span>Cloud sync</span><button class="icon-btn sm cp-x">${icon('close', 14)}</button></div>
      <p class="cp-note">Back up taste, Spotify signals, likes, and evolved styles across devices and join the community catalog.</p>
      <div class="cp-diag">
        <span data-d="auth" class="${d.auth}"><i></i>Auth</span>
        <span data-d="schema" class="${d.schema}"><i></i>Schema</span>
        <span data-d="sync" class="${d.sync}"><i></i>Sync</span>
        ${hasServer ? `<button class="pill-btn ghost sm" id="cp-srv-toggle" style="margin-left:auto"><span>Server setup</span></button>` : ''}
      </div>
      <div class="cp-row">
        <label><span>Email</span><input id="cp-email" placeholder="you@email.com" value="${escapeHtml(c.cfg?.email || '')}"/></label>
        <label><span>Password <em>or use Magic Link</em></span><input id="cp-pass" type="password"/></label>
      </div>
      <div class="cp-server${hasServer ? ' hidden' : ''}">
        <div class="cp-steps">
          <button class="pill-btn ghost sm" id="cp-copy-sql">${icon('copy', 13)}<span>Copy schema SQL</span></button>
          <button class="pill-btn ghost sm" id="cp-open-supa">${icon('globe', 13)}<span>Open Supabase</span></button>
        </div>
        <label>Project URL<input id="cp-url" placeholder="https://xxxx.supabase.co" value="${escapeHtml(c.cfg?.url || '')}"/></label>
        <label>Anon / publishable key<input id="cp-key" placeholder="sb_publishable_... or eyJ..." value="${escapeHtml(c.cfg?.anonKey || '')}"/></label>
      </div>
      <div class="cp-status">${c.ready ? `Connected${c.session?.user?.email ? ' as ' + escapeHtml(c.session.user.email) : ''}` : escapeHtml(c.error || (hasServer ? 'Sign in with email + password or send a Magic Link' : 'Add your Supabase Project URL and key'))}</div>
      <div class="cp-actions">
        ${c.cfg ? '<button class="pill-btn ghost cp-off">Disconnect</button>' : ''}
        ${!c.ready ? '<button class="pill-btn ghost cp-magic">Magic link</button>' : ''}
        ${c.ready ? '<button class="pill-btn ghost cp-sync">Sync now</button>' : ''}
        <button class="pill-btn cp-go">${c.ready ? 'Reconnect' : 'Sign in'}</button>
      </div>`
    document.body.appendChild(p)
    p.querySelector('.cp-x').onclick = () => p.remove()
    p.querySelector('#cp-srv-toggle')?.addEventListener('click', () => {
      p.querySelector('.cp-server')?.classList.toggle('hidden')
    })
    p.querySelector('#cp-copy-sql').onclick = async () => {
      const sql = (await K?.schemaSql?.()) || ''
      if (!sql) return (p.querySelector('.cp-status').textContent = 'Could not read supabase/schema.sql')
      await navigator.clipboard.writeText(sql)
      p.querySelector('.cp-status').textContent = 'Schema SQL copied — paste into Supabase SQL Editor and Run'
    }
    p.querySelector('#cp-open-supa').onclick = () => {
      const rawUrl = p.querySelector('#cp-url').value.trim()
      const ref = rawUrl.match(/https?:\/\/([a-z0-9-]+)\.supabase\.co/i)?.[1]
      const target = ref ? `https://supabase.com/dashboard/project/${ref}/sql/new` : 'https://supabase.com/dashboard'
      K?.openExternal?.(target)
    }
    p.querySelector('.cp-magic')?.addEventListener('click', async () => {
      const url = p.querySelector('#cp-url').value.trim()
      const anonKey = p.querySelector('#cp-key').value.trim()
      const email = p.querySelector('#cp-email').value.trim()
      c.cfg = { ...(c.cfg || {}), url: url || c.cfg?.url || '', anonKey: anonKey || c.cfg?.anonKey || '', email }
      await c.persist()
      const res = await c.sendMagicLink(email)
      p.querySelector('.cp-status').textContent = res.ok ? `Magic link sent to ${email} — open it, then click Sign in` : res.error
    })
    p.querySelector('.cp-go').onclick = async () => {
      const url = p.querySelector('#cp-url').value.trim()
      const anonKey = p.querySelector('#cp-key').value.trim()
      if (!/^https?:\/\//.test(url) || anonKey.length < 16) {
        p.querySelector('.cp-server')?.classList.remove('hidden')
        return (p.querySelector('.cp-status').textContent = 'Paste your Project URL and anon / publishable key from Project Settings > API')
      }
      this._cloudWanted = true
      await c.configure({ url, anonKey, email: p.querySelector('#cp-email').value, password: p.querySelector('#cp-pass').value })
    }
    p.querySelector('.cp-off')?.addEventListener('click', async () => {
      await c.disconnect()
      p.remove()
    })
    p.querySelector('.cp-sync')?.addEventListener('click', async () => {
      c.markDirty('profile')
      for (const t of this.lib.all()) if (t.liked || t.plays) c.dirty.add(`track:${t.id}`)
      await c.push()
      await c.pull()
      p.querySelector('.cp-status').textContent = 'Synced just now'
    })
  }

  // ---------------------------------------------------------------- lyrics file
  async loadUserLyrics(file) {
    if (!file || !this.lyricsTarget) return
    const text = await file.text()
    const lyr = parseUserLyrics(text)
    await db.put('lyrics', `user-${this.lyricsTarget.id}`, lyr)
    this.toast('Lyrics saved')
    if (this.prog?.track.id === this.lyricsTarget.id) {
      this.prog.timeline = buildTimeline(lyr, { duration: this.prog.duration, analysis: this.prog.analysis })
      this.npLyrics.setTimeline(this.prog.timeline)
      this.show.setProgram(this.engine.activeIndex, this.prog)
    }
    $('#lrc-input').value = ''
  }

  // ---------------------------------------------------------------- misc
  menu(anchor, items, ev = null) {
    document.querySelector('.menu')?.remove()
    const m = document.createElement('div')
    m.className = 'menu'
    m.innerHTML = items.map(([label], i) => `<button data-i="${i}">${escapeHtml(label)}</button>`).join('')
    document.body.appendChild(m)
    const r = anchor.getBoundingClientRect()
    const x = ev ? ev.clientX : r.left
    const y = ev ? ev.clientY : r.bottom + 6
    m.style.left = `${Math.min(window.innerWidth - 220, x)}px`
    m.style.top = `${Math.min(window.innerHeight - 40 * items.length - 20, y)}px`
    m.addEventListener('click', (e) => {
      const b = e.target.closest('button')
      if (b) items[Number(b.dataset.i)][1]()
      m.remove()
    })
    setTimeout(() => document.addEventListener('click', () => m.remove(), { once: true }), 0)
  }

  toast(text, action = null, ms = 3200) {
    const root = $('#toasts')
    const el = document.createElement('div')
    el.className = 'toast'
    el.innerHTML = `<span>${escapeHtml(text)}</span>${action ? `<button>${escapeHtml(action.label)}</button>` : ''}`
    if (action) el.querySelector('button').onclick = () => {
      action.fn()
      el.remove()
    }
    root.appendChild(el)
    requestAnimationFrame(() => el.classList.add('on'))
    setTimeout(() => {
      el.classList.remove('on')
      setTimeout(() => el.remove(), 400)
    }, ms)
  }

  // light UI loop (player bar + panel lyrics); the show has its own loop
  loop() {
    const tick = () => {
      requestAnimationFrame(tick)
      const streamCur = this.mode === 'dj' && this.streamMixer.running ? this.streamMixer.current : null
      const activePlaying = streamCur ? streamCur.playing !== false : this.engine.active.playing
      if (this.show.isOpen) return this.taste.tick(this.mode !== 'live' && activePlaying)
      const d = this.engine.active
      const playing = this.mode === 'live' ? this.show.live?.playing !== false : activePlaying
      this.taste.tick(this.mode !== 'live' && activePlaying)
      if (playing !== this._playing) {
        this._playing = playing
        $('#pl-play').innerHTML = icon(playing ? 'pause' : 'play', 18)
        document.body.classList.toggle('is-playing', playing)
      }
      if (this.mode === 'track' || this.mode === 'dj') {
        const t = streamCur ? streamCur.clock?.() || 0 : d.time
        const dur = (streamCur ? streamCur.duration : d.duration) || 1
        const p = clamp(t / dur)
        this._fill ||= $('#pl-fill')
        this._knob ||= $('#pl-knob')
        this._fill.style.transform = `scaleX(${p.toFixed(5)})`
        this._knob.style.left = `${(p * 100).toFixed(3)}%`
        if (!this._lastBar || performance.now() - this._lastBar > 250) {
          this._lastBar = performance.now()
          $('#pl-cur').textContent = formatTime(t)
          $('#pl-dur').textContent = formatTime(dur)
        }
        if (this.panelOn && this.prog?.timeline) this.npLyrics.update(t)
      }
    }
    requestAnimationFrame(tick)
  }
}
