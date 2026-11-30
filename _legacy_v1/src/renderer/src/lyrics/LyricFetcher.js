import { parseBlob } from 'music-metadata'
import { LyricTimeline } from './LyricTimeline.js'

const REMIX_REGEX = /\b(remix|vip|flip|bootleg|edit|rework|mashup|dub|instrumental|karaoke)\b/i

const MOOD_LEXICONS = {
  INTIMATE_VELVET: [
    'love', 'heart', 'kiss', 'touch', 'eyes', 'hold', 'slow', 'baby', 'stay',
    'dream', 'whisper', 'skin', 'tonight', 'close', 'mine', 'forever', 'feel'
  ],
  MELANCHOLY_NOIR: [
    'alone', 'shadow', 'shadows', 'rain', 'cold', 'dark', 'lost', 'fade', 'ghost',
    'tears', 'empty', 'broken', 'memory', 'pain', 'night', 'cry', 'gone'
  ],
  EUPHORIC_LIFT: [
    'fly', 'sky', 'shine', 'light', 'higher', 'dance', 'alive', 'free', 'sun',
    'stars', 'electric', 'bright', 'heaven', 'golden', 'rise', 'glow'
  ],
  KINETIC_POWER: [
    'fire', 'break', 'rage', 'loud', 'power', 'blood', 'run', 'crash', 'storm',
    'scream', 'fight', 'crown', 'ride', 'burn', 'war', 'fast', 'hard'
  ],
  ORGANIC_EARTH: [
    'wind', 'river', 'home', 'road', 'morning', 'trees', 'ocean', 'breathe',
    'peace', 'summer', 'earth', 'rain', 'mountains', 'leaves', 'quiet'
  ]
}

function tokenizeNormalized(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !['the', 'and', 'feat', 'ft', 'with', 'prod'].includes(t))
}

function tokenOverlap(aStr, bStr) {
  const a = new Set(tokenizeNormalized(aStr))
  const b = new Set(tokenizeNormalized(bStr))
  if (a.size === 0 || b.size === 0) return 0
  let hit = 0
  for (const tok of a) {
    if (b.has(tok)) hit++
  }
  return hit / Math.max(1, Math.min(a.size, b.size))
}

/**
 * LyricFetcher — Strict Metadata Matching, LRCLIB Lookup & Acoustic Vocal-Phase Calibrator
 */
export class LyricFetcher {
  static async _fetchJson(url) {
    if (window.pulse && typeof window.pulse.fetchJson === 'function') {
      return await window.pulse.fetchJson(url)
    }
    try {
      const res = await fetch(url)
      if (!res.ok) return { ok: false, status: res.status, data: null }
      return { ok: true, status: res.status, data: await res.json() }
    } catch (err) {
      return { ok: false, status: 0, data: null, error: err?.message }
    }
  }

