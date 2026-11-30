// Parsers: LRCLIB "lyricsfile" (word-timed YAML), enhanced LRC (<mm:ss.xx> word tags), plain LRC

function unquote(v) {
  v = v.trim()
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'")
  if (v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v)
    } catch {
      return v.slice(1, -1)
    }
  }
  return v
}

// Minimal YAML reader for LRCLIB lyricsfile schema
export function parseLyricsFile(yaml) {
  const lines = []
  let cur = null
  let word = null
  let section = null
  let meta = {}
  let lineIndent = -1
  for (const raw of String(yaml).split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const indent = raw.length - raw.trimStart().length
    let t = raw.trim()
    const isItem = t.startsWith('- ')
    if (indent === 0 && !isItem) {
      section = t.replace(/:.*$/, '')
      continue
    }
    if (section === 'metadata') {
      const m = t.match(/^([\w_]+):\s*(.*)$/)
      if (m) meta[m[1]] = unquote(m[2])
      continue
    }
    if (section !== 'lines') continue
    if (isItem) t = t.slice(2)
    const m = t.match(/^([\w_]+):\s*(.*)$/)
    if (!m) continue
    const [, k, v] = m
    if (isItem && (lineIndent < 0 || indent <= lineIndent)) {
      lineIndent = indent
      cur = { text: '', start: 0, end: 0, words: [] }
      lines.push(cur)
      word = null
    } else if (isItem && cur) {
      word = { text: '', start: 0 }
      cur.words.push(word)
    } else if (!isItem && indent <= lineIndent + 2) {
      word = null
    }
    if (k === 'words') {
      word = null
      continue
    }
    const target = word || cur
    if (!target) continue
    if (k === 'text') target.text = unquote(v)
    else if (k === 'start_ms') target.start = Number(v) / 1000
    else if (k === 'end_ms') target.end = Number(v) / 1000
    else target[k] = unquote(v)
  }
  return { meta, lines: lines.filter((l) => l.text || l.words.length) }
}

const TS = /\[(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g
const WTS = /<(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)>/g
const toSec = (m, s) => Number(m) * 60 + Number(String(s).replace(':', '.'))

export function parseLrc(text) {
  const out = []
  let offset = 0
  for (const raw of String(text).split(/\r?\n/)) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\]/i)
    if (off) {
      offset = Number(off[1]) / 1000
      continue
    }
    const stamps = [...raw.matchAll(TS)]
    if (!stamps.length) continue
    const body = raw.replace(TS, '').trim()
    for (const st of stamps) {
      const start = toSec(st[1], st[2]) - offset
      const words = []
      if (WTS.test(body)) {
        WTS.lastIndex = 0
        const parts = body.split(/(<\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?>)/)
        let t = start
        for (const p of parts) {
          const m = p.match(/^<(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)>$/)
          if (m) t = toSec(m[1], m[2]) - offset
          else if (p.trim()) {
            for (const w of p.split(/(?<=\s)/)) if (w.trim()) words.push({ text: w, start: t })
          }
        }
      }
      out.push({ start, end: 0, text: body.replace(WTS, '').replace(/\s+/g, ' ').trim(), words })
    }
  }
  out.sort((a, b) => a.start - b.start)
  return out
}

// rough syllable estimate (latin + other scripts) for natural word timing
export function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-zÀ-ɏ]/g, '')
  if (!w) return Math.max(1, Math.round(word.trim().length / 3))
  const groups = w.replace(/e$/, '').match(/[aeiouyà-ÿ]+/g)
  return Math.max(1, groups ? groups.length : 1)
}
