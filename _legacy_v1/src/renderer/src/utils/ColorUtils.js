/**
 * ColorUtils — HSL/RGB conversions, palette blending, color operations
 */

// HSL to RGB (all values 0-1)
export function hslToRgb(h, s, l) {
  let r, g, b
  if (s === 0) {
    r = g = b = l
  } else {
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1
      if (t > 1) t -= 1
      if (t < 1/6) return p + (q - p) * 6 * t
      if (t < 1/2) return q
      if (t < 2/3) return p + (q - p) * (2/3 - t) * 6
      return p
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    r = hue2rgb(p, q, h + 1/3)
    g = hue2rgb(p, q, h)
    b = hue2rgb(p, q, h - 1/3)
  }
  return [r, g, b]
}

// RGB to HSL (all values 0-1)
export function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h, s
  const l = (max + min) / 2

  if (max === min) {
    h = s = 0
  } else {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break
      case g: h = ((b - r) / d + 2) / 6; break
      case b: h = ((r - g) / d + 4) / 6; break
    }
  }
  return [h, s, l]
}

// Hex string to RGB array [0-1]
export function hexToRgb(hex) {
  hex = hex.replace('#', '')
  const r = parseInt(hex.substring(0, 2), 16) / 255
  const g = parseInt(hex.substring(2, 4), 16) / 255
  const b = parseInt(hex.substring(4, 6), 16) / 255
  return [r, g, b]
}

// RGB array to hex string
export function rgbToHex(r, g, b) {
  const toHex = (v) => Math.round(v * 255).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

// Blend two RGB colors
export function blendColors(color1, color2, t) {
  return [
    color1[0] + (color2[0] - color1[0]) * t,
    color1[1] + (color2[1] - color1[1]) * t,
    color1[2] + (color2[2] - color1[2]) * t,
  ]
}

// Default palettes per genre category
export const GenrePalettes = {
  'ELECTRONIC': [
    [[0.0, 0.9, 1.0], [1.0, 0.0, 0.6], [0.1, 0.0, 0.4], [1.0, 1.0, 1.0]],
    [[0.0, 0.6, 1.0], [0.5, 0.0, 1.0], [0.0, 1.0, 0.8], [0.9, 0.9, 1.0]],
    [[1.0, 0.0, 1.0], [0.0, 0.2, 0.8], [0.0, 0.8, 0.6], [1.0, 1.0, 1.0]],
    [[0.2, 0.0, 1.0], [1.0, 0.4, 0.0], [0.0, 0.6, 1.0], [0.9, 0.9, 0.9]],
  ],
  'ROCK': [
    [[1.0, 0.1, 0.1], [1.0, 1.0, 1.0], [1.0, 0.6, 0.0], [0.15, 0.15, 0.15]],
    [[0.9, 0.0, 0.0], [1.0, 0.8, 0.0], [0.2, 0.0, 0.0], [0.9, 0.9, 0.9]],
    [[1.0, 0.3, 0.0], [0.1, 0.1, 0.1], [1.0, 0.9, 0.8], [0.5, 0.0, 0.0]],
    [[0.8, 0.0, 0.2], [1.0, 1.0, 1.0], [0.3, 0.3, 0.3], [1.0, 0.5, 0.0]],
  ],
  'ROMANTIC': [
    [[0.9, 0.5, 0.6], [0.6, 0.5, 0.8], [0.8, 0.7, 0.3], [0.3, 0.1, 0.3]],
    [[0.8, 0.4, 0.5], [0.5, 0.3, 0.6], [1.0, 0.8, 0.6], [0.2, 0.1, 0.2]],
    [[0.9, 0.6, 0.7], [0.7, 0.5, 0.9], [0.9, 0.8, 0.5], [0.4, 0.2, 0.4]],
    [[0.7, 0.3, 0.4], [0.4, 0.2, 0.5], [0.9, 0.7, 0.4], [0.2, 0.05, 0.15]],
  ],
  'HIPHOP': [
    [[0.3, 0.0, 0.6], [0.2, 0.1, 0.8], [0.8, 0.6, 0.0], [1.0, 0.0, 0.6]],
    [[0.4, 0.0, 0.8], [0.0, 0.1, 0.5], [1.0, 0.8, 0.0], [0.8, 0.0, 0.4]],
    [[0.2, 0.0, 0.4], [0.1, 0.2, 0.9], [0.9, 0.7, 0.1], [0.6, 0.0, 0.3]],
    [[0.5, 0.0, 0.7], [0.15, 0.1, 0.6], [0.7, 0.5, 0.0], [1.0, 0.2, 0.5]],
  ],
  'POP': [
    [[0.0, 0.6, 1.0], [1.0, 0.4, 0.6], [0.4, 0.8, 0.2], [1.0, 0.8, 0.0]],
    [[1.0, 0.3, 0.3], [0.3, 0.7, 1.0], [1.0, 1.0, 0.3], [0.8, 0.3, 0.9]],
    [[0.0, 0.8, 0.8], [1.0, 0.5, 0.0], [0.6, 0.2, 1.0], [0.3, 1.0, 0.5]],
    [[1.0, 0.6, 0.8], [0.2, 0.5, 1.0], [0.8, 1.0, 0.4], [1.0, 0.3, 0.1]],
  ],
  'ACOUSTIC': [
    [[0.8, 0.6, 0.3], [0.9, 0.9, 0.8], [0.4, 0.5, 0.6], [0.6, 0.4, 0.2]],
    [[0.7, 0.5, 0.2], [1.0, 0.95, 0.85], [0.5, 0.6, 0.7], [0.5, 0.3, 0.1]],
    [[0.9, 0.7, 0.4], [0.85, 0.85, 0.8], [0.3, 0.4, 0.5], [0.7, 0.5, 0.3]],
    [[0.6, 0.45, 0.25], [0.95, 0.9, 0.8], [0.45, 0.55, 0.65], [0.55, 0.35, 0.15]],
  ]
}

// Get default palette for a genre
export function getDefaultPalette(genre = 'POP') {
  const palettes = GenrePalettes[genre] || GenrePalettes['POP']
  return palettes[0]
}
