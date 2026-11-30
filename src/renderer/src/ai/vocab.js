// The engine's visual + typographic vocabulary, written for the model. The AI can only direct with what the
// renderer actually has, so every name here maps 1:1 to a uniform / recipe key / CSS class. Keep this in sync
// when you add an element (shaders.js + show.js + breeder.js) or a lyric style (lyrics.css + scenes.js).
import { WORLDS } from '../show/scenes.js'
import { ELEMENT_KEYS } from '../show/director.js'
import { genome } from '../show/genome.js'

export const WORLD_NOTES = {
  euphoria: 'Mainstage festival: horizon glow, god rays, big-room beams, white-out on the drop. EDM anthems, uplifting pop.',
  afterlife: 'Monolith: dark minimal techno/melodic techno, a single monolith or eclipse, thin precise lasers, haze, black space.',
  tokyo: 'Cyber AMV: neon city, LED walls, scanlines, glitch slices, fast edits. Hyperpop, phonk, anime openings, J/K-pop.',
  shonen: 'Impact Edit: anime-editor energy, speed lines, slashes, impact frames, ink hits. Trap, drill, metal, hype rap.',
  gawx: 'Pop Art: colour-block wipes, tiles of the cover, bold kicker type, playful edits. Pop, K-pop, dance-pop, afrobeats.',
  noir: '808 Chrome: dark chrome, liquid metal, smoke, slow heavy camera, strobes on the 808. Hip-hop, R&B trap, dark pop.',
  velvet: '35mm Velvet: film grain, warm bokeh, soft light leaks, slow dolly on the cover, serif type. Ballads, R&B, Bollywood romance, soul.',
  riso: 'Riso Print: risograph print texture, halftone, paper colours, editorial layout. Indie, alt, lo-fi, acoustic, singer-songwriter.',
  aurora: 'Dream: auroras, caustics, slow ribbons, floating serif lines. Ambient, devotional, sufi, meditative, cinematic scores.',
  festival: 'Festival: warm stage lights, embers, crowd-energy beams, celebratory colour. Bhangra, Latin, dancehall, folk-fusion, world.'
}

export const ELEMENT_NOTES = {
  heroAmt: 'the album cover as a framed hero image',
  ledAmt: 'LED wall pixels made from the cover',
  tilesAmt: 'cover split into a grid of tiles',
  risoAmt: 'risograph / halftone print treatment',
  chromeAmt: 'liquid chrome reflections',
  prismAmt: 'prism glass chromatic split of the cover',
  liquidAmt: 'ferrofluid / liquid metal ripples',
  emberAmt: 'warm rising embers and sparks',
  floorAmt: 'wet reflective stage floor',
  stringAmt: '4 taut harmonic strings vibrating to bass, mids and highs (ideal for orchestral, acoustic, ballads)',
  haloAmt: 'overhead tilted 3D stage halo pulsing to drops, risers and mids',
  auroraAmt: 'aurora curtains',
  ribbonAmt: 'slow light ribbons',
  causticAmt: 'underwater caustic light',
  eclipseAmt: 'eclipse ring / corona',
  inkAmt: 'ink blots blooming (organic, can look like lava lamp: use sparingly)',
  streakAmt: 'horizontal light streaks / anamorphic flares',
  bokehAmt: 'soft out-of-focus bokeh discs',
  monolithAmt: 'a dark monolith slab with rim light',
  washAmt: 'coloured light wash sweeping the frame',
  horizonAmt: 'glowing horizon line',
  coverAmt: 'the cover itself flowing as a blurred background (0 = black stage, 0.6 = strong)',
  crowdAmt: 'concert audience silhouettes in the foreground, backlit; arms rise with energy, phone lights in ballads (not a layer: does not count toward the 3)'
}

export const BEAM_RIGS = ['0 fan', '1 towers', '2 truss', '3 crossfire', '4 scanner', '5 god rays', '6 spot cones', '7 blinders', '8 laser sheet']
export const MOTION_NOTES = 'speed (speed lines), slash (sword slashes), marks (registration marks), ticker (title marquee band), rings, sparks, grid, blocks (colour-block wipes), frame (film frame)'
export const LYRIC_MODES = 'line (one line at a time), impact (2-3 word punches, big type), cinema (film subtitle, lower third, italic serif), flow (scrolling karaoke), hidden'
export const MOMENT_FX = ['whiteout', 'flash', 'ring', 'slice', 'impact', 'blocks', 'leak', 'burst', 'shutter']
export const SECTIONS = ['intro', 'verse', 'build', 'drop', 'chorus', 'break', 'outro']

