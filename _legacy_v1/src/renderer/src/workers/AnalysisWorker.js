/**
 * AnalysisWorker — Zero-Lag Off-Thread Spectral, Tempo & Waveform DSP Engine
 *
 * Pure typed-array radix-2 Cooley-Tukey FFT (N = 1024) + autocorrelation tempo tracker
 * running completely off the UI/WebGL thread via Transferable Float32Array buffers.
 * Also exported as analyzePcmSync() for direct headless Node verification.
 */

const FFT_SIZE = 1024
const HOP_SIZE = 512 // At 22050Hz -> ~43.06 fps with zero main-thread stutter

const HANN_WINDOW = new Float32Array(FFT_SIZE)
for (let i = 0; i < FFT_SIZE; i++) {
  HANN_WINDOW[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)))
}

// Precompute bit-reversal & twiddle tables once per worker lifetime
const BIT_REV = new Uint16Array(FFT_SIZE)
const LOG_N = Math.log2(FFT_SIZE)
for (let i = 0; i < FFT_SIZE; i++) {
  let rev = 0
  for (let b = 0; b < LOG_N; b++) {
    if (i & (1 << b)) rev |= 1 << (LOG_N - 1 - b)
  }
  BIT_REV[i] = rev
}

const COS_TABLE = new Float32Array(FFT_SIZE / 2)
const SIN_TABLE = new Float32Array(FFT_SIZE / 2)
for (let i = 0; i < FFT_SIZE / 2; i++) {
  const ang = (-2 * Math.PI * i) / FFT_SIZE
  COS_TABLE[i] = Math.cos(ang)
  SIN_TABLE[i] = Math.sin(ang)
}

function computeMagnitudeSpectrum(samples, offset, realBuf, imagBuf, magBuf) {
  for (let i = 0; i < FFT_SIZE; i++) {
    const j = BIT_REV[i]
    realBuf[i] = samples[offset + j] * HANN_WINDOW[j]
    imagBuf[i] = 0
  }

  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1
    const step = FFT_SIZE / size
    for (let i = 0; i < FFT_SIZE; i += size) {
      for (let k = 0; k < half; k++) {
        const idx = k * step
        const wr = COS_TABLE[idx]
        const wi = SIN_TABLE[idx]
        const evenIdx = i + k
        const oddIdx = evenIdx + half
        const tr = wr * realBuf[oddIdx] - wi * imagBuf[oddIdx]
        const ti = wr * imagBuf[oddIdx] + wi * realBuf[oddIdx]
        realBuf[oddIdx] = realBuf[evenIdx] - tr
        imagBuf[oddIdx] = imagBuf[evenIdx] - ti
        realBuf[evenIdx] += tr
        imagBuf[evenIdx] += ti
      }
    }
  }

  const bins = FFT_SIZE >> 1
  for (let b = 0; b < bins; b++) {
    const re = realBuf[b]
    const im = imagBuf[b]
    magBuf[b] = Math.sqrt(re * re + im * im)
  }
}

