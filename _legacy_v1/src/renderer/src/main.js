import { AudioEngine, AudioState, AudioMode } from './audio/AudioEngine.js'
import { AppStore, ViewMode } from './store/AppStore.js'
import { AnalysisCache } from './store/AnalysisCache.js'
import { SharedState } from './show/SharedState.js'
import { FieldRenderer } from './show/field/FieldRenderer.js'
import { LaserRenderer } from './show/laser/LaserRenderer.js'
import { MotionGraphicsRenderer } from './show/motion/MotionGraphicsRenderer.js'
import { PostFxRenderer } from './show/postfx/PostFxRenderer.js'
import { LyricRenderer } from './lyrics/LyricRenderer.js'
import { LyricFetcher } from './lyrics/LyricFetcher.js'
import { LyricTimeline } from './lyrics/LyricTimeline.js'
import { RenderLoop } from './show/RenderLoop.js'
import { ShowDirector } from './show/ShowDirector.js'
import { OfflineAnalyzer } from './audio/OfflineAnalyzer.js'
import { StructuralSegmenter } from './audio/StructuralSegmenter.js'
import { GenreClassifier } from './audio/GenreClassifier.js'
import { DailyDJShowEngine } from './audio/DailyDJShowEngine.js'
import { OnlineDiscoveryService } from './discovery/OnlineDiscoveryService.js'
import { TasteEngine } from './discovery/TasteEngine.js'
import { CoverPaletteExtractor } from './utils/CoverPaletteExtractor.js'
import { KinetaBrain } from './intelligence/KinetaBrain.js'

const SVG_PLAY =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"/></svg>'
const SVG_PAUSE =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
const SVG_CHECK =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>'
const SVG_PLAYING_BARS =
  '<span class="eq-bars" aria-hidden="true"><span></span><span></span><span></span></span>'

const GENRE_LABELS = {
  ELECTRONIC: 'Electronic',
  HIP_HOP: 'Hip-Hop',
  POP: 'Pop',
  ROCK: 'Rock',
  ROMANTIC: 'Velvet',
  ACOUSTIC: 'Acoustic'
}

const store = new AppStore()
const cache = new AnalysisCache()
const audio = new AudioEngine()
const sharedState = new SharedState()
const showDirector = new ShowDirector(sharedState)
const offlineAnalyzer = new OfflineAnalyzer()
const segmenter = new StructuralSegmenter()
const discovery = new OnlineDiscoveryService()
const tasteEngine = new TasteEngine()
const dailyDjEngine = new DailyDJShowEngine(tasteEngine)
const kinetaBrain = new KinetaBrain()

let renderLoop = null
let fieldRenderer = null
let laserRenderer = null
let motionRenderer = null
let postFxRenderer = null
let lyricRenderer = null

let activeViewFilter = 'ALL' // 'ALL' | 'PARTY_READY' | 'LIKED' | 'LOCAL'
let activeGenreFilter = 'ALL'
let activeLayout = 'list' // 'list' | 'grid' | 'split'
let sessionMode = 'STANDARD' // 'STANDARD' | 'DJ_SHOW'
let activeDjVibe = 'AUTO_ARC'
let djMixTriggeredForTrackId = null
let activeDjPlan = null
const playedInCurrentDjSet = new Set()

let isDiscovering = false
let isProcessingQueue = false
const pendingAnalysisQueue = []

const els = {
  dashboard: document.getElementById('dashboard'),
  showView: document.getElementById('show-view'),
  showCanvas: document.getElementById('show-canvas'),
  laserCanvas: document.getElementById('laser-canvas'),
  motionCanvas: document.getElementById('motion-canvas'),
  lyricLayer: document.getElementById('lyric-layer'),
  showOverlay: document.getElementById('show-overlay'),

  btnBrandHome: document.getElementById('btn-brand-home'),
  btnLiveMode: document.getElementById('btn-live-mode'),
  btnShowMode: document.getElementById('btn-show-mode'),
  btnExitShow: document.getElementById('btn-exit-show'),
  btnDjShow: document.getElementById('btn-dj-show'),
  btnDiscoverMore: document.getElementById('btn-discover-more'),
  btnEmptyDiscover: document.getElementById('btn-empty-discover'),
  btnHeroPlay: document.getElementById('btn-hero-play'),
  btnHeroShow: document.getElementById('btn-hero-show'),

  btnLayoutList: document.getElementById('btn-layout-list'),
  btnLayoutGrid: document.getElementById('btn-layout-grid'),
  btnLayoutSplit: document.getElementById('btn-layout-split'),

  searchInput: document.getElementById('discovery-search-input'),
  btnSearch: document.getElementById('btn-discovery-search'),
  genrePills: document.getElementById('genre-pills'),

  navCountAll: document.getElementById('nav-count-all'),
  navCountReady: document.getElementById('nav-count-ready'),
  navCountLiked: document.getElementById('nav-count-liked'),
  navCountLocal: document.getElementById('nav-count-local'),
  engineReadyStat: document.getElementById('engine-ready-stat'),
  engineBrainStat: document.getElementById('engine-brain-stat'),
  engineGlobalProgress: document.getElementById('engine-global-progress'),
  engineActiveTask: document.getElementById('engine-active-task'),

  heroCover: document.getElementById('hero-cover'),
  heroArtPlaceholder: document.getElementById('hero-art-placeholder'),
  heroBackdrop: document.getElementById('hero-backdrop'),
  heroTitle: document.getElementById('hero-title'),
  heroSubtitle: document.getElementById('hero-subtitle'),

  splitCover: document.getElementById('split-cover'),
  splitCoverFallback: document.getElementById('split-cover-fallback'),
  splitTitle: document.getElementById('split-title'),
  splitArtist: document.getElementById('split-artist'),
  splitSections: document.getElementById('split-sections'),
  btnSplitPlay: document.getElementById('btn-split-play'),
  btnSplitShow: document.getElementById('btn-split-show'),
  btnUploadLrc: document.getElementById('btn-upload-lrc'),
  lrcFileInput: document.getElementById('lrc-file-input'),

  djReadyToast: document.getElementById('dj-ready-toast'),
  djToastLabel: document.getElementById('dj-toast-label'),
  btnToastLaunchDj: document.getElementById('btn-toast-launch-dj'),
  btnToastClose: document.getElementById('btn-toast-close'),

  fileInput: document.getElementById('file-input'),
  fileInputHeader: document.getElementById('file-input-header'),

  emptyState: document.getElementById('empty-state'),
  trackListContainer: document.getElementById('track-list-container'),
  trackList: document.getElementById('track-list'),

  npCover: document.getElementById('np-cover'),
  npTitle: document.getElementById('np-title'),
  npArtist: document.getElementById('np-artist'),
  btnPlayPause: document.getElementById('btn-play-pause'),
  btnPrevTrack: document.getElementById('btn-prev-track'),
  btnNextTrack: document.getElementById('btn-next-track'),

  seekBarContainer: document.getElementById('seek-bar-container'),
  seekSections: document.getElementById('seek-sections'),
  seekProgress: document.getElementById('seek-progress'),
  seekThumb: document.getElementById('seek-thumb'),
  timeCurrent: document.getElementById('time-current'),
  timeTotal: document.getElementById('time-total'),

  hudSeekBar: document.getElementById('hud-seek-bar'),
  hudSeekSections: document.getElementById('hud-seek-sections'),
  seekDjMarker: document.getElementById('seek-dj-marker'),
  hudSeekProgress: document.getElementById('hud-seek-progress'),
  hudTimeCur: document.getElementById('hud-time-cur'),
  hudTimeTotal: document.getElementById('hud-time-total'),

  showLiveIndicator: document.getElementById('show-live-indicator'),
  showTrackTitle: document.getElementById('show-track-title'),
  showSectionBadge: document.getElementById('show-section-badge'),
  showDjVibes: document.getElementById('show-dj-vibes'),
  showDjStatus: document.getElementById('show-dj-status'),
  btnShowLyricsToggle: document.getElementById('btn-show-lyrics-toggle'),
  btnShowNext: document.getElementById('btn-show-next')
}

