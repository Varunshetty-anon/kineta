import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

const pulseAPI = {
  isDesktopApp: true,

  // Fullscreen management
  toggleFullscreen: () => ipcRenderer.invoke('toggle-fullscreen'),
  exitFullscreen: () => ipcRenderer.invoke('exit-fullscreen'),
  isFullscreen: () => ipcRenderer.invoke('is-fullscreen'),

  // Persistent Desktop KinetaBrain disk storage + Cloud track enrichment
  loadBrain: () => ipcRenderer.invoke('load-brain'),
  saveBrain: (data) => ipcRenderer.invoke('save-brain', data),
  cloudEnrichTrack: (meta) => ipcRenderer.invoke('cloud-enrich-track', meta),

  // Network bridge
  fetchJson: (url, options) => ipcRenderer.invoke('fetch-json', url, options),
  fetchAudioBuffer: (url) => ipcRenderer.invoke('fetch-audio-buffer', url),

  // System audio loopback
  getSystemAudioStream: async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: true
      })
      stream.getVideoTracks().forEach((track) => track.stop())
      return stream
    } catch (err) {
      console.error('[Kineta] Failed to capture system audio:', err)
      throw err
    }
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('pulse', pulseAPI)
  } catch (error) {
    console.error(error)
  }
} else {
  window.electron = electronAPI
  window.pulse = pulseAPI
}
