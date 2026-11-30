/**
 * LyricTimeline — Spicy-Lyrics Inspired TTML/LRC Syllable Sync & Acoustic Tail Trimming
 *
 * Implements:
 * 1. Native TTML (<p begin/end> + <span begin/end>) & Enhanced LRC parsing
 * 2. Acoustic Vocal-Tail Trimming (stops line exactly when vocals fade below 22% line peak)
 * 3. Phonetic Syllable + Vocal Energy Pacing ("Keep Syllable Pace" word timing)
 * 4. Natural 1-8 word unified lines (splitting only 9+ word lines cleanly at clauses)
 */

const LRC_TAG_REGEX = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
const WORD_TAG_REGEX = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>\s*([^<]+)/g
const SPLIT_CONJUNCTIONS = new Set([
  'and',
  'but',
  'when',
  'while',
  'where',
  'like',
  'into',
  'through',
  'before',
  'after',
  'because',
  'until',
  'that'
])
const FUNCTION_WORDS = new Set(['a', 'an', 'the', 'to', 'in', 'of', 'on', 'and', 'is', 'it', 'for', 'or'])

function toSeconds(minStr, secStr, fracStr = '0') {
  const mins = parseInt(minStr, 10) || 0
  const secs = parseInt(secStr, 10) || 0
  const frac = fracStr ? parseInt(fracStr.padEnd(3, '0').slice(0, 3), 10) / 1000 : 0
  return mins * 60 + secs + frac
}

function parseTtmlTimestamp(str) {
  if (!str) return null
  const s = String(str).trim()
  if (s.endsWith('s')) {
    const num = parseFloat(s.slice(0, -1))
    return Number.isFinite(num) ? num : null
  }
  const parts = s.split(':').map((p) => parseFloat(p))
  if (parts.some((n) => !Number.isFinite(n))) return null
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 1) return parts[0]
  return null
}

