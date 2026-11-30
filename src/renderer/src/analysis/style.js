// Style family = the "visual language" a song gets in Show / DJ mode.
// Metadata genre is a strong prior, audio features decide the rest.
export const FAMILIES = {
  club: { label: 'Club', desc: 'House, techno, trance, EDM' },
  bass: { label: 'Bass', desc: 'Hip-hop, trap, dubstep' },
  pop: { label: 'Pop', desc: 'Pop, dance-pop, anthems' },
  rock: { label: 'Rock', desc: 'Rock, metal, punk, alt' },
  soul: { label: 'Soul', desc: 'R&B, romantic, slow jams' },
  acoustic: { label: 'Acoustic', desc: 'Folk, acoustic, singer-songwriter' },
  orchestral: { label: 'Orchestral', desc: 'Orchestra, classical, scores, strings' },
  ambient: { label: 'Ambient', desc: 'Lo-fi, ambient, cinematic' },
  world: { label: 'World', desc: 'Latin, afro, desi, fusion' }
}

const TAG_RULES = [
  ['bass', /(hip.?hop|rap|trap|drill|grime|dubstep|riddim|phonk|808)/i],
  ['club', /(house|techno|trance|edm|electro|dance|progressive|disco|hardstyle|garage|drum ?(&|and)? ?bass|dnb|jungle|future bass|electronic|club)/i],
  ['rock', /(rock|metal|punk|grunge|hardcore|emo|alternative|alt\b|shoegaze)/i],
  ['soul', /(r&b|rnb|soul|romantic|love|slow jam|neo.?soul|ballad)/i],
  ['acoustic', /(acoustic|folk|country|singer|unplugged|bluegrass)/i],
  ['orchestral', /(orchestra|symphon|classical|concerto|sonata|quartet|chamber|opera|soundtrack|film score|epic score|choir|choral|strings)/i],
  ['ambient', /(ambient|lo.?fi|chill|downtempo|cinematic|piano|new age|meditat)/i],
  ['world', /(latin|reggaet|afro|bollywood|desi|filmi|indian|punjabi|bhangra|world|reggae|dancehall|k-?pop|j-?pop|samba|baile|amapiano|tamil|telugu|malayalam|hindi)/i],
  ['pop', /(pop|anthem)/i]
]

export function familyFromTags(tags = []) {
  const s = (Array.isArray(tags) ? tags : [tags]).filter(Boolean).join(' | ')
  if (!s) return null
  for (const [fam, re] of TAG_RULES) if (re.test(s)) return fam
  return null
}

export function classify(track, analysis) {
  const f = analysis?.features || {}
  const bpm = analysis?.bpm || track.tagBpm || 120
  const arousal = f.arousal ?? 0.5
  const tagFam = familyFromTags([...(track.genreTags || []), track.crate || ''])

  // audio-only guess
  const scores = { club: 0, bass: 0, pop: 0.25, rock: 0, soul: 0, acoustic: 0, orchestral: 0, ambient: 0, world: 0 }
  const fourOnFloor = analysis?.gridLocked ? 0.25 : 0
  if (bpm >= 116 && bpm <= 135) scores.club += 0.35 + fourOnFloor + (f.percussive || 0) * 0.4
  if (bpm >= 136 && bpm <= 180) scores.club += 0.2 + fourOnFloor * 0.5
  if ((bpm >= 68 && bpm <= 105) || (bpm >= 135 && bpm <= 160)) scores.bass += (f.bassRatio > 12 ? 0.35 : 0.1) + (f.percussive || 0) * 0.3
  if ((f.brightness || 0) > 0.62 && (f.dynamics || 0) < 0.4 && !analysis?.gridLocked) scores.rock += 0.3 + (f.onsetRate > 2.4 ? 0.25 : 0)
  if (arousal < 0.5 && bpm < 105) scores.soul += 0.35 + (f.valence < 0.45 ? 0.1 : 0)
  if (arousal < 0.42 && (f.bassRatio || 0) < 11) scores.acoustic += 0.3
  if (!analysis?.gridLocked && (f.dynamics || 0) > 0.42 && (f.percussive || 0) < 0.25 && (f.bassRatio || 10) < 12.5) scores.orchestral += 0.55
  if (arousal < 0.33 && (f.percussive || 0) < 0.2) scores.ambient += 0.45
  scores.pop += arousal > 0.45 && arousal < 0.78 ? 0.2 : 0
  if (tagFam) scores[tagFam] += 1.2

  let family = 'pop'
  let best = -1
  for (const [k, v] of Object.entries(scores)) {
    if (v > best) {
      best = v
      family = k
    }
  }
  // slow songs never get club treatment even if tagged electronic
  if (family === 'club' && arousal < 0.32) family = 'ambient'
  if (family === 'world' && (arousal < 0.4 || (arousal < 0.5 && bpm < 100 && (f.valence ?? 0.5) < 0.45))) family = 'soul'

  return {
    family,
    arousal,
    valence: f.valence ?? 0.5,
    dynamics: f.dynamics ?? 0.35,
    swellMode: ['orchestral', 'ambient', 'soul', 'acoustic'].includes(family) || (f.percussive || 0) < 0.22,
    aggression: Math.min(1, arousal * 0.6 + (f.percussive || 0) * 0.6 + (family === 'rock' || family === 'bass' ? 0.2 : 0)),
    warmth: Math.min(1, (1 - (f.brightness ?? 0.5)) * 0.6 + (f.valence ?? 0.5) * 0.4),
    bpm
  }
}
