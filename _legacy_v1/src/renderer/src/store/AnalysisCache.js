/**
 * AnalysisCache — Persistent cache for audio analysis, Show Timeline, and Lyric Timeline
 */

const DB_NAME = 'pulse-db'
const DB_VERSION = 1
const STORE_TRACKS = 'tracks'
const STORE_ANALYSIS = 'analysis'

export class AnalysisCache {
  constructor() {
    this._db = null
    this._memoryCache = new Map()
  }

  async init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)

      request.onupgradeneeded = (event) => {
        const db = event.target.result
        if (!db.objectStoreNames.contains(STORE_TRACKS)) {
          const trackStore = db.createObjectStore(STORE_TRACKS, { keyPath: 'id' })
          trackStore.createIndex('fileKey', 'fileKey', { unique: true })
        }
        if (!db.objectStoreNames.contains(STORE_ANALYSIS)) {
          db.createObjectStore(STORE_ANALYSIS, { keyPath: 'fileKey' })
        }
      }

      request.onsuccess = (event) => {
        this._db = event.target.result
        resolve()
      }

      request.onerror = (event) => {
        console.error('[AnalysisCache] Failed to open IndexedDB:', event.target.error)
        reject(event.target.error)
      }
    })
  }

  static generateFileKey(fileOrTrack) {
    if (fileOrTrack && fileOrTrack.id && (fileOrTrack.previewUrl || fileOrTrack.source)) {
      return `online::${fileOrTrack.id}::v15`
    }
    return `${fileOrTrack.name}::${fileOrTrack.size}::${fileOrTrack.lastModified}::v15`
  }

  async saveAnalysis(fileKey, analysisData) {
    this._memoryCache.set(fileKey, analysisData)
    if (!this._db) return
    return new Promise((resolve, reject) => {
      const tx = this._db.transaction(STORE_ANALYSIS, 'readwrite')
      tx.objectStore(STORE_ANALYSIS).put({ fileKey, ...analysisData })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }

  async getAnalysis(fileKey) {
    if (this._memoryCache.has(fileKey)) {
      return this._memoryCache.get(fileKey)
    }
    if (!this._db) return null
    return new Promise((resolve, reject) => {
      const tx = this._db.transaction(STORE_ANALYSIS, 'readonly')
      const request = tx.objectStore(STORE_ANALYSIS).get(fileKey)
      request.onsuccess = () => {
        const result = request.result
        if (result) {
          this._memoryCache.set(fileKey, result)
        }
        resolve(result || null)
      }
      request.onerror = () => reject(request.error)
    })
  }

  async deleteAnalysis(fileKey) {
    this._memoryCache.delete(fileKey)
    if (!this._db) return
    return new Promise((resolve, reject) => {
      const tx = this._db.transaction(STORE_ANALYSIS, 'readwrite')
      tx.objectStore(STORE_ANALYSIS).delete(fileKey)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }
}
