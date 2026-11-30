import { LyricAnimationDirector } from './LyricAnimationDirector.js'

const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+/'

/**
 * LyricRenderer — Spicy-Lyrics Fluid 3-Line Context & Progressive Syllable Stage
 *
 * Maintains a scrolling 3-slot optical stack (Previous blurred line above, Active
 * hero line centered with continuous syllable gradient sweep + gentle glow, Next
 * preview line below) that morphs smoothly into position without abrupt flashing.
 */
export class LyricRenderer {
  constructor(container) {
    this._container = container
    this._director = new LyricAnimationDirector()
    this._lines = []
    this._activeIdx = -1
    this._prevIdx = -1
    this._nextIdx = -1

    this._activeNode = null
    this._prevNode = null
    this._nextNode = null

    this._activeWordNodes = []
    this._lastHighlightedWordIdx = -1
    this._isHiddenForDrop = false
    this._userOverride = 'AUTO' // 'AUTO' | 'ON' | 'OFF'
    this._scrambleTimers = []
  }

  setTimeline(lines) {
    this.clear()
    this._lines = Array.isArray(lines) ? lines : []
    this._director.reset()
  }

  setUserOverride(mode) {
    this._userOverride = mode
    if (mode === 'OFF') {
      this._blastExitAll(true)
    }
  }

  get userOverride() {
    return this._userOverride
  }

  clear() {
    this._clearTimers()
    this._activeIdx = -1
    this._prevIdx = -1
    this._nextIdx = -1
    this._activeWordNodes = []
    this._lastHighlightedWordIdx = -1
    this._isHiddenForDrop = false
    this._activeNode = null
    this._prevNode = null
    this._nextNode = null
    if (this._container) {
      this._container.innerHTML = ''
    }
  }

  _clearTimers() {
    for (const id of this._scrambleTimers) clearInterval(id)
    this._scrambleTimers = []
  }

