import { syllables } from './parse.js'

const BG_WORD = /^\(.*\)?[,.!?]*\s*$|^\(|\)[,.!?]*\s*$/

// Build a playable timeline: every word gets start/end, lines get end,
// interludes are found, and (optionally) a global offset is fitted to the vocal envelope.
export function buildTimeline(lyr, { duration = 0, analysis = null } = {}) {
  if (!lyr || !lyr.lines?.length) return null
  const vocal = analysis?.envelopes?.vocal
  const fps = analysis?.envelopes?.fps || 60
  const vAt = (t) => (vocal ? vocal[Math.max(0, Math.min(vocal.length - 1, Math.round(t * fps)))] || 0 : 0)

  const src = lyr.lines.filter((l) => (l.text || '').trim() || l.words?.length)
  const lines = []
  for (let i = 0; i < src.length; i++) {
    const L = src[i]
    const next = src[i + 1]
    const nextStart = next ? next.start : duration || L.start + 6
    let words = (L.words || []).map((w) => ({ text: w.text, start: w.start, end: w.end || 0 }))
    let end = L.end || 0

    if (!words.length) {
      // line-only: estimate where singing stops using the vocal envelope
      const text = (L.text || '').trim()
      const parts = text.split(/(?<=\s)/).filter((x) => x.trim())
      const syl = parts.map((p) => syllables(p))
      const totalSyl = syl.reduce((a, b) => a + b, 0) || 1
      const naturalDur = Math.min(nextStart - L.start - 0.05, Math.max(0.9, totalSyl * 0.24 + 0.25))
      if (!end) {
        end = L.start + naturalDur
        if (vocal) {
          // extend/shrink toward the real vocal tail (max until next line)
          let t = L.start + naturalDur * 0.6
          let quiet = 0
          const limit = Math.max(L.start + 0.6, nextStart - 0.05)
          while (t < limit) {
            if (vAt(t) < 0.18) quiet += 1 / 30
            else quiet = 0
            if (quiet > 0.35) break
            t += 1 / 30
          }
          end = Math.min(limit, Math.max(L.start + 0.6, t - quiet))
        }
      }
      const span = Math.max(0.3, end - L.start)
      let weights = syl
      if (vocal) {
        let pos = 0
        weights = parts.map((p, k) => {
          const midT = L.start + ((pos + syl[k] * 0.5) / totalSyl) * span
          pos += syl[k]
          const pause = /[,;?!—]$/.test(p.trim()) ? 0.35 : 0
          return syl[k] * (0.65 + 0.7 * vAt(midT)) + pause
        })
      }
      const totalW = weights.reduce((a, b) => a + b, 0) || 1
      let acc = L.start
      words = parts.map((p, k) => {
        const w = { text: p, start: acc, end: acc + (weights[k] / totalW) * span }
        acc = w.end
        return w
      })
    } else {
      if (!end) end = Math.min(nextStart, words[words.length - 1].start + 0.8)
      for (let k = 0; k < words.length; k++) {
        const w = words[k]
        const nw = words[k + 1]
        if (!w.end) w.end = nw ? nw.start : Math.max(end, w.start + 0.25)
        // a word cannot sustain forever: cap gaps (breath) to keep fill natural
        const cap = Math.max(0.35, syllables(w.text) * 0.42)
        if (nw && w.end - w.start > cap + 0.6) w.end = w.start + cap + 0.4
      }
      end = Math.max(end, words[words.length - 1].end)
    }
    const allBg = words.length > 0 && words.every((w) => BG_WORD.test(w.text.trim()))
    for (const w of words) {
      const t = w.text.trim()
      w.bg = !allBg && (/^\(/.test(t) || /\)[,.!?]*$/.test(t)) && /[()]/.test(t)
      w.long = w.end - w.start > 0.9 && t.replace(/[^\p{L}]/gu, '').length >= 2 && t.length <= 14
      w.emph = /^[A-Z]{3,}[!?.,]*$/.test(t) || /!$/.test(t)
    }
    lines.push({ i: lines.length, start: L.start, end: Math.max(end, L.start + 0.3), text: (L.text || words.map((w) => w.text).join('')).trim(), words, bgOnly: allBg })
  }

  // fit a global offset if the vocal envelope disagrees (different master/intro)
  let offset = 0
  // word-timed lyrics on a matching master are trusted as-is (Spicy-grade data)
  const trust = lyr.kind === 'word' && Math.abs(lyr.durationDelta || 0) <= 1.5
  if (vocal && duration && !trust) {
    const evalOff = (off) => {
      let inS = 0
      let inN = 0
      let outS = 0
      let outN = 0
      for (let t = 0; t < duration; t += 0.1) {
        const v = vAt(t + off)
        const inside = lines.some((l) => t >= l.start && t <= l.end)
        if (inside) {
          inS += v
          inN++
        } else {
          outS += v
          outN++
        }
      }
      return inS / Math.max(1, inN) - outS / Math.max(1, outN)
    }
    const base = evalOff(0)
    let best = base
    let bestOff = 0
    for (let off = -2.5; off <= 2.5001; off += 0.1) {
      const s = evalOff(off)
      if (s > best) {
        best = s
        bestOff = off
      }
    }
    if (Math.abs(bestOff) >= 0.3 && best > base * 1.25 + 0.02) offset = Math.round(bestOff * 100) / 100
  }
  if (offset) {
    for (const l of lines) {
      l.start += offset
      l.end += offset
      for (const w of l.words) {
        w.start += offset
        w.end += offset
      }
    }
  }

  // per-line snap (line-timed lyrics only): community LRC timestamps are often 0.2-0.5 s early/late on some lines,
  // which is what reads as "unsynced in parts". Move each line to the real vocal onset near its stamp when the
  // vocal envelope shows a clear entry; never past the previous line, never more than 0.45 s.
  let snapped = 0
  if (vocal && lyr.kind !== 'word') {
    const step = 1 / fps
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      const prevEnd = i ? lines[i - 1].end : 0
      const lo = Math.max(prevEnd + 0.05, l.start - 0.45)
      const hi = l.start + 0.45
      let floor = 1
      for (let t = lo - 0.25; t <= l.start; t += step) floor = Math.min(floor, vAt(t))
      const thresh = Math.max(0.22, floor + 0.16)
      let best = null
      for (let t = lo; t <= hi; t += step) {
        const rising = vAt(t) >= thresh && vAt(t - step * 3) < thresh
        const sustained = vAt(t + 0.15) >= thresh * 0.9 && vAt(t + 0.3) >= thresh * 0.8
        if (rising && sustained && (best == null || Math.abs(t - l.start) < Math.abs(best - l.start))) best = t
      }
      if (best == null) continue
      const shift = Math.round((best - 0.03 - l.start) * 1000) / 1000 // land the highlight a hair before the voice
      if (Math.abs(shift) < 0.08) continue
      l.start += shift
      l.end = Math.max(l.end + shift, l.start + 0.3)
      for (const w of l.words) {
        w.start += shift
        w.end += shift
      }
      // the next line must not start before this one ends
      if (lines[i + 1] && l.end > lines[i + 1].start - 0.02) l.end = lines[i + 1].start - 0.02
      snapped++
    }
  }

  // interludes (instrumental gaps) shown as breathing dots
  const interludes = []
  if (lines[0] && lines[0].start > 6) interludes.push({ start: 0.5, end: lines[0].start - 0.15, before: 0 })
  for (let i = 0; i < lines.length - 1; i++) {
    const gap = lines[i + 1].start - lines[i].end
    if (gap > 5) interludes.push({ start: lines[i].end + 0.4, end: lines[i + 1].start - 0.15, before: i + 1 })
  }
  return { kind: lyr.kind, lines, interludes, offset, snapped, source: lyr.source }
}

// binary search helpers
export function lineIndexAt(tl, t) {
  if (!tl) return -1
  const L = tl.lines
  let lo = 0
  let hi = L.length - 1
  let ans = -1
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (L[m].start <= t) {
      ans = m
      lo = m + 1
    } else hi = m - 1
  }
  return ans
}

export function lyricDensity(tl, a, b) {
  if (!tl) return 0
  let sung = 0
  for (const l of tl.lines) {
    const s = Math.max(a, l.start)
    const e = Math.min(b, l.end)
    if (e > s) sung += e - s
  }
  return sung / Math.max(0.001, b - a)
}