function stripXmlTags(str) {
  return String(str || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

export class LyricTimeline {
  static parseTtml(ttmlXml, totalDuration = 180) {
    if (!ttmlXml || typeof ttmlXml !== 'string') return []
    const entries = []
    const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi
    let pMatch

    while ((pMatch = pRegex.exec(ttmlXml)) !== null) {
      const attrs = pMatch[1] || ''
      const body = pMatch[2] || ''
      const beginAttr = /\bbegin\s*=\s*["']([^"']+)["']/i.exec(attrs)
      const endAttr = /\bend\s*=\s*["']([^"']+)["']/i.exec(attrs)
      const durAttr = /\bdur\s*=\s*["']([^"']+)["']/i.exec(attrs)

      const startTime = beginAttr ? parseTtmlTimestamp(beginAttr[1]) : null
      if (startTime === null) continue
      let endTime = endAttr ? parseTtmlTimestamp(endAttr[1]) : null
      if (endTime === null && durAttr) {
        const d = parseTtmlTimestamp(durAttr[1])
        if (d !== null) endTime = startTime + d
      }

      const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi
      const explicitWords = []
      let sMatch
      while ((sMatch = spanRegex.exec(body)) !== null) {
        const sAttrs = sMatch[1] || ''
        const sText = stripXmlTags(sMatch[2] || '')
        if (!sText) continue
        const sb = /\bbegin\s*=\s*["']([^"']+)["']/i.exec(sAttrs)
        const se = /\bend\s*=\s*["']([^"']+)["']/i.exec(sAttrs)
        const wt = sb ? parseTtmlTimestamp(sb[1]) : null
        const we = se ? parseTtmlTimestamp(se[1]) : null
        if (wt !== null) {
          explicitWords.push({ text: sText, startTime: wt, endTime: we })
        }
      }

      const cleanText =
        explicitWords.length > 0 ? explicitWords.map((w) => w.text).join(' ') : stripXmlTags(body)
      if (!cleanText) continue

      entries.push({
        startTime,
        endTime: endTime !== null ? Math.max(startTime + 0.45, endTime) : Math.min(totalDuration, startTime + 3.2),
        text: cleanText,
        explicitWords: explicitWords.length > 0 ? explicitWords : null
      })
    }

    entries.sort((a, b) => a.startTime - b.startTime)
    return entries
  }

  static parseLrc(lrcText, totalDuration = 180) {
    if (!lrcText || typeof lrcText !== 'string') return []
    const rawLines = lrcText.split(/\r?\n/)
    const entries = []

    for (const raw of rawLines) {
      const matches = [...raw.matchAll(LRC_TAG_REGEX)]
      if (matches.length === 0) continue

      const textPart = raw.replace(LRC_TAG_REGEX, '').trim()
      if (!textPart) continue

      const wordMatches = [...textPart.matchAll(WORD_TAG_REGEX)]

      for (const m of matches) {
        const startTime = toSeconds(m[1], m[2], m[3])
        let explicitWords = null
        let cleanText = textPart

        if (wordMatches.length > 0) {
          explicitWords = wordMatches.map((wm) => ({
            text: wm[4].trim(),
            startTime: toSeconds(wm[1], wm[2], wm[3])
          }))
          cleanText = explicitWords.map((w) => w.text).join(' ')
        }

        entries.push({
          startTime,
          endTime: startTime + 3.2,
          text: cleanText,
          explicitWords
        })
      }
    }

    entries.sort((a, b) => a.startTime - b.startTime)

    for (let i = 0; i < entries.length; i++) {
      const nextStart = i + 1 < entries.length ? entries[i + 1].startTime : totalDuration
      const rawGap = Math.max(0.75, nextStart - entries[i].startTime - 0.05)
      const wordCount = entries[i].text.split(/\s+/).filter(Boolean).length || 1
      const naturalCap = Math.max(1.35, Math.min(5.4, wordCount * 0.48 + 0.55))
      entries[i].endTime = entries[i].startTime + Math.min(rawGap, naturalCap)
    }

    return entries
  }

  static alignPlainLyrics(plainText, analysis, totalDuration = 180) {
    const rawLines = (plainText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 1 && !l.startsWith('['))

    if (rawLines.length === 0) return []

    const beatGrid = analysis?.beatGrid || []
    const dur = analysis?.duration || totalDuration
    const maxLines = dur <= 42 ? Math.min(rawLines.length, 10) : rawLines.length
    const selected = rawLines.slice(0, maxLines)

    const startPad = Math.min(3.5, dur * 0.07)
    const endPad = Math.max(startPad + 2, dur - Math.min(3.0, dur * 0.06))
    const span = Math.max(2, endPad - startPad)

    const parsed = selected.map((text, idx) => {
      let t = startPad + (idx / Math.max(1, selected.length)) * span
      if (beatGrid.length > 0) {
        let bestBeat = t
        let bestDist = Infinity
        for (const b of beatGrid) {
          const d = Math.abs(b - t)
          if (d < bestDist) {
            bestDist = d
            bestBeat = b
          }
        }
        if (bestDist < 0.55) t = bestBeat
      }
      const wordCount = text.split(/\s+/).filter(Boolean).length || 1
      const naturalCap = Math.max(1.25, Math.min(4.6, wordCount * 0.48 + 0.45))
      return { startTime: t, endTime: t + naturalCap, text, explicitWords: null }
    })

    for (let i = 0; i < parsed.length; i++) {
      const nextT = i + 1 < parsed.length ? parsed[i + 1].startTime : dur - 0.3
      parsed[i].endTime = Math.min(parsed[i].endTime, Math.max(parsed[i].startTime + 0.85, nextT - 0.06))
    }

    return this.buildWordTimings(parsed, analysis)
  }

  /**
   * Estimates phonetic syllable & vocal sustain weight for natural Spicy-Lyrics pacing.
   */
  static countSyllables(word, isPhraseFinal = false) {
    const clean = String(word || '')
      .toLowerCase()
      .replace(/[^a-z']/g, '')
    if (!clean) return 1.0
    if (FUNCTION_WORDS.has(clean)) return 0.62

    let stripped = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '')
    if (!stripped) stripped = clean
    const matches = stripped.match(/[aeiouy]{1,2}/g)
    let syl = matches ? matches.length : 1
    if (/(oo|ee|oh|ah|ye|ay|ow)/.test(clean)) syl += 0.35
    if (isPhraseFinal) syl += 0.45
    return Math.max(0.6, syl)
  }

  static _refineLineEndWithVocalTail(startTime, rawEndTime, analysis) {
    const env = analysis?.playbackEnvelopes
    const vocalMid = env?.vocalMid
    const fps = env?.fps || 20
    if (!vocalMid || vocalMid.length < 10 || rawEndTime - startTime < 1.2) {
      return rawEndTime
    }

    const i0 = Math.max(0, Math.floor(startTime * fps))
    const i1 = Math.min(vocalMid.length - 1, Math.floor(rawEndTime * fps))
    if (i1 <= i0 + 4) return rawEndTime

    let peakVocal = 0.01
    for (let k = i0; k <= i1; k++) {
      if (vocalMid[k] > peakVocal) peakVocal = vocalMid[k]
    }
    if (peakVocal < 0.12) return rawEndTime

    const threshold = peakVocal * 0.22
    const minEndIdx = Math.min(i1, Math.floor((startTime + 0.65) * fps))
    let trimmedIdx = i1
    while (trimmedIdx > minEndIdx && vocalMid[trimmedIdx] < threshold) {
      trimmedIdx--
    }

    // Add brief release breathing margin (120ms) after trailing vocal drops off
    return Math.min(rawEndTime, Math.max(startTime + 0.65, trimmedIdx / fps + 0.12))
  }

  /**
   * Builds Spicy-Lyrics progressive word timings using acoustic tail trimming,
   * syllable weights, local vocal envelope contour, and onset alignment.
   */
  static buildWordTimings(parsedLines, analysis) {
    const onsets = analysis?.onsets || []
    const env = analysis?.playbackEnvelopes
    const vocalMid = env?.vocalMid || null
    const envFps = env?.fps || 20
    const phraseCards = []

    const sampleVocal = (t) => {
      if (!vocalMid || vocalMid.length === 0) return 0.5
      const idx = Math.max(0, Math.min(vocalMid.length - 1, Math.round(t * envFps)))
      return vocalMid[idx]
    }

    for (const line of parsedLines) {
      const refinedEnd = this._refineLineEndWithVocalTail(line.startTime, line.endTime, analysis)

      if (line.explicitWords && line.explicitWords.length > 0) {
        const chunks = this._splitIntoMusicalPhrases(line.explicitWords, (w) => w.text)
        for (let c = 0; c < chunks.length; c++) {
          const chunk = chunks[c]
          const cStart = chunk[0].startTime
          const cEnd =
            c + 1 < chunks.length
              ? Math.max(cStart + 0.75, chunks[c + 1][0].startTime - 0.04)
              : Math.max(cStart + 0.75, refinedEnd)

          const words = chunk.map((w, idx) => {
            const nextW = w.endTime
              ? w.endTime
              : idx + 1 < chunk.length
                ? chunk[idx + 1].startTime
                : cEnd
            const strong = this._hasStrongOnsetNear(onsets, w.startTime, 0.1)
            const emp = this._isEmphasisWord(w.text, idx === chunk.length - 1, strong, nextW - w.startTime)
            return {
              text: w.text,
              startTime: w.startTime,
              endTime: Math.max(w.startTime + 0.14, nextW),
              emphasis: emp,
              role: emp ? 'accent' : 'hero'
            }
          })
          phraseCards.push({
            startTime: cStart,
            endTime: Math.max(cStart + 0.75, cEnd),
            text: words.map((w) => w.text).join(' '),
            words
          })
        }
        continue
      }

      const rawWords = (line.text || '').split(/\s+/).filter(Boolean)
      if (rawWords.length === 0) continue

      const lineSpan = Math.max(0.75, refinedEnd - line.startTime)
      const wordChunks = this._splitIntoMusicalPhrases(rawWords, (w) => w)
      const totalSyl = rawWords.reduce(
        (sum, w, idx) => sum + this.countSyllables(w, idx === rawWords.length - 1),
        0
      )
      let cursor = line.startTime

      for (let c = 0; c < wordChunks.length; c++) {
        const chunkWords = wordChunks[c]
        const chunkSyl = chunkWords.reduce(
          (sum, w, idx) => sum + this.countSyllables(w, idx === chunkWords.length - 1),
          0
        )
        const chunkDur = Math.max(0.7, (chunkSyl / Math.max(1, totalSyl)) * lineSpan)

        let pStart = cursor
        if (c > 0 && onsets.length > 0) {
          const snapped = this._findNearestOnset(onsets, pStart, 0.08)
          if (snapped && snapped.time > cursor - 0.06 && snapped.time < cursor + chunkDur * 0.3) {
            pStart = snapped.time
          }
        }
        const pEnd = cursor + chunkDur
        cursor = pEnd

        // Syllable + local vocal energy weighting ("Keep Syllable Pace")
        const spanDur = Math.max(0.45, pEnd - pStart)
        const weights = chunkWords.map((w, idx) => {
          const approxT = pStart + ((idx + 0.5) / chunkWords.length) * spanDur
          const vBoost = 0.65 + 0.35 * sampleVocal(approxT)
          return this.countSyllables(w, idx === chunkWords.length - 1) * vBoost
        })
        const wTotal = weights.reduce((a, b) => a + b, 0)
        let wCursor = pStart

        const words = chunkWords.map((wordText, idx) => {
          const share = (weights[idx] / Math.max(0.01, wTotal)) * spanDur
          let wStart = wCursor
          const wEnd = wCursor + share
          wCursor = wEnd

          if (idx > 0 && onsets.length > 0) {
            const nearest = this._findNearestOnset(onsets, wStart, 0.065)
            if (nearest && nearest.time > pStart + 0.04 && nearest.time < wEnd - 0.08) {
              wStart = nearest.time
            }
          }

          const wordDur = Math.max(0.14, wEnd - wStart)
          const strongOnset = this._hasStrongOnsetNear(onsets, wStart, 0.09)
          const emphasis = this._isEmphasisWord(wordText, idx === chunkWords.length - 1, strongOnset, wordDur)

          return {
            text: wordText,
            startTime: wStart,
            endTime: wStart + wordDur,
            emphasis,
            role: emphasis ? 'accent' : 'hero'
          }
        })

        phraseCards.push({
          startTime: pStart,
          endTime: Math.max(pStart + 0.65, pEnd - 0.02),
          text: chunkWords.join(' '),
          words
        })
      }
    }

    return phraseCards
  }

  /**
   * Keeps 1-8 word lines together for fluid Spicy-Lyrics reading; splits only 9+ word lines cleanly.
   */
  static _splitIntoMusicalPhrases(items, getText = (x) => String(x)) {
    const n = items.length
    if (n <= 8) return [items]

    if (n <= 14) {
      let bestSplit = Math.ceil(n / 2)
      let bestScore = -Infinity
      const minSide = Math.min(3, Math.floor(n / 2))

      for (let i = minSide; i <= n - minSide; i++) {
        const prevTxt = getText(items[i - 1])
        const nextTxt = getText(items[i]).toLowerCase().replace(/[^a-z]/g, '')
        let score = -Math.abs(i - n / 2) * 0.8
        if (/[,;—!?]$/.test(prevTxt)) score += 4.0
        if (SPLIT_CONJUNCTIONS.has(nextTxt)) score += 2.5
        if (score > bestScore) {
          bestScore = score
          bestSplit = i
        }
      }
      return [items.slice(0, bestSplit), items.slice(bestSplit)]
    }

    const chunks = []
    let i = 0
    while (i < n) {
      const rem = n - i
      if (rem <= 8) {
        chunks.push(items.slice(i))
        break
      }
      const size = rem <= 12 ? Math.ceil(rem / 2) : 6
      chunks.push(items.slice(i, i + size))
      i += size
    }
    return chunks
  }

  static _findNearestOnset(onsets, targetTime, maxWindow) {
    let best = null
    let bestDist = maxWindow
    for (let i = 0; i < onsets.length; i++) {
      const o = onsets[i]
      const dist = Math.abs(o.time - targetTime)
      if (dist < bestDist) {
        bestDist = dist
        best = o
      }
      if (o.time > targetTime + maxWindow) break
    }
    return best
  }

  static _hasStrongOnsetNear(onsets, targetTime, maxWindow) {
    const o = this._findNearestOnset(onsets, targetTime, maxWindow)
    return !!(o && o.strength > 0.7)
  }

  static _isEmphasisWord(text, isLastWord, hasStrongOnset, wordDur = 0.35) {
    const letters = text.replace(/[^a-zA-Z]/g, '')
    if (letters.length >= 2 && letters === letters.toUpperCase()) return true
    if (/[!?]$/.test(text)) return true
    if (wordDur >= 0.72 && letters.length >= 3) return true
    if (isLastWord && letters.length >= 4 && hasStrongOnset) return true
    return false
  }
}
