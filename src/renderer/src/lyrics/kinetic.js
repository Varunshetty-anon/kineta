import { LyricsFlow } from './flow.js'
import { lineIndexAt } from './timeline.js'
import { genome } from '../show/genome.js'
import { clamp, escapeHtml } from '../core/util.js'

const LEAD = 0.06 // motion starts a hair early so the peak lands on the syllable
const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&*+/<>'
const LETTER_STYLES = new Set(['wave', 'typewriter', 'scramble', 'neon', 'cinema'])
// scripts whose letters must never be split into separate spans (vowel signs, conjuncts, joining forms)
const COMPLEX = /[֐-ࣿऀ-෿฀-໿က-႟가-힯]/
const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const graphemes = (s) => (SEG ? [...SEG.segment(s)].map((x) => x.segment) : [...s])
// letter styles have a word-level twin for complex scripts
const WORD_TWIN = { wave: 'rise', typewriter: 'blur', scramble: 'blur', neon: 'rise' }
export const isComplexScript = (s) => COMPLEX.test(s || '')

function chunkLine(line) {
  const chunks = []
  let cur = []
  const flush = () => {
    if (cur.length) chunks.push(cur)
    cur = []
  }
  for (const w of line.words) {
    if (w.bg) continue
    cur.push(w)
    const t = w.text.trim()
    if (/[,.!?;:]$/.test(t) || w.end - w.start > 0.55 || cur.length >= 3 || cur.map((x) => x.text).join('').length > 13) flush()
  }
  flush()
  return chunks.map((ws) => ({ words: ws, start: ws[0].start, end: ws[ws.length - 1].end }))
}

const wordText = (w) => (w.bg ? w.text.replace(/[()]/g, '') : w.text)

function wordHtml(w, style, idx) {
  const txt = wordText(w)
  const cls = `kw${w.bg ? ' bg' : ''}${w.emph ? ' emph' : ''}`
  if (style === 'split') return `<span class="${cls}" data-i="${idx}"><span class="top">${escapeHtml(txt)}</span><span class="bot">${escapeHtml(txt)}</span></span>`
  if (LETTER_STYLES.has(style) && COMPLEX.test(txt)) return `<span class="${cls} plain" data-i="${idx}">${escapeHtml(txt)}</span>`
  if (LETTER_STYLES.has(style)) {
    const letters = graphemes(txt).map((ch, i) => `<span class="kc" style="--i:${i}">${ch === ' ' ? '&nbsp;' : escapeHtml(ch)}</span>`).join('')
    return `<span class="${cls}" data-i="${idx}">${letters}</span>`
  }
  return `<span class="${cls}" data-i="${idx}">${escapeHtml(txt)}</span>`
}

export class KineticLyrics {
  constructor(root) {
    this.root = root
    root.classList.add('kl')
    root.innerHTML = `
      <div class="kl-mode kl-flow"></div>
      <div class="kl-mode kl-line"></div>
      <div class="kl-mode kl-impact"></div>
      <div class="kl-mode kl-cinema"></div>`
    this.flowEl = root.querySelector('.kl-flow')
    this.lineEl = root.querySelector('.kl-line')
    this.impactEl = root.querySelector('.kl-impact')
    this.cinemaEl = root.querySelector('.kl-cinema')
    this.flow = new LyricsFlow(this.flowEl, { anchor: 0.42, className: 'in-show' })
    this.mode = 'hidden'
    this.tl = null
    this.built = new Map()
    this.styles = []
  }

  setWorld(worldKey, W) {
    this.root.dataset.world = worldKey
    const f = { ...W.fonts, ...(this.fontOverride || {}) }
    // Latin display face first, then a matching Noto face for Indic / Arabic / CJK lyrics
    const stack = (face) => `${face}, ${/Fraunces|Serif/.test(face) ? 'var(--intl-serif)' : 'var(--intl-sans)'}`
    this.root.style.setProperty('--kl-flow-font', stack(f.flow))
    this.root.style.setProperty('--kl-line-font', stack(f.line))
    this.root.style.setProperty('--kl-impact-font', stack(f.impact))
    this.root.style.setProperty('--kl-cinema-font', stack(f.cinema))
    this.root.classList.toggle('upper', !!W.upper)
  }