async function init() {
  if (window.pulse?.isDesktopApp) {
    document.body.classList.add('is-desktop-app')
  }
  await cache.init()
  await kinetaBrain.init()

  fieldRenderer = new FieldRenderer(els.showCanvas)
  if (!fieldRenderer.init()) console.error('Failed to initialize WebGL2 Field renderer')

  laserRenderer = new LaserRenderer(els.laserCanvas)
  if (!laserRenderer.init()) console.error('Failed to initialize Volumetric Optics renderer')

  motionRenderer = new MotionGraphicsRenderer(els.motionCanvas)
  if (!motionRenderer.init()) console.error('Failed to initialize Motion Graphics renderer')

  postFxRenderer = new PostFxRenderer(fieldRenderer.gl)
  if (!postFxRenderer.init()) console.error('Failed to initialize PostFX renderer')

  lyricRenderer = new LyricRenderer(els.lyricLayer)

  renderLoop = new RenderLoop(sharedState, fieldRenderer)
  renderLoop.setLaserRenderer(laserRenderer, els.laserCanvas)
  renderLoop.setMotionRenderer(motionRenderer, els.motionCanvas)
  renderLoop.setLyricRenderer(lyricRenderer, els.lyricLayer)
  renderLoop.setPostFxRenderer(postFxRenderer)
  renderLoop.setShowDirector(showDirector)
  renderLoop.setAudioEngine(audio)

  renderLoop.onHudUpdate((state, syncTime) => {
    if (els.showSectionBadge) {
      els.showSectionBadge.textContent = state.sectionType || 'Groove'
    }
    if (els.showDjStatus && sessionMode === 'DJ_SHOW') {
      if (audio.isMixing) {
        els.showDjStatus.textContent = audio.mixBassSwapped
          ? 'Bass Swap'
          : `Mixing ${Math.round(audio.mixProgress * 100)}%`
      } else if (activeDjPlan) {
        els.showDjStatus.textContent = `Next: ${activeDjPlan.label}`
      } else {
        els.showDjStatus.textContent = 'DJ Show'
      }
    }
    if (audio.mode === AudioMode.LIBRARY && audio.duration > 0) {
      const pct = Math.min(100, (syncTime / audio.duration) * 100)
      if (els.hudSeekProgress) els.hudSeekProgress.style.width = `${pct}%`
      if (els.hudTimeCur) els.hudTimeCur.textContent = formatTime(syncTime)
      if (els.hudTimeTotal) els.hudTimeTotal.textContent = formatTime(audio.duration)
    }
  })

  const onResize = () => {
    fieldRenderer.resize(window.innerWidth, window.innerHeight)
    laserRenderer.resize(window.innerWidth, window.innerHeight)
    motionRenderer.resize(window.innerWidth, window.innerHeight)
    postFxRenderer.resize(window.innerWidth, window.innerHeight)
  }
  window.addEventListener('resize', onResize)
  onResize()

  showDirector.syncOffset = 0.025
  setupEventListeners()
  setupSync()
  renderLoop.start()

  triggerPopularDiscovery('ALL', 36, true)

  // Gentle background discovery when idle and crate not full
  setInterval(() => {
    if (!isDiscovering && pendingAnalysisQueue.length < 2 && store.state.tracks.length < 96) {
      triggerPopularDiscovery(activeGenreFilter, 12, false)
    }
  }, 55000)
}

function buildStatusMarkup(track) {
  if (track.status === 'Ready') {
    return `<span class="ready-badge-dot" title="Ready">${SVG_CHECK}</span>`
  }
  if (track.status === 'Error') {
    return `<span class="genre-tag">--</span>`
  }
  const pct = Math.max(6, Math.min(99, Math.round(track.progress || 0)))
  const radius = 7
  const circ = 2 * Math.PI * radius
  const offset = circ - (pct / 100) * circ
  return `
    <svg class="ring-svg" width="18" height="18" viewBox="0 0 18 18" aria-label="${pct}%">
      <circle cx="9" cy="9" r="${radius}" stroke="rgba(255,255,255,0.1)" stroke-width="2.2" fill="none"/>
      <circle cx="9" cy="9" r="${radius}" stroke="var(--spice-accent)" stroke-width="2.2" fill="none" stroke-dasharray="${circ}" stroke-dashoffset="${offset}" stroke-linecap="round"/>
    </svg>
  `
}

/**
 * Surgical O(1) DOM status patch — avoids rebuilding the track DOM on progress ticks
 */
function updateTrackStatusDOM(track) {
  if (!track) return
  const rowEl = els.trackList?.querySelector(`[data-id="${CSS.escape(track.id)}"]`)
  if (rowEl) {
    const statusCell = rowEl.querySelector('.status-slot')
    if (statusCell) statusCell.innerHTML = buildStatusMarkup(track)

    if (track.status === 'Ready') {
      const genreCell = rowEl.querySelector('.genre-slot')
      if (genreCell) genreCell.textContent = GENRE_LABELS[track.genre] || GENRE_LABELS[track.genreHint] || 'Pop'
      const durCell = rowEl.querySelector('.dur-slot')
      if (durCell) durCell.textContent = formatTime(track.analysis?.duration || track.fullDuration || 0)
    }
  }
  updateSidebarCounts(store.state.tracks)
  updateEngineProgressCard(track.status === 'Ready' ? null : track)
}

function checkDailyDJToast() {
  if (dailyDjEngine.shouldNotifyUser(store.state.tracks)) {
    dailyDjEngine.markNotified()
    els.btnDjShow?.classList.add('has-new')
    if (els.djReadyToast) {
      if (els.djToastLabel) {
        els.djToastLabel.textContent = "Today's New DJ Show"
      }
      els.djReadyToast.classList.remove('hidden')
      setTimeout(() => {
        els.djReadyToast?.classList.add('hidden')
      }, 14000)
    }
  }
}

