/**
 * MathUtils — Smoothing, interpolation, and seeded RNG utilities
 */

// Linear interpolation
export function lerp(a, b, t) {
  return a + (b - a) * t
}

// Smooth step (Hermite interpolation)
export function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

// Clamp
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

// Map a value from one range to another
export function mapRange(value, inMin, inMax, outMin, outMax) {
  return outMin + (outMax - outMin) * ((value - inMin) / (inMax - inMin))
}

// Exponential decay toward target
export function expDecay(current, target, decay, dt) {
  return target + (current - target) * Math.exp(-decay * dt)
}

// Seeded pseudo-random number generator (mulberry32)
// Returns a function that produces reproducible random numbers
export function seededRandom(seed) {
  let t = seed >>> 0
  return function() {
    t = (t + 0x6D2B79F5) | 0
    let v = t
    v = Math.imul(v ^ (v >>> 15), v | 1)
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61)
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296
  }
}

// Simple exponential moving average smoother
export class Smoother {
  constructor(smoothing = 0.9) {
    this._value = 0
    this._smoothing = smoothing
    this._initialized = false
  }

  push(newValue) {
    if (!this._initialized) {
      this._value = newValue
      this._initialized = true
    } else {
      this._value = this._value * this._smoothing + newValue * (1 - this._smoothing)
    }
    return this._value
  }

  get value() { return this._value }

  reset() {
    this._value = 0
    this._initialized = false
  }
}

// Beat phase tracker
// Given BPM and a reference time, compute current beat phase (0-1)
export function beatPhase(currentTime, bpm, offset = 0) {
  if (bpm <= 0) return 0
  const beatDuration = 60 / bpm
  const elapsed = currentTime - offset
  return (elapsed % beatDuration) / beatDuration
}
