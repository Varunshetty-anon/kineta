import { rng, hashString, clamp } from '../core/util.js'

export const VIBES = {
  auto: { label: "Tonight's DJ", dynamic: true },
  techno: {
    label: 'Techno',
    title: 'Warehouse Techno Set',
    families: ['club'],
    bpmRange: [122, 152],
    worlds: ['afterlife', 'tokyo', 'euphoria'],
    windowSec: [55, 88],
    moves: ['filter_riser', 'dub_throw', 'loop_roll', 'vocal_tease']
  },
  hiphop: {
    label: 'Hip-Hop',
    title: '808 & Hip-Hop Cypher',
    families: ['bass', 'pop', 'world'],
    bpmRange: [65, 165],
    worlds: ['noir', 'shonen', 'gawx'],
    windowSec: [48, 78],
    moves: ['beat_mute', 'loop_roll', 'spinback', 'dub_throw']
  },
  mainstage: {
    label: 'Mainstage',
    title: 'Mainstage Festival Show',
    families: ['club', 'bass', 'pop', 'world'],
    minEnergy: 0.52,
    worlds: ['euphoria', 'festival', 'tokyo'],
    windowSec: [52, 84],
    moves: ['loop_roll', 'filter_riser', 'beat_mute']
  },
  house: {
    label: 'House',
    title: 'House & Groove Session',
    families: ['club', 'pop', 'world'],
    bpmRange: [112, 132],
    worlds: ['gawx', 'festival', 'euphoria'],
    windowSec: [60, 95],
    moves: ['vocal_tease', 'filter_riser', 'dub_throw']
  },
  global: {
    label: 'Global',
    title: 'Afro & Global Club',
    families: ['world', 'pop', 'bass', 'club'],
    worlds: ['festival', 'gawx', 'euphoria'],
    windowSec: [55, 88],
    moves: ['dub_throw', 'filter_riser', 'vocal_tease']
  },
  bass: {
    label: 'Bass',
    title: 'Dubstep & Bass Pressure',
    families: ['bass', 'club'],
    bpmRange: [135, 178],
    minEnergy: 0.5,
    worlds: ['shonen', 'noir', 'tokyo'],
    windowSec: [45, 72],
    moves: ['loop_roll', 'beat_mute', 'filter_riser', 'dub_throw']
  },
  // artist concert: full songs, a headliner's stage, no DJ tricks (built by dj/studio.js from the library)
  concert: {
    label: 'Concert',
    title: 'Live in Concert',
    windowSec: [150, 320],
    worlds: ['velvet', 'euphoria'],
    moves: [],
    concert: true
  },
  chill: {
    label: 'After hours',
    title: '3AM Velvet Set',
    families: ['soul', 'acoustic', 'orchestral', 'ambient', 'pop'],
    maxEnergy: 0.62,
    worlds: ['velvet', 'aurora', 'riso'],
    windowSec: [70, 110],
    moves: ['dub_throw', 'lp_swell']
  }
}

export const ARCHETYPES = ['techno', 'hiphop', 'mainstage', 'house', 'global', 'bass', 'chill']

const FAM_COMPAT = {
  club: { club: 1, pop: 0.7, world: 0.7, bass: 0.55, rock: 0.3, soul: 0.3, acoustic: 0.15, orchestral: 0.25, ambient: 0.3 },
  bass: { bass: 1, pop: 0.7, world: 0.7, club: 0.55, rock: 0.4, soul: 0.5, acoustic: 0.15, orchestral: 0.25, ambient: 0.2 },
  pop: { pop: 1, world: 0.8, club: 0.7, bass: 0.7, soul: 0.6, rock: 0.55, acoustic: 0.5, orchestral: 0.45, ambient: 0.35 },
  world: { world: 1, pop: 0.8, club: 0.7, bass: 0.7, soul: 0.45, rock: 0.4, acoustic: 0.4, orchestral: 0.4, ambient: 0.3 },
  rock: { rock: 1, pop: 0.55, bass: 0.4, club: 0.3, world: 0.4, soul: 0.3, acoustic: 0.4, orchestral: 0.4, ambient: 0.2 },
  soul: { soul: 1, acoustic: 0.8, orchestral: 0.75, ambient: 0.7, pop: 0.6, bass: 0.5, world: 0.45, club: 0.3, rock: 0.3 },
  acoustic: { acoustic: 1, soul: 0.8, orchestral: 0.75, ambient: 0.7, pop: 0.5, rock: 0.4, world: 0.4, bass: 0.15, club: 0.15 },
  orchestral: { orchestral: 1, ambient: 0.85, soul: 0.75, acoustic: 0.75, pop: 0.45, world: 0.4, rock: 0.4, club: 0.25, bass: 0.25 },
  ambient: { ambient: 1, orchestral: 0.85, soul: 0.7, acoustic: 0.7, pop: 0.35, club: 0.3, world: 0.3, bass: 0.2, rock: 0.2 }
}