function detectTempoAndBeats(flux, fps, duration, cloudBpm = 0) {
  const n = flux.length
  if (n < Math.floor(fps * 4)) {
    const bpm = cloudBpm > 50 ? cloudBpm : 120
    const step = 60 / bpm
    const grid = []
    for (let t = 0; t < duration; t += step) grid.push(t)
    return { bpm, beatGrid: grid, beatConfidence: 0.5 }
  }

  // Normalize onset envelope & zero mean
  const env = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) sum += flux[i]
  const mean = sum / n
  for (let i = 0; i < n; i++) env[i] = Math.max(0, flux[i] - mean * 0.85)

  const minBpm = 68
  const maxBpm = 176
  const maxFrames = Math.min(n, Math.floor(fps * 75)) // 75s core window for sharp autocorrelation

  let bestBpm = 120
  let bestLag = Math.round((fps * 60) / 120)
  let bestScore = -1
  let secondScore = -1

  const minLag = Math.max(4, Math.floor((fps * 60) / maxBpm))
  const maxLag = Math.min(Math.floor(maxFrames / 3), Math.ceil((fps * 60) / minBpm))

  for (let lag = minLag; lag <= maxLag; lag++) {
    let ac = 0
    for (let i = 0; i < maxFrames - lag; i++) {
      ac += env[i] * env[i + lag]
    }
    // Check double-time & perceptual tempo resonance (~118 BPM slight bias when ambiguous)
    const candBpm = (fps * 60) / lag
    let pri = 1.0 - Math.abs(Math.log2(candBpm / 118)) * 0.14
    if (cloudBpm > 55) {
      const ratio = candBpm / cloudBpm
      if (Math.abs(ratio - 1) < 0.04 || Math.abs(ratio - 2) < 0.06 || Math.abs(ratio - 0.5) < 0.04) {
        pri += 0.25
      }
    }
    const score = ac * pri
    if (score > bestScore) {
      secondScore = bestScore
      bestScore = score
      bestLag = lag
      bestBpm = candBpm
    } else if (score > secondScore) {
      secondScore = score
    }
  }

  // Refine harmonic octave against cloudBpm if available
  if (cloudBpm > 55 && Math.abs(bestBpm - cloudBpm) > 15) {
    if (Math.abs(bestBpm * 2 - cloudBpm) < 6) bestBpm *= 2
    else if (Math.abs(bestBpm * 0.5 - cloudBpm) < 6) bestBpm *= 0.5
  }
  bestBpm = Math.max(62, Math.min(182, Math.round(bestBpm * 2) / 2))

  // Phase-align beat 0 to strongest periodic peak
  const beatDur = 60 / bestBpm
  const phaseStep = Math.max(1, Math.round(bestLag))
  let bestPhase = 0
  let bestPhaseSum = -1
  for (let p = 0; p < phaseStep; p++) {
    let s = 0
    for (let k = p; k < maxFrames; k += phaseStep) s += env[k]
    if (s > bestPhaseSum) {
      bestPhaseSum = s
      bestPhase = p
    }
  }

  const firstBeatSec = bestPhase / fps
  const beatGrid = []
  let t = firstBeatSec
  while (t - beatDur >= 0) t -= beatDur
  while (t < duration) {
    if (t >= 0) beatGrid.push(t)
    t += beatDur
  }

  const confidence = bestScore > 0 ? Math.max(0.25, Math.min(1, 1 - secondScore / bestScore + 0.35)) : 0.4
  return { bpm: bestBpm, beatGrid, beatConfidence: confidence }
}

function detectOnsets(contours, fps) {
  const flux = contours.spectralFlux
  const sub = contours.subBass
  const highMid = contours.highMid
  const vocal = contours.vocalMid
  const len = flux.length
  const onsets = []

  const win = Math.max(4, Math.floor(fps * 0.35))
  let lastOnsetTime = -1

  for (let i = 2; i < len - 2; i++) {
    const val = flux[i]
    if (val <= flux[i - 1] || val < flux[i + 1]) continue

    const s = Math.max(0, i - win)
    const e = Math.min(len, i + win)
    let localSum = 0
    for (let k = s; k < e; k++) localSum += flux[k]
    const localAvg = localSum / Math.max(1, e - s)

    if (val > localAvg * 1.62 && val > 0.04) {
      const time = i / fps
      if (time - lastOnsetTime < 0.085) continue

      const subDelta = sub[i] - sub[Math.max(0, i - 2)]
      const highDelta = highMid[i] - highMid[Math.max(0, i - 2)]
      const vocDelta = vocal[i] - vocal[Math.max(0, i - 2)]

      let type = 'vocal'
      if (subDelta >= highDelta && subDelta >= vocDelta && sub[i] > 0.18) {
        type = 'kick'
      } else if (highDelta > vocDelta && highMid[i] > 0.14) {
        type = 'snare'
      }

      const strength = Math.min(1, val / Math.max(0.01, localAvg * 3.0))
      onsets.push({ time, strength, type })
      lastOnsetTime = time
    }
  }

  return onsets
}

function buildWaveformSilhouette(rms, duration, buckets = 160) {
  const out = new Array(buckets)
  const n = rms.length
  if (n === 0 || duration <= 0) return new Array(buckets).fill(0.25)

  let maxR = 0.0001
  for (let i = 0; i < n; i++) if (rms[i] > maxR) maxR = rms[i]

  const perBucket = n / buckets
  for (let b = 0; b < buckets; b++) {
    const s = Math.floor(b * perBucket)
    const e = Math.min(n, Math.max(s + 1, Math.floor((b + 1) * perBucket)))
    let peak = 0
    for (let k = s; k < e; k++) {
      if (rms[k] > peak) peak = rms[k]
    }
    out[b] = Number(Math.min(1, peak / maxR).toFixed(3))
  }
  return out
}

