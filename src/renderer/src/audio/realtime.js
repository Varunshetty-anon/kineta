// Real-time features from an AnalyserNode: bands, onsets, tempo + beat PLL.
// Used for Live mode (system audio) and as a fallback while a track is still analyzing.
export class Realtime {
  constructor(analyser) {
    this.an = analyser
    this.n = analyser.frequencyBinCount
    this.db = new Float32Array(this.n)
    this.time = new Float32Array(analyser.fftSize)
    const sr = analyser.context.sampleRate
    const binHz = sr / analyser.fftSize
    this.MB = 32
    this.edges = []
    for (let i = 0; i <= this.MB; i++) this.edges.push(Math.max(1, Math.round((30 * Math.pow(12000 / 30, i / this.MB)) / binHz)))
    this.bandIdx = (hz) => this.edges.findIndex((e) => e * binHz >= hz)
    this.kickB = this.bandIdx(140)
    this.midA = this.bandIdx(900)
    this.midB = this.bandIdx(4000)
    this.highA = this.bandIdx(4000)
    this.prev = new Float32Array(this.MB)
    this.cur = new Float32Array(this.MB)
    this.maxes = { rms: 0.05, sub: 0.5, bass: 0.5, mid: 0.3, high: 0.2, flux: 1, kick: 0.5, snare: 0.5 }
    this.fluxHist = new Float32Array(600)
    this.hi = 0
    this.lastOnset = 0
    this.bpm = 120
    this.phase = 0
    this.beatN = 0
    this.lastTempoCalc = 0
    this.energySlow = 0
    this.energyLong = 0
    this.out = { rms: 0, sub: 0, bass: 0, mid: 0, high: 0, kick: 0, snare: 0, flux: 0, energy: 0, vocal: 0, beat: 0, beatPhase: 0, beatN: 0, bpm: 120, onset: false, kickOnset: false }
    this.lastT = performance.now()
  }

  norm(key, v, decay) {
    const m = this.maxes
    m[key] = Math.max(v, m[key] * decay, 1e-4)
    return Math.min(1, v / m[key])
  }

  update() {
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastT) / 1000)
    this.lastT = now
    this.an.getFloatFrequencyData(this.db)
    this.an.getFloatTimeDomainData(this.time)
    let sq = 0
    for (let i = 0; i < this.time.length; i++) sq += this.time[i] * this.time[i]
    const rms = Math.sqrt(sq / this.time.length)
    let flux = 0
    let kf = 0
    let sf = 0
    for (let b = 0; b < this.MB; b++) {
      let e = 0
      const a = this.edges[b]
      const z = Math.max(a + 1, this.edges[b + 1])
      for (let k = a; k < z; k++) e += Math.pow(10, this.db[k] / 10)
      const lm = Math.log1p(1e4 * Math.sqrt(e / (z - a)))
      this.cur[b] = lm
      const d = lm - this.prev[b]
      if (d > 0) {
        flux += d
        if (b < this.kickB) kf += d
        else if (b >= this.midA) sf += d
      }
    }
    const band = (a, z) => {
      let s = 0
      for (let b = a; b < z; b++) s += this.cur[b]
      return s / Math.max(1, z - a)
    }
    this.prev.set(this.cur)
    const decay = Math.pow(0.5, dt / 8)
    const o = this.out
    o.rms = this.norm('rms', rms, decay)
    o.sub = this.norm('sub', band(0, Math.max(1, this.kickB - 2)), decay)
    o.bass = this.norm('bass', band(0, this.kickB), decay)
    o.mid = this.norm('mid', band(this.midA, this.midB), decay)
    o.high = this.norm('high', band(this.highA, this.MB), decay)
    o.flux = this.norm('flux', flux, decay)
    const kick = this.norm('kick', kf, decay)
    const snare = this.norm('snare', sf, decay)
    o.kick = Math.max(kick, o.kick * Math.pow(0.5, dt / 0.06))
    o.snare = Math.max(snare, o.snare * Math.pow(0.5, dt / 0.05))
    o.vocal = o.mid * 0.8
    this.energySlow += (o.rms - this.energySlow) * (1 - Math.exp(-dt / 0.6))
    this.energyLong += (o.rms - this.energyLong) * (1 - Math.exp(-dt / 12))
    o.energy = this.energySlow
    o.energyLong = this.energyLong

    // onset history for tempo
    this.fluxHist[this.hi % this.fluxHist.length] = flux
    this.hi++
    const hist = this.fluxHist
    let mean = 0
    const L = Math.min(this.hi, 60)
    for (let i = 1; i <= L; i++) mean += hist[(this.hi - i + hist.length * 4) % hist.length]
    mean /= L
    o.onset = false
    o.kickOnset = false
    if (flux > mean * 1.6 && now - this.lastOnset > 110 && rms > 0.005) {
      o.onset = true
      o.kickOnset = kick > 0.55
      this.lastOnset = now
    }

    // tempo every 1.5s via autocorrelation of flux history (frame-rate domain)
    if (now - this.lastTempoCalc > 1500 && this.hi > 300) {
      this.lastTempoCalc = now
      const fps = 1 / Math.max(0.008, dt)
      const N = Math.min(this.hi, hist.length)
      const seq = new Float32Array(N)
      let m = 0
      for (let i = 0; i < N; i++) {
        seq[i] = hist[(this.hi - N + i + hist.length * 4) % hist.length]
        m += seq[i]
      }
      m /= N
      for (let i = 0; i < N; i++) seq[i] = Math.max(0, seq[i] - m)
      let best = 0
      let bestLag = 0
      const lagMin = Math.floor((fps * 60) / 180)
      const lagMax = Math.ceil((fps * 60) / 70)
      for (let lag = lagMin; lag <= lagMax; lag++) {
        let acc = 0
        for (let i = 0; i + lag < N; i++) acc += seq[i] * seq[i + lag]
        const bpm = (fps * 60) / lag
        acc *= Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.8, 2))
        if (acc > best) {
          best = acc
          bestLag = lag
        }
      }
      if (bestLag) {
        const est = (fps * 60) / bestLag
        this.bpm += (est - this.bpm) * 0.35
      }
    }
    // beat PLL
    this.phase += dt * (this.bpm / 60)
    if (o.kickOnset) {
      const err = this.phase - Math.round(this.phase)
      if (Math.abs(err) < 0.3) this.phase -= err * 0.35
    }
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase)
      this.beatN++
    }
    o.beatPhase = this.phase
    o.beatN = this.beatN
    o.bpm = this.bpm
    o.beat = Math.exp(-(this.phase * 60) / this.bpm / 0.11)
    return o
  }
}