function camelotScore(a, b) {
  if (!a || !b) return 0.5
  const na = parseInt(a, 10)
  const nb = parseInt(b, 10)
  const la = a.slice(-1)
  const lb = b.slice(-1)
  const d = Math.min(Math.abs(na - nb), 12 - Math.abs(na - nb))
  if (d === 0 && la === lb) return 1
  if (d === 1 && la === lb) return 0.9
  if (d === 0) return 0.8
  if (d === 2 && la === lb) return 0.55
  if (d === 1) return 0.45
  return 0.2
}

// effective tempo ratio allowing half/double time
export function tempoRatio(a, b) {
  let r = b / a
  while (r > 1.45) r /= 2
  while (r < 0.69) r *= 2
  return r
}

const arc = (x) => (x < 0.7 ? 0.44 + 0.53 * (x / 0.7) : 0.97 - 0.32 * ((x - 0.7) / 0.3))
const famOf = (t) => t.style?.family || 'pop'

export function filterCandidates(pool, archKey) {
  const V = VIBES[archKey] || VIBES.mainstage
  let cands = pool.filter((t) => t.duration > 75 && (t.bpm || t.tagBpm))
  if (V.families) cands = cands.filter((t) => V.families.includes(famOf(t)))
  if (V.bpmRange) {
    const [lo, hi] = V.bpmRange
    const ranged = cands.filter((t) => {
      const b = t.bpm || t.tagBpm || 120
      return b >= lo && b <= hi
    })
    if (ranged.length >= 4) cands = ranged
  }
  if (V.minEnergy) cands = cands.filter((t) => (t.energy ?? 0.6) >= V.minEnergy - 0.1)
  if (V.maxEnergy) cands = cands.filter((t) => (t.energy ?? 0.5) <= V.maxEnergy + 0.1)
  if (archKey !== 'chill') {
    const lively = cands.filter((t) => !['ambient', 'acoustic'].includes(famOf(t)))
    if (lively.length >= 6) cands = lively
  }
  return cands
}

export function pickDailyArchetype({ pool, day = '', hour = new Date().getHours(), gen = 0, taste = {}, recentArchetypes = [] }) {
  const r = rng(hashString(`arch:${day}:${gen}`))
  const scored = []
  for (const key of ARCHETYPES) {
    const V = VIBES[key]
    const cands = filterCandidates(pool, key)
    if (cands.length < 4) continue
    let famTaste = 0
    for (const f of V.families || []) famTaste = Math.max(famTaste, taste[f] || 0)
    let timeFit = 1
    if (hour >= 0 && hour < 6) timeFit = key === 'chill' || key === 'techno' ? 1.55 : 0.75
    else if (hour >= 6 && hour < 14) timeFit = key === 'house' || key === 'chill' || key === 'global' ? 1.45 : 0.7
    else if (hour >= 14 && hour < 20) timeFit = key === 'house' || key === 'hiphop' || key === 'global' ? 1.35 : 0.9
    else timeFit = key === 'techno' || key === 'mainstage' || key === 'hiphop' ? 1.5 : 0.85
    const recPenalty = recentArchetypes[0] === key ? 0.15 : recentArchetypes[1] === key ? 0.45 : 1
    const w = (1 + famTaste * 0.25) * timeFit * recPenalty * Math.min(1.4, cands.length / 8)
    scored.push([key, w])
  }
  if (!scored.length) return 'mainstage'
  return r.weighted(scored)
}