function buildPlaybackEnvelopes(contours, srcFps, duration) {
  const targetFps = 20
  const outLen = Math.max(1, Math.ceil(duration * targetFps))
  const getMax = (arr) => {
    let m = 0.0001
    for (let i = 0; i < arr.length; i++) if (arr[i] > m) m = arr[i]
    return m
  }

  const maxRms = getMax(contours.rms)
  const maxSub = getMax(contours.subBass)
  const maxBass = getMax(contours.bass)
  const maxVocal = getMax(contours.vocalMid)
  const maxTreble = getMax(contours.treble)
  const maxFlux = getMax(contours.spectralFlux)

  const env = {
    fps: targetFps,
    rms: new Float32Array(outLen),
    subBass: new Float32Array(outLen),
    bass: new Float32Array(outLen),
    vocalMid: new Float32Array(outLen),
    treble: new Float32Array(outLen),
    flux: new Float32Array(outLen),
    vocalPresence: new Float32Array(outLen),
    harmonicSustain: new Float32Array(outLen)
  }

  const totalSrc = contours.rms.length
  for (let k = 0; k < outLen; k++) {
    const t = k / targetFps
    const srcIdx = Math.min(totalSrc - 1, Math.floor(t * srcFps))
    env.rms[k] = Math.min(1, contours.rms[srcIdx] / maxRms)
    env.subBass[k] = Math.min(1, contours.subBass[srcIdx] / maxSub)
    env.bass[k] = Math.min(1, contours.bass[srcIdx] / maxBass)
    env.vocalMid[k] = Math.min(1, contours.vocalMid[srcIdx] / maxVocal)
    env.treble[k] = Math.min(1, contours.treble[srcIdx] / maxTreble)
    env.flux[k] = Math.min(1, contours.spectralFlux[srcIdx] / maxFlux)
    env.vocalPresence[k] = Math.min(1, contours.vocalPresence[srcIdx])
    env.harmonicSustain[k] = Math.min(1, contours.harmonicSustain[srcIdx])
  }

  return env
}