  update(state, currentTime) {
    if (!this._container) return

    if (state.paletteHex) {
      this._container.style.setProperty('--lyric-c1', state.paletteHex[0] || '#cbd5e1')
      this._container.style.setProperty('--lyric-c2', state.paletteHex[1] || '#94a3b8')
      this._container.style.setProperty('--lyric-c3', state.paletteHex[2] || '#ffffff')
      this._container.style.setProperty('--lyric-c4', state.paletteHex[3] || '#08080c')
    }
    this._container.style.setProperty('--beat-pulse', (state.beatPulse || 0).toFixed(3))

    const themeClass = `theme-${state.lyricTheme || 'EDITORIAL_PUNCH'}`
    if (!this._container.classList.contains(themeClass)) {
      this._container.className = `lyric-layer ${themeClass}`
    }

    const mode = state.mode || 'LIBRARY'
    if (mode === 'LIVE' || this._lines.length === 0 || this._userOverride === 'OFF') {
      if (this._activeNode || this._nextNode || this._prevNode) this._blastExitAll(false)
      state.lyricStyle = mode === 'LIVE' ? 'LIVE_OFF' : 'NONE'
      state.lyricActive = false
      return
    }

    const shouldHideForDrop = this._userOverride !== 'ON' && state.lyricMode === 'HIDDEN'
    if (shouldHideForDrop) {
      if (!this._isHiddenForDrop) {
        this._isHiddenForDrop = true
        this._blastExitAll(true)
      }
      state.lyricStyle = 'DROP_CLEARED'
      state.lyricActive = false
      return
    }

    if (this._isHiddenForDrop && !shouldHideForDrop) {
      this._isHiddenForDrop = false
      this._activeIdx = -1
      this._prevIdx = -1
      this._nextIdx = -1
    }

    // Locate active line
    let targetIdx = -1
    for (let i = 0; i < this._lines.length; i++) {
      const l = this._lines[i]
      if (currentTime >= l.startTime && currentTime <= l.endTime) {
        targetIdx = i
        break
      }
    }

    // Locate upcoming preview line if starting within 3.5s
    const upcomingIdx = this._findNextLineIdx(currentTime, targetIdx)
    const showNextIdx =
      upcomingIdx !== -1 && this._lines[upcomingIdx].startTime - currentTime <= 3.5 ? upcomingIdx : -1

    // Transition active line cleanly
    if (targetIdx === -1 && this._activeIdx !== -1) {
      this._demoteActiveToPrev()
    } else if (targetIdx !== -1 && targetIdx !== this._activeIdx) {
      this._promoteOrActivate(targetIdx, state)
    }

    // Sync upcoming preview slot
    if (showNextIdx !== this._nextIdx) {
      this._syncNextSlot(showNextIdx, state)
    }

    // Fade out stale prev line if gap exceeded 1.8s
    if (this._prevNode && this._prevIdx !== -1) {
      const age = currentTime - (this._lines[this._prevIdx]?.endTime || currentTime)
      if (age > 1.8 && !this._prevNode.classList.contains('is-fading')) {
        const dying = this._prevNode
        dying.classList.add('is-fading')
        this._prevNode = null
        this._prevIdx = -1
        setTimeout(() => dying.remove(), 320)
      }
    }

    state.lyricActive = this._activeIdx !== -1 && !this._isHiddenForDrop

    // Spicy-Lyrics smooth 60fps word progression + soft vocal sustain lift
    if (this._activeIdx !== -1 && this._activeWordNodes.length > 0) {
      const line = this._lines[this._activeIdx]
      let currentWordIdx = -1

      for (let w = 0; w < line.words.length && w < this._activeWordNodes.length; w++) {
        const wordObj = line.words[w]
        const el = this._activeWordNodes[w]

        if (currentTime >= wordObj.endTime) {
          el.classList.add('word-sung')
          el.classList.remove('word-active')
          el.style.setProperty('--word-fill', '100%')
          el.style.setProperty('--word-lift', '0px')
          currentWordIdx = w
        } else if (currentTime >= wordObj.startTime) {
          const span = Math.max(0.08, wordObj.endTime - wordObj.startTime)
          const prog = Math.max(0, Math.min(1, (currentTime - wordObj.startTime) / span))
          const liftPx = -3.4 * Math.sin(prog * Math.PI)
          el.classList.add('word-active')
          el.classList.remove('word-sung')
          el.style.setProperty('--word-fill', `${(prog * 100).toFixed(1)}%`)
          el.style.setProperty('--word-lift', `${liftPx.toFixed(2)}px`)
          if (span >= 0.65) el.classList.add('word-sustained')
          currentWordIdx = w
        } else {
          el.classList.remove('word-active', 'word-sung', 'word-emphasis-hit')
          el.style.setProperty('--word-fill', '0%')
          el.style.setProperty('--word-lift', '0px')
        }
      }

      if (currentWordIdx !== this._lastHighlightedWordIdx && currentWordIdx >= 0) {
        const wordObj = line.words[currentWordIdx]
        const el = this._activeWordNodes[currentWordIdx]
        if (wordObj?.emphasis && el) {
          el.classList.add('word-emphasis-hit')
          state.lyricAccent = Math.max(state.lyricAccent, 0.72)
          state.postFx.zoomPunch = Math.max(state.postFx.zoomPunch, 0.018)
          state.postFx.chromaAmount = Math.max(state.postFx.chromaAmount, 0.65)
        }
        this._lastHighlightedWordIdx = currentWordIdx
      }
    }
  }

  _findNextLineIdx(currentTime, activeIdx) {
    if (activeIdx !== -1 && activeIdx + 1 < this._lines.length) {
      return activeIdx + 1
    }
    for (let i = 0; i < this._lines.length; i++) {
      if (this._lines[i].startTime > currentTime) return i
    }
    return -1
  }

  _buildLineElement(line, dirDecision) {
    const wrapper = document.createElement('div')
    wrapper.className = `lyric-line style-${dirDecision.style}`
    wrapper.dataset.style = dirDecision.style

    if (dirDecision.style === 'SPLIT_SCREEN_ECHO') {
      const echoTop = document.createElement('div')
      echoTop.className = 'lyric-echo-ghost lyric-echo-top'
      echoTop.textContent = line.text
      const echoBottom = document.createElement('div')
      echoBottom.className = 'lyric-echo-ghost lyric-echo-bottom'
      echoBottom.textContent = line.text
      wrapper.appendChild(echoTop)
      wrapper.appendChild(echoBottom)
    }

    const words =
      line.words && line.words.length > 0
        ? line.words
        : [{ text: line.text, emphasis: false, role: 'hero' }]

    const row = document.createElement('div')
    row.className = 'lyric-words-row'
    const wordNodes = []

    words.forEach((w, idx) => {
      const span = this._makeWordSpan(w, idx, w.role || 'hero')
      row.appendChild(span)
      wordNodes.push(span)
    })

    wrapper.appendChild(row)
    return { wrapper, wordNodes }
  }