export function vocabularyText() {
  const worlds = Object.entries(WORLDS)
    .map(([k, W]) => `- ${k}: ${WORLD_NOTES[k] || W.label}\n    line styles: ${W.lineStyles.join(', ')} | impact styles: ${W.impactStyles.join(', ')} | layouts: ${[...new Set(W.layouts)].join(', ')}`)
    .join('\n')
  const els = [...ELEMENT_KEYS, 'coverAmt', 'crowdAmt'].map((k) => `${k} (${ELEMENT_NOTES[k] || ''})`).join('; ')
  const evolved = Object.keys(genome.state?.aiStyles || {})
  const evolvedLine = evolved.length ? `\nEVOLVED LYRIC LINE STYLES (use with mode != impact): ${evolved.join(', ')}` : ''
  return `WORLDS (pick exactly one):
${worlds}
ELEMENTS (0..1 amounts; use at most 3 per section, 2 for calm parts): ${els}
BEAM RIGS (rig number 0-8, amt 0..1, or null for no beams): ${BEAM_RIGS.join(', ')}
STROBE: off | beat | snare | eighth
MOTION GRAPHICS (0..1): ${MOTION_NOTES}
LYRIC MODES: ${LYRIC_MODES}${evolvedLine}
CAMERA: punch 0..1.5 (zoom kick on beats), shake 0..1
MOMENT FX: ${MOMENT_FX.join(', ')}`
}

export function worldsFor() {
  return Object.keys(WORLDS)
}

// Art-direction bible: grounded staging conventions the models must follow (this is the "training" they get on
// every call, together with the listener's watch-time memory). Real references only; never invented tours.
export const ART_BIBLE = `ART DIRECTION BIBLE (follow it; it is how real tour designers and lyric-video editors work):
GENRE / ARTIST STAGING (use as references when they fit the song; do not name an artist the song is not close to):
- Bollywood / Punjabi romance, Arijit-Singh-style live: warm tungsten, haze, single warm spot, slow dolly on the art, soft bokeh, film grain, serif captions. No lasers, no strobe, no glitch.
- Anirudh-style Tamil/Telugu mass anthems: LED-wall energy, embers/fire, punchy cuts on percussion hits, bold condensed type, strobes only on the big hits.
- The Weeknd (After Hours / Dawn FM eras): red or amber monochrome, noir, smoke, slow camera, one or two hard beams, lots of black.
- Travis Scott / rage rap: dark red-orange, smoke, strobe and shake on the 808 and snare, impact frames, raw.
- Kanye (Yeezus / Donda era): stark, one light source, monolith, grey-white, minimal type, long holds.
- Kendrick Lamar: editorial and typographic, black/white with one accent, minimal motion, words carry the show.
- Billie Eilish: dark intimate, close, deep green/black accents, soft focus, whisper-scale type.
- Coldplay: colour IS the theme (wristband light, confetti hues) - here bright multicolour is correct.
- Melodic techno (Afterlife-style): black space, monolith/eclipse, thin precise lasers, haze, very slow evolution.
- Big-room EDM: horizon glow, beam fans, white-out on the drop, tension in the build.
- Dubstep / bass: strobes on snares, impact frames, slices only on the drop, heavy camera punch.
- House / disco: warm wash, mirror-ball sparkle is allowed, groove-locked motion, no aggression.
- Devotional / sufi / ambient: luminous, aurora or caustics, slow ribbons, no strobe, no cuts.
- Orchestral / cinematic: swells not hits, light breathing with dynamics, wide letterbox, serif.
AI SLOP TO AVOID (the owner rejects these): neon outlines and glowing text (unless the song is literally about neon/cyber),
bloom haze on everything, rainbow gradients, random glitch on calm songs, particles for no reason, lens flares everywhere,
the same look in every section, crossfade-only transitions, stacking 4+ effects, lasers or strobes on ballads,
bouncing/wobbling text, generic "futuristic HUD" text. Premium = restraint, contrast, darkness, one idea per section,
transitions that land on downbeats (cut, dip to black, white wash into a drop).`