export function transitionFor(a, b, r, archKey = 'mainstage') {
  const fa = famOf(a)
  const fb = famOf(b)
  const tr = tempoRatio(a.bpm || 120, b.bpm || 120)
  const dev = Math.abs(Math.log2(tr))
  const soft = (f) => f === 'soul' || f === 'acoustic' || f === 'ambient'
  if (archKey === 'chill' || (soft(fa) && soft(fb))) return { type: 'fade', bars: 8, stretch: false }
  if (soft(fa) || soft(fb)) return dev < 0.05 ? { type: 'blend', bars: 8, stretch: true } : { type: 'fade', bars: 6, stretch: false }
  if (dev >= 0.075) return { type: 'echo', bars: 2, stretch: false }
  // Real DJ double/instant drop swap on matched builds -> drops
  if (dev <= 0.06 && ['mainstage', 'techno', 'hiphop'].includes(archKey) && r() < 0.34) {
    return { type: 'drop_swap', bars: 4, stretch: true }
  }
  if (archKey === 'hiphop' || fa === 'bass' || fb === 'bass') {
    if (archKey === 'hiphop' && r() < 0.45) return { type: 'spinback', bars: 1, stretch: true }
    return r() < 0.5 ? { type: 'cut', bars: 1, stretch: true } : { type: 'blend', bars: 8, stretch: true }
  }
  if (fa === 'rock' || fb === 'rock') return { type: 'cut', bars: 1, stretch: true }
  if (archKey === 'techno' || (fa === 'club' && fb === 'club')) {
    return { type: 'blend', bars: r() < 0.55 ? 16 : 32, stretch: true }
  }
  return { type: 'blend', bars: r() < 0.6 ? 8 : 16, stretch: true }
}

// in/out points from the song structure (phrase aligned + tight club windowing)
// fixedIn: the in-point actually used (decided by the INCOMING transition); the out-point is measured from it
export function cuePoints(t, mix, archKey = 'mainstage', fixedIn = null) {
  const secs = t.sections || []
  const dur = t.duration || 180
  const beatLen = 60 / (t.bpm || 120)
  const barLen = beatLen * 4
  const V = VIBES[archKey] || VIBES.mainstage
  const [minW, maxW] = V.windowSec || [55, 92]

  const firstDrop = secs.find((s) => (s.type === 'drop' || s.type === 'chorus') && s.start > 8)
  let inPoint = 0
  const swapLead = Math.max(1, Math.round((mix.bars || 4) / 2)) * barLen
  if (mix.type === 'drop_swap') {
    // play the incoming build under the outgoing build so ITS drop hits on the swap downbeat
    inPoint = firstDrop ? Math.max(0, firstDrop.start - swapLead) : secs[1]?.start || 0
  } else if (mix.type === 'cut' || mix.type === 'spinback') {
    inPoint = firstDrop ? firstDrop.start : secs[1]?.start || 0
  } else if (mix.type === 'blend' && firstDrop) {
    inPoint = Math.max(0, firstDrop.start - mix.bars * barLen)
  } else if (secs[0]?.type === 'intro' && secs[0].end > 28) {
    inPoint = Math.max(0, secs[0].end - 8 * barLen)
  }

  if (fixedIn != null) inPoint = fixedIn
  const peaks = secs.filter((s) => s.type === 'drop' || s.type === 'chorus')
  const secondPeak = peaks.find((s) => s.start - inPoint >= minW * 0.7)
  const lastPeak = peaks[peaks.length - 1]
  let outPoint = secondPeak ? secondPeak.end : lastPeak ? lastPeak.end : inPoint + maxW

  if (outPoint - inPoint < minW) {
    const later = peaks.find((s) => s.end - inPoint >= minW)
    outPoint = later ? later.end : Math.min(dur - 8, inPoint + minW)
  }
  if (outPoint - inPoint > maxW) {
    const phraseLen = barLen * 8
    const snapped = inPoint + Math.max(phraseLen, Math.floor(maxW / phraseLen) * phraseLen)
    outPoint = snapped <= dur - 6 ? snapped : inPoint + maxW
  }
  if (mix.type === 'drop_swap') {
    // mix starts swapLead before one of OUR drops: the swap replaces our drop with theirs
    const target = peaks.find((p) => p.start - swapLead - inPoint >= minW * 0.9 && p.start - inPoint <= maxW + 24)
    if (target) outPoint = target.start - swapLead
  }
  const room = dur - outPoint
  const needed = Math.max(4, (mix.bars || 4) * barLen + 2)
  if (room < needed) outPoint = Math.max(inPoint + Math.min(35, minW), dur - needed)
  return { inPoint, outPoint }
}

