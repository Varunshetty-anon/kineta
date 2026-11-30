import { lineIndexAt } from './timeline.js'
import { clamp, escapeHtml } from '../core/util.js'

// held-note letter blooms split by grapheme, and never split Indic / Arabic / Hangul words (vowel signs and
// conjuncts would render as broken dotted circles)
const COMPLEX = /[֐-ࣿऀ-෿฀-໿က-႟가-힯]/
const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const graphemes = (t) => (SEG ? [...SEG.segment(t)].map((x) => x.segment) : [...t])

// Spicy-Lyrics-style synced view: word gradient fill, lift + glow on the sung word,
// letter animation on held notes, backing vocals, interlude dots, spring scrolling.
export class LyricsFlow {
  constructor(host, { onSeek = null, anchor = 0.32, className = '' } = {}) {
    this.root = document.createElement('div')
    host.appendChild(this.root)
    this.root.classList.add('lf')
    if (className) this.root.classList.add(...className.split(' '))
    this.inner = document.createElement('div')
    this.inner.className = 'lf-inner'
    this.root.appendChild(this.inner)
    this.onSeek = onSeek
    this.anchor = anchor
    this.tl = null
    this.cur = -2
    this.scrollY = 0
    this.targetY = 0
    this.lastT = 0
    this.lastFrame = performance.now()
    this.userScrollUntil = 0
    this.root.addEventListener(
      'wheel',
      (e) => {
        this.userScrollUntil = performance.now() + 2500
        this.scrollY -= e.deltaY
        this.applyScroll()
      },
      { passive: true }
    )
    this.ro = new ResizeObserver(() => {
      this.measure()
    })
    this.ro.observe(this.root)
  }

  setTimeline(tl) {
    this.tl = tl
    this.cur = -2
    this.inner.innerHTML = ''
    this.lineEls = []
    this.dotEls = new Map()
    if (!tl || !tl.lines.length) {
      this.root.classList.add('empty')
      return
    }
    this.root.classList.remove('empty')
    const frag = document.createDocumentFragment()
    const interBefore = new Map(tl.interludes.map((it) => [it.before, it]))
    tl.lines.forEach((line, i) => {
      if (interBefore.has(i)) {
        const it = interBefore.get(i)
        const d = document.createElement('div')
        d.className = 'lf-dots'
        d.innerHTML = '<i></i><i></i><i></i>'
        frag.appendChild(d)
        this.dotEls.set(it, d)
      }
      const el = document.createElement('div')
      el.className = 'lf-line' + (line.bgOnly ? ' bg-only' : '')
      el.dataset.i = i
      const main = document.createElement('div')
      main.className = 'lf-main'
      const bg = document.createElement('div')
      bg.className = 'lf-bgline'
      const wordEls = []
      for (const w of line.words) {
        const span = document.createElement('span')
        span.className = 'lf-w' + (w.long ? ' long' : '') + (w.emph ? ' emph' : '')
        const txt = w.bg && !line.bgOnly ? w.text.replace(/[()]/g, '') : w.text
        if (w.long && !COMPLEX.test(txt)) {
          const letters = graphemes(txt)
          span.innerHTML = letters
            .map((ch) => (ch === ' ' ? ' ' : `<span class="lf-l">${escapeHtml(ch)}</span>`))
            .join('')
          span._letters = [...span.querySelectorAll('.lf-l')]
        } else {
          span.textContent = txt
        }
        span._w = w
        span._p = -1
        ;(w.bg && !line.bgOnly ? bg : main).appendChild(span)
        wordEls.push(span)
      }
      el.appendChild(main)
      if (bg.childNodes.length) el.appendChild(bg)
      el._words = wordEls
      el._line = line
      if (this.onSeek) el.addEventListener('click', () => this.onSeek(line.start))
      frag.appendChild(el)
      this.lineEls.push(el)
    })
    this.inner.appendChild(frag)
    this.measure()
  }

  measure() {
    if (!this.lineEls?.length) return
    this.h = this.root.clientHeight
    this.offsets = this.lineEls.map((e) => e.offsetTop + e.offsetHeight / 2)
    this.update(this.lastT, true)
  }

  setLineState(i, t) {
    const el = this.lineEls[i]
    if (!el) return
    const line = el._line
    const active = t >= line.start - 0.05 && t <= line.end + 0.35
    for (const span of el._words) {
      const w = span._w
      let p = (t - w.start) / Math.max(0.05, w.end - w.start)
      p = clamp(p)
      if (!active) p = t > line.end ? 1 : 0
      if (Math.abs(p - span._p) < 0.002) continue
      span._p = p
      span.style.setProperty('--p', p.toFixed(3))
      const on = p > 0 && p < 1
      span.classList.toggle('on', on)
      span.classList.toggle('done', p >= 1)
      if (span._letters) {
        const n = span._letters.length
        span._letters.forEach((l, k) => {
          const lp = clamp(p * n - k)
          l.style.setProperty('--lp', lp.toFixed(3))
        })
      }
    }
    el.classList.toggle('active', active)
  }

  update(t, force = false) {
    this.lastT = t
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000)
    this.lastFrame = now
    if (!this.tl || !this.lineEls?.length) return
    let idx = lineIndexAt(this.tl, t)
    if (idx !== this.cur || force) {
      const prev = this.cur
      this.cur = idx
      this.lineEls.forEach((el, i) => {
        const d = idx < 0 ? i + 1 : i - idx
        el.classList.toggle('past', d < 0)
        el.classList.toggle('future', d > 0)
        el.style.setProperty('--d', Math.min(4, Math.abs(d)))
        if (i !== idx && (i === prev || force)) this.setLineState(i, t)
      })
      if (force) this.lineEls.forEach((_, i) => this.setLineState(i, t))
    }
    // the active line (and an overlapping previous line) animate every frame
    if (idx >= 0) {
      this.setLineState(idx, t)
      if (idx > 0) this.setLineState(idx - 1, t)
      if (idx + 1 < this.lineEls.length) this.setLineState(idx + 1, t)
    }
    // interlude dots
    for (const [it, d] of this.dotEls) {
      const inside = t >= it.start && t <= it.end
      d.classList.toggle('on', inside)
      if (inside) d.style.setProperty('--ip', ((t - it.start) / Math.max(0.1, it.end - it.start)).toFixed(3))
    }
    // spring scroll to keep the sung line at the anchor height
    const focus = idx < 0 ? 0 : idx
    let target = this.anchor * this.h - (this.offsets?.[focus] ?? 0)
    // during an interlude, center the dots before the upcoming line
    if (now > this.userScrollUntil) {
      this.targetY = target
      const k = 1 - Math.exp(-dt * 7)
      this.scrollY += (this.targetY - this.scrollY) * (force ? 1 : k)
      this.applyScroll()
    }
  }

  applyScroll() {
    this.inner.style.transform = `translate3d(0, ${this.scrollY.toFixed(1)}px, 0)`
  }

  destroy() {
    this.ro.disconnect()
    this.inner.remove()
  }
}