  setPalette(pal) {
    const c = (v) => `rgb(${v.map((x) => Math.round(x * 255)).join(' ')})`
    this.root.style.setProperty('--kl-glow', c(pal.c0))
    this.root.style.setProperty('--kl-accent', c(pal.c1))
    this.root.style.setProperty('--kl-hi', c(pal.c3))
  }

  setTimeline(tl, lineStyles = []) {
    this.tl = tl
    this.styles = lineStyles
    this.flow.setTimeline(tl)
    for (const el of this.built.values()) el.remove()
    this.built.clear()
    this.impactEl.innerHTML = ''
    this.curChunk = null
    this.lastChunkKey = null
    this.chunks = tl ? tl.lines.map((l) => chunkLine(l)) : []
  }

  setMode(mode) {
    if (!this.tl) mode = 'hidden'
    if (mode === this.mode) return
    this.mode = mode
    for (const [m, el] of [
      ['flow', this.flowEl],
      ['line', this.lineEl],
      ['impact', this.impactEl],
      ['cinema', this.cinemaEl]
    ])
      el.classList.toggle('on', m === mode)
    if (mode === 'flow') this.flow.measure()
  }

  update(t, _beat = 0, vocal = 0) {
    if (!this.tl) return
    const v = clamp(vocal)
    if (Math.abs(v - (this._lastVocal ?? -1)) > 0.015) {
      this._lastVocal = v
      this.root.style.setProperty('--vocal', v.toFixed(2))
    }
    const m = this.mode
    if (m === 'flow') this.flow.update(t)
    else if (m === 'line') this.updateLine(t)
    else if (m === 'impact') this.updateImpact(t)
    else if (m === 'cinema') this.updateCinema(t)
  }

  styleOf(i) {
    return this.styles[i] || { style: 'rise', layout: 'center' }
  }

  // build a line's DOM on demand (the next line is always pre-built -> zero-delay entrance)
  buildLine(i, container, kind) {
    const key = `${kind}:${i}`
    if (this.built.has(key)) return this.built.get(key)
    const line = this.tl.lines[i]
    if (!line) return null
    const { style, layout } = this.styleOf(i)
    const lineText = line.words.map((w) => w.text).join('')
    let st = kind === 'cinema' ? 'cinema' : style
    if (st !== 'cinema' && WORD_TWIN[st] && COMPLEX.test(lineText)) st = WORD_TWIN[st]
    const custom = st.startsWith('custom:') ? genome.customStyle(st) : null
    const clsName = custom ? 'custom' : st
    const el = document.createElement('div')
    el.className = `kl-l ls-${clsName} lay-${kind === 'cinema' ? 'lower' : layout}`
    if (custom) {
      el.style.setProperty('--cy', `${custom.y}px`)
      el.style.setProperty('--cblur', `${custom.blur}px`)
      el.style.setProperty('--csc', String(custom.scale))
      el.style.setProperty('--ctrk', `${custom.track}em`)
      el.style.setProperty('--cglow', String(custom.glow))
    }
    const words = line.words
    const chars = words.reduce((a, w) => a + w.text.length, 0)
    el.style.setProperty('--len', clamp(1.3 - chars / 55, 0.55, 1.12).toFixed(2))
    const main = words.filter((w) => !w.bg)
    if (st === 'kicker' && main.length >= 3) {
      const k = Math.max(1, Math.min(3, Math.round(main.length * 0.3)))
      const kickIdx = new Set(main.slice(0, k).map((w) => words.indexOf(w)))
      const html = (filter) => words.map((w, j) => (filter(j) ? wordHtml(w, st, j) : '')).join('')
      el.innerHTML = `<div class="kick">${html((j) => kickIdx.has(j))}</div><div class="hero">${html((j) => !kickIdx.has(j))}</div>`
    } else {
      el.innerHTML = words.map((w, j) => wordHtml(w, st, j)).join('')
    }
    el._items = [...el.querySelectorAll('.kw')].map((span) => {
      const w = words[Number(span.dataset.i)]
      return { el: span, w, p: -1, on: false, letters: [...span.querySelectorAll('.kc')], text: graphemes(wordText(w)), decoded: false }
    })
    if (st === 'scramble') for (const it of el._items) it.letters.forEach((L, k) => it.text[k] !== ' ' && (L.textContent = GLYPHS[(k * 7 + i) % GLYPHS.length]))
    el._line = line
    el._style = st
    container.appendChild(el)
    this.built.set(key, el)
    return el
  }