  static cleanSearchTitle(raw) {
    if (!raw) return ''
    return raw
      .replace(/\.[^/.]+$/, '')
      .replace(/\[.*?\]|\(.*?\)/g, ' ')
      .replace(/\b(official|video|audio|lyrics|hd|4k|remastered|feat\.?|ft\.?|320kbps|mp3)\b/gi, ' ')
      .replace(/\b(remix|vip|flip|bootleg|edit|rework|mashup|dub)\b/gi, ' ')
      .replace(/^\d{1,3}[\s._-]+/, '')
      .replace(/[_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  static cleanQueryText(raw) {
    return this.cleanSearchTitle(raw)
  }

  static async extractMetadata(trackMeta, fileOrBlob) {
    const rawTitle = trackMeta?.title || trackMeta?.name || ''
    const isRemixOrEdit = REMIX_REGEX.test(rawTitle)

    let title = trackMeta?.title || ''
    let artist = trackMeta?.artist || ''
    let album = trackMeta?.album || ''
    let duration = trackMeta?.duration || 0

    if (fileOrBlob && typeof fileOrBlob.arrayBuffer === 'function' && (!title || !artist)) {
      try {
        const metadata = await parseBlob(fileOrBlob, { skipCovers: true })
        title = title || metadata.common?.title || ''
        artist = artist || metadata.common?.artist || ''
        album = album || metadata.common?.album || ''
        if (!duration && metadata.format?.duration) {
          duration = metadata.format.duration
        }
      } catch (err) {
        console.warn('[LyricFetcher] music-metadata parse skipped:', err?.message)
      }
    }

    if (!title && trackMeta?.name) {
      const cleaned = this.cleanSearchTitle(trackMeta.name)
      const parts = cleaned.split(/\s+[-–—]\s+/)
      if (parts.length >= 2) {
        artist = artist || parts[0].trim()
        title = parts.slice(1).join(' - ').trim()
      } else {
        title = cleaned
      }
    }

    // Handle Audius titles formatted as "Song Title - Real Artist" when channel artist is a reposter
    let cleanTitle = this.cleanSearchTitle(title)
    let cleanArtist = this.cleanSearchTitle(artist)
    const dashParts = cleanTitle.split(/\s+[-–—]\s+/).map((s) => s.trim()).filter(Boolean)
    const altPairs = []
    if (dashParts.length >= 2) {
      altPairs.push({ title: dashParts[0], artist: dashParts.slice(1).join(' ') })
      altPairs.push({ title: dashParts.slice(1).join(' '), artist: dashParts[0] })
      cleanTitle = dashParts[0]
      if (!cleanArtist || /^(audius|breathout|iamsevnth|ryns)/i.test(cleanArtist)) {
        cleanArtist = dashParts[1]
      }
    }

    return {
      title: cleanTitle,
      artist: cleanArtist,
      album: this.cleanSearchTitle(album),
      duration,
      isRemixOrEdit: isRemixOrEdit || REMIX_REGEX.test(title),
      altPairs
    }
  }

  static scoreCandidate(meta, cand, audioDuration) {
    if (!cand || cand.instrumental) return -1
    if (!cand.syncedLyrics && !cand.plainLyrics) return -1

    const tOverlap = tokenOverlap(meta.title, cand.trackName || cand.name || '')
    if (tOverlap < 0.55) return -1

    const aOverlap = meta.artist ? tokenOverlap(meta.artist, cand.artistName || '') : 0.6
    const durDiff = cand.duration ? Math.abs(audioDuration - cand.duration) : 12

    // Strict rejection of unrelated covers/artists unless title+duration are an almost exact match
    if (meta.artist && aOverlap < 0.35 && !(tOverlap >= 0.88 && durDiff <= 5)) {
      return -1
    }

    let score = tOverlap * 4.0 + aOverlap * 3.0
    if (cand.syncedLyrics) score += 2.5
    if (durDiff <= 2.5) score += 4.0
    else if (durDiff <= 5) score += 2.0
    else if (durDiff <= 10) score += 1.0
    else score -= Math.min(2.5, durDiff * 0.04)

    return score
  }

  static extractLyricMood(lines = []) {
    if (!Array.isArray(lines) || lines.length === 0) {
      return { lyricThemeMood: 'NEUTRAL', lyricEnergy: 0.5, sentimentWarmth: 0.5, keywords: [] }
    }
    const text = lines.map((l) => l.text || '').join(' ').toLowerCase()
    const tokens = text.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean)
    const scores = {}
    const matched = []

    for (const [mood, words] of Object.entries(MOOD_LEXICONS)) {
      let c = 0
      const set = new Set(words)
      for (const tok of tokens) {
        if (set.has(tok)) {
          c++
          if (matched.length < 6 && !matched.includes(tok)) matched.push(tok)
        }
      }
      scores[mood] = c
    }

    let bestMood = 'NEUTRAL'
    let bestCount = 0
    for (const [mood, c] of Object.entries(scores)) {
      if (c > bestCount) {
        bestCount = c
        bestMood = mood
      }
    }

    const warmCount = (scores.INTIMATE_VELVET || 0) + (scores.ORGANIC_EARTH || 0) + (scores.EUPHORIC_LIFT || 0) * 0.5
    const coolCount = (scores.MELANCHOLY_NOIR || 0) + (scores.KINETIC_POWER || 0) * 0.4
    const sentimentWarmth =
      warmCount + coolCount > 0 ? Math.max(0.1, Math.min(0.95, warmCount / (warmCount + coolCount))) : 0.5
    const exclamations = (text.match(/[!?]/g) || []).length
    const lyricEnergy = Math.min(
      1,
      ((scores.KINETIC_POWER || 0) + (scores.EUPHORIC_LIFT || 0) + exclamations * 0.5) /
        Math.max(4, lines.length * 0.35)
    )

    return {
      lyricThemeMood: bestMood,
      lyricEnergy,
      sentimentWarmth,
      keywords: matched
    }
  }

  static async fetchForTrack(trackMeta, analysis, fileOrBlob = null) {
    const meta = await this.extractMetadata(trackMeta, fileOrBlob)
    const audioDuration = analysis?.duration || meta.duration || 90
    const fullSongDuration = trackMeta?.fullDuration || meta.duration || audioDuration

    if (!meta.title) {
      return { source: 'none', lines: [], mood: this.extractLyricMood([]) }
    }

    let record = null
    let cloudPlainFallback = null
    let cloudBpm = 0

    // Desktop Cloud Bridge: concurrent CORS-free lookup across LRCLIB + lyrics.ovh + Deezer BPM
    if (typeof window !== 'undefined' && window.pulse?.cloudEnrichTrack) {
      try {
        const enriched = await window.pulse.cloudEnrichTrack({
          title: meta.title,
          artist: meta.artist,
          fullDuration: fullSongDuration,
          duration: audioDuration
        })
        if (enriched?.ok) {
          cloudBpm = enriched.cloudBpm || 0
          cloudPlainFallback = enriched.plainFallback || null
          if (enriched.exact && this.scoreCandidate(meta, enriched.exact, audioDuration) > 0) {
            record = enriched.exact
          } else if (Array.isArray(enriched.search)) {
            let bestSc = 0
            for (const cand of enriched.search) {
              const sc = this.scoreCandidate(meta, cand, audioDuration)
              if (sc > bestSc) {
                bestSc = sc
                record = cand
              }
            }
          }
        }
      } catch {
        /* fallback to direct client fetch */
      }
    }

    // Direct client LRCLIB lookup if not resolved via desktop bridge
    if (!record && meta.artist && fullSongDuration > 45) {
      const params = new URLSearchParams({
        track_name: meta.title,
        artist_name: meta.artist,
        duration: String(Math.round(fullSongDuration))
      })
      if (meta.album) params.set('album_name', meta.album)
      const res = await this._fetchJson(`https://lrclib.net/api/get?${params.toString()}`)
      if (res.ok && res.data && this.scoreCandidate(meta, res.data, audioDuration) > 0) {
        record = res.data
      }
    }

    if (!record) {
      const pairList = [{ title: meta.title, artist: meta.artist }, ...(meta.altPairs || [])]
      let bestScore = 0

      for (const pair of pairList) {
        const queries = [
          [pair.artist, pair.title].filter(Boolean).join(' '),
          pair.title
        ].filter((q, idx, arr) => q && arr.indexOf(q) === idx)

        for (const q of queries) {
          const res = await this._fetchJson(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`)
          if (res.ok && Array.isArray(res.data)) {
            for (const cand of res.data) {
              const sc = this.scoreCandidate(pair, cand, audioDuration)
              if (sc > bestScore) {
                bestScore = sc
                record = cand
              }
            }
          }
          if (record?.syncedLyrics) break
        }
        if (record?.syncedLyrics) break
      }
    }

    if (!record && cloudPlainFallback && audioDuration > 45 && !meta.isRemixOrEdit) {
      const lines = LyricTimeline.alignPlainLyrics(cloudPlainFallback, analysis, audioDuration)
      return {
        source: 'cloud-plain-aligned',
        syncQuality: 'BEAT_ALIGNED',
        cloudBpm,
        mood: this.extractLyricMood(lines),
        lines
      }
    }

    if (!record || record.instrumental) {
      return { source: 'none', lines: [], cloudBpm, mood: this.extractLyricMood([]) }
    }

    if (record.syncedLyrics) {
      const parsed = LyricTimeline.parseLrc(record.syncedLyrics, Math.max(audioDuration, record.duration || audioDuration))
      if (parsed.length === 0) {
        return { source: 'none', lines: [], cloudBpm, mood: this.extractLyricMood([]) }
      }

      if (audioDuration <= 42 && parsed[parsed.length - 1].startTime > audioDuration + 8) {
        const aligned = this._alignFullLrcToPreviewClip(parsed, audioDuration, analysis)
        if (aligned.confidence < 0.25 || aligned.lines.length === 0) {
          return { source: 'none', syncQuality: 'UNMATCHED', lines: [], cloudBpm, mood: this.extractLyricMood([]) }
        }
        const built = LyricTimeline.buildWordTimings(aligned.lines, analysis)
        return {
          source: 'lrclib-clip-synced',
          syncQuality: 'CLIP_ALIGNED',
          cloudBpm,
          mood: this.extractLyricMood(built),
          trackName: record.trackName,
          artistName: record.artistName,
          lines: built
        }
      }

      const cal = this.calibrateWithVocalEnvelope(
        parsed,
        analysis,
        record.duration || audioDuration,
        meta.isRemixOrEdit
      )

      if (cal.rejected || cal.lines.length === 0) {
        return { source: 'none', syncQuality: 'UNMATCHED', lines: [], cloudBpm, mood: this.extractLyricMood([]) }
      }

      const built = LyricTimeline.buildWordTimings(cal.lines, analysis)
      return {
        source: Math.abs(cal.offsetSec) > 0.25 ? 'lrclib-vocal-calibrated' : 'lrclib-exact',
        syncQuality: Math.abs(cal.offsetSec) > 0.25 ? 'PHASE_LOCKED' : 'EXACT',
        offsetSec: cal.offsetSec,
        confidence: cal.confidence,
        cloudBpm,
        mood: this.extractLyricMood(built),
        trackName: record.trackName,
        artistName: record.artistName,
        lines: built
      }
    }

    const plainText = record.plainLyrics || cloudPlainFallback
    if (plainText && audioDuration > 45 && !meta.isRemixOrEdit) {
      const lines = LyricTimeline.alignPlainLyrics(plainText, analysis, audioDuration)
      return {
        source: 'lrclib-plain-aligned',
        syncQuality: 'BEAT_ALIGNED',
        cloudBpm,
        mood: this.extractLyricMood(lines),
        trackName: record.trackName,
        artistName: record.artistName,
        lines
      }
    }

    return { source: 'none', lines: [], cloudBpm, mood: this.extractLyricMood([]) }
  }

  static async parseManualLrcFile(file, analysis) {
    const text = await file.text()
    const duration = analysis?.duration || 180
    const isTtml = /<\s*tt\b|<\s*p\b[^>]*begin\s*=/i.test(text)
    const parsed = isTtml
      ? LyricTimeline.parseTtml(text, duration)
      : LyricTimeline.parseLrc(text, duration)

    if (parsed.length > 0) {
      const cal = this.calibrateWithVocalEnvelope(parsed, analysis, duration, false)
      const finalLines = cal.lines.length > 0 ? cal.lines : parsed
      return {
        source: isTtml ? 'manual-ttml' : 'manual-lrc',
        syncQuality: 'PHASE_LOCKED',
        lines: LyricTimeline.buildWordTimings(finalLines, analysis)
      }
    }
    return {
      source: 'manual-plain',
      syncQuality: 'BEAT_ALIGNED',
      lines: LyricTimeline.alignPlainLyrics(text, analysis, duration)
    }
  }

  /**
   * Cross-correlates parsed LRC singing windows against the track's actual 20Hz vocal envelope
   * (vocalMid + vocalPresence) across shifts to lock out intro offsets and reject mismatched remixes.
   */
  static calibrateWithVocalEnvelope(parsedLines, analysis, recordDuration = 180, isRemixOrEdit = false) {
    if (!parsedLines || parsedLines.length === 0) {
      return { lines: [], offsetSec: 0, confidence: 0, rejected: true }
    }

    const dur = analysis?.duration || recordDuration || 180
    const env = analysis?.playbackEnvelopes
    const fps = env?.fps || 20
    const vocalMid = env?.vocalMid
    const vocalPres = env?.vocalPresence
    const rms = env?.rms

    if (!vocalMid || vocalMid.length < 20) {
      const clipped = parsedLines.filter((l) => l.startTime < dur - 0.2)
      return { lines: clipped, offsetSec: 0, confidence: 0.75, rejected: false }
    }

    const n = vocalMid.length
    const vocalEnergy = new Float32Array(n)
    let energySum = 0
    for (let i = 0; i < n; i++) {
      const vp = vocalPres ? vocalPres[i] : vocalMid[i]
      const r = rms ? rms[i] : 0.7
      const v = Math.min(1, vocalMid[i] * 0.65 + vp * r * 0.55)
      vocalEnergy[i] = v
      energySum += v
    }
    const meanVocal = energySum / Math.max(1, n)

    // Precompute frame energy variance for normalized Pearson correlation
    let varVocal = 0
    for (let i = 0; i < n; i++) {
      const d = vocalEnergy[i] - meanVocal
      varVocal += d * d
    }

    // Duration-locked window guard: exact original masters are already synced to +-100ms
    const durDiff = Math.abs(dur - (recordDuration || dur))
    const exactMatch = durDiff <= 2.5 && !isRemixOrEdit
    const searchWide = durDiff > 4 || isRemixOrEdit
    const minShift = exactMatch ? -0.8 : searchWide ? -22.0 : -4.0
    const maxShift = exactMatch ? 0.8 : searchWide ? 28.0 : 4.0

    const evalShift = (shift) => {
      let activeFrames = 0
      let sumV = 0
      let sumV2 = 0
      const mask = new Uint8Array(n)

      for (let l = 0; l < parsedLines.length; l++) {
        const s = parsedLines[l].startTime + shift
        const e = parsedLines[l].endTime + shift
        if (e <= 0.1 || s >= dur - 0.1) continue
        const i0 = Math.max(0, Math.floor(s * fps))
        const i1 = Math.min(n - 1, Math.ceil(e * fps))
        for (let k = i0; k <= i1; k++) {
          if (!mask[k]) {
            mask[k] = 1
            activeFrames++
          }
        }
      }

      if (activeFrames < Math.max(6, n * 0.04)) return -1

      let dot = 0
      for (let k = 0; k < n; k++) {
        if (mask[k]) {
          dot += vocalEnergy[k] - meanVocal
        }
        sumV += mask[k]
      }
      sumV2 = activeFrames
      const pMean = sumV / n
      const varMask = Math.max(1e-6, sumV2 - n * pMean * pMean)
      const denom = Math.sqrt(Math.max(1e-6, varVocal) * varMask)
      const corr = dot / denom

      // Protect exact-duration LRCLIB timestamps against accidental large drift
      const prior = exactMatch ? -Math.abs(shift) * 0.04 : durDiff <= 4 && !isRemixOrEdit ? -Math.abs(shift) * 0.01 : 0
      return corr + prior
    }

    // Coarse scan in 0.20s steps
    const coarseScores = []
    for (let s = minShift; s <= maxShift; s += 0.2) {
      const sc = evalShift(s)
      coarseScores.push({ shift: s, score: sc })
    }
    coarseScores.sort((a, b) => b.score - a.score)

    // Fine scan around top 3 coarse peaks in 0.025s steps
    let bestShift = 0
    let bestScore = -1
    const topPeaks = coarseScores.slice(0, 3)
    for (const peak of topPeaks) {
      for (let s = peak.shift - 0.25; s <= peak.shift + 0.25; s += 0.025) {
        const sc = evalShift(s)
        if (sc > bestScore) {
          bestScore = sc
          bestShift = s
        }
      }
    }

    // Reject completely mismatched/instrumental remixes
    if ((isRemixOrEdit || durDiff > 12) && bestScore < 0.14) {
      return { lines: [], offsetSec: 0, confidence: Math.max(0, bestScore), rejected: true }
    }

    const onsets = analysis?.onsets || []
    const shifted = []
    for (let i = 0; i < parsedLines.length; i++) {
      const line = parsedLines[i]
      let ns = line.startTime + bestShift
      const rawDur = Math.max(0.5, line.endTime - line.startTime)
      if (ns < 0.1 || ns >= dur - 0.25) continue

      // Fine-snap line entry to rising vocal energy or onset edge within +-0.16s
      const snappedVocal = this._snapToVocalEdge(ns, vocalEnergy, onsets, fps)
      if (snappedVocal !== null) {
        ns = snappedVocal
      }

      // Guard against overlap with previous line
      if (shifted.length > 0 && ns < shifted[shifted.length - 1].startTime + 0.25) {
        ns = shifted[shifted.length - 1].startTime + 0.25
      }

      const ne = Math.min(dur - 0.1, ns + rawDur)
      const explicitWords = line.explicitWords
        ? line.explicitWords.map((w) => ({
            ...w,
            startTime: Math.max(ns, Math.min(ne, w.startTime + bestShift))
          }))
        : null

      shifted.push({
        startTime: ns,
        endTime: ne,
        text: line.text,
        explicitWords
      })
    }

    // Clamp each line endTime so it never collides with next line start
    for (let i = 0; i < shifted.length - 1; i++) {
      if (shifted[i].endTime > shifted[i + 1].startTime - 0.05) {
        shifted[i].endTime = Math.max(shifted[i].startTime + 0.35, shifted[i + 1].startTime - 0.05)
      }
    }

    return {
      lines: shifted,
      offsetSec: Number(bestShift.toFixed(3)),
      confidence: Math.max(0, Math.min(1, bestScore * 2.2)),
      rejected: false
    }
  }

  static _snapToVocalEdge(targetTime, vocalEnergy, onsets, fps) {
    // Prefer discrete vocal or snare onset within +-0.14s
    for (let i = 0; i < onsets.length; i++) {
      const o = onsets[i]
      if (o.time > targetTime + 0.14) break
      if (Math.abs(o.time - targetTime) <= 0.14 && (o.type === 'vocal' || o.strength > 0.72)) {
        return o.time
      }
    }

    // Otherwise check steepest positive rise in 20Hz vocalEnergy within +-0.16s
    const startIdx = Math.max(1, Math.floor((targetTime - 0.16) * fps))
    const endIdx = Math.min(vocalEnergy.length - 1, Math.ceil((targetTime + 0.16) * fps))
    let bestIdx = -1
    let bestSlope = 0.08
    for (let k = startIdx; k <= endIdx; k++) {
      const slope = vocalEnergy[k] - vocalEnergy[k - 1]
      if (slope > bestSlope) {
        bestSlope = slope
        bestIdx = k
      }
    }
    return bestIdx !== -1 ? bestIdx / fps : null
  }

  static _alignFullLrcToPreviewClip(fullLines, clipDuration, analysis) {
    if (fullLines.length === 0) return { lines: [], confidence: 0 }

    const lastTime = fullLines[fullLines.length - 1].endTime || fullLines[fullLines.length - 1].startTime + 3
    if (lastTime <= clipDuration + 3) return { lines: fullLines, confidence: 0.9 }

    const vocalContour = analysis?.playbackEnvelopes?.vocalPresence || analysis?.contours?.vocalPresence
    const vocalFps =
      analysis?.playbackEnvelopes?.fps ||
      (analysis?.sampleRate && analysis?.hopSize ? analysis.sampleRate / analysis.hopSize : 0)

    const BINS = 6
    const clipBuckets = new Float32Array(BINS)
    if (vocalContour && vocalFps > 0) {
      for (let b = 0; b < BINS; b++) {
        const sIdx = Math.floor((b / BINS) * clipDuration * vocalFps)
        const eIdx = Math.min(vocalContour.length, Math.floor(((b + 1) / BINS) * clipDuration * vocalFps))
        let sum = 0
        for (let k = sIdx; k < eIdx; k++) sum += vocalContour[k]
        clipBuckets[b] = sum / Math.max(1, eIdx - sIdx)
      }
    }

    let bestWindowStart = 0
    let bestScore = -1

    for (let winStart = 0; winStart <= Math.max(0, lastTime - clipDuration); winStart += 1.5) {
      const winEnd = winStart + clipDuration - 0.8
      const inWin = fullLines.filter((l) => l.startTime >= winStart && l.startTime < winEnd)
      if (inWin.length < 3) continue

      let corrScore = 0
      for (let b = 0; b < BINS; b++) {
        const bs = winStart + (b / BINS) * clipDuration
        const be = winStart + ((b + 1) / BINS) * clipDuration
        const hasLine = inWin.some((l) => l.startTime < be && l.endTime > bs) ? 1 : 0
        corrScore += hasLine * (0.3 + clipBuckets[b])
      }

      const chorusBias = winStart >= 28 && winStart <= 95 ? 1.8 : 0
      const score = corrScore + inWin.length * 0.25 + chorusBias
      if (score > bestScore) {
        bestScore = score
        bestWindowStart = winStart
      }
    }

    const windowLines = fullLines.filter(
      (l) => l.startTime >= bestWindowStart && l.startTime < bestWindowStart + clipDuration - 0.6
    )
    const chosen = windowLines.length >= 3 ? windowLines : fullLines.filter((l) => l.startTime < clipDuration - 1.5)
    if (chosen.length === 0) return { lines: [], confidence: 0 }

    let firstVocalTime = 0.65
    if (vocalContour && vocalFps > 0) {
      for (let f = Math.floor(0.25 * vocalFps); f < Math.min(vocalContour.length, Math.floor(5 * vocalFps)); f++) {
        if (vocalContour[f] > 0.26) {
          firstVocalTime = f / vocalFps
          break
        }
      }
    }

    const baseOffset = chosen[0].startTime - firstVocalTime
    const shifted = chosen.map((l) => ({
      ...l,
      startTime: Math.max(0.15, l.startTime - baseOffset),
      endTime: Math.min(clipDuration - 0.15, l.endTime - baseOffset)
    }))
    return {
      lines: shifted,
      confidence: Math.min(1, bestScore / 4.0)
    }
  }
}
