// Pure DSP analysis core. Runs in a worker (and in Node for tests).
// Input: mono Float32Array at `sr` Hz. Output: tempo/beat grid, downbeats, sections,
// key, mood descriptors and playback envelopes used by the show and the DJ.

export const ENV_FPS = 60

// ------------------------------------------------------------------ FFT
function makeFFT(N) {
  const levels = Math.log2(N) | 0
  const rev = new Uint32Array(N)
  for (let i = 0; i < N; i++) {
    let r = 0
    for (let b = 0; b < levels; b++) if (i & (1 << b)) r |= 1 << (levels - 1 - b)
    rev[i] = r
  }
  const cos = new Float32Array(N / 2)
  const sin = new Float32Array(N / 2)
  for (let i = 0; i < N / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / N)
    sin[i] = -Math.sin((2 * Math.PI * i) / N)
  }
  const win = new Float32Array(N)
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1))
  const re = new Float32Array(N)
  const im = new Float32Array(N)
  const mag = new Float32Array(N / 2)
  return function fft(x, off) {
    const len = x.length
    for (let i = 0; i < N; i++) {
      const j = rev[i]
      const idx = off + j
      re[i] = idx < len && idx >= 0 ? x[idx] * win[j] : 0
      im[i] = 0
    }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1
      const step = N / size
      for (let i = 0; i < N; i += size) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const a = i + k
          const b = a + half
          const wr = cos[t]
          const wi = sin[t]
          const tr = wr * re[b] - wi * im[b]
          const ti = wr * im[b] + wi * re[b]
          re[b] = re[a] - tr
          im[b] = im[a] - ti
          re[a] += tr
          im[a] += ti
        }
      }
    }
    for (let k = 0; k < N / 2; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k])
    return mag
  }
}

// ------------------------------------------------------------------ helpers
function percentile(arr, p) {
  const a = Array.from(arr).filter((v) => Number.isFinite(v))
  if (!a.length) return 0
  a.sort((x, y) => x - y)
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))]
}

function normalizeRobust(arr, lo = 0.05, hi = 0.98) {
  const a = percentile(arr, lo)
  const b = percentile(arr, hi)
  const out = new Float32Array(arr.length)
  const span = Math.max(1e-9, b - a)
  for (let i = 0; i < arr.length; i++) out[i] = Math.min(1, Math.max(0, (arr[i] - a) / span))
  return out
}

function smooth(arr, radius) {
  if (radius < 1) return Float32Array.from(arr)
  const n = arr.length
  const out = new Float32Array(n)
  let acc = 0
  let count = 0
  for (let i = 0; i < Math.min(n, radius); i++) {
    acc += arr[i]
    count++
  }
  for (let i = 0; i < n; i++) {
    const add = i + radius
    const rem = i - radius - 1
    if (add < n) {
      acc += arr[add]
      count++
    }
    if (rem >= 0) {
      acc -= arr[rem]
      count--
    }
    out[i] = acc / Math.max(1, count)
  }
  return out
}

// eslint-disable-next-line no-unused-vars -- kept for envelope re-timing experiments
function resample(arr, srcFps, dstFps, duration) {
  const n = Math.max(1, Math.ceil(duration * dstFps))
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = (i / dstFps) * srcFps
    const i0 = Math.floor(t)
    const f = t - i0
    const a = arr[Math.min(arr.length - 1, i0)] || 0
    const b = arr[Math.min(arr.length - 1, i0 + 1)] || 0
    out[i] = a + (b - a) * f
  }
  return out
}

function mean(arr, s = 0, e = arr.length) {
  let acc = 0
  const a = Math.max(0, s | 0)
  const b = Math.min(arr.length, e | 0)
  for (let i = a; i < b; i++) acc += arr[i]
  return b > a ? acc / (b - a) : 0
}