  _makeWordSpan(w, idx, role) {
    const span = document.createElement('span')
    span.className = `lyric-word role-${role}`
    if (w.emphasis) span.classList.add('is-emphasis')
    span.style.setProperty('--word-index', String(idx))
    span.style.setProperty('--word-fill', '0%')
    span.style.setProperty('--word-lift', '0px')
    span.dataset.targetText = w.text
    span.textContent = w.text
    return span
  }

  _demoteActiveToPrev() {
    if (this._prevNode) {
      const oldPrev = this._prevNode
      oldPrev.classList.add('is-fading')
      setTimeout(() => oldPrev.remove(), 260)
      this._prevNode = null
    }
    if (this._activeNode) {
      const node = this._activeNode
      node.classList.remove('is-active', 'lyric-enter')
      node.classList.add('is-prev')
      this._prevNode = node
      this._prevIdx = this._activeIdx
    }
    this._activeNode = null
    this._activeIdx = -1
    this._activeWordNodes = []
    this._lastHighlightedWordIdx = -1
  }

  _syncNextSlot(showNextIdx, state) {
    if (this._nextNode) {
      const oldNext = this._nextNode
      oldNext.remove()
      this._nextNode = null
    }
    this._nextIdx = showNextIdx
    if (showNextIdx === -1 || showNextIdx === this._activeIdx) return

    const line = this._lines[showNextIdx]
    const decision = this._director.selectForLine(
      line,
      state.genre || 'POP',
      state.lyricMode || 'FULL_KINETIC',
      state.sectionType || 'Verse'
    )
    const { wrapper, wordNodes } = this._buildLineElement(line, decision)
    wrapper.classList.add('is-next')
    this._container.appendChild(wrapper)

    this._nextNode = wrapper
    this._nextWordNodes = wordNodes
    this._nextDecision = decision
  }

  _promoteOrActivate(idx, state) {
    this._demoteActiveToPrev()
    this._clearTimers()

    let node, wordNodes, decision
    if (this._nextIdx === idx && this._nextNode) {
      node = this._nextNode
      wordNodes = this._nextWordNodes
      decision = this._nextDecision
      node.classList.remove('is-next')
      this._nextNode = null
      this._nextIdx = -1
    } else {
      const line = this._lines[idx]
      decision = this._director.selectForLine(
        line,
        state.genre || 'POP',
        state.lyricMode || 'FULL_KINETIC',
        state.sectionType || 'Verse'
      )
      const built = this._buildLineElement(line, decision)
      node = built.wrapper
      wordNodes = built.wordNodes
      node.classList.add('is-next')
      this._container.appendChild(node)
      void node.offsetWidth
      node.classList.remove('is-next')
    }

    node.classList.add('is-active', 'lyric-enter')

    if (decision.style === 'SCRAMBLE_DECODE') {
      this._runScrambleDecode(wordNodes)
    }

    if (state.lyricMode !== 'HIDDEN') {
      state.lyricAccent = Math.max(state.lyricAccent, 0.34)
    }

    state.lyricStyle = decision.style
    this._activeIdx = idx
    this._activeNode = node
    this._activeWordNodes = wordNodes
    this._lastHighlightedWordIdx = -1
  }

  _runScrambleDecode(wordNodes) {
    const startMs = performance.now()
    const totalMs = 210
    const originals = wordNodes.map((n) => n.dataset.targetText || n.textContent)

    const timer = setInterval(() => {
      const elapsed = performance.now() - startMs
      const progress = Math.min(1, elapsed / totalMs)

      wordNodes.forEach((node, wIdx) => {
        const target = originals[wIdx]
        const revealCount = Math.floor(progress * target.length)
        let out = ''
        for (let c = 0; c < target.length; c++) {
          if (c < revealCount || target[c] === ' ') out += target[c]
          else out += SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)]
        }
        node.textContent = out
      })

      if (progress >= 1) clearInterval(timer)
    }, 26)

    this._scrambleTimers.push(timer)
  }

  _blastExitAll(withShatter) {
    const nodes = [this._activeNode, this._prevNode, this._nextNode].filter(Boolean)
    this._activeNode = null
    this._prevNode = null
    this._nextNode = null
    this._activeIdx = -1
    this._prevIdx = -1
    this._nextIdx = -1
    this._activeWordNodes = []
    this._lastHighlightedWordIdx = -1
    for (const node of nodes) {
      node.classList.remove('lyric-enter', 'is-active', 'is-prev', 'is-next')
      node.classList.add(withShatter ? 'lyric-drop-blast' : 'is-fading')
      setTimeout(() => node.remove(), 320)
    }
  }
}
