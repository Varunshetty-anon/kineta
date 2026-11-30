// Album-art palette extraction (k-means) -> dynamic UI theme + show lighting colors
import { clamp, hashString } from '../core/util.js'

const cache = new Map()

export function rgbToHsl([r, g, b]) {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  const l = (max + min) / 2
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
  }
  return [h * 360, s, l]
}

export function hslToRgb([h, s, l]) {
  h = (((h % 360) + 360) % 360) / 360
  s = clamp(s)
  l = clamp(l)
  if (s === 0) return [l * 255, l * 255, l * 255]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]
}

const css = (rgb) => `rgb(${rgb.map((v) => Math.round(clamp(v, 0, 255))).join(' ')})`
const triplet = (rgb) => rgb.map((v) => Math.round(clamp(v, 0, 255))).join(', ')
const norm = (rgb) => rgb.map((v) => clamp(v / 255, 0, 1))

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

function kmeans(pixels, k = 6, iters = 10) {
  // pixels: array of [r,g,b]
  const n = pixels.length
  const centers = []
  // k-means++ style init (deterministic spread by luminance order)
  const sorted = pixels.slice().sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]))
  for (let i = 0; i < k; i++) centers.push(sorted[Math.floor(((i + 0.5) / k) * n)].slice())
  const assign = new Int32Array(n)
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < n; i++) {
      let best = 0
      let bd = Infinity
      const p = pixels[i]
      for (let c = 0; c < k; c++) {
        const q = centers[c]
        const d = (p[0] - q[0]) ** 2 * 0.3 + (p[1] - q[1]) ** 2 * 0.59 + (p[2] - q[2]) ** 2 * 0.11
        if (d < bd) {
          bd = d
          best = c
        }
      }
      assign[i] = best
    }
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0])
    for (let i = 0; i < n; i++) {
      const s = sums[assign[i]]
      s[0] += pixels[i][0]
      s[1] += pixels[i][1]
      s[2] += pixels[i][2]
      s[3]++
    }
    for (let c = 0; c < k; c++) if (sums[c][3]) centers[c] = [sums[c][0] / sums[c][3], sums[c][1] / sums[c][3], sums[c][2] / sums[c][3]]
    if (it === iters - 1) return centers.map((c, i) => ({ rgb: c, pop: sums[i][3] / n }))
  }
  return []
}

function fallbackPalette(seedStr = 'kineta') {
  const h = hashString(seedStr) % 360
  const clusters = [
    { rgb: hslToRgb([h, 0.55, 0.42]), pop: 0.4 },
    { rgb: hslToRgb([h + 40, 0.6, 0.5]), pop: 0.3 },
    { rgb: hslToRgb([h - 50, 0.5, 0.3]), pop: 0.2 },
    { rgb: hslToRgb([h + 180, 0.4, 0.6]), pop: 0.1 }
  ]
  return build(clusters, seedStr)
}

function build(clusters, key) {
  const info = clusters
    .filter((c) => c.pop > 0.004)
    .map((c) => {
      const [h, s, l] = rgbToHsl(c.rgb)
      return { ...c, h, s, l, vivid: s * (1 - Math.abs(l - 0.52) * 1.6) }
    })
  const dominant = info.slice().sort((a, b) => b.pop - a.pop)[0]
  const vibrant = info.slice().sort((a, b) => b.vivid * Math.pow(b.pop, 0.35) - a.vivid * Math.pow(a.pop, 0.35))[0]
  const colorful = info.filter((c) => c.s > 0.18 && c.l > 0.12 && c.l < 0.9)
  const hues = []
  const pushHue = (c) => {
    if (!c) return
    if (hues.every((x) => Math.min(Math.abs(x.h - c.h), 360 - Math.abs(x.h - c.h)) > 24)) hues.push(c)
  }
  pushHue(vibrant)
  colorful.sort((a, b) => b.vivid * b.pop - a.vivid * a.pop).forEach(pushHue)
  const isMono = hues.length === 0 || (vibrant?.s ?? 0) < 0.12
  const baseHue = isMono ? (dominant?.h ?? 230) : vibrant.h
  const baseSat = isMono ? 0.08 : clamp(vibrant.s, 0.3, 0.75)

  // ---- UI tokens: dark, cover-tinted gradients; muted (never neon) accent
  const tintSrc = dominant && dominant.s > 0.15 ? dominant : vibrant || dominant
  const tintHue = isMono ? baseHue : tintSrc.h
  const tintSat = isMono ? 0.06 : clamp(tintSrc.s * 0.8, 0.22, 0.6)
  const ui = {
    tint: hslToRgb([tintHue, tintSat, 0.24]),
    tintDeep: hslToRgb([tintHue, tintSat * 0.9, 0.11]),
    tintSoft: hslToRgb([tintHue, tintSat * 0.7, 0.34]),
    accent: hslToRgb([baseHue, isMono ? 0 : clamp(baseSat, 0.35, 0.62), isMono ? 0.86 : 0.68]),
    accentDim: hslToRgb([baseHue, isMono ? 0 : clamp(baseSat * 0.7, 0.2, 0.45), isMono ? 0.6 : 0.42])
  }

  // ---- show lighting palette (more saturated, still from the cover)
  const showHues = hues.length ? hues.map((c) => c.h) : [baseHue, baseHue + 30, baseHue - 30]
  while (showHues.length < 3) showHues.push(showHues[0] + (showHues.length === 1 ? 35 : -40))
  const light = (h, s, l) => norm(hslToRgb([h, s, l]))
  const sat = isMono ? 0.12 : clamp(baseSat + 0.2, 0.55, 0.95)
  const show = {
    c0: light(showHues[0], sat, 0.56),
    c1: light(showHues[1], sat * 0.95, 0.52),
    c2: light(showHues[2], sat * 0.9, 0.5),
    c3: light(showHues[0], sat * 0.35, 0.86),
    bg: light(tintHue, tintSat, 0.06),
    hues: showHues,
    mono: isMono
  }

  return {
    key,
    mono: isMono,
    hue: baseHue,
    ui,
    show,
    cssVars: {
      '--dyn-tint': css(ui.tint),
      '--dyn-tint-rgb': triplet(ui.tint),
      '--dyn-deep': css(ui.tintDeep),
      '--dyn-deep-rgb': triplet(ui.tintDeep),
      '--dyn-soft': css(ui.tintSoft),
      '--dyn-soft-rgb': triplet(ui.tintSoft),
      '--accent': css(ui.accent),
      '--accent-rgb': triplet(ui.accent),
      '--accent-dim': css(ui.accentDim)
    }
  }
}

export async function paletteFromImage(src, key = src) {
  if (!src) return fallbackPalette(key)
  if (cache.has(key)) return cache.get(key)
  try {
    const img = await loadImage(src)
    const S = 40
    const cv = document.createElement('canvas')
    cv.width = S
    cv.height = S
    const g = cv.getContext('2d', { willReadFrequently: true })
    g.drawImage(img, 0, 0, S, S)
    const d = g.getImageData(0, 0, S, S).data
    const px = []
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) px.push([d[i], d[i + 1], d[i + 2]])
    const p = build(kmeans(px, 7, 12), key)
    cache.set(key, p)
    return p
  } catch {
    const p = fallbackPalette(key)
    cache.set(key, p)
    return p
  }
}

export { fallbackPalette }