// ------------------------------------------------------------------ tempo
function estimateTempo(onset, fps, hintBpm = 0) {
  const n = onset.length
  const minBpm = 58
  const maxBpm = 205
  const minLag = Math.floor((fps * 60) / maxBpm)
  const maxLag = Math.ceil((fps * 60) / minBpm)
  const win = Math.min(n, Math.floor(fps * 120))
  // analyze several windows across the track and accumulate
  const ac = new Float64Array(maxLag * 2 + 2)
  const starts = []
  if (n <= win) starts.push(0)
  else for (let s = 0; s + win <= n; s += Math.floor(win / 2)) starts.push(s)
  for (const s of starts) {
    for (let lag = minLag; lag <= Math.min(maxLag * 2, win - 1); lag++) {
      let acc = 0
      for (let i = s; i < s + win - lag; i++) acc += onset[i] * onset[i + lag]
      ac[lag] += acc
    }
  }
  let best = -1
  let bestLag = Math.round((fps * 60) / 120)
  const score = (lag) => {
    const bpm = (fps * 60) / lag
    // log-normal tempo prior centered on 118 BPM (perceptual preference)
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 118) / 0.9, 2))
    let s = ac[lag] + 0.5 * (ac[lag * 2] || 0) + 0.33 * (ac[Math.round(lag * 1.5)] || 0)
    let h = 1
    if (hintBpm > 50) {
      const r = bpm / hintBpm
      if (Math.abs(r - 1) < 0.03) h = 1.6
      else if (Math.abs(r - 2) < 0.05 || Math.abs(r - 0.5) < 0.03) h = 1.1
    }
    return s * prior * h
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    const s = score(lag)
    if (s > best) {
      best = s
      bestLag = lag
    }
  }
  // parabolic refinement on raw autocorrelation
  const y0 = ac[bestLag - 1] || 0
  const y1 = ac[bestLag]
  const y2 = ac[bestLag + 1] || 0
  const denom = y0 - 2 * y1 + y2
  const delta = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom)) : 0
  const lag = bestLag + delta
  return (fps * 60) / lag
}

// Ellis (2007) dynamic-programming beat tracker
function trackBeats(onset, fps, bpm) {
  const n = onset.length
  const period = (fps * 60) / bpm
  // local score: onset envelope convolved with a gaussian of width ~period/32
  const sigma = Math.max(1, period / 16)
  const radius = Math.ceil(sigma * 3)
  const kernel = []
  for (let k = -radius; k <= radius; k++) kernel.push(Math.exp(-0.5 * (k / sigma) ** 2))
  const local = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let acc = 0
    for (let k = -radius; k <= radius; k++) {
      const j = i + k
      if (j >= 0 && j < n) acc += onset[j] * kernel[k + radius]
    }
    local[i] = acc
  }
  const std = Math.sqrt(mean(local.map((v) => v * v))) || 1
  for (let i = 0; i < n; i++) local[i] /= std

  const tightness = 300
  const score = new Float32Array(n)
  const back = new Int32Array(n).fill(-1)
  const lo = Math.round(period * 0.5)
  const hi = Math.round(period * 2)
  for (let t = 0; t < n; t++) {
    let bestV = -Infinity
    let bestI = -1
    for (let tau = t - hi; tau <= t - lo; tau++) {
      if (tau < 0) continue
      const d = Math.log((t - tau) / period)
      const v = score[tau] - tightness * d * d
      if (v > bestV) {
        bestV = v
        bestI = tau
      }
    }
    score[t] = local[t] + (bestI >= 0 ? Math.max(0, bestV) : 0)
    back[t] = bestI
  }
  // start backtracking from the best score within the last period
  let end = n - 1
  let bestEnd = -Infinity
  for (let t = Math.max(0, n - Math.ceil(period * 2)); t < n; t++) {
    if (score[t] > bestEnd) {
      bestEnd = score[t]
      end = t
    }
  }
  const beats = []
  let t = end
  while (t >= 0) {
    beats.push(t)
    t = back[t]
  }
  beats.reverse()
  return beats
}

// sub-frame refine a beat to the local onset peak (parabolic)
function refineFrame(onset, f) {
  const i = Math.round(f)
  let best = i
  for (let k = i - 2; k <= i + 2; k++) if (onset[k] > (onset[best] ?? -1)) best = k
  const y0 = onset[best - 1] ?? 0
  const y1 = onset[best] ?? 0
  const y2 = onset[best + 1] ?? 0
  const d = y0 - 2 * y1 + y2
  return best + (d !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / d)) : 0)
}