async function processTrackItem(track) {
  try {
    const fileKey = AnalysisCache.generateFileKey(track.file || track)
    track.fileKey = fileKey

    const cached = await cache.getAnalysis(fileKey)
    const coverTheme = await CoverPaletteExtractor.extract(track)
    track.coverTheme = coverTheme

    if (!track.audioSource) {
      if (track.file) {
        track.audioSource = track.file
      } else if (track.previewUrl) {
        track.status = 'Loading'
        track.progress = 12
        updateTrackStatusDOM(track)
        track.audioSource = await discovery.downloadAudioBuffer(track.previewUrl)
      }
    }

    if (cached && cached.timeline && cached.analysis && cached.aesthetic) {
      track.analysis = cached.analysis
      track.timeline = cached.timeline
      track.aesthetic = cached.aesthetic
      track.lyrics = cached.lyrics || { source: 'none', lines: [] }
      track.genre = cached.genre || 'POP'
      track.bpm = Math.round(cached.analysis.bpm || 120)
      track.status = 'Ready'
      track.progress = 100
      updateTrackStatusDOM(track)
      checkDailyDJToast()
      if (store.state.currentTrackId === track.id) {
        updateSplitStageUI(track)
      }
      return track
    }

    track.status = 'Loading'
    track.progress = 20
    updateTrackStatusDOM(track)

    const analysisData = await offlineAnalyzer.analyze(
      track.audioSource,
      (pct) => {
        track.progress = Math.round(20 + pct * 0.56)
        updateTrackStatusDOM(track)
      },
      { genreHint: track.genreHint, cloudBpm: track.cloudBpm || 0 }
    )

    const genreResult = GenreClassifier.classify(analysisData.stats)
    const genre = genreResult.genre
    const sections = segmenter.generateSections(analysisData)

    track.progress = 82
    updateTrackStatusDOM(track)

    let lyrics = await LyricFetcher.fetchForTrack(
      {
        name: track.name,
        title: track.title,
        artist: track.artist,
        album: track.album,
        fullDuration: track.fullDuration,
        duration: analysisData.duration
      },
      analysisData,
      track.file || null
    )

    if ((!lyrics || lyrics.lines.length === 0) && track.presetLrc) {
      const parsed = LyricTimeline.parseLrc(track.presetLrc, analysisData.duration)
      lyrics = {
        source: 'showcase-synced',
        syncQuality: 'EXACT',
        lines: LyricTimeline.buildWordTimings(parsed, analysisData)
      }
    }

    const { aesthetic, timeline } = kinetaBrain.synthesizeShowBlueprint(
      track,
      analysisData,
      genreResult,
      coverTheme,
      lyrics,
      sections
    )

    const compactAnalysis = {
      bpm: analysisData.bpm,
      beatGrid: analysisData.beatGrid,
      beatConfidence: analysisData.beatConfidence,
      duration: analysisData.duration,
      onsets: analysisData.onsets,
      playbackEnvelopes: analysisData.playbackEnvelopes,
      waveformSilhouette: analysisData.waveformSilhouette || [],
      stats: analysisData.stats,
      sections
    }

    await cache.saveAnalysis(fileKey, {
      analysis: compactAnalysis,
      timeline,
      aesthetic,
      lyrics,
      genre
    })

    track.analysis = compactAnalysis
    track.timeline = timeline
    track.aesthetic = aesthetic
    track.lyrics = lyrics
    track.genre = genre
    track.bpm = Math.round(analysisData.bpm || 120)
    track.status = 'Ready'
    track.progress = 100

    updateTrackStatusDOM(track)
    checkDailyDJToast()
    if (store.state.currentTrackId === track.id) {
      updateSplitStageUI(track)
    }
    return track
  } catch (err) {
    console.error('[Kineta] Failed processing track:', track.title, err)
    track.status = 'Error'
    track.progress = 0
    updateTrackStatusDOM(track)
    return null
  }
}

function enqueueTrackProcessing(track, autoPlayWhenReady = false, highPriority = false) {
  const existingIdx = pendingAnalysisQueue.findIndex((item) => item.track.id === track.id)
  if (existingIdx !== -1) {
    const [existing] = pendingAnalysisQueue.splice(existingIdx, 1)
    existing.autoPlayWhenReady = existing.autoPlayWhenReady || autoPlayWhenReady
    if (highPriority) pendingAnalysisQueue.unshift(existing)
    else pendingAnalysisQueue.push(existing)
  } else {
    const entry = { track, autoPlayWhenReady }
    if (highPriority) pendingAnalysisQueue.unshift(entry)
    else pendingAnalysisQueue.push(entry)
  }

  if (!isProcessingQueue) {
    drainProcessingQueue()
  }
}

async function drainProcessingQueue() {
  if (isProcessingQueue) return
  isProcessingQueue = true

  let pausedForShow = false
  while (pendingAnalysisQueue.length > 0) {
    const nextEntry = pendingAnalysisQueue[0]
    if (
      store.state.viewMode === ViewMode.SHOW &&
      !nextEntry.autoPlayWhenReady &&
      store.state.tracks.filter((t) => t.status === 'Ready').length >= 3
    ) {
      pausedForShow = true
      break
    }

    const { track, autoPlayWhenReady } = pendingAnalysisQueue.shift()
    if (track.status === 'Ready') {
      if (autoPlayWhenReady && store.state.currentTrackId === track.id) {
        await playPreparedTrack(track)
      }
      continue
    }
    const processed = await processTrackItem(track)
    if (processed && autoPlayWhenReady && store.state.currentTrackId === processed.id) {
      await playPreparedTrack(processed)
    }
  }

  isProcessingQueue = false
  updateEngineProgressCard(null)
  if (pausedForShow && pendingAnalysisQueue.length > 0) {
    setTimeout(drainProcessingQueue, 1500)
  }
}

async function applyDynamicUiTheme(track) {
  if (!track) return
  if (!track.coverTheme) {
    track.coverTheme = await CoverPaletteExtractor.extract(track)
  }
  CoverPaletteExtractor.applyToDocument(track.coverTheme)
  if (els.heroBackdrop) {
    els.heroBackdrop.style.setProperty(
      '--hero-cover-bg',
      track.coverUrl ? `url("${track.coverUrl}")` : 'none'
    )
  }
}

function updateDjSeekMarker(track, plan) {
  if (!els.seekDjMarker) return
  if (sessionMode !== 'DJ_SHOW' || !plan || !track) {
    els.seekDjMarker.classList.add('hidden')
    return
  }
  const dur = track.analysis?.duration || sharedState.duration || 90
  const pct = Math.max(4, Math.min(98, (plan.mixOutTime / dur) * 100))
  els.seekDjMarker.style.left = `${pct}%`
  els.seekDjMarker.title = `${plan.label} at ${formatTime(plan.mixOutTime)}`
  els.seekDjMarker.classList.remove('hidden')
}

