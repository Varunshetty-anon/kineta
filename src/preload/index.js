import { contextBridge, ipcRenderer } from 'electron'

const api = {
  isDesktop: true,
  platform: process.platform,

  toggleFullscreen: (force) => ipcRenderer.invoke('window:toggle-fullscreen', force),
  onFullscreen: (cb) => ipcRenderer.on('window:fullscreen', (_e, v) => cb(v)),
  onDeepLink: (cb) => ipcRenderer.on('deeplink', (_e, url) => cb(url)),

  defaultFolders: () => ipcRenderer.invoke('library:default-folders'),
  pick: (kind) => ipcRenderer.invoke('library:pick', kind),
  scan: (targets, knownMtimes) => ipcRenderer.invoke('library:scan', targets, knownMtimes),
  readFile: (path) => ipcRenderer.invoke('library:read-file', path),

  json: (url, opts) => ipcRenderer.invoke('net:json', url, opts),
  request: (req) => ipcRenderer.invoke('net:request', req),
  cloudUpload: (req) => ipcRenderer.invoke('cloud:upload', req),
  cacheFetch: (url, key, kind) => ipcRenderer.invoke('cache:fetch', url, key, kind),
  cacheStats: () => ipcRenderer.invoke('cache:stats'),

  startNowPlaying: () => ipcRenderer.invoke('nowplaying:start'),
  stopNowPlaying: () => ipcRenderer.invoke('nowplaying:stop'),
  onNowPlaying: (cb) => {
    const fn = (_e, d) => cb(d)
    ipcRenderer.on('nowplaying:update', fn)
    return () => ipcRenderer.removeListener('nowplaying:update', fn)
  },

  schemaSql: () => ipcRenderer.invoke('cloud:schema-sql'),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  spotifyPlaylistMeta: (url) => ipcRenderer.invoke('spotify:playlist-meta', url),
  spotifyPkceAuth: (clientId) => ipcRenderer.invoke('spotify:pkce-auth', clientId),
  spotifyPkceRefresh: (clientId, refreshToken) => ipcRenderer.invoke('spotify:pkce-refresh', clientId, refreshToken),
  onSpotifyDrm: (cb) => {
    const fn = (_e, d) => cb(d)
    ipcRenderer.on('spotify:drm', fn)
    return () => ipcRenderer.removeListener('spotify:drm', fn)
  },

  getUpdateStatus: () => ipcRenderer.invoke('updater:status'),
  checkForUpdates: (opts) => ipcRenderer.invoke('updater:check', opts),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  onUpdateStatus: (cb) => {
    const fn = (_e, st) => cb(st)
    ipcRenderer.on('update:status', fn)
    return () => ipcRenderer.removeListener('update:status', fn)
  },
  onUpdateManualCheck: (cb) => {
    const fn = () => cb()
    ipcRenderer.on('update:manual-check', fn)
    return () => ipcRenderer.removeListener('update:manual-check', fn)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('kineta', api)
} else {
  window.kineta = api
}