function fitGrid(beatTimes, duration) {
  // least squares: t_i = t0 + i * T
  const n = beatTimes.length
  if (n < 8) return null
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  for (let i = 0; i < n; i++) {
    sx += i
    sy += beatTimes[i]
    sxx += i * i
    sxy += i * beatTimes[i]
  }
  const T = (n * sxy - sx * sy) / (n * sxx - sx * sx)
  const t0 = (sy - T * sx) / n
  let err = 0
  for (let i = 0; i < n; i++) err += (beatTimes[i] - (t0 + i * T)) ** 2
  const rms = Math.sqrt(err / n)
  let first = t0
  while (first - T >= -0.02) first -= T
  const grid = []
  for (let t = first; t < duration; t += T) if (t >= 0) grid.push(t)
  return { T, t0: first, rms, grid }
}

// ------------------------------------------------------------------ key
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
// Camelot wheel numbers indexed by tonic pitch class
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10]

function corr(a, b) {
  const ma = mean(a)
  const mb = mean(b)
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb)
    da += (a[i] - ma) ** 2
    db += (b[i] - mb) ** 2
  }
  return num / Math.sqrt(da * db || 1)
}

function detectKey(chromaAvg) {
  let best = { r: -2, tonic: 0, mode: 'major' }
  for (let tonic = 0; tonic < 12; tonic++) {
    const rot = new Array(12)
    for (let i = 0; i < 12; i++) rot[i] = chromaAvg[(i + tonic) % 12]
    const rM = corr(rot, MAJOR)
    const rm = corr(rot, MINOR)
    if (rM > best.r) best = { r: rM, tonic, mode: 'major' }
    if (rm > best.r) best = { r: rm, tonic, mode: 'minor' }
  }
  const num = best.mode === 'major' ? CAMELOT_MAJOR[best.tonic] : CAMELOT_MINOR[best.tonic]
  return {
    key: `${NOTE[best.tonic]}${best.mode === 'minor' ? 'm' : ''}`,
    tonic: best.tonic,
    mode: best.mode,
    camelot: `${num}${best.mode === 'major' ? 'B' : 'A'}`,
    camelotNum: num,
    keyConfidence: best.r
  }
}