function applyTrackVisuals(track) {
  showDirector.setTimeline(track.timeline, track.aesthetic)
  renderLoop.setTrackAnalysis(track.analysis)
  lyricRenderer.setTimeline(track.lyrics?.lines || [])

  sharedState.genre = track.genre || 'POP'
  sharedState.bpm = track.bpm || 120
  sharedState.duration = track.analysis?.duration || track.fullDuration || 90
  if (track.aesthetic) {
    sharedState.aestheticId = track.aesthetic.id
    sharedState.aestheticLabel = track.aesthetic.label
    sharedState.motionStyle = track.aesthetic.motionStyle
    sharedState.lyricTheme = track.aesthetic.lyricTheme
    sharedState.letterboxTarget = track.aesthetic.letterboxRatio
    sharedState.halftoneTarget = track.aesthetic.halftone
    sharedState.impactFramesEnabled = !!track.aesthetic.impactFrames
    sharedState.atmosphereMode = track.aesthetic.atmosphereMode ?? 1
  }

  applyDynamicUiTheme(track)
  renderSeekSections(
    track.analysis?.sections || [],
    sharedState.duration,
    track.analysis?.waveformSilhouette || null
  )
  if (els.timeCurrent) els.timeCurrent.textContent = '0:00'
  if (els.timeTotal) els.timeTotal.textContent = formatTime(sharedState.duration)
  updateNowPlayingUI(track)
  updateSplitStageUI(track)
}

async function playPreparedTrack(track, cueInOffset = 0) {
  if (!track) return
  djMixTriggeredForTrackId = null
  store.setCurrentTrack(track.id)
  if (els.timeCurrent) els.timeCurrent.textContent = formatTime(cueInOffset)
  if (els.timeTotal) els.timeTotal.textContent = formatTime(track.analysis?.duration || track.fullDuration || 0)
  applyDynamicUiTheme(track)
  updateNowPlayingUI(track)
  updateSplitStageUI(track)

  if (track.status !== 'Ready') {
    enqueueTrackProcessing(track, true, true)
    return
  }
  if (!track.audioSource || !track.timeline) return

  tasteEngine.recordPlay(track)
  applyTrackVisuals(track)

  await audio.loadTrack(track.audioSource)
  if (cueInOffset > 0.25 && cueInOffset < audio.duration - 15) {
    audio.seek(cueInOffset)
  }
  audio.play()

  if (sessionMode === 'DJ_SHOW') {
    playedInCurrentDjSet.add(track.id)
    dailyDjEngine.recordPlayedInSet(track)
    const { nextTrack, plan } = dailyDjEngine.pickNextDynamicTrack(
      store.state.tracks,
      track,
      playedInCurrentDjSet,
      activeDjVibe
    )
    activeDjPlan = nextTrack && plan ? { ...plan, nextTrack } : null
    updateDjSeekMarker(track, activeDjPlan)
  } else {
    activeDjPlan = null
    updateDjSeekMarker(track, null)
  }
}

async function startFullscreenDJShow(vibeMode = activeDjVibe) {
  const ready = store.state.tracks.filter((t) => t.status === 'Ready')
  if (ready.length === 0) {
    const first = store.state.tracks[0]
    if (first) enqueueTrackProcessing(first, false, true)
    return
  }

  els.djReadyToast?.classList.add('hidden')
  els.btnDjShow?.classList.remove('has-new')

  activeDjVibe = vibeMode
  sessionMode = 'DJ_SHOW'
  playedInCurrentDjSet.clear()
  els.showDjVibes?.classList.remove('hidden')
  document.querySelectorAll('.dj-vibe-pill').forEach((b) => {
    b.classList.toggle('active', b.dataset.vibe === activeDjVibe)
  })

  const setQueue = dailyDjEngine.buildFreshDJSet(store.state.tracks, activeDjVibe)
  const firstTrack = setQueue[0] || ready[0]

  // Skip dead silence intro automatically when launching DJ Show
  const firstActiveSec = firstTrack.analysis?.sections?.find(
    (s) => s.sectionType === 'Groove' || s.sectionType === 'Verse'
  )
  const openerCue = firstActiveSec && firstActiveSec.startTime <= 18 ? firstActiveSec.startTime : 0

  await playPreparedTrack(firstTrack, openerCue)
  await enterShowMode()
}

async function triggerDJTransition(nextTrack, plan) {
  const current = store.getTrack(store.state.currentTrackId)
  if (!nextTrack || !nextTrack.audioSource || nextTrack.id === current?.id) return

  djMixTriggeredForTrackId = current?.id || null
  tasteEngine.recordPlay(nextTrack)
  dailyDjEngine.recordPlayedInSet(nextTrack)
  playedInCurrentDjSet.add(nextTrack.id)

  const res = await audio.mixIntoNextTrack(nextTrack.audioSource, {
    fromBpm: current?.bpm || 120,
    toBpm: nextTrack.bpm || 120,
    cueIn: plan?.cueIn || 0,
    duration: plan?.mixDuration || 6.5,
    outBeatGrid: current?.analysis?.beatGrid || null,
    inBeatGrid: nextTrack.analysis?.beatGrid || null,
    mode: plan?.mode || 'PHRASE_BLEND'
  })

  if (res) {
    const targetPal = nextTrack?.aesthetic?.primaryPalette
    if (targetPal) {
      sharedState.djOutPalette = sharedState.palette.map((c) => [...c])
      sharedState.djTargetPalette = [targetPal.c1, targetPal.c2, targetPal.c3, targetPal.c4]
    }
    const waitMs = res.midWaitMs !== undefined ? res.midWaitMs : res.duration * 500
    setTimeout(() => {
      sharedState.djOutPalette = null
      sharedState.djTargetPalette = null
      if (sessionMode !== 'DJ_SHOW') return
      store.setCurrentTrack(nextTrack.id)
      applyTrackVisuals(nextTrack)
      if (plan?.mode === 'DROP_SWAP' && !nextTrack.aesthetic?.gentle) {
        sharedState.postFx.zoomPunch = Math.max(sharedState.postFx.zoomPunch, 0.08)
        sharedState.postFx.lightLeak = Math.max(sharedState.postFx.lightLeak, 0.55)
      }
      djMixTriggeredForTrackId = null

      const upcoming = dailyDjEngine.pickNextDynamicTrack(
        store.state.tracks,
        nextTrack,
        playedInCurrentDjSet,
        activeDjVibe
      )
      activeDjPlan = upcoming.nextTrack && upcoming.plan ? { ...upcoming.plan, nextTrack: upcoming.nextTrack } : null
      updateDjSeekMarker(nextTrack, activeDjPlan)
    }, waitMs)
  }

  if (store.state.tracks.filter((t) => t.status === 'Ready').length < 12 && !isDiscovering) {
    triggerPopularDiscovery(activeGenreFilter, 12, false)
  }
}

