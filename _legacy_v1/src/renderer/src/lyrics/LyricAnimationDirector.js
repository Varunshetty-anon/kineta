/**
 * LyricAnimationDirector — Selects kinetic typography style & layout per line
 *
 * Implements all 16 kinetic styles with genre bias, section-aware mode switching,
 * and strict anti-repetition across consecutive lines.
 */

export const KINETIC_STYLES = [
  'PUNCH_IN',
  'GLITCH_TYPE',
  'METALLIC_CHROME',
  'UPSIDE_DOWN_DROP',
  'LIQUID_MORPH',
  'SHATTER_EXIT',
  'NEON_FLICKER',
  'WAVE_RIPPLE',
  'BOUNCE_FUNKY',
  'TYPEWRITER_GLITCH',
  'SPLIT_SCREEN_ECHO',
  'HANDWRITTEN_SCRAWL',
  '3D_FLIP_ROTATE',
  'ZOOM_SMASH',
  'SCRAMBLE_DECODE',
  'OUTLINE_PULSE'
]

const GENRE_POOLS = {
  ELECTRONIC: [
    'GLITCH_TYPE',
    'NEON_FLICKER',
    'SCRAMBLE_DECODE',
    'SPLIT_SCREEN_ECHO',
    'ZOOM_SMASH',
    '3D_FLIP_ROTATE',
    'OUTLINE_PULSE'
  ],
  ROCK: [
    'ZOOM_SMASH',
    'SHATTER_EXIT',
    'GLITCH_TYPE',
    'PUNCH_IN',
    'METALLIC_CHROME',
    'UPSIDE_DOWN_DROP',
    'OUTLINE_PULSE'
  ],
  HIP_HOP: [
    'PUNCH_IN',
    'BOUNCE_FUNKY',
    'METALLIC_CHROME',
    'SPLIT_SCREEN_ECHO',
    'UPSIDE_DOWN_DROP',
    '3D_FLIP_ROTATE',
    'ZOOM_SMASH'
  ],
  ROMANTIC: [
    'HANDWRITTEN_SCRAWL',
    'LIQUID_MORPH',
    'WAVE_RIPPLE',
    'OUTLINE_PULSE',
    'NEON_FLICKER'
  ],
  ACOUSTIC: [
    'HANDWRITTEN_SCRAWL',
    'WAVE_RIPPLE',
    'LIQUID_MORPH',
    'OUTLINE_PULSE'
  ],
  POP: [
    'PUNCH_IN',
    'BOUNCE_FUNKY',
    'NEON_FLICKER',
    'WAVE_RIPPLE',
    '3D_FLIP_ROTATE',
    'METALLIC_CHROME',
    'LIQUID_MORPH',
    'SPLIT_SCREEN_ECHO'
  ]
}

const SECTION_STYLE_POOLS = {
  CALM_STORY: ['HANDWRITTEN_SCRAWL', 'LIQUID_MORPH', 'WAVE_RIPPLE', 'OUTLINE_PULSE', 'NEON_FLICKER'],
  ANTICIPATION: ['SCRAMBLE_DECODE', 'TYPEWRITER_GLITCH', 'NEON_FLICKER', 'OUTLINE_PULSE'],
  FULL_KINETIC: KINETIC_STYLES
}

const LAYOUT_POSITIONS = ['center', 'center-upper', 'center-lower', 'split-wide']

export class LyricAnimationDirector {
  constructor() {
    this._lastStyle = null
    this._secondLastStyle = null
    this._lastLayout = 'center'
    this._lineCounter = 0
  }

  reset() {
    this._lastStyle = null
    this._secondLastStyle = null
    this._lastLayout = 'center'
    this._lineCounter = 0
  }

  /**
   * Picks a fresh kinetic style + layout for an incoming LyricLine.
   */
  selectForLine(line, genre = 'POP', lyricMode = 'FULL_KINETIC', sectionType = 'Verse') {
    this._lineCounter++

    const genrePool = GENRE_POOLS[genre] || GENRE_POOLS.POP
    const modePool = SECTION_STYLE_POOLS[lyricMode] || KINETIC_STYLES

    // Intersect genre pool and section mode pool when possible, else use modePool
    let candidates = genrePool.filter((s) => modePool.includes(s))
    if (candidates.length < 2) {
      candidates = modePool
    }

    // Add occasional bold surprises from the full 16-style library on high-energy sections
    if (lyricMode === 'FULL_KINETIC' && this._lineCounter % 4 === 0) {
      candidates = KINETIC_STYLES
    }

    // Filter out last 2 styles to prevent repetition
    const filtered = candidates.filter(
      (s) => s !== this._lastStyle && s !== this._secondLastStyle
    )
    const finalPool = filtered.length > 0 ? filtered : candidates.filter((s) => s !== this._lastStyle)

    const chosenStyle =
      finalPool[Math.floor((this._lineCounter * 7 + (line?.text?.length || 5)) % finalPool.length)]

    this._secondLastStyle = this._lastStyle
    this._lastStyle = chosenStyle

    let layout = 'center'
    if (chosenStyle === 'SPLIT_SCREEN_ECHO') {
      layout = 'split-wide'
    } else if (lyricMode === 'CALM_STORY') {
      layout = this._lineCounter % 2 === 0 ? 'center' : 'center-lower'
    } else {
      const avail = LAYOUT_POSITIONS.filter((l) => l !== this._lastLayout)
      layout = avail[this._lineCounter % avail.length]
    }
    this._lastLayout = layout

    return {
      style: chosenStyle,
      layout,
      sectionType
    }
  }
}
