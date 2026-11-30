/**
 * LaserRenderer — Lightweight Mode Registry & Zero-Overhead Volumetric Canvas Controller
 *
 * Volumetric stage optics (Soft Cinema Bokeh, Sunbeam Mist, Volumetric God-Rays,
 * and Anamorphic Lens Flares) now render natively per-pixel inside the GPU WebGL2
 * shader (FieldRenderer.js), eliminating all flat Canvas 2D polygon triangles and
 * Chromium compositor readback lag.
 */

export const LASER_MODES = [
  'ANAMORPHIC_BOKEH',
  'WARM_HALATION_SWEEP',
  'SUNBEAM_CAUSTICS',
  'WARM_STAGE_WASH',
  'STAGE_HAZE_CONES',
  'BLINDER_RIMS',
  'ARENA_SPOTLIGHTS',
  'CATHEDRAL_GODRAYS',
  'FESTIVAL_SHEETS'
]

export class LaserRenderer {
  constructor(canvas) {
    this._canvas = canvas
    this._initialized = false
  }

  init() {
    if (this._canvas) {
      this._canvas.style.display = 'none'
    }
    this._initialized = true
    return true
  }

  resize() {
    // Handled natively in WebGL2 GPU shader
  }

  render() {
    // Intentionally zero-cost no-op: volumetric light curtains, bokeh & flares run in GPU shader
  }

  destroy() {
    this._initialized = false
  }
}