async function triggerPopularDiscovery(genre = 'ALL', count = 36, autoSelectFirst = false) {
  if (isDiscovering) return
  isDiscovering = true

  try {
    let items = await discovery.discoverBatch(genre, count, tasteEngine.getGenreWeights())
    if (items.length === 0 && store.state.tracks.length === 0) {
      items = discovery.generateOfflineShowcasePack()
    }
    if (items.length === 0) return

    const createdTracks = items.map((item) => {
      const track = {
        id: item.id || crypto.randomUUID(),
        name: `${item.artist} - ${item.title}`,
        title: item.title,
        artist: item.artist,
        album: item.album || '',
        fullDuration: item.fullDuration || 180,
        previewUrl: item.previewUrl || null,
        coverUrl: item.coverUrl || '',
        genreHint: item.genreHint || 'POP',
        cloudMood: item.cloudMood || '',
        cloudBpm: item.cloudBpm || 0,
        cloudTags: item.cloudTags || '',
        source: item.source || 'Full Track',
        audioSource: item.audioSource || null,
        presetLrc: item.presetLrc || null,
        status: 'Queued',
        progress: 0
      }
      store.addTrack(track)
      return track
    })

    const shouldAutoSelect = autoSelectFirst && !store.state.currentTrackId && createdTracks.length > 0
    if (shouldAutoSelect) {
      store.setCurrentTrack(createdTracks[0].id)
      applyDynamicUiTheme(createdTracks[0])
      updateNowPlayingUI(createdTracks[0])
      updateSplitStageUI(createdTracks[0])
    }

    createdTracks.forEach((t, idx) => {
      enqueueTrackProcessing(t, shouldAutoSelect && idx === 0 && audio.state === AudioState.IDLE, false)
    })
  } catch (err) {
    console.error('[Discovery] Failed:', err)
  } finally {
    isDiscovering = false
  }
}

function updateEngineProgressCard(activeTrack) {
  const all = store.state.tracks
  const ready = all.filter((t) => t.status === 'Ready').length
  if (els.engineReadyStat) els.engineReadyStat.textContent = `${ready} / ${all.length}`
  if (els.engineBrainStat) {
    els.engineBrainStat.textContent = `Adaptive · ${kinetaBrain.trainedCount}`
  }
  if (els.engineGlobalProgress) {
    const overallPct = all.length > 0 ? Math.round((ready / all.length) * 100) : 0
    els.engineGlobalProgress.style.width = `${overallPct}%`
  }
  if (els.engineActiveTask) {
    els.engineActiveTask.textContent = activeTrack ? activeTrack.title : 'Ready'
  }
}

function setLayout(layoutName) {
  activeLayout = ['list', 'grid', 'split'].includes(layoutName) ? layoutName : 'list'
  els.dashboard.classList.remove('layout-list', 'layout-grid', 'layout-split')
  els.dashboard.classList.add(`layout-${activeLayout}`)
  document.querySelectorAll('.layout-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.layout === activeLayout)
  })
  renderTrackList()
}

