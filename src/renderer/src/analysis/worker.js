import { analyzePcm } from './dsp.js'

self.onmessage = (e) => {
  const { id, pcm, sr, opts } = e.data
  try {
    let last = 0
    const result = analyzePcm(pcm, sr, {
      ...(opts || {}),
      onProgress: (p, stage) => {
        if (p - last > 0.04 || p >= 1) {
          last = p
          self.postMessage({ id, type: 'progress', p, stage })
        }
      }
    })
    const transfer = Object.values(result.envelopes)
      .filter((v) => v && v.buffer)
      .map((v) => v.buffer)
    self.postMessage({ id, type: 'done', result }, transfer)
  } catch (err) {
    self.postMessage({ id, type: 'error', error: String(err?.stack || err) })
  }
}