export function analyzePcmSync(channelData, sampleRate = 22050, duration = 0, meta = {}, onProgress = null) {
  const dur = duration > 0 ? duration : channelData.length / Math.max(8000, sampleRate)
  const hopSize = HOP_SIZE
  const numFrames = Math.max(1, Math.floor((channelData.length - FFT_SIZE) / hopSize) + 1)

  const contours = {
    rms: new Float32Array(numFrames),
    subBass: new Float32Array(numFrames),
    bass: new Float32Array(numFrames),
    lowMid: new Float32Array(numFrames),
    vocalMid: new Float32Array(numFrames),
    mid: new Float32Array(numFrames),
    highMid: new Float32Array(numFrames),
    treble: new Float32Array(numFrames),
    zcr: new Float32Array(numFrames),
    spectralCentroid: new Float32Array(numFrames),
    spectralFlux: new Float32Array(numFrames),
    spectralContrast: new Float32Array(numFrames),
    vocalPresence: new Float32Array(numFrames),
    harmonicSustain: new Float32Array(numFrames)
  }

  const realBuf = new Float32Array(FFT_SIZE)
  const imagBuf = new Float32Array(FFT_SIZE)
  const bins = FFT_SIZE >> 1
  const magBuf = new Float32Array(bins)
  const prevMagBuf = new Float32Array(bins)

  const nyquist = sampleRate / 2
  const binWidth = nyquist / bins
  const subEnd = Math.max(1, Math.floor(75 / binWidth))
  const bassEnd = Math.max(subEnd + 1, Math.floor(250 / binWidth))
  const lowMidEnd = Math.max(bassEnd + 1, Math.floor(800 / binWidth))
  const vocalMidEnd = Math.max(lowMidEnd + 1, Math.floor(3200 / binWidth))
  const highMidEnd = Math.max(vocalMidEnd + 1, Math.floor(7000 / binWidth))
  const trebleEnd = Math.min(bins, Math.floor(10800 / binWidth))

  const reportStep = Math.max(120, Math.floor(numFrames / 8))

  for (let i = 0; i < numFrames; i++) {
    const offset = i * hopSize
    let rmsSq = 0
    let zeroCrossings = 0
    for (let s = 0; s < FFT_SIZE; s++) {
      const sample = channelData[offset + s]
      rmsSq += sample * sample
      if (s > 0 && ((sample >= 0 && channelData[offset + s - 1] < 0) || (sample < 0 && channelData[offset + s - 1] >= 0))) {
        zeroCrossings++
      }
    }
    const frameRms = Math.sqrt(rmsSq / FFT_SIZE)
    contours.rms[i] = frameRms
    contours.zcr[i] = zeroCrossings / FFT_SIZE

    computeMagnitudeSpectrum(channelData, offset, realBuf, imagBuf, magBuf)

    let subSum = 0
    let bassSum = 0
    let lowMidSum = 0
    let vocalMidSum = 0
    let highMidSum = 0
    let trebleSum = 0
    let weightedFreqSum = 0
    let totalMag = 0
    let fluxSum = 0
    let peakMax = 0
    let steadyBinEnergy = 0

    for (let b = 0; b < bins; b++) {
      const mag = magBuf[b]
      const freq = b * binWidth
      weightedFreqSum += freq * mag
      totalMag += mag
      if (mag > peakMax) peakMax = mag
      if (i > 0) {
        const diff = mag - prevMagBuf[b]
        if (diff > 0) fluxSum += diff
        else steadyBinEnergy += Math.min(mag, prevMagBuf[b])
      }

      if (b < subEnd) subSum += mag
      else if (b < bassEnd) bassSum += mag
      else if (b < lowMidEnd) lowMidSum += mag
      else if (b < vocalMidEnd) vocalMidSum += mag
      else if (b < highMidEnd) highMidSum += mag
      else if (b < trebleEnd) trebleSum += mag
    }
    prevMagBuf.set(magBuf)

    const subVal = subSum / Math.max(1, subEnd)
    const bassVal = (subSum + bassSum) / Math.max(1, bassEnd)
    const lowMidVal = lowMidSum / Math.max(1, lowMidEnd - bassEnd)
    const vocalMidVal = vocalMidSum / Math.max(1, vocalMidEnd - lowMidEnd)
    const highMidVal = highMidSum / Math.max(1, highMidEnd - vocalMidEnd)
    const trebleVal = trebleSum / Math.max(1, trebleEnd - highMidEnd)

    contours.subBass[i] = subVal
    contours.bass[i] = bassVal
    contours.lowMid[i] = lowMidVal
    contours.vocalMid[i] = vocalMidVal
    contours.mid[i] = (lowMidVal + vocalMidVal) * 0.5
    contours.highMid[i] = highMidVal
    contours.treble[i] = (highMidVal + trebleVal) * 0.5
    contours.spectralCentroid[i] = totalMag > 0.0001 ? weightedFreqSum / totalMag : 0
    contours.spectralFlux[i] = fluxSum
    const avgMag = totalMag / Math.max(1, bins)
    contours.spectralContrast[i] = avgMag > 0.0001 ? Math.min(10, peakMax / avgMag) : 1.0
    contours.vocalPresence[i] = totalMag > 0.0001 ? Math.min(1, (vocalMidSum / totalMag) * 2.4) : 0
    contours.harmonicSustain[i] = totalMag > 0.0001 ? Math.min(1, steadyBinEnergy / totalMag) : 0.5

    if (onProgress && i % reportStep === 0) {
      onProgress(20 + (i / numFrames) * 65)
    }
  }

  const fps = sampleRate / hopSize
  const tempo = detectTempoAndBeats(contours.spectralFlux, fps, dur, meta?.cloudBpm || 0)
  const onsets = detectOnsets(contours, fps)
  const playbackEnvelopes = buildPlaybackEnvelopes(contours, fps, dur)
  const waveformSilhouette = buildWaveformSilhouette(contours.rms, dur, 160)

  // Compute rich summary statistics
  let maxRms = 0.0001
  let maxBass = 0.0001
  let maxSub = 0.0001
  let maxFlux = 0.0001
  let sumRms = 0
  let sumBass = 0
  let sumSub = 0
  let sumVocalMid = 0
  let sumTreble = 0
  let sumFlux = 0
  let sumZcr = 0
  let sumVocPres = 0
  let sumSustain = 0
  let sumCentroid = 0
  let validCentroid = 0

  for (let i = 0; i < numFrames; i++) {
    const r = contours.rms[i]
    const b = contours.bass[i]
    const sb = contours.subBass[i]
    const fl = contours.spectralFlux[i]
    if (r > maxRms) maxRms = r
    if (b > maxBass) maxBass = b
    if (sb > maxSub) maxSub = sb
    if (fl > maxFlux) maxFlux = fl
    sumRms += r
    sumBass += b
    sumSub += sb
    sumVocalMid += contours.vocalMid[i]
    sumTreble += contours.treble[i]
    sumFlux += fl
    sumZcr += contours.zcr[i]
    sumVocPres += contours.vocalPresence[i]
    sumSustain += contours.harmonicSustain[i]
    if (contours.spectralCentroid[i] > 50) {
      sumCentroid += contours.spectralCentroid[i]
      validCentroid++
    }
  }

  const avgRms = sumRms / numFrames / maxRms
  let rmsVarSum = 0
  let minNorm = 1
  let maxNorm = 0
  for (let i = 0; i < numFrames; i++) {
    const nr = contours.rms[i] / maxRms
    rmsVarSum += (nr - avgRms) * (nr - avgRms)
    if (nr > 0.02 && nr < minNorm) minNorm = nr
    if (nr > maxNorm) maxNorm = nr
  }

  const stats = {
    avgTempo: tempo.bpm,
    avgRms,
    rmsVariance: rmsVarSum / numFrames,
    dynamicRange: maxNorm - minNorm,
    crestFactor: sumRms > 0.0001 ? maxRms / (sumRms / numFrames) : 1.5,
    warmthRatio: sumBass / numFrames / Math.max(0.001, (sumVocalMid + sumTreble) / numFrames),
    subPunchRatio: sumSub / numFrames / Math.max(0.001, maxSub),
    harmonicSustainAvg: sumSustain / numFrames,
    fluxP90: Math.min(1, (sumFlux / numFrames / maxFlux) * 2.2),
    avgZcrRaw: sumZcr / numFrames,
    avgSpectralCentroidHz: validCentroid > 0 ? sumCentroid / validCentroid : 1800,
    avgBassEnergy: sumBass / numFrames / maxBass,
    avgVocalRatio: sumVocPres / numFrames,
    onsetDensity: dur > 0 ? onsets.length / dur : 0,
    duration: dur,
    genreHint: meta?.genreHint || null
  }

  if (onProgress) onProgress(100)

  return {
    bpm: tempo.bpm,
    beatGrid: tempo.beatGrid,
    beatConfidence: tempo.beatConfidence,
    duration: dur,
    contours,
    playbackEnvelopes,
    waveformSilhouette,
    onsets,
    stats,
    sampleRate,
    hopSize
  }
}