function setupEventListeners() {
  els.btnBrandHome?.addEventListener('click', () => {
    activeViewFilter = 'ALL'
    activeGenreFilter = 'ALL'
    document.querySelectorAll('.sp-nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === 'ALL'))
    document.querySelectorAll('.genre-pill').forEach((p) => p.classList.toggle('active', p.dataset.genre === 'ALL'))
    updateHeroHeader()
    renderTrackList()
  })

  els.btnLayoutList?.addEventListener('click', () => setLayout('list'))
  els.btnLayoutGrid?.addEventListener('click', () => setLayout('grid'))
  els.btnLayoutSplit?.addEventListener('click', () => setLayout('split'))

  els.btnDjShow?.addEventListener('click', () => startFullscreenDJShow(activeDjVibe))
  els.btnToastLaunchDj?.addEventListener('click', () => startFullscreenDJShow(activeDjVibe))
  els.btnToastClose?.addEventListener('click', () => els.djReadyToast?.classList.add('hidden'))

  els.showDjVibes?.addEventListener('click', (e) => {
    const pill = e.target.closest('.dj-vibe-pill')
    if (!pill) return
    activeDjVibe = pill.dataset.vibe || 'AUTO_ARC'
    document.querySelectorAll('.dj-vibe-pill').forEach((b) => b.classList.toggle('active', b === pill))
    const current = store.getTrack(store.state.currentTrackId)
    if (current && sessionMode === 'DJ_SHOW') {
      const next = dailyDjEngine.pickNextDynamicTrack(
        store.state.tracks,
        current,
        playedInCurrentDjSet,
        activeDjVibe
      )
      activeDjPlan = next.nextTrack && next.plan ? { ...next.plan, nextTrack: next.nextTrack } : null
      updateDjSeekMarker(current, activeDjPlan)
    }
  })

  const latencySlider = document.getElementById('latency-slider')
  const latencyValue = document.getElementById('latency-value')
  if (latencySlider) {
    latencySlider.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10)
      latencyValue.textContent = `${val}ms`
      showDirector.syncOffset = val / 1000.0
    })
  }

  const handleFiles = async (event) => {
    const files = Array.from(event.target.files || [])
    if (files.length === 0) return

    let firstTrack = null
    for (const file of files) {
      const cleanName = file.name.replace(/\.[^/.]+$/, '')
      const parts = cleanName.split(/\s+-\s+/)
      const track = {
        id: crypto.randomUUID(),
        name: file.name,
        title: parts.length >= 2 ? parts.slice(1).join(' - ') : cleanName,
        artist: parts.length >= 2 ? parts[0] : 'Local',
        file,
        audioSource: file,
        source: 'Local File',
        status: 'Queued',
        progress: 0
      }
      store.addTrack(track)
      if (!firstTrack) firstTrack = track
      sessionMode = 'STANDARD'
      enqueueTrackProcessing(track, track === firstTrack, true)
    }

    if (firstTrack) {
      store.setCurrentTrack(firstTrack.id)
      applyDynamicUiTheme(firstTrack)
      updateNowPlayingUI(firstTrack)
      updateSplitStageUI(firstTrack)
    }
    event.target.value = ''
  }

  els.fileInput?.addEventListener('change', handleFiles)
  els.fileInputHeader?.addEventListener('change', handleFiles)

  els.lrcFileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const current = store.getTrack(store.state.currentTrackId)
    if (!current || !current.analysis) return

    const lyrics = await LyricFetcher.parseManualLrcFile(file, current.analysis)
    current.lyrics = lyrics
    lyricRenderer.setTimeline(lyrics.lines)
    if (current.fileKey) {
      await cache.saveAnalysis(current.fileKey, {
        analysis: current.analysis,
        timeline: current.timeline,
        aesthetic: current.aesthetic,
        lyrics,
        genre: current.genre
      })
    }
    updateSplitStageUI(current)
    e.target.value = ''
  })

  document.querySelectorAll('.sp-nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sp-nav-item').forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      activeViewFilter = btn.dataset.view || 'ALL'
      updateHeroHeader()
      renderTrackList()
    })
  })

  els.genrePills?.addEventListener('click', (e) => {
    const pill = e.target.closest('.genre-pill')
    if (!pill) return
    document.querySelectorAll('.genre-pill').forEach((p) => p.classList.remove('active'))
    pill.classList.add('active')
    activeGenreFilter = pill.dataset.genre || 'ALL'
    if (activeGenreFilter !== 'ALL') tasteEngine.boostGenre(activeGenreFilter)
    updateHeroHeader()
    renderTrackList()

    const matching = getFilteredTracks()
    if (matching.length < 4 && activeGenreFilter !== 'ALL') {
      triggerPopularDiscovery(activeGenreFilter, 12, false)
    }
  })

  els.btnDiscoverMore?.addEventListener('click', () => triggerPopularDiscovery(activeGenreFilter, 18, false))
  els.btnEmptyDiscover?.addEventListener('click', () => triggerPopularDiscovery(activeGenreFilter, 36, true))

  const playHeroOrFirst = async () => {
    sessionMode = 'STANDARD'
    const current = store.getTrack(store.state.currentTrackId)
    if (current) {
      await playPreparedTrack(current)
      return
    }
    const readyList = getFilteredTracks().filter((t) => t.status === 'Ready')
    if (readyList.length > 0) await playPreparedTrack(readyList[0])
    else if (getFilteredTracks().length > 0) enqueueTrackProcessing(getFilteredTracks()[0], true, true)
  }

  const openIndividualShow = async () => {
    sessionMode = 'STANDARD'
    els.showDjVibes?.classList.add('hidden')
    const current = store.getTrack(store.state.currentTrackId)
    if (audio.state !== AudioState.PLAYING) {
      if (current) await playPreparedTrack(current)
      else {
        const readyList = getFilteredTracks().filter((t) => t.status === 'Ready')
        if (readyList.length > 0) await playPreparedTrack(readyList[0])
      }
    }
    const active = store.getTrack(store.state.currentTrackId)
    if (active) kinetaBrain.recordFeedback(active, 'SHOW_OPEN')
    enterShowMode()
  }

  els.btnHeroPlay?.addEventListener('click', playHeroOrFirst)
  els.btnSplitPlay?.addEventListener('click', playHeroOrFirst)
  els.btnHeroShow?.addEventListener('click', openIndividualShow)
  els.btnSplitShow?.addEventListener('click', openIndividualShow)
  els.btnShowMode?.addEventListener('click', openIndividualShow)

  const runOnlineSearch = async () => {
    const q = els.searchInput?.value?.trim()
    if (!q) return
    const items = await discovery.searchOnline(q, 12)
    if (items.length === 0) return

    let firstAdded = null
    items.forEach((item) => {
      const existing = store.state.tracks.find((t) => t.id === item.id)
      if (!existing) {
        const track = {
          id: item.id,
          name: `${item.artist} - ${item.title}`,
          title: item.title,
          artist: item.artist,
          album: item.album || '',
          fullDuration: item.fullDuration || 180,
          previewUrl: item.previewUrl,
          coverUrl: item.coverUrl,
          genreHint: item.genreHint || 'POP',
          cloudMood: item.cloudMood || '',
          cloudBpm: item.cloudBpm || 0,
          cloudTags: item.cloudTags || '',
          source: item.source,
          status: 'Queued',
          progress: 0
        }
        store.addTrack(track)
        if (!firstAdded) firstAdded = track
        enqueueTrackProcessing(track, track === firstAdded, track === firstAdded)
      }
    })
    if (firstAdded) {
      sessionMode = 'STANDARD'
      store.setCurrentTrack(firstAdded.id)
      applyDynamicUiTheme(firstAdded)
      updateNowPlayingUI(firstAdded)
      updateSplitStageUI(firstAdded)
    }
  }

  els.btnSearch?.addEventListener('click', runOnlineSearch)
  els.searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runOnlineSearch()
  })

  els.btnLiveMode.addEventListener('click', async () => {
    if (audio.mode === AudioMode.LIVE) {
      audio.stop()
      els.btnLiveMode.classList.remove('active')
      store.setCurrentTrack(null)
      showDirector.setLiveMode(false)
    } else {
      try {
        sessionMode = 'STANDARD'
        await audio.startLiveCapture()
        els.btnLiveMode.classList.add('active')
        store.setCurrentTrack('live')
        els.npTitle.textContent = 'Live Audio'
        els.npArtist.textContent = 'System Loopback'
        lyricRenderer.clear()
        showDirector.setLiveMode(true)
      } catch (err) {
        console.error('Failed to start Live Mode:', err)
      }
    }
  })

  els.btnPlayPause.addEventListener('click', () => {
    if (audio.state === AudioState.PLAYING) {
      audio.pause()
    } else if (audio.state === AudioState.IDLE && store.state.currentTrackId) {
      const t = store.getTrack(store.state.currentTrackId)
      if (t) playPreparedTrack(t)
    } else {
      audio.play()
    }
  })

  els.btnNextTrack?.addEventListener('click', () => advanceTrack(1, true))
  els.btnPrevTrack?.addEventListener('click', () => advanceTrack(-1, true))
  els.btnShowNext?.addEventListener('click', () => advanceTrack(1, true))

  const handleSeekClick = (barEl, e) => {
    if (audio.mode === AudioMode.LIVE || !audio.duration) return
    const rect = barEl.getBoundingClientRect()
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    audio.seek(pct * audio.duration)
  }

  els.seekBarContainer?.addEventListener('click', (e) => handleSeekClick(els.seekBarContainer, e))
  els.hudSeekBar?.addEventListener('click', (e) => handleSeekClick(els.hudSeekBar, e))

  els.btnExitShow.addEventListener('click', exitShowMode)
  els.showCanvas.addEventListener('dblclick', exitShowMode)

  els.btnShowLyricsToggle?.addEventListener('click', () => {
    const order = ['AUTO', 'ON', 'OFF']
    const labels = { AUTO: 'Lyrics: Auto', ON: 'Lyrics: On', OFF: 'Lyrics: Off' }
    const next = order[(order.indexOf(lyricRenderer.userOverride) + 1) % order.length]
    lyricRenderer.setUserOverride(next)
    els.btnShowLyricsToggle.textContent = labels[next]
  })

  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return
    if (e.key === 'Escape' && store.state.viewMode === ViewMode.SHOW) exitShowMode()
    else if (e.key === ' ' && store.state.currentTrackId && store.state.currentTrackId !== 'live') {
      e.preventDefault()
      els.btnPlayPause.click()
    } else if (e.key.toLowerCase() === 'n') advanceTrack(1, true)
    else if (e.key.toLowerCase() === 'l') els.btnShowLyricsToggle?.click()
  })

  let overlayTimeout
  els.showView.addEventListener('mousemove', () => {
    els.showOverlay.classList.remove('idle')
    clearTimeout(overlayTimeout)
    overlayTimeout = setTimeout(() => {
      els.showOverlay.classList.add('idle')
    }, 2200)
  })
}

