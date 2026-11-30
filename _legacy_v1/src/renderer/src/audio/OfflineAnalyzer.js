import { analyzePcmSync } from '../workers/AnalysisWorker.js'

/**
 * OfflineAnalyzer — Non-Blocking Web Worker Audio & Waveform Feature Extractor
 *
 * Decodes audio via OfflineAudioContext, downsamples mono PCM to 22050Hz, and
 * transfers the Float32Array buffer zero-copy to AnalysisWorker so main-thread
 * UI & WebGL2 rendering stay locked at 60fps with zero stutter.
 */

export class OfflineAnalyzer {
  constructor() {
    this._worker = null
    this._jobCounter = 0
    this._jobs = new Map()
  }

  _ensureWorker() {
    if (this._worker || typeof Worker === 'undefined') return this._worker
    this._worker = new Worker(new URL('../workers/AnalysisWorker.js', import.meta.url), {
      type: 'module'
    })
    this._worker.onmessage = (event) => {
      const { id, type, pct, result, error } = event.data
      const job = this._jobs.get(id)
      if (!job) return
      if (type === 'progress') {
        if (job.onProgress) job.onProgress(pct)
      } else if (type === 'done') {
        this._jobs.delete(id)
        job.resolve(result)
      } else if (type === 'error') {
        this._jobs.delete(id)
        job.reject(new Error(error || 'Worker analysis failed'))
      }
    }
    this._worker.onerror = (err) => {
      console.error('[OfflineAnalyzer] Worker error:', err)
    }
    return this._worker
  }

  async _toArrayBuffer(source) {
    if (source instanceof ArrayBuffer) return source.slice(0)
    if (ArrayBuffer.isView(source)) {
      return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)
    }
    if (source && typeof source.arrayBuffer === 'function') {
      return await source.arrayBuffer()
    }
    throw new Error('Unsupported audio source passed to OfflineAnalyzer')
  }

  _downsample2x(channelData, srcRate) {
    if (srcRate <= 24000) {
      return { pcm: new Float32Array(channelData), rate: srcRate }
    }
    const len = Math.floor(channelData.length / 2)
    const out = new Float32Array(len)
    for (let i = 0; i < len; i++) {
      out[i] = (channelData[i * 2] + channelData[i * 2 + 1]) * 0.5
    }
    return { pcm: out, rate: srcRate / 2 }
  }

  async analyze(source, onProgress, meta = {}) {
    const arrayBuffer = await this._toArrayBuffer(source)
    const offlineCtx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(
      1,
      1,
      44100
    )
    const audioBuffer = await offlineCtx.decodeAudioData(arrayBuffer)
    if (onProgress) onProgress(18)

    const { pcm, rate } = this._downsample2x(audioBuffer.getChannelData(0), audioBuffer.sampleRate)
    const duration = audioBuffer.duration

    const worker = this._ensureWorker()
    if (!worker) {
      return analyzePcmSync(pcm, rate, duration, meta, onProgress)
    }

    const id = ++this._jobCounter
    return new Promise((resolve, reject) => {
      this._jobs.set(id, { resolve, reject, onProgress })
      worker.postMessage(
        {
          id,
          channelData: pcm,
          sampleRate: rate,
          duration,
          meta
        },
        [pcm.buffer]
      )
    })
  }
}