// Worker runtime listener
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = (event) => {
    const { id, channelData, sampleRate, duration, meta } = event.data
    try {
      const result = analyzePcmSync(channelData, sampleRate, duration, meta, (pct) => {
        self.postMessage({ id, type: 'progress', pct })
      })
      // Drop heavy high-fps contours before posting across Worker boundary unless needed;
      // keep 20Hz playbackEnvelopes + waveformSilhouette + discrete onsets + beatGrid!
      const lightweightResult = {
        bpm: result.bpm,
        beatGrid: result.beatGrid,
        beatConfidence: result.beatConfidence,
        duration: result.duration,
        playbackEnvelopes: result.playbackEnvelopes,
        waveformSilhouette: result.waveformSilhouette,
        onsets: result.onsets,
        stats: result.stats,
        sampleRate: result.sampleRate,
        hopSize: result.hopSize
      }
      self.postMessage(
        { id, type: 'done', result: lightweightResult },
        [
          lightweightResult.playbackEnvelopes.rms.buffer,
          lightweightResult.playbackEnvelopes.subBass.buffer,
          lightweightResult.playbackEnvelopes.bass.buffer,
          lightweightResult.playbackEnvelopes.vocalMid.buffer,
          lightweightResult.playbackEnvelopes.treble.buffer,
          lightweightResult.playbackEnvelopes.flux.buffer,
          lightweightResult.playbackEnvelopes.vocalPresence.buffer,
          lightweightResult.playbackEnvelopes.harmonicSustain.buffer
        ]
      )
    } catch (err) {
      self.postMessage({ id, type: 'error', error: err?.message || String(err) })
    }
  }
}
