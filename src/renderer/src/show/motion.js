// Motion graphics overlay: vector edit elements in the spirit of Gawx / anime editors.
// Pure 2D strokes and fills (no shadowBlur), redrawn each frame at reduced resolution.
import { clamp } from '../core/util.js'

const rgb = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`

export class MotionLayer {
  constructor(canvas) {
    this.cv = canvas
    this.g = canvas.getContext('2d')
    this.scale = 0.8
    this.slashes = []
    this.sparks = []
    this.rings = []
    this.lastBeat = -1
    this.lastBar = -1
    this.tickerX = 0
    this.seed = 1
  }

  resize() {
    const W = Math.floor(this.cv.clientWidth * this.scale)
    const H = Math.floor(this.cv.clientHeight * this.scale)
    if (this.cv.width !== W || this.cv.height !== H) {
      this.cv.width = W
      this.cv.height = H
    }
  }

  rand() {
    this.seed = (this.seed * 16807) % 2147483647
    return this.seed / 2147483647
  }

  // s: { t, dt, m (motion intensities), beatN, beatPhase, bar, kick, snare, energy, pal, info, lyricOn, burst, blocks, font, upper }
  frame(s) {
    this.resize()
    const g = this.g
    const W = this.cv.width
    const H = this.cv.height
    g.clearRect(0, 0, W, H)
    const m = s.m
    const active = Object.values(m).some((v) => v > 0.02) || s.burst > 0 || s.blocks > 0
    if (!active) return
    const c0 = s.pal.c0
    const c3 = s.pal.c3
    const u = Math.min(W, H) / 1000
    g.lineCap = 'round'

    // events on the beat / bar
    const newBeat = s.beatN !== this.lastBeat
    if (newBeat) {
      this.lastBeat = s.beatN
      if (m.sparks > 0.05 && this.rand() < m.sparks * 0.55) {
        const edge = this.rand()
        const x = edge < 0.5 ? (this.rand() < 0.5 ? 0.06 : 0.94) * W : this.rand() * W
        const y = edge < 0.5 ? this.rand() * H : (this.rand() < 0.5 ? 0.1 : 0.9) * H
        this.sparks.push({ x, y, t: 0, size: (18 + this.rand() * 26) * u })
      }
      if (m.rings > 0.05 && s.beatN % 2 === 0 && this.rand() < m.rings * 0.6) {
        this.rings.push({ x: (0.15 + this.rand() * 0.7) * W, y: (0.15 + this.rand() * 0.7) * H, t: 0 })
      }
    }
    if (m.slash > 0.05 && s.snareHit && this.rand() < m.slash) {
      const ang = (this.rand() < 0.5 ? -1 : 1) * (0.35 + this.rand() * 0.35)
      this.slashes.push({ ang, off: (this.rand() - 0.5) * H * 0.5, t: 0, col: this.rand() < 0.5 ? c3 : c0 })
    }

    // grid (thin, beat-breathing)
    if (m.grid > 0.02) {
      g.strokeStyle = rgb(c3, 0.05 + 0.08 * m.grid * (0.6 + 0.4 * s.beat))
      g.lineWidth = 1
      const step = 80 * u
      g.beginPath()
      for (let x = (s.t * 12 * u) % step; x < W; x += step) {
        g.moveTo(x, 0)
        g.lineTo(x, H)
      }
      for (let y = 0; y < H; y += step) {
        g.moveTo(0, y)
        g.lineTo(W, y)
      }
      g.stroke()
    }

    // speed lines burst (radial manga lines)
    const burst = Math.max(s.burst, m.speed > 0.6 && s.kick > 0.75 ? s.kick * 0.6 : 0)
    if (burst > 0.02 && m.speed > 0.02) {
      const cx = W / 2
      const cy = H / 2
      const n = 72
      const inner = Math.min(W, H) * (s.lyricOn ? 0.42 : 0.26)
      g.fillStyle = rgb([1, 1, 1], 0.35 * burst * m.speed)
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.sin(i * 12.9898) * 0.04
        const len = Math.max(W, H) * (0.4 + 0.5 * Math.abs(Math.sin(i * 78.233 + Math.floor(s.t * 20))))
        const w = (2 + 5 * Math.abs(Math.sin(i * 3.7))) * u
        const r0 = inner + Math.abs(Math.sin(i * 1.3 + s.t * 30)) * 60 * u
        const x0 = cx + Math.cos(a) * r0
        const y0 = cy + Math.sin(a) * r0
        const x1 = cx + Math.cos(a) * (r0 + len)
        const y1 = cy + Math.sin(a) * (r0 + len)
        const nx = -Math.sin(a) * w
        const ny = Math.cos(a) * w
        g.beginPath()
        g.moveTo(x0, y0)
        g.lineTo(x1 + nx, y1 + ny)
        g.lineTo(x1 - nx, y1 - ny)
        g.closePath()
        g.fill()
      }
    }

    // slashes (tapered ink strokes across the frame)
    for (const sl of this.slashes) {
      sl.t += s.dt
      const life = clamp(1 - sl.t / 0.22)
      if (life <= 0) continue
      const grow = clamp(sl.t / 0.06)
      g.save()
      g.translate(W / 2, H / 2 + sl.off)
      g.rotate(sl.ang)
      const L = Math.hypot(W, H) * 0.7 * grow
      g.fillStyle = rgb(sl.col, 0.85 * life)
      g.beginPath()
      g.moveTo(-L / 2, 0)
      g.quadraticCurveTo(0, -14 * u * life, L / 2, 0)
      g.quadraticCurveTo(0, 4 * u, -L / 2, 0)
      g.fill()
      g.restore()
    }
    this.slashes = this.slashes.filter((x) => x.t < 0.22)

    // rings (thin expanding circles)
    for (const rg of this.rings) {
      rg.t += s.dt
      const life = clamp(1 - rg.t / 0.9)
      if (life <= 0) continue
      g.strokeStyle = rgb(c3, 0.5 * life)
      g.lineWidth = 2 * u
      g.beginPath()
      g.arc(rg.x, rg.y, (20 + rg.t * 260) * u, 0, Math.PI * 2)
      g.stroke()
    }
    this.rings = this.rings.filter((x) => x.t < 0.9)

    // 4-point sparks
    for (const sp of this.sparks) {
      sp.t += s.dt
      const life = clamp(1 - sp.t / 0.5)
      if (life <= 0) continue
      const k = Math.sin(clamp(sp.t / 0.5) * Math.PI)
      const r = sp.size * k
      g.fillStyle = rgb(c3, 0.9 * life)
      g.beginPath()
      g.moveTo(sp.x, sp.y - r)
      g.quadraticCurveTo(sp.x, sp.y, sp.x + r, sp.y)
      g.quadraticCurveTo(sp.x, sp.y, sp.x, sp.y + r)
      g.quadraticCurveTo(sp.x, sp.y, sp.x - r, sp.y)
      g.quadraticCurveTo(sp.x, sp.y, sp.x, sp.y - r)
      g.fill()
    }
    this.sparks = this.sparks.filter((x) => x.t < 0.5)

    // ticker band (bold title marquee, slightly rotated)
    if (m.ticker > 0.05 && s.energy > 0.45) {
      const a = clamp((m.ticker - 0.05) * 2) * clamp((s.energy - 0.45) * 4)
      const bandH = 46 * u
      this.tickerX -= s.dt * 220 * u
      g.save()
      g.translate(W / 2, s.lyricOn || (s.crowd || 0) > 0.3 ? H * 0.12 : H * 0.84) // never across the audience
      g.rotate(-0.06)
      g.fillStyle = rgb(c0, 0.85 * a)
      g.fillRect(-W, -bandH / 2, W * 2, bandH)
      const text = `${s.info.title}   `.toUpperCase()
      g.font = `800 ${Math.round(bandH * 0.56)}px ${s.font}, Inter, sans-serif`
      g.fillStyle = `rgba(8,8,10,${0.92 * a})`
      g.textBaseline = 'middle'
      const tw = g.measureText(text).width || 400
      let x = (this.tickerX % tw) - W
      while (x < W) {
        g.fillText(text, x, 1)
        x += tw
      }
      g.restore()
    }

    // registration marks + editorial labels
    if (m.marks > 0.05) {
      const a = 0.55 * m.marks
      g.strokeStyle = rgb(c3, a)
      g.fillStyle = rgb(c3, a)
      g.lineWidth = 1.5 * u
      const pad = 34 * u
      const cs = 14 * u
      const marks = [
        [pad, pad],
        [W - pad, pad],
        [pad, H - pad],
        [W - pad, H - pad]
      ]
      for (const [x, y] of marks) {
        g.beginPath()
        g.moveTo(x - cs, y)
        g.lineTo(x + cs, y)
        g.moveTo(x, y - cs)
        g.lineTo(x, y + cs)
        g.stroke()
        g.beginPath()
        g.arc(x, y, cs * 0.55, 0, Math.PI * 2)
        g.stroke()
      }
      // no data readouts (BPM / key / timecode / section labels read as fake 'AI HUD' text)
    }

    // thin film frame with corner ticks
    if (m.frame > 0.05) {
      const inset = 22 * u
      g.strokeStyle = rgb(c3, 0.18 * m.frame)
      g.lineWidth = 1 * u
      g.strokeRect(inset, inset, W - inset * 2, H - inset * 2)
    }

    // colour-block wipe (edit transition): panels sweep across and away
    if (s.blocks > 0.001) {
      const p = 1 - s.blocks // 0 -> 1 over the wipe
      const cols = [c0, s.pal.c1, c3]
      for (let i = 0; i < 3; i++) {
        const delay = i * 0.12
        const q = clamp((p - delay) / 0.76)
        const x0 = (q < 0.5 ? -1 + q * 2 : (q - 0.5) * 2) * W
        const wdt = q < 0.5 ? W * (q * 2) : W * (1 - (q - 0.5) * 2)
        g.fillStyle = rgb(cols[i], 1)
        const bandW = W / 3
        g.fillRect(q < 0.5 ? i * bandW - W + q * 2 * W : i * bandW + (q - 0.5) * 2 * W, 0, bandW + 2, H)
        void x0
        void wdt
      }
    }
  }
}
