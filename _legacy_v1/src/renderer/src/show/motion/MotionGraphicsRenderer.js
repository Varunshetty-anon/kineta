/**
 * MotionGraphicsRenderer — Dirty-Checked Cinema Anamorphic Letterbox Framing Layer
 *
 * Eliminates jagged Canvas 2D polygon stars, spoke speed-lines, and stick slashes.
 * Draws only spring-eased cinema letterbox bars with a dirty check so 95%+ of
 * steady frames incur zero Canvas 2D draw cost while GPU PostFX handles motion.
 */

export class MotionGraphicsRenderer {
  constructor(canvas) {
    this._canvas = canvas
    this._ctx = null
    this._width = 0
    this._height = 0
    this._initialized = false
    this._letterboxCur = 0.06
    this._lastDrawnBarH = -1
  }

  init() {
    if (!this._canvas) return false
    this._ctx = this._canvas.getContext('2d', { alpha: true })
    this._initialized = !!this._ctx
    return this._initialized
  }

  resize(width, height) {
    this._width = width
    this._height = height
    this._lastDrawnBarH = -1
    if (this._canvas) {
      this._canvas.width = width
      this._canvas.height = height
    }
  }

  render(state, dt = 1 / 60) {
    if (!this._initialized) return
    const ctx = this._ctx
    const w = this._width
    const h = this._height
    if (w <= 0 || h <= 0) return

    const isDrop = state.sectionType === 'Drop'
    const gentleGenre = state.genre === 'ROMANTIC' || state.genre === 'ACOUSTIC'
    const targetBar = state.letterboxTarget ?? (isDrop && !gentleGenre ? 0 : 0.065)
    const barRate = targetBar < this._letterboxCur && isDrop && !gentleGenre ? 22.0 : 7.5
    this._letterboxCur += (targetBar - this._letterboxCur) * Math.min(1, dt * barRate)

    const barH = this._letterboxCur > 0.002 ? Math.round(h * this._letterboxCur) : 0
    if (barH === this._lastDrawnBarH) {
      return
    }
    this._lastDrawnBarH = barH

    ctx.clearRect(0, 0, w, h)
    if (barH > 0) {
      ctx.fillStyle = '#050507'
      ctx.fillRect(0, 0, w, barH)
      ctx.fillRect(0, h - barH, w, barH)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
      ctx.fillRect(0, barH, w, 1)
      ctx.fillRect(0, h - barH - 1, w, 1)
    }
  }
}
