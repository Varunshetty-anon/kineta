/**
 * CoverPaletteExtractor — Album Cover Color Extraction & Spicetify Default Dynamic Theme Engine
 *
 * Samples album artwork on a 32x32 offscreen canvas (with CORS support and deterministic
 * fallback when offline/missing) to produce:
 * - Smooth obsidian/cover-tinted Spicetify Default Dynamic UI washes (--spice-*)
 * - High-contrast 4-color concert lighting palette for WebGL2 FieldRenderer shaders
 */

const extractionCache = new Map()

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v))
}

function rgbToHsl(r, g, b) {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  let h = 0
  let s = 0
  const l = (max + min) * 0.5

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0)
        break
      case gn:
        h = (bn - rn) / d + 2
        break
      default:
        h = (rn - gn) / d + 4
        break
    }
    h /= 6
  }
  return [h * 360, s, l]
}

function hslToRgb(h, s, l) {
  const hue = (((h % 360) + 360) % 360) / 360
  const sat = clamp(s, 0, 1)
  const lig = clamp(l, 0, 1)

  if (sat === 0) {
    const val = Math.round(lig * 255)
    return [val, val, val]
  }

  const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat
  const p = 2 * lig - q
  const hue2rgb = (t) => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }

  return [
    Math.round(hue2rgb(hue + 1 / 3) * 255),
    Math.round(hue2rgb(hue) * 255),
    Math.round(hue2rgb(hue - 1 / 3) * 255)
  ]
}

