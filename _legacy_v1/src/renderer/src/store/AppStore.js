/**
 * AppStore — Central application state for PULSE
 * 
 * Manages tracks, playlists, current playback state, and UI mode.
 * Uses a simple pub/sub pattern for reactivity.
 */

export const ViewMode = {
  DASHBOARD: 'DASHBOARD',
  SHOW: 'SHOW'
}

export class AppStore {
  constructor() {
    this._state = {
      viewMode: ViewMode.DASHBOARD,
      tracks: [],           // Array of track objects
      playlists: [],        // Array of playlist objects
      currentTrackId: null,
      isAnalyzing: false,
      analysisProgress: 0,
      analysisTrackName: ''
    }
    this._listeners = new Map() // key -> Set<callback>
  }

  get state() { return this._state }

  // Subscribe to a specific state key
  on(key, callback) {
    if (!this._listeners.has(key)) {
      this._listeners.set(key, new Set())
    }
    this._listeners.get(key).add(callback)
    return () => this._listeners.get(key)?.delete(callback)
  }

  // Subscribe to all changes
  onAny(callback) {
    return this.on('*', callback)
  }

  _notify(key) {
    this._listeners.get(key)?.forEach(cb => cb(this._state[key], this._state))
    this._listeners.get('*')?.forEach(cb => cb(this._state))
  }

  // --- View Mode ---
  setViewMode(mode) {
    this._state.viewMode = mode
    this._notify('viewMode')
  }

  // --- Tracks ---
  addTrack(track) {
    this._state.tracks.push(track)
    this._notify('tracks')
  }

  removeTrack(trackId) {
    this._state.tracks = this._state.tracks.filter(t => t.id !== trackId)
    if (this._state.currentTrackId === trackId) {
      this._state.currentTrackId = null
      this._notify('currentTrackId')
    }
    this._notify('tracks')
  }

  updateTrack(trackId, updates) {
    const track = this._state.tracks.find(t => t.id === trackId)
    if (track) {
      Object.assign(track, updates)
      this._notify('tracks')
    }
  }

  getTrack(trackId) {
    return this._state.tracks.find(t => t.id === trackId)
  }

  setCurrentTrack(trackId) {
    this._state.currentTrackId = trackId
    this._notify('currentTrackId')
  }

  // --- Analysis Progress ---
  setAnalysisProgress(trackName, progress) {
    this._state.isAnalyzing = progress < 100
    this._state.analysisProgress = progress
    this._state.analysisTrackName = trackName
    this._notify('analysisProgress')
  }

  // --- Playlists ---
  addPlaylist(playlist) {
    this._state.playlists.push(playlist)
    this._notify('playlists')
  }

  removePlaylist(playlistId) {
    this._state.playlists = this._state.playlists.filter(p => p.id !== playlistId)
    this._notify('playlists')
  }
}
