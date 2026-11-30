/**
 * TasteEngine — Spotify-Style User Taste Profile & Daily Beatmatched DJ Mix Builder
 *
 * Tracks liked songs, preferred genres, and artist affinity cleanly in localStorage
 * (gracefully falling back to in-memory storage in non-DOM test environments),
 * and sequences tracks into a smooth harmonic + BPM-matched DJ set.
 */

const STORAGE_KEY = 'pulse_user_taste_v1'
const DEFAULT_WEIGHTS = {
  ELECTRONIC: 1.0,
  HIP_HOP: 1.0,
  POP: 1.0,
  ROCK: 0.9,
  ROMANTIC: 0.9,
  ACOUSTIC: 0.85
}

export class TasteEngine {
  constructor() {
    this._state = this._load()
  }

  _load() {
    const fallback = {
      likedTrackKeys: [],
      likedArtists: {},
      genreWeights: { ...DEFAULT_WEIGHTS },
      selectedVibe: 'ALL'
    }
    try {
      if (typeof localStorage === 'undefined') return fallback
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return fallback
      const parsed = JSON.parse(raw)
      return {
        likedTrackKeys: Array.isArray(parsed.likedTrackKeys) ? parsed.likedTrackKeys : [],
        likedArtists: parsed.likedArtists || {},
        genreWeights: { ...DEFAULT_WEIGHTS, ...(parsed.genreWeights || {}) },
        selectedVibe: parsed.selectedVibe || 'ALL'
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

  _trackKey(track) {
    return `${(track?.title || '').toLowerCase()}::${(track?.artist || '').toLowerCase()}`
  }

  isLiked(track) {
    return this._state.likedTrackKeys.includes(this._trackKey(track))
  }

  toggleLike(track) {
    if (!track) return false
    const key = this._trackKey(track)
    const idx = this._state.likedTrackKeys.indexOf(key)
    const genre = track.genre || track.genreHint || 'POP'
    const artist = (track.artist || '').toLowerCase()

    if (idx === -1) {
      this._state.likedTrackKeys.push(key)
      this._state.genreWeights[genre] = Math.min(2.5, (this._state.genreWeights[genre] || 1.0) + 0.25)
      if (artist) {
        this._state.likedArtists[artist] = (this._state.likedArtists[artist] || 0) + 1
      }
      this._save()
      return true
    } else {
      this._state.likedTrackKeys.splice(idx, 1)
      this._state.genreWeights[genre] = Math.max(0.5, (this._state.genreWeights[genre] || 1.0) - 0.15)
      this._save()
      return false
    }
  }

  recordPlay(track) {
    if (!track) return
    const genre = track.genre || track.genreHint || 'POP'
    this._state.genreWeights[genre] = Math.min(2.5, (this._state.genreWeights[genre] || 1.0) + 0.06)
    this._save()
  }

  boostGenre(genre, multiplier = 1.4) {
    if (!genre || genre === 'ALL') return
    this._state.genreWeights[genre] = Math.min(2.5, Math.max(0.6, multiplier))
    this._save()
  }

  getGenreWeights() {
    return { ...this._state.genreWeights }
  }

  scoreTrack(track) {
    const genre = track.genre || track.genreHint || 'POP'
    const gw = this._state.genreWeights[genre] || 1.0
    const artistBonus = this._state.likedArtists[(track.artist || '').toLowerCase()] ? 0.5 : 0
    const likeBonus = this.isLiked(track) ? 0.8 : 0
    const lyricBonus = track.lyrics?.lines?.length > 0 ? 0.2 : 0
    return gw + artistBonus + likeBonus + lyricBonus
  }

  /**
   * Builds a smooth Spotify-style Daily DJ Set ordered by taste affinity
   * and minimal BPM / half-double-time tempo jumps between consecutive tracks.
   */
  buildDJSetQueue(tracks, anchorTrackId = null) {
    const ready = (tracks || []).filter((t) => t.status === 'Ready')
    if (ready.length <= 1) return ready

    const pool = [...ready]
    let current = null

    if (anchorTrackId) {
      const idx = pool.findIndex((t) => t.id === anchorTrackId)
      if (idx !== -1) current = pool.splice(idx, 1)[0]
    }
    if (!current) {
      pool.sort((a, b) => this.scoreTrack(b) - this.scoreTrack(a))
      current = pool.shift()
    }

    const ordered = [current]
    while (pool.length > 0) {
      const curBpm = current.bpm || 120
      const curGenre = current.genre || current.genreHint || 'POP'
      let bestIdx = 0
      let bestCost = Infinity

      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i]
        const candBpm = cand.bpm || 120
        // Allow direct BPM match or clean half/double-time harmonic match
        const diffDirect = Math.abs(curBpm - candBpm)
        const diffHalf = Math.abs(curBpm - candBpm * 2)
        const diffDouble = Math.abs(curBpm * 2 - candBpm)
        const bpmDelta = Math.min(diffDirect, diffHalf + 4, diffDouble + 4)

        const genrePenalty = (cand.genre || cand.genreHint) === curGenre ? -3 : 2
        const tasteDiscount = this.scoreTrack(cand) * 4.5
        const cost = bpmDelta + genrePenalty - tasteDiscount

        if (cost < bestCost) {
          bestCost = cost
          bestIdx = i
        }
      }

      current = pool.splice(bestIdx, 1)[0]
      ordered.push(current)
    }

    return ordered
  }
}