function rgbToHex(r, g, b) {
  const toHex = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function rgbToNorm(r, g, b) {
  return [
    Number((clamp(r, 0, 255) / 255).toFixed(3)),
    Number((clamp(g, 0, 255) / 255).toFixed(3)),
    Number((clamp(b, 0, 255) / 255).toFixed(3))
  ]
}

function hashStr(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

function genreBaseHue(genreHint = 'POP') {
  const g = String(genreHint || '').toUpperCase()
  if (g.includes('ELECTRO') || g.includes('HOUSE') || g.includes('TECHNO')) return 208
  if (g.includes('HIP') || g.includes('TRAP') || g.includes('RAP')) return 34
  if (g.includes('ROCK') || g.includes('METAL') || g.includes('PUNK')) return 352
  if (g.includes('ROMANTIC') || g.includes('R&B') || g.includes('SOUL')) return 322
  if (g.includes('ACOUSTIC') || g.includes('FOLK') || g.includes('INDIE')) return 28
  return 255
}

export class CoverPaletteExtractor {
  static buildThemeFromHsl(primaryHsl, secondaryHsl, label = 'Cover Dynamic', genre = 'POP') {
    const [h1, s1] = primaryHsl
    const [h2, s2] = secondaryHsl

    // Deep Obsidian Default Dynamic surfaces with clean moody cover wash
    const darkBgRgb = hslToRgb(h1, clamp(s1 * 0.28, 0.08, 0.28), 0.036)
    const surfaceRgb = hslToRgb(h1, clamp(s1 * 0.22, 0.06, 0.24), 0.068)
    const elevatedRgb = hslToRgb(h1, clamp(s1 * 0.2, 0.06, 0.22), 0.105)
    const wash1Rgb = hslToRgb(h1, clamp(s1 * 0.62, 0.22, 0.56), 0.21)
    const wash2Rgb = hslToRgb(h2, clamp(s2 * 0.56, 0.18, 0.5), 0.16)

    // Refined editorial accent
    const softAccentRgb = hslToRgb(h1, clamp(s1 * 0.58, 0.18, 0.48), 0.72)

    // Concert lighting stage colors (high contrast for WebGL shaders)
    const c1Rgb = hslToRgb(h1, clamp(Math.max(s1, 0.45), 0.45, 0.88), 0.56)
    const c2Rgb = hslToRgb(h2, clamp(Math.max(s2, 0.42), 0.42, 0.86), 0.54)
    const c3Rgb = hslToRgb(h1, clamp(s1 * 0.35, 0.12, 0.4), 0.92)
    const c4Rgb = hslToRgb(h1, clamp(s1 * 0.45, 0.15, 0.5), 0.05)

    const hex1 = rgbToHex(...c1Rgb)
    const hex2 = rgbToHex(...c2Rgb)
    const hex3 = rgbToHex(...c3Rgb)
    const hex4 = rgbToHex(...c4Rgb)

    return {
      darkBg: rgbToHex(...darkBgRgb),
      surface: rgbToHex(...surfaceRgb),
      elevated: rgbToHex(...elevatedRgb),
      washPrimary: `rgba(${wash1Rgb[0]}, ${wash1Rgb[1]}, ${wash1Rgb[2]}, 0.30)`,
      washSecondary: `rgba(${wash2Rgb[0]}, ${wash2Rgb[1]}, ${wash2Rgb[2]}, 0.22)`,
      softAccent: rgbToHex(...softAccentRgb),
      accentRgb: `${softAccentRgb[0]}, ${softAccentRgb[1]}, ${softAccentRgb[2]}`,
      concertPalette: {
        id: `cover-${hashStr(label + hex1)}`,
        name: label,
        genre,
        c1: rgbToNorm(...c1Rgb),
        c2: rgbToNorm(...c2Rgb),
        c3: rgbToNorm(...c3Rgb),
        c4: rgbToNorm(...c4Rgb),
        hex1,
        hex2,
        hex3,
        hex4
      }
    }
  }

  static getFallbackTheme(track = {}) {
    const key = `${track?.title || 'PULSE'}::${track?.artist || ''}::${track?.genre || track?.genreHint || 'POP'}`
    const h = hashStr(key)
    const baseHue = genreBaseHue(track?.genre || track?.genreHint)
    const hue1 = (baseHue + (h % 54) - 27 + 360) % 360
    const hue2 = (hue1 + 38 + ((h >> 4) % 48)) % 360
    return this.buildThemeFromHsl(
      [hue1, 0.56],
      [hue2, 0.52],
      track?.title ? `${track.title} Cover` : 'Cover Dynamic',
      track?.genre || track?.genreHint || 'POP'
    )
  }

  static async extract(track = {}) {
    const cacheKey = track?.coverUrl || `fallback::${track?.title || ''}::${track?.artist || ''}`
    if (extractionCache.has(cacheKey)) {
      return extractionCache.get(cacheKey)
    }

    const fallback = this.getFallbackTheme(track)

    if (typeof document === 'undefined' || typeof Image === 'undefined' || !track?.coverUrl) {
      extractionCache.set(cacheKey, fallback)
      return fallback
    }

    const extracted = await new Promise((resolve) => {
      let settled = false
      const done = (val) => {
        if (settled) return
        settled = true
        resolve(val)
      }

      const timer = setTimeout(() => done(null), 3200)
      const img = new Image()
      img.crossOrigin = 'anonymous'

      img.onload = () => {
        clearTimeout(timer)
        try {
          const canvas = document.createElement('canvas')
          const size = 32
          canvas.width = size
          canvas.height = size
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          ctx.drawImage(img, 0, 0, size, size)
          const { data } = ctx.getImageData(0, 0, size, size)

          // 12 hue buckets (30deg each) weighting chromatic mid-tone pixels highest
          const buckets = Array.from({ length: 12 }, () => ({
            score: 0,
            r: 0,
            g: 0,
            b: 0,
            count: 0
          }))
          let totalScore = 0
          let avgR = 0
          let avgG = 0
          let avgB = 0
          let avgCount = 0

          for (let y = 2; y < size - 2; y++) {
            for (let x = 2; x < size - 2; x++) {
              const i = (y * size + x) * 4
              const a = data[i + 3]
              if (a < 180) continue
              const r = data[i]
              const g = data[i + 1]
              const b = data[i + 2]
              avgR += r
              avgG += g
              avgB += b
              avgCount++

              const [h, s, l] = rgbToHsl(r, g, b)
              if (l < 0.08 || l > 0.93) continue
              const vibrancy = (s * 0.8 + 0.2) * (1 - Math.abs(l - 0.52) * 0.85)
              const bIdx = Math.floor((h % 360) / 30)
              const bucket = buckets[bIdx]
              bucket.score += vibrancy
              bucket.r += r * vibrancy
              bucket.g += g * vibrancy
              bucket.b += b * vibrancy
              bucket.count++
              totalScore += vibrancy
            }
          }

          if (totalScore < 0.1 && avgCount === 0) {
            done(null)
            return
          }

          const ranked = buckets
            .filter((b) => b.score > 0.01)
            .sort((a, b) => b.score - a.score)

          if (ranked.length === 0) {
            const mr = Math.round(avgR / Math.max(1, avgCount))
            const mg = Math.round(avgG / Math.max(1, avgCount))
            const mb = Math.round(avgB / Math.max(1, avgCount))
            const hsl1 = rgbToHsl(mr, mg, mb)
            done(
              this.buildThemeFromHsl(
                hsl1,
                [(hsl1[0] + 42) % 360, hsl1[1]],
                track.title || 'Cover Dynamic',
                track.genre || track.genreHint || 'POP'
              )
            )
            return
          }

          const dom = ranked[0]
          const domHsl = rgbToHsl(dom.r / dom.score, dom.g / dom.score, dom.b / dom.score)

          // Pick second bucket separated cleanly in hue for multi-stop Spicetify depth
          let sec = ranked.find((b, idx) => {
            if (idx === 0) return false
            const candHsl = rgbToHsl(b.r / b.score, b.g / b.score, b.b / b.score)
            const diff = Math.abs(candHsl[0] - domHsl[0])
            return Math.min(diff, 360 - diff) >= 35
          })

          const secHsl = sec
            ? rgbToHsl(sec.r / sec.score, sec.g / sec.score, sec.b / sec.score)
            : [(domHsl[0] + 46) % 360, Math.max(0.32, domHsl[1] * 0.88)]

          done(
            this.buildThemeFromHsl(
              domHsl,
              secHsl,
              track.title ? `${track.title} Cover` : 'Cover Dynamic',
              track.genre || track.genreHint || 'POP'
            )
          )
        } catch {
          done(null)
        }
      }

      img.onerror = () => {
        clearTimeout(timer)
        done(null)
      }

      img.src = track.coverUrl
    })

    const result = extracted || fallback
    extractionCache.set(cacheKey, result)
    return result
  }

  static applyToDocument(theme) {
    if (typeof document === 'undefined' || !theme) return
    const root = document.documentElement
    root.style.setProperty('--spice-bg', theme.darkBg)
    root.style.setProperty('--spice-surface', theme.surface)
    root.style.setProperty('--spice-elevated', theme.elevated)
    root.style.setProperty('--spice-wash-1', theme.washPrimary)
    root.style.setProperty('--spice-wash-2', theme.washSecondary)
    root.style.setProperty('--spice-accent', theme.softAccent)
    root.style.setProperty('--spice-accent-rgb', theme.accentRgb)
  }
}