  retire(prefix, keep) {
    for (const [key, el] of this.built) {
      if (!key.startsWith(prefix)) continue
      if (keep.includes(Number(key.split(':')[1]))) continue
      if (!el.classList.contains('cur') && !el.classList.contains('out')) continue // pre-built, never shown
      if (!el.classList.contains('out')) {
        el.classList.remove('cur')
        el.classList.add('out')
        el._outAt = performance.now()
      } else if (performance.now() - el._outAt > 900) {
        el.remove()
        this.built.delete(key)
      }
    }
    // drop stale pre-builds far behind
    for (const [key, el] of this.built) {
      if (!key.startsWith(prefix)) continue
      const i = Number(key.split(':')[1])
      if (!keep.includes(i) && !el.classList.contains('out') && !el.classList.contains('cur') && i < Math.min(...keep, 1e9)) {
        el.remove()
        this.built.delete(key)
      }
    }
  }

  animateWords(el, t) {
    const st = el._style
    for (const it of el._items) {
      const w = it.w
      const on = t + LEAD >= w.start
      if (on !== it.on) {
        it.on = on
        it.el.classList.toggle('in', on)
      }
      const p = clamp((t - w.start) / Math.max(0.05, w.end - w.start))
      if (Math.abs(p - it.p) > 0.004) {
        it.p = p
        it.el.style.setProperty('--p', p.toFixed(3))
      }
      if (!it.letters.length || !on) continue
      const n = it.letters.length
      const lp = clamp(((t + LEAD - w.start) / Math.max(0.12, w.end - w.start)) * 1.6)
      const shown = st === 'typewriter' ? Math.ceil(lp * n) : n
      for (let k = 0; k < n; k++) {
        const vis = k < shown
        const L = it.letters[k]
        if (L._v !== vis) {
          L._v = vis
          L.classList.toggle('in', vis)
        }
      }
      if (st === 'scramble' && !it.decoded) {
        const dp = clamp((t - w.start) / Math.max(0.1, Math.min(0.35, (w.end - w.start) * 0.6)))
        const keep = Math.floor(dp * n)
        for (let k = 0; k < n; k++) {
          if (it.text[k] === ' ') continue
          it.letters[k].textContent = k < keep ? it.text[k] : GLYPHS[(Math.random() * GLYPHS.length) | 0]
        }
        if (dp >= 1) it.decoded = true
      }
    }
  }

  updateLine(t) {
    const idx = lineIndexAt(this.tl, t + LEAD)
    const line = this.tl.lines[idx]
    const showIdx = line && t <= line.end + 1.1 ? idx : -1
    const nextIdx = idx + 1
    if (this.tl.lines[nextIdx]) this.buildLine(nextIdx, this.lineEl, 'line')
    if (showIdx >= 0) {
      const el = this.buildLine(showIdx, this.lineEl, 'line')
      if (!el.classList.contains('cur')) {
        el.classList.remove('out')
        void el.offsetWidth
        el.classList.add('cur')
      }
      this.animateWords(el, t)
    }
    this.retire('line:', showIdx >= 0 ? [showIdx, nextIdx] : [nextIdx])
  }