export function planSet(
  pool,
  { vibe = 'auto', day = '', hour = new Date().getHours(), gen = 0, history = [], recentArchetypes = [], length = 12, taste = {}, score = null } = {}
) {
  const ts = (t) => (score ? score(t) : 0)
  const archetype =
    vibe === 'auto'
      ? pickDailyArchetype({ pool, day, hour, gen, taste, recentArchetypes })
      : VIBES[vibe]
        ? vibe
        : 'mainstage'
  const V = VIBES[archetype] || VIBES.mainstage
  const r = rng(hashString(`${day}:${archetype}:${gen}:${pool.length}`))
  const recent = new Set(history.flat())

  let cands = filterCandidates(pool, archetype)
  if (cands.length < 3) cands = pool.filter((t) => t.duration > 75)
  const n = Math.min(length, cands.length)
  if (!n) return null

  const used = new Set()
  const out = []
  const openers = cands
    .map((t) => ({
      t,
      s: -Math.abs((t.energy ?? 0.5) - arc(0)) - (recent.has(t.id) ? 0.45 : 0) + r() * 0.25 + (taste[famOf(t)] || 0) * 0.05 + ts(t) * 0.65
    }))
    .sort((a, b) => b.s - a.s)
  out.push(openers[0].t)
  used.add(openers[0].t.id)

  while (out.length < n) {
    const a = out[out.length - 1]
    const x = out.length / Math.max(1, n - 1)
    const scored = cands
      .filter((t) => !used.has(t.id))
      .map((t) => {
        const dev = Math.abs(Math.log2(tempoRatio(a.bpm || a.tagBpm || 120, t.bpm || t.tagBpm || 120)))
        const tempo = dev < 0.03 ? 1 : dev < 0.06 ? 0.78 : dev < 0.1 ? 0.35 : 0.1
        const key = camelotScore(a.camelot, t.camelot)
        const fam = FAM_COMPAT[famOf(a)]?.[famOf(t)] ?? 0.4
        const archMatch = V.families?.includes(famOf(t)) ? 0.45 : 0
        const energy = 1 - Math.abs((t.energy ?? 0.55) - arc(x)) * 1.6
        const fresh = recent.has(t.id) ? -0.4 : 0
        const sameArtist = a.artist && t.artist && a.artist === t.artist ? -0.45 : 0
        const like = t.liked ? 0.18 : 0
        const vb = t.style || t.ai?.vibe || {}
        const vibeFit =
          archetype === 'techno'
            ? ((vb.darkness ?? 0.4) * 0.15 + (vb.danceability ?? 0.5) * 0.1)
            : archetype === 'hiphop'
              ? ((vb.aggression ?? 0.3) * 0.12 + (vb.danceability ?? 0.5) * 0.13)
              : archetype === 'chill'
                ? ((vb.romance ?? 0.3) * 0.15 + (1 - (vb.aggression ?? 0.3)) * 0.1)
                : (vb.danceability ?? 0.5) * 0.18
        const s = tempo * 1.25 + key * 0.85 + fam * 1.65 + archMatch + energy + vibeFit + ts(t) * 1.1 + fresh + sameArtist + like + r() * 0.35
        return { t, s }
      })
      .sort((p, q) => q.s - p.s)
    if (!scored.length) break
    const pick = r() < 0.75 ? scored[0] : scored[Math.min(scored.length - 1, 1 + Math.floor(r() * 2))]
    out.push(pick.t)
    used.add(pick.t.id)
  }

  const steps = out.map((t, i) => {
    const next = out[i + 1]
    const mix = next ? transitionFor(t, next, r, archetype) : { type: 'fade', bars: 8, stretch: false }
    return { id: t.id, mix }
  })

  return {
    id: `${day}:${archetype}:${gen}`,
    day,
    vibe: archetype,
    archetype,
    label: V.label,
    title: V.title || V.label,
    worlds: V.worlds || null,
    moves: V.moves || ['filter_riser', 'dub_throw'],
    steps,
    createdAt: Date.now()
  }
}

export const clampRate = (x) => clamp(x, 0.94, 1.06)