async function advanceTrack(direction = 1, manual = false) {
  if (sessionMode === 'DJ_SHOW' && direction > 0 && audio.state === AudioState.PLAYING && !audio.isMixing) {
    const current = store.getTrack(store.state.currentTrackId)
    const picked =
      activeDjPlan?.nextTrack
        ? { nextTrack: activeDjPlan.nextTrack, plan: activeDjPlan }
        : dailyDjEngine.pickNextDynamicTrack(store.state.tracks, current, playedInCurrentDjSet, activeDjVibe)
    if (picked.nextTrack) {
      await triggerDJTransition(picked.nextTrack, picked.plan)
      return
    }
  }

  const list = getFilteredTracks().filter((t) => t.status === 'Ready')
  if (list.length === 0) return

  const currentIdx = list.findIndex((t) => t.id === store.state.currentTrackId)
  const nextIdx = currentIdx === -1 ? 0 : (currentIdx + direction + list.length) % list.length

  if (manual && audio.state === AudioState.PLAYING) {
    await audio.fadeOutAndStop(0.4)
  }

  await playPreparedTrack(list[nextIdx])
}

function setupSync() {
  const syncUiVisibility = () => {
    const hasTracks = store.state.tracks.length > 0
    els.emptyState.style.display = hasTracks ? 'none' : 'flex'
    els.trackListContainer.style.display = hasTracks ? 'block' : 'none'
  }

  store.on('tracks', (tracks) => {
    syncUiVisibility()
    updateSidebarCounts(tracks)
    updateHeroHeader()
    renderTrackList()
  })

  store.on('currentTrackId', (id) => {
    if (id && id !== 'live') {
      const track = store.getTrack(id)
      if (track) {
        applyDynamicUiTheme(track)
        updateNowPlayingUI(track)
        updateSplitStageUI(track)
        updateHeroHeader()
      }
    }
    renderTrackList()
  })

  audio.onStateChange((newState, _oldState, reason) => {
    els.btnPlayPause.innerHTML = newState === AudioState.PLAYING ? SVG_PAUSE : SVG_PLAY
    els.btnLiveMode.classList.toggle('active', audio.mode === AudioMode.LIVE)

    // Standard Mode plays natural queue if user finishes full track; DJ_SHOW seamlessly mixes via timer/drop cue
    if (reason === 'ENDED' && audio.mode === AudioMode.LIBRARY) {
      advanceTrack(1, false)
    }
  })

  const pumpAnalysisData = () => {
    requestAnimationFrame(pumpAnalysisData)

    if (audio.state === AudioState.PLAYING) {
      const frame = audio.getAnalysisFrame()
      sharedState.updateFromAnalysis(frame)

      if (audio.mode === AudioMode.LIBRARY && audio.duration > 0) {
        const ct = audio.truePlaybackTime
        const pct = Math.min(100, (ct / audio.duration) * 100)
        if (els.seekProgress) els.seekProgress.style.width = `${pct}%`
        if (els.seekThumb) els.seekThumb.style.left = `${pct}%`
        if (els.timeCurrent) els.timeCurrent.textContent = formatTime(ct)
        if (els.timeTotal) els.timeTotal.textContent = formatTime(audio.duration)

        // Strict Mode Separation: ONLY mix on scheduled drop/phrase cues during dedicated DJ_SHOW!
        const remaining = audio.duration - ct
        const curTrackId = store.state.currentTrackId
        if (
          sessionMode === 'DJ_SHOW' &&
          activeDjPlan?.nextTrack &&
          !audio.isMixing &&
          curTrackId &&
          djMixTriggeredForTrackId !== curTrackId &&
          ct >= activeDjPlan.mixOutTime &&
          remaining > 2.0
        ) {
          triggerDJTransition(activeDjPlan.nextTrack, activeDjPlan)
        }
      }
    } else {
      sharedState.rms *= 0.9
      sharedState.bass *= 0.9
      sharedState.intensity *= 0.9
    }
  }
  pumpAnalysisData()
}

function getFilteredTracks() {
  return store.state.tracks.filter((t) => {
    if (activeViewFilter === 'PARTY_READY' && t.status !== 'Ready') return false
    if (activeViewFilter === 'LIKED' && !tasteEngine.isLiked(t)) return false
    if (activeViewFilter === 'LOCAL' && t.source !== 'Local File') return false
    if (activeGenreFilter !== 'ALL') {
      return t.genre === activeGenreFilter || t.genreHint === activeGenreFilter
    }
    return true
  })
}

function updateSidebarCounts(tracks) {
  const ready = tracks.filter((t) => t.status === 'Ready').length
  const liked = tracks.filter((t) => tasteEngine.isLiked(t)).length
  const local = tracks.filter((t) => t.source === 'Local File').length
  if (els.navCountAll) els.navCountAll.textContent = String(tracks.length)
  if (els.navCountReady) els.navCountReady.textContent = String(ready)
  if (els.navCountLiked) els.navCountLiked.textContent = String(liked)
  if (els.navCountLocal) els.navCountLocal.textContent = String(local)
  updateEngineProgressCard(null)
}

function updateHeroHeader() {
  const filtered = getFilteredTracks()
  const current = store.getTrack(store.state.currentTrackId) || filtered.find((t) => t.coverUrl) || filtered[0]

  if (els.heroTitle) {
    if (activeViewFilter === 'PARTY_READY') els.heroTitle.textContent = 'Ready'
    else if (activeViewFilter === 'LIKED') els.heroTitle.textContent = 'Liked'
    else if (activeViewFilter === 'LOCAL') els.heroTitle.textContent = 'Local'
    else if (activeGenreFilter !== 'ALL') els.heroTitle.textContent = GENRE_LABELS[activeGenreFilter] || 'Library'
    else els.heroTitle.textContent = 'Library'
  }
  if (els.heroSubtitle) {
    els.heroSubtitle.textContent = `${filtered.length} tracks`
  }

  if (current?.coverUrl && els.heroCover) {
    els.heroCover.src = current.coverUrl
    els.heroCover.classList.remove('hidden')
    els.heroArtPlaceholder?.classList.add('hidden')
  } else {
    els.heroCover?.classList.add('hidden')
    els.heroArtPlaceholder?.classList.remove('hidden')
  }
}

function updateSplitStageUI(track) {
  if (!track) return
  if (els.splitTitle) els.splitTitle.textContent = track.title || track.name
  if (els.splitArtist) els.splitArtist.textContent = track.artist || ''

  if (track.coverUrl && els.splitCover) {
    els.splitCover.src = track.coverUrl
    els.splitCover.classList.remove('hidden')
    els.splitCoverFallback?.classList.add('hidden')
  } else {
    els.splitCover?.classList.add('hidden')
    els.splitCoverFallback?.classList.remove('hidden')
  }

  if (els.splitSections) {
    const secs = track.analysis?.sections || []
    els.splitSections.innerHTML = ''
    secs.slice(0, 10).forEach((sec) => {
      const chip = document.createElement('span')
      chip.className = 'split-chip'
      chip.textContent = `${sec.sectionType} ${formatTime(sec.startTime)}`
      chip.addEventListener('click', () => {
        if (store.state.currentTrackId === track.id && audio.duration > 0) {
          audio.seek(sec.startTime)
        }
      })
      els.splitSections.appendChild(chip)
    })
  }

  const hasLyrics = track.lyrics && track.lyrics.lines && track.lyrics.lines.length > 0
  if (els.btnUploadLrc) {
    els.btnUploadLrc.classList.toggle('hidden', hasLyrics || !track.analysis)
  }
}