  updateImpact(t) {
    const idx = lineIndexAt(this.tl, t + LEAD)
    if (idx < 0) return this.dropChunk()
    const chunks = this.chunks[idx] || []
    let ci = -1
    for (let k = 0; k < chunks.length; k++) if (chunks[k].start <= t + LEAD) ci = k
    if (ci < 0) return this.dropChunk()
    const line = this.tl.lines[idx]
    const ch = chunks[ci]
    const endT = ci === chunks.length - 1 ? Math.max(ch.end + 0.35, line.end + 0.2) : chunks[ci + 1].start
    if (t > endT + 0.05) return this.dropChunk()
    const key = `${idx}:${ci}`
    if (key !== this.lastChunkKey) {
      this.dropChunk()
      const { style } = this.styleOf(idx)
      const el = document.createElement('div')
      // one anchor per section (centre column / left rail / lower third), like a designed lyric video;
      // no random corners and no random tilt
      const { layout } = this.styleOf(idx)
      const pos = layout === 'left' ? 'pl' : layout === 'lower' ? 'pb' : 'pc'
      el.className = `kl-chunk is-${style} ${pos}${ci === chunks.length - 1 || ch.words.some((w) => w.emph) ? ' emph' : ''}`
      const text = ch.words.map((w) => w.text).join('').trim()
      const glyphs = graphemes(text).length
      el.style.setProperty('--sz', clamp(10.5 / Math.max(4, glyphs), 0.42, 1.15).toFixed(2))
      el.style.setProperty('--rot', '0deg')
      const inner = ch.words.map((w) => `<span class="kiw${style === 'stackslam' ? ' sw' : ''}">${escapeHtml(style === 'stackslam' ? w.text.trim() : w.text)}</span>`).join('')
      el.innerHTML = `<span class="echo">${escapeHtml(text)}</span><span class="main">${inner}</span>`
      el._items = [...el.querySelectorAll('.kiw')].map((e, i) => ({ el: e, w: ch.words[i], p: -1 }))
      this.impactEl.appendChild(el)
      void el.offsetWidth
      el.classList.add('cur')
      this.curChunk = el
      this.lastChunkKey = key
    }
    for (const it of this.curChunk._items) {
      const p = clamp((t - it.w.start) / Math.max(0.05, it.w.end - it.w.start))
      if (Math.abs(p - it.p) > 0.004) {
        it.p = p
        it.el.style.setProperty('--p', p.toFixed(3))
      }
    }
  }

  dropChunk() {
    if (!this.curChunk) return
    const old = this.curChunk
    old.classList.remove('cur')
    old.classList.add('out')
    setTimeout(() => old.remove(), 450)
    this.curChunk = null
    this.lastChunkKey = null
  }

  updateCinema(t) {
    const idx = lineIndexAt(this.tl, t + LEAD)
    const line = this.tl.lines[idx]
    const showIdx = line && t <= line.end + 1.6 ? idx : -1
    if (showIdx >= 0) {
      const el = this.buildLine(showIdx, this.cinemaEl, 'cinema')
      if (!el.classList.contains('cur')) {
        el.classList.remove('out')
        void el.offsetWidth
        el.classList.add('cur')
      }
      for (const it of el._items) {
        const w = it.w
        if (!it.letters.length) {
          // complex script: reveal whole words (letters can't be split)
          const on = t + LEAD >= w.start
          if (it.on !== on) {
            it.on = on
            it.el.classList.toggle('in', on)
          }
          continue
        }
        const n = it.letters.length || 1
        it.letters.forEach((L, k) => {
          const on = t + LEAD >= w.start + ((w.end - w.start) * k) / n
          if (L._v !== on) {
            L._v = on
            L.classList.toggle('in', on)
          }
        })
      }
    }
    this.retire('cinema:', showIdx >= 0 ? [showIdx] : [])
  }
}
