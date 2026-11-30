import { DJSetPlanner } from './DJSetPlanner.js'

/**
 * DailyDJShowEngine — Standalone AI DJ Show Curator & Daily Set Generator
 *
 * Strictly separate from individual Standard Song playback:
 * - Tracks rolling set history per calendar day so sets never repeat identically
 * - Emits "Today's New DJ Show" readiness notifications once 4+ full tracks are ready
 * - Supports live DJ Show vibe steering: AUTO_ARC | PEAK_HYPE | CLUB_GROOVE | VELVET_NIGHT
 */

const STORAGE_KEY = 'kineta_daily_dj_v1'
export const DJ_VIBES = {
  AUTO_ARC: 'Auto Arc',
  PEAK_HYPE: 'Peak Hype',
  CLUB_GROOVE: 'Club Groove',
  VELVET_NIGHT: 'Velvet Late-Night'
}

function getTodayKey() {
  return new Date().toISOString().slice(0, 10)
}

function hashStr(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

export class DailyDJShowEngine {
  constructor(tasteEngine = null) {
    this._taste = tasteEngine
    this._sessionNotified = false
    this._sessionNonce = Math.floor(Math.random() * 10000)
    this._state = this._load()
  }

  _load() {
    const today = getTodayKey()
    const fallback = {
      dateKey: today,
      editionNumber: 1,
      recentSetTrackIds: []
    }
    try {
      if (typeof localStorage === 'undefined') return fallback
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return fallback
      const parsed = JSON.parse(raw)
      const isNewDay = parsed.dateKey !== today
      return {
        dateKey: today,
        editionNumber: isNewDay ? (parsed.editionNumber || 1) + 1 : parsed.editionNumber || 1,
        recentSetTrackIds: Array.isArray(parsed.recentSetTrackIds) ? parsed.recentSetTrackIds : []
      }
    } catch {
      return fallback
    }
  }

  _save() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this._state))
      }
    } catch {
      /* ignore quota */
    }
  }

  get editionNumber() {
    return this._state.editionNumber || 1
  }

  canLaunchShow(tracks) {
    const ready = (tracks || []).filter((t) => t.status === 'Ready')
    return ready.length >= 3
  }

  shouldNotifyUser(tracks) {
    if (this._sessionNotified) return false
    const ready = (tracks || []).filter((t) => t.status === 'Ready')
    return ready.length >= 4
  }

  markNotified() {
    this._sessionNotified = true
  }

  recordPlayedInSet(track) {
    if (!track?.id) return
    const list = this._state.recentSetTrackIds
    if (!list.includes(track.id)) {
      list.push(track.id)
      while (list.length > 40) list.shift()
      this._save()
    }
  }

  _vibeSuitability(track, vibeMode = 'AUTO_ARC') {
    const g = String(track.genre || track.genreHint || 'POP').toUpperCase()
    const bpm = track.bpm || 120
    const dna = track.aesthetic?.dna || {}
    const aggr = dna.aggression ?? 0.5
    const warm = dna.warmth ?? 0.5
    const dropCtr = dna.dropContrast ?? 0.5

    if (vibeMode === 'PEAK_HYPE') {
      const hypeGenre = g === 'ELECTRONIC' || g === 'HIP_HOP' || g === 'ROCK' ? 2.4 : g === 'POP' ? 0.8 : -2.2
      const bpmFit = bpm >= 122 || (bpm >= 88 && bpm <= 104 && g === 'HIP_HOP') ? 1.5 : 0
      return hypeGenre + bpmFit + aggr * 1.8 + dropCtr * 1.2
    }

    if (vibeMode === 'CLUB_GROOVE') {
      const clubGenre = g === 'ELECTRONIC' || g === 'POP' || g === 'HIP_HOP' ? 2.0 : -0.8
      const tempoFit = bpm >= 114 && bpm <= 134 ? 1.8 : 0.2
      return clubGenre + tempoFit + (dna.euphoria ?? 0.5)
    }

    if (vibeMode === 'VELVET_NIGHT') {
      const velvetGenre = g === 'ROMANTIC' || g === 'ACOUSTIC' || g === 'POP' ? 2.6 : g === 'HIP_HOP' ? 0.8 : -1.8
      const calmFit = bpm <= 116 ? 1.4 : -0.8
      return velvetGenre + calmFit + warm * 1.6 + (dna.intimacy ?? 0.5)
    }

    // AUTO_ARC: balanced energetic + melodic diversity
    const hasSections = Array.isArray(track.analysis?.sections) && track.analysis.sections.length >= 3 ? 1.0 : 0
    return 1.2 + hasSections + (track.lyrics?.lines?.length > 0 ? 0.6 : 0)
  }

  /**
   * Builds a daily fresh, non-repeating curated DJ set for the chosen vibe.
   */
  buildFreshDJSet(tracks, vibeMode = 'AUTO_ARC', seedOffset = 0) {
    const ready = (tracks || []).filter((t) => t.status === 'Ready' && (t.analysis?.duration || t.fullDuration || 90) >= 55)
    if (ready.length <= 1) return ready

    const dailySalt = `${this._state.dateKey}:${this._state.editionNumber}:${this._sessionNonce}:${seedOffset}:${vibeMode}`
    const recent = new Set(this._state.recentSetTrackIds)

    // Score each track combining vibe fit, freshness (penalizing recently played), taste affinity & daily variation
    const scored = ready.map((track) => {
      const vibeScore = this._vibeSuitability(track, vibeMode)
      const freshBonus = recent.has(track.id) ? -3.8 : 2.2
      const tasteScore = this._taste ? this._taste.scoreTrack(track) : 1.0
      const saltJitter = ((hashStr(dailySalt + track.id) % 100) / 100) * 2.4
      return {
        track,
        totalScore: vibeScore + freshBonus + tasteScore * 0.8 + saltJitter
      }
    })

    scored.sort((a, b) => b.totalScore - a.totalScore)

    const pool = scored.map((s) => s.track)
    const ordered = [pool.shift()]

    while (pool.length > 0) {
      const cur = ordered[ordered.length - 1]
      const curBpm = cur.bpm || 120
      const curGenre = cur.genre || cur.genreHint || 'POP'

      // Arc phase (progresses smoothly across set in AUTO_ARC)
      const arcPos = ordered.length % 5

      let bestIdx = 0
      let bestCost = Infinity

      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i]
        const candBpm = cand.bpm || 120
        const candGenre = cand.genre || cand.genreHint || 'POP'

        const diffDirect = Math.abs(curBpm - candBpm)
        const diffHalf = Math.abs(curBpm - candBpm * 2)
        const diffDouble = Math.abs(curBpm * 2 - candBpm)
        const bpmDelta = Math.min(diffDirect, diffHalf + 4, diffDouble + 4)

        let arcAdjust = 0
        if (vibeMode === 'AUTO_ARC') {
          const wantBreather = arcPos === 3
          const isGentle = candGenre === 'ROMANTIC' || candGenre === 'ACOUSTIC'
          arcAdjust = wantBreather ? (isGentle ? -4 : 2) : isGentle ? 3.5 : -1.5
        } else {
          arcAdjust = -this._vibeSuitability(cand, vibeMode) * 1.6
        }

        const freshPenalty = recent.has(cand.id) ? 6.0 : 0
        const sameGenreSmooth = candGenre === curGenre ? -1.5 : 0.8
        const sameScenePenalty =
          cur.aesthetic?.scenes?.drop && cand.aesthetic?.scenes?.drop === cur.aesthetic.scenes.drop ? 4.5 : 0
        const cost = bpmDelta * 0.65 + arcAdjust + freshPenalty + sameGenreSmooth + sameScenePenalty

        if (cost < bestCost) {
          bestCost = cost
          bestIdx = i
        }
      }

      ordered.push(pool.splice(bestIdx, 1)[0])
    }

    return ordered
  }

  /**
   * Picks the next dynamic track during live fullscreen DJ playback, respecting real-time vibe shifts,
   * and returns both nextTrack and the planned beat-locked DJSetPlanner transition.
   */
  pickNextDynamicTrack(tracks, currentTrack, playedInThisSet = new Set(), vibeMode = 'AUTO_ARC') {
    const ready = (tracks || []).filter(
      (t) => t.status === 'Ready' && t.id !== currentTrack?.id && (t.analysis?.duration || t.fullDuration || 90) >= 55
    )
    if (ready.length === 0) return { nextTrack: null, plan: null }

    const unplayed = ready.filter((t) => !playedInThisSet.has(t.id))
    const candidates = unplayed.length > 0 ? unplayed : ready

    const curBpm = currentTrack?.bpm || 120
    const recent = new Set(this._state.recentSetTrackIds)

    let bestTrack = candidates[0]
    let bestCost = Infinity

    for (const cand of candidates) {
      const candBpm = cand.bpm || 120
      const diffDirect = Math.abs(curBpm - candBpm)
      const diffHalf = Math.abs(curBpm - candBpm * 2)
      const diffDouble = Math.abs(curBpm * 2 - candBpm)
      const bpmDelta = Math.min(diffDirect, diffHalf + 4, diffDouble + 4)

      const vibeBoost = this._vibeSuitability(cand, vibeMode) * 2.5
      const freshPenalty = recent.has(cand.id) ? 4.5 : 0
      const tasteBoost = (this._taste ? this._taste.scoreTrack(cand) : 1) * 1.4
      const repeatedScenePenalty =
        currentTrack?.aesthetic?.scenes?.drop &&
        cand.aesthetic?.scenes?.drop === currentTrack.aesthetic.scenes.drop
          ? 5.0
          : 0
      const cost = bpmDelta * 0.65 + freshPenalty + repeatedScenePenalty - vibeBoost - tasteBoost

      if (cost < bestCost) {
        bestCost = cost
        bestTrack = cand
      }
    }

    const plan = currentTrack
      ? DJSetPlanner.planTransition(currentTrack, bestTrack)
      : { mode: 'PHRASE_BLEND', label: 'PHRASE BLEND', mixOutTime: 60, cueIn: 8, mixDuration: 6.5 }

    return { nextTrack: bestTrack, plan }
  }
}