// ------------------------------------------------------------------ main
export function analyzePcm(pcm, sr, opts = {}) {
  const progress = opts.onProgress || (() => {})
  const duration = pcm.length / sr

  // ---------- pass A: fine envelopes (N=1024, hop=256)
  const NA = 1024
  const HA = 256
  const fpsA = sr / HA
  const framesA = Math.max(1, Math.floor((pcm.length - NA) / HA) + 1)
  const fftA = makeFFT(NA)
  const binHz = sr / NA
  const bin = (hz) => Math.max(1, Math.min(NA / 2 - 1, Math.round(hz / binHz)))
  const bands = {
    sub: [bin(25), bin(70)],
    bass: [bin(70), bin(250)],
    lowmid: [bin(250), bin(1000)],
    mid: [bin(1000), bin(4000)],
    high: [bin(4000), bin(10000)]
  }
  const env = {
    rms: new Float32Array(framesA),
    sub: new Float32Array(framesA),
    bass: new Float32Array(framesA),
    lowmid: new Float32Array(framesA),
    mid: new Float32Array(framesA),
    high: new Float32Array(framesA),
    flux: new Float32Array(framesA),
    kickFlux: new Float32Array(framesA),
    snareFlux: new Float32Array(framesA),
    centroid: new Float32Array(framesA),
    flatness: new Float32Array(framesA)
  }
  // mel-like log-spaced bands for a balanced onset function (hats must not dominate)
  const MB = 40
  const melEdges = []
  for (let i = 0; i <= MB; i++) melEdges.push(Math.max(1, Math.round((30 * Math.pow(10000 / 30, i / MB)) / binHz)))
  const kickBands = melEdges.findIndex((e) => e * binHz > 150)
  const snareLoB = melEdges.findIndex((e) => e * binHz > 1500)
  const snareHiB = melEdges.findIndex((e) => e * binHz > 8000)
  let prevLog = new Float32Array(MB)
  const curLog = new Float32Array(MB)
  for (let f = 0; f < framesA; f++) {
    const off = f * HA
    let sq = 0
    for (let i = 0; i < NA; i++) {
      const v = pcm[off + i] || 0
      sq += v * v
    }
    env.rms[f] = Math.sqrt(sq / NA)
    const mag = fftA(pcm, off)
    const bandE = (r) => {
      let acc = 0
      for (let k = r[0]; k < r[1]; k++) acc += mag[k] * mag[k]
      return Math.sqrt(acc / Math.max(1, r[1] - r[0]))
    }
    env.sub[f] = bandE(bands.sub)
    env.bass[f] = bandE(bands.bass)
    env.lowmid[f] = bandE(bands.lowmid)
    env.mid[f] = bandE(bands.mid)
    env.high[f] = bandE(bands.high)
    let flux = 0
    let kf = 0
    let sf = 0
    let num = 0
    let den = 0
    let logSum = 0
    let linSum = 0
    const flatLo = bin(300)
    const flatHi = bin(6000)
    for (let b = 0; b < MB; b++) {
      let e = 0
      const hiK = Math.max(melEdges[b] + 1, melEdges[b + 1])
      for (let k = melEdges[b]; k < hiK; k++) e += mag[k] * mag[k]
      const lm = Math.log1p(1000 * Math.sqrt(e / (hiK - melEdges[b])))
      curLog[b] = lm
      const d = lm - prevLog[b]
      if (d > 0) {
        flux += d
        if (b < kickBands) kf += d
        else if (b >= snareLoB && b < snareHiB) sf += d
      }
    }
    for (let k = 1; k < NA / 2; k++) {
      const m = mag[k]
      num += k * m
      den += m
      if (k >= flatLo && k < flatHi) {
        logSum += Math.log(m + 1e-9)
        linSum += m
      }
    }
    const cnt = flatHi - flatLo
    env.flatness[f] = linSum > 0 ? Math.exp(logSum / cnt) / (linSum / cnt) : 1
    env.flux[f] = flux
    env.kickFlux[f] = kf
    env.snareFlux[f] = sf
    env.centroid[f] = den > 0 ? (num / den) * binHz : 0
    prevLog.set(curLog)
    if ((f & 2047) === 0) progress(0.05 + 0.45 * (f / framesA), 'spectrum')
  }

  // onset strength envelope (mean-removed, half-wave rectified, normalized)
  const fluxSm = smooth(env.flux, 1)
  const local = smooth(env.flux, Math.round(fpsA * 0.5))
  const onset = new Float32Array(framesA)
  for (let i = 0; i < framesA; i++) onset[i] = Math.max(0, fluxSm[i] - local[i])
  const onsetStd = Math.sqrt(mean(onset.map((v) => v * v))) || 1
  for (let i = 0; i < framesA; i++) onset[i] /= onsetStd
  progress(0.55, 'tempo')

  // ---------- tempo + beats
  const hint = opts.hintBpm || 0
  let bpm = estimateTempo(onset, fpsA, hint)
  const beatFrames = trackBeats(onset, fpsA, bpm).map((f) => refineFrame(onset, f))
  let beatTimes = beatFrames.map((f) => (f * HA + NA / 2) / sr)
  const grid = fitGrid(beatTimes, duration)
  let gridLocked = false
  if (grid && grid.rms < 0.022) {
    bpm = 60 / grid.T
    beatTimes = grid.grid
    gridLocked = true
  } else if (beatTimes.length > 4) {
    const ibis = []
    for (let i = 1; i < beatTimes.length; i++) ibis.push(beatTimes[i] - beatTimes[i - 1])
    bpm = 60 / percentile(ibis, 0.5)
  }
  progress(0.65, 'beats')

  // ---------- downbeats: phase whose beats carry most kick energy + low-end change
  const atFrame = (arr, t) => arr[Math.min(arr.length - 1, Math.max(0, Math.round((t * sr - NA / 2) / HA)))] || 0
  const phaseScore = [0, 0, 0, 0]
  for (let i = 0; i < beatTimes.length; i++) {
    const t = beatTimes[i]
    const k = atFrame(env.kickFlux, t) + 0.5 * atFrame(env.sub, t)
    const h = atFrame(env.snareFlux, t)
    phaseScore[i % 4] += k - 0.35 * h
  }
  // harmonic changes tend to happen on downbeats as well (computed later w/ chroma)
  let downPhase = phaseScore.indexOf(Math.max(...phaseScore))

  // ---------- pass B: chroma + timbre (N=4096, hop=2048)
  const NB = 4096
  const HB = 2048
  const framesB = Math.max(1, Math.floor((pcm.length - NB) / HB) + 1)
  const fftB = makeFFT(NB)
  const binHzB = sr / NB
  const chroma = new Array(framesB)
  const timbre = new Array(framesB)
  const TB = 16
  const timbreEdges = []
  for (let i = 0; i <= TB; i++) timbreEdges.push(Math.round((40 * Math.pow(10000 / 40, i / TB)) / binHzB))
  const pitchClassOfBin = new Int8Array(NB / 2).fill(-1)
  for (let k = 1; k < NB / 2; k++) {
    const hz = k * binHzB
    if (hz < 55 || hz > 4200) continue
    const midi = 69 + 12 * Math.log2(hz / 440)
    pitchClassOfBin[k] = ((Math.round(midi) % 12) + 12) % 12
  }
  const chromaAvg = new Float64Array(12)
  for (let f = 0; f < framesB; f++) {
    const mag = fftB(pcm, f * HB)
    const c = new Float32Array(12)
    for (let k = 1; k < NB / 2; k++) {
      const pc = pitchClassOfBin[k]
      if (pc >= 0) c[pc] += mag[k] * mag[k]
    }
    let cmax = 1e-9
    for (let i = 0; i < 12; i++) {
      c[i] = Math.sqrt(c[i])
      if (c[i] > cmax) cmax = c[i]
    }
    let w = 0
    for (let i = 0; i < 12; i++) w += c[i]
    for (let i = 0; i < 12; i++) {
      chromaAvg[i] += c[i]
      c[i] /= cmax
    }
    chroma[f] = c
    const tb = new Float32Array(TB)
    for (let b = 0; b < TB; b++) {
      let acc = 0
      for (let k = timbreEdges[b]; k < Math.max(timbreEdges[b] + 1, timbreEdges[b + 1]); k++) acc += mag[k] * mag[k]
      tb[b] = Math.log1p(acc)
    }
    timbre[f] = tb
    if ((f & 127) === 0) progress(0.65 + 0.15 * (f / framesB), 'harmony')
    void w
  }
  const keyInfo = detectKey(Array.from(chromaAvg))

  // ---------- bars & structural segmentation
  const beats = beatTimes
  const beatCount = beats.length
  // chroma-change support for downbeat phase
  const chromaAt = (t) => chroma[Math.min(framesB - 1, Math.max(0, Math.floor((t * sr) / HB)))] || new Float32Array(12)
  const phaseHarm = [0, 0, 0, 0]
  for (let i = 1; i < beatCount; i++) {
    const a = chromaAt(beats[i - 1] + 0.05)
    const b = chromaAt(beats[i] + 0.05)
    let d = 0
    for (let k = 0; k < 12; k++) d += Math.abs(a[k] - b[k])
    phaseHarm[i % 4] += d
  }
  const pk = phaseScore.map((v, i) => v / (Math.max(...phaseScore.map(Math.abs)) || 1) + 0.6 * (phaseHarm[i] / (Math.max(...phaseHarm) || 1)))
  downPhase = pk.indexOf(Math.max(...pk))
  const downbeats = []
  for (let i = downPhase; i < beatCount; i += 4) downbeats.push(beats[i])

  // per-bar features
  const bars = []
  for (let i = 0; i < downbeats.length; i++) {
    const s = downbeats[i]
    const e = i + 1 < downbeats.length ? downbeats[i + 1] : Math.min(duration, s + (60 / bpm) * 4)
    bars.push({ s, e })
  }
  const fA = (t) => Math.max(0, Math.min(framesA - 1, Math.round((t * sr - NA / 2) / HA)))
  const fB = (t) => Math.max(0, Math.min(framesB - 1, Math.floor((t * sr) / HB)))
  const nRms = normalizeRobust(env.rms, 0.02, 0.99)
  const nSub = normalizeRobust(env.sub, 0.02, 0.99)
  const nBass = normalizeRobust(env.bass, 0.02, 0.99)
  const nMid = normalizeRobust(env.mid, 0.02, 0.99)
  const nHigh = normalizeRobust(env.high, 0.02, 0.99)
  const nFlux = normalizeRobust(smooth(env.flux, 2), 0.02, 0.995)
  const nKick = normalizeRobust(env.kickFlux, 0.05, 0.995)
  const nSnare = normalizeRobust(env.snareFlux, 0.05, 0.995)
  const barFeat = bars.map((b) => {
    const a = fA(b.s)
    const z = Math.max(a + 1, fA(b.e))
    const ba = fB(b.s)
    const bz = Math.max(ba + 1, fB(b.e))
    const tv = new Float32Array(TB + 12)
    for (let f = ba; f < bz; f++) {
      for (let k = 0; k < TB; k++) tv[k] += timbre[f][k]
      for (let k = 0; k < 12; k++) tv[TB + k] += chroma[f][k] * 1.2
    }
    for (let k = 0; k < tv.length; k++) tv[k] /= bz - ba
    return {
      rms: mean(nRms, a, z),
      sub: mean(nSub, a, z),
      bass: mean(nBass, a, z),
      mid: mean(nMid, a, z),
      high: mean(nHigh, a, z),
      flux: mean(nFlux, a, z),
      kick: mean(nKick, a, z),
      vec: tv
    }
  })
  // standardize timbre vectors
  if (barFeat.length) {
    const D = barFeat[0].vec.length
    for (let k = 0; k < D; k++) {
      let m = 0
      for (const b of barFeat) m += b.vec[k]
      m /= barFeat.length
      let v = 0
      for (const b of barFeat) v += (b.vec[k] - m) ** 2
      const sd = Math.sqrt(v / barFeat.length) || 1
      for (const b of barFeat) b.vec[k] = (b.vec[k] - m) / sd
    }
  }
  const nb = barFeat.length
  const cos = (a, b) => {
    let d = 0
    let na = 0
    let nbb = 0
    for (let k = 0; k < a.length; k++) {
      d += a[k] * b[k]
      na += a[k] * a[k]
      nbb += b[k] * b[k]
    }
    return d / Math.sqrt(na * nbb || 1)
  }
  // checkerboard novelty on bar self-similarity + energy jumps
  const L = 4
  const novelty = new Float32Array(nb)
  for (let i = 1; i < nb; i++) {
    let acc = 0
    let cnt = 0
    for (let a = -L; a < L; a++) {
      for (let b = -L; b < L; b++) {
        const ia = i + a
        const ib = i + b
        if (ia < 0 || ib < 0 || ia >= nb || ib >= nb) continue
        const sign = (a < 0) === (b < 0) ? 1 : -1
        const w = Math.exp(-((a + 0.5) ** 2 + (b + 0.5) ** 2) / (2 * (L * 0.6) ** 2))
        acc += sign * w * cos(barFeat[ia].vec, barFeat[ib].vec)
        cnt += w
      }
    }
    const before = (k) => mean(barFeat.slice(Math.max(0, i - 2), i).map((x) => x[k]))
    const after = (k) => mean(barFeat.slice(i, Math.min(nb, i + 2)).map((x) => x[k]))
    const ej = Math.abs(after('rms') - before('rms')) + 0.7 * Math.abs(after('bass') - before('bass'))
    novelty[i] = Math.max(0, acc / (cnt || 1)) + 1.4 * ej
  }
  progress(0.85, 'structure')

  // peak picking with phrase prior (boundaries love multiples of 4/8 bars)
  const boundaries = [0]
  const nNov = normalizeRobust(novelty, 0.1, 0.99)
  const cand = []
  for (let i = 2; i < nb - 1; i++) {
    if (nNov[i] >= nNov[i - 1] && nNov[i] >= nNov[i + 1]) {
      const phraseBonus = i % 8 === 0 ? 0.22 : i % 4 === 0 ? 0.12 : 0
      cand.push({ i, v: nNov[i] + phraseBonus })
    }
  }
  cand.sort((a, b) => b.v - a.v)
  const minLen = 4
  const maxSections = Math.max(6, Math.round(duration / 14))
  for (const c of cand) {
    if (c.v < 0.38) break
    if (boundaries.every((b) => Math.abs(b - c.i) >= minLen)) boundaries.push(c.i)
    if (boundaries.length >= maxSections) break
  }
  boundaries.sort((a, b) => a - b)
  // split very long segments on phrase lines (16 bars) so shows keep evolving
  const finalB = []
  for (let k = 0; k < boundaries.length; k++) {
    const s = boundaries[k]
    const e = k + 1 < boundaries.length ? boundaries[k + 1] : nb
    finalB.push(s)
    for (let x = s + 16; x < e - 6; x += 16) finalB.push(x)
  }

  // segment descriptors
  const segs = []
  for (let k = 0; k < finalB.length; k++) {
    const s = finalB[k]
    const e = k + 1 < finalB.length ? finalB[k + 1] : nb
    if (e <= s) continue
    const slice = barFeat.slice(s, e)
    const m = (key) => mean(slice.map((x) => x[key]))
    const half = Math.max(1, Math.floor(slice.length / 2))
    const rise =
      mean(slice.slice(half).map((x) => x.high + x.flux)) - mean(slice.slice(0, half).map((x) => x.high + x.flux))
    segs.push({
      startBar: s,
      endBar: e,
      start: s === 0 ? 0 : bars[s].s,
      end: e >= nb ? duration : bars[e].s,
      energy: m('rms') * 0.55 + m('bass') * 0.25 + m('flux') * 0.2,
      bass: m('bass') * 0.6 + m('sub') * 0.4,
      high: m('high'),
      kick: m('kick'),
      mid: m('mid'),
      rise
    })
  }
  const energies = segs.map((s) => s.energy)
  const eLo = percentile(energies, 0.25)
  const eHi = percentile(energies, 0.75)
  const eMax = Math.max(...energies, 1e-6)
  const eMin = Math.min(...energies)
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const prev = segs[i - 1]
    const next = segs[i + 1]
    const rel = (s.energy - eMin) / Math.max(1e-6, eMax - eMin)
    s.level = rel
    let type = 'verse'
    if (i === 0 && rel < 0.55 && s.end - s.start < duration * 0.25) type = 'intro'
    else if (i === segs.length - 1 && (rel < 0.6 || (prev && s.energy < prev.energy * 0.85))) type = 'outro'
    else if (next && next.energy > s.energy * 1.18 && (s.rise > 0.04 || s.bass < next.bass * 0.8) && rel < 0.85) type = 'build'
    else if (s.energy >= eHi && (!prev || prev.energy < s.energy * 0.92 || prev.type === 'build')) type = 'drop'
    else if (s.energy >= eHi) type = 'chorus'
    else if (prev && prev.energy > s.energy * 1.25 && s.energy <= eLo * 1.05) type = 'break'
    else if (s.energy <= eLo) type = 'verse-low'
    s.type = type
  }
  // collapse 'verse-low' into verse/break flavours
  for (const s of segs) if (s.type === 'verse-low') s.type = s.bass < 0.25 ? 'break' : 'verse'
  // a real build is short and rising: long "builds" are verses with a build tail
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i]
    if (s.type !== 'build') continue
    const nBars = s.endBar - s.startBar
    if (nBars <= 8 && s.rise > -0.02) continue
    const tail = s.rise > 0.03 ? 8 : 4
    if (nBars - tail < 4) {
      if (s.rise <= -0.02) s.type = 'verse'
      continue
    }
    const cut = s.endBar - tail
    const head = { ...s, endBar: cut, end: bars[cut].s, type: 'verse' }
    const tailSeg = { ...s, startBar: cut, start: bars[cut].s, type: 'build' }
    segs.splice(i, 1, head, tailSeg)
  }
  // mark peaks: strongest 1-3 drops/choruses
  const peakCands = segs.filter((s) => s.type === 'drop' || s.type === 'chorus').sort((a, b) => b.energy - a.energy)
  peakCands.slice(0, Math.min(3, Math.max(1, Math.round(peakCands.length / 2)))).forEach((s) => (s.isPeak = true))

  // ---------- impacts (accent hits) from onsets
  const impacts = []
  const kickEnv = smooth(nKick, 0)
  const snrEnv = smooth(nSnare, 0)
  let lastT = -1
  for (let i = 2; i < framesA - 2; i++) {
    const v = onset[i]
    if (v < 2.2 || v < onset[i - 1] || v < onset[i + 1]) continue
    const t = (i * HA + NA / 2) / sr
    if (t - lastT < 0.09) continue
    const type = kickEnv[i] > snrEnv[i] * 1.1 ? 'kick' : 'snare'
    impacts.push({ t, s: Math.min(1, v / 6), type })
    lastT = t
  }

  // ---------- playback envelopes @ ENV_FPS (aligned to centre of analysis frames)
  const toEnv = (arr) => {
    const shifted = new Float32Array(Math.ceil(duration * ENV_FPS))
    for (let i = 0; i < shifted.length; i++) {
      const t = i / ENV_FPS
      const f = (t * sr - NA / 2) / HA
      const i0 = Math.max(0, Math.min(arr.length - 1, Math.floor(f)))
      const i1 = Math.min(arr.length - 1, i0 + 1)
      const fr = Math.max(0, Math.min(1, f - i0))
      shifted[i] = arr[i0] + (arr[i1] - arr[i0]) * fr
    }
    return shifted
  }
  const vocalish = new Float32Array(framesA)
  for (let i = 0; i < framesA; i++) vocalish[i] = nMid[i] * (1 - Math.min(1, env.flatness[i] * 2.2))
  const envelopes = {
    fps: ENV_FPS,
    rms: toEnv(nRms),
    sub: toEnv(nSub),
    bass: toEnv(nBass),
    mid: toEnv(nMid),
    high: toEnv(nHigh),
    kick: toEnv(nKick),
    snare: toEnv(nSnare),
    flux: toEnv(nFlux),
    vocal: toEnv(normalizeRobust(smooth(vocalish, 6), 0.05, 0.98)),
    energy: toEnv(normalizeRobust(smooth(env.rms, Math.round(fpsA * 0.4)), 0.02, 0.99))
  }

  // ---------- global descriptors
  const meanRms = mean(env.rms)
  const loudnessDb = 20 * Math.log10(Math.sqrt(mean(env.rms.map((v) => v * v))) + 1e-9)
  const centroidMean = mean(env.centroid)
  const onsetRate = impacts.length / Math.max(1, duration)
  const bassRatio = mean(env.sub.map((v, i) => v + env.bass[i])) / (mean(env.mid) + mean(env.high) + 1e-9)
  const dyn = (() => {
    const e = smooth(nRms, Math.round(fpsA * 2))
    return percentile(e, 0.95) - percentile(e, 0.15)
  })()
  const percussive = mean(nKick) + mean(nSnare)
  const arousal = Math.max(
    0,
    Math.min(1, 0.32 * Math.min(1, (bpm - 60) / 90) + 0.3 * Math.min(1, onsetRate / 4) + 0.22 * mean(nRms) * 1.6 + 0.16 * Math.min(1, percussive * 2.4))
  )
  const brightness = Math.max(0, Math.min(1, (centroidMean - 900) / 2600))
  const valence = Math.max(0, Math.min(1, (keyInfo.mode === 'major' ? 0.62 : 0.38) + (brightness - 0.5) * 0.4))

  const wave = []
  const buckets = 240
  for (let b = 0; b < buckets; b++) {
    const a = Math.floor((b / buckets) * framesA)
    const z = Math.max(a + 1, Math.floor(((b + 1) / buckets) * framesA))
    let pkv = 0
    for (let i = a; i < z; i++) if (nRms[i] > pkv) pkv = nRms[i]
    wave.push(Math.round(pkv * 1000) / 1000)
  }

  progress(1, 'done')
  return {
    version: 3,
    duration,
    bpm: Math.round(bpm * 100) / 100,
    gridLocked,
    beats: Float32Array.from(beats),
    downbeats: Float32Array.from(downbeats),
    sections: segs.map((s) => ({
      start: s.start,
      end: s.end,
      type: s.type,
      level: Math.round(s.level * 1000) / 1000,
      energy: s.energy,
      bass: s.bass,
      high: s.high,
      rise: s.rise,
      bars: s.endBar - s.startBar,
      isPeak: !!s.isPeak
    })),
    impacts,
    envelopes,
    wave,
    ...keyInfo,
    features: {
      loudnessDb,
      meanRms,
      centroid: centroidMean,
      brightness,
      onsetRate,
      bassRatio,
      dynamics: dyn,
      percussive,
      arousal,
      valence
    }
  }
}