function renderTrackList() {
  const filtered = getFilteredTracks()
  els.trackList.innerHTML = ''

  filtered.forEach((track, idx) => {
    const isActive = track.id === store.state.currentTrackId
    const genreLabel = GENRE_LABELS[track.genre] || GENRE_LABELS[track.genreHint] || 'Pop'
    const durSec = track.analysis?.duration || track.fullDuration || 0
    const durText = durSec > 0 ? formatTime(durSec) : '--:--'
    const liked = tasteEngine.isLiked(track)

    if (activeLayout === 'grid') {
      const card = document.createElement('div')
      card.className = `track-card${isActive ? ' active' : ''}`
      card.dataset.id = track.id

      const artHtml = track.coverUrl
        ? `<img class="card-cover" src="${track.coverUrl}" alt="" loading="lazy" />`
        : `<div class="card-cover-fallback"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/></svg></div>`

      card.innerHTML = `
        <div class="card-art-wrap">
          ${artHtml}
          <div class="card-status-corner status-slot">${buildStatusMarkup(track)}</div>
          <button class="card-hover-play" aria-label="Play">${isActive && audio.state === AudioState.PLAYING ? SVG_PAUSE : SVG_PLAY}</button>
        </div>
        <div class="card-title">${escapeHtml(track.title || track.name)}</div>
        <div class="card-sub">
          <span class="card-sub-artist">${escapeHtml(track.artist || '')}</span>
          <span class="dur-slot">${durText}</span>
        </div>
      `
      card.addEventListener('click', () => {
        sessionMode = 'STANDARD'
        playPreparedTrack(track)
      })
      els.trackList.appendChild(card)
      return
    }

    const el = document.createElement('div')
    el.className = `track-item${isActive ? ' active' : ''}`
    el.dataset.id = track.id

    const coverHtml = track.coverUrl
      ? `<img class="track-cover" src="${track.coverUrl}" alt="" loading="lazy" />`
      : `<div class="track-cover track-cover-placeholder"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/></svg></div>`

    el.innerHTML = `
      <div class="col-num">${isActive ? SVG_PLAYING_BARS : idx + 1}</div>
      <div class="track-title-cell">
        ${coverHtml}
        <div class="track-item-info">
          <div class="track-item-title">${escapeHtml(track.title || track.name)}</div>
          <div class="track-item-meta">${escapeHtml(track.artist || '')}</div>
        </div>
      </div>
      <div class="col-genre"><span class="genre-tag genre-slot">${escapeHtml(genreLabel)}</span></div>
      <div class="col-duration dur-slot">${durText}</div>
      <div class="col-like">
        <button class="btn-like ${liked ? 'liked' : ''}" data-like-id="${track.id}" aria-label="Like">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="${liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
            <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>
          </svg>
        </button>
      </div>
      <div class="col-status status-slot">${buildStatusMarkup(track)}</div>
    `

    const likeBtn = el.querySelector('.btn-like')
    likeBtn?.addEventListener('click', (ev) => {
      ev.stopPropagation()
      const likedNow = tasteEngine.toggleLike(track)
      if (likedNow) kinetaBrain.recordFeedback(track, 'LIKE')
      updateSidebarCounts(store.state.tracks)
      renderTrackList()
    })

    el.addEventListener('click', () => {
      sessionMode = 'STANDARD'
      playPreparedTrack(track)
    })

    els.trackList.appendChild(el)
  })
}

function updateNowPlayingUI(track) {
  if (!track) return
  els.npTitle.textContent = track.title || track.name
  els.npArtist.textContent = track.artist || ''
  if (els.showTrackTitle) {
    els.showTrackTitle.textContent = `${track.title}${track.artist ? ' — ' + track.artist : ''}`
  }

  if (track.coverUrl && els.npCover) {
    els.npCover.src = track.coverUrl
    els.npCover.classList.remove('hidden')
  } else if (els.npCover) {
    els.npCover.classList.add('hidden')
  }
}

function renderSeekSections(sections, duration, waveformSilhouette = null) {
  const fillContainer = (container) => {
    if (!container || !duration) return
    container.innerHTML = ''
    if (Array.isArray(waveformSilhouette) && waveformSilhouette.length > 0) {
      const targetBars = 80
      const step = Math.max(1, Math.floor(waveformSilhouette.length / targetBars))
      for (let i = 0; i < waveformSilhouette.length; i += step) {
        const v = waveformSilhouette[i] || 0
        const bar = document.createElement('span')
        bar.className = 'waveform-node'
        bar.style.height = `${Math.max(18, Math.round(v * 100))}%`
        container.appendChild(bar)
      }
      return
    }
    sections.forEach((sec) => {
      const seg = document.createElement('div')
      const left = (sec.startTime / duration) * 100
      const width = ((sec.endTime - sec.startTime) / duration) * 100
      seg.className = `seek-section sec-${sec.sectionType.toLowerCase()}`
      seg.style.left = `${left}%`
      seg.style.width = `${Math.max(0.5, width)}%`
      seg.title = `${sec.sectionType} (${formatTime(sec.startTime)} - ${formatTime(sec.endTime)})`
      container.appendChild(seg)
    })
  }
  fillContainer(els.seekSections)
  fillContainer(els.hudSeekSections)
}

async function enterShowMode() {
  store.setViewMode(ViewMode.SHOW)
  els.dashboard.style.display = 'none'
  els.showView.classList.remove('hidden')

  els.showLiveIndicator.classList.toggle('hidden', audio.mode !== AudioMode.LIVE)
  els.showDjVibes?.classList.toggle('hidden', sessionMode !== 'DJ_SHOW')
  renderLoop.setShowActive(true)

  if (audio.state === AudioState.READY && store.state.currentTrackId) {
    audio.play()
  }

  if (window.pulse) {
    await window.pulse.toggleFullscreen()
  }
}

async function exitShowMode() {
  store.setViewMode(ViewMode.DASHBOARD)
  els.showView.classList.add('hidden')
  els.dashboard.style.display = 'flex'

  if (sessionMode === 'DJ_SHOW') {
    sessionMode = 'STANDARD'
    activeDjPlan = null
    els.showDjVibes?.classList.add('hidden')
    updateDjSeekMarker(null, null)
  }

  renderLoop.setShowActive(false)

  if (pendingAnalysisQueue.length > 0 && !isProcessingQueue) {
    drainProcessingQueue()
  }

  if (window.pulse) {
    await window.pulse.exitFullscreen()
  }
}

function formatTime(sec) {
  if (!sec || !Number.isFinite(sec)) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

init()
