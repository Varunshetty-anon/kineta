/**
 * StructuralSegmenter — Multi-feature musical structure & drop detector
 *
 * Outputs ordered sections:
 *   { startTime, endTime, sectionType, intensity, isPeak, vocalActivity }
 *
 * Types: 'Intro', 'Verse', 'Groove', 'Buildup', 'PreDrop', 'Drop', 'Breakdown', 'Outro', 'End'
 */

export class StructuralSegmenter {
  generateSections(analysis) {
    const { beatGrid, sampleRate, hopSize, duration: rawDuration } = analysis
    const contours = analysis.contours || analysis.playbackEnvelopes
    if (!contours || !contours.rms) {
      return [
        { startTime: 0, endTime: rawDuration || 90, sectionType: 'Groove', intensity: 0.7, isPeak: false, vocalActivity: 0.5 }
      ]
    }
    const fps = analysis.contours ? sampleRate / hopSize : contours.fps || 20
    const totalFrames = contours.rms.length
    const duration =
      rawDuration ||
      (beatGrid && beatGrid.length > 0 ? beatGrid[beatGrid.length - 1] + 0.5 : totalFrames / fps)

    if (!beatGrid || beatGrid.length < 4 || totalFrames < 10) {
      return [
        { startTime: 0, endTime: duration, sectionType: 'Groove', intensity: 0.7, isPeak: false, vocalActivity: 0.5 }
      ]
    }

    // Smooth energy & timbral contours
    const smoothBass = this._smoothArray(contours.bass, Math.max(2, Math.floor(fps * 0.45)))
    const smoothSub = this._smoothArray(contours.subBass || contours.bass, Math.max(2, Math.floor(fps * 0.45)))
    const smoothTreble = this._smoothArray(contours.treble, Math.max(2, Math.floor(fps * 0.45)))
    const smoothRms = this._smoothArray(contours.rms, Math.max(2, Math.floor(fps * 0.6)))
    const smoothContrast = this._smoothArray(
      contours.spectralContrast || contours.rms,
      Math.max(2, Math.floor(fps * 0.8))
    )
    const smoothVocal = this._smoothArray(
      contours.vocalPresence || contours.mid || contours.rms,
      Math.max(2, Math.floor(fps * 0.8))
    )

    const p92Bass = this._getPercentile(smoothBass, 0.92)
    const p85Rms = this._getPercentile(smoothRms, 0.85)
    const p95Rms = this._getPercentile(smoothRms, 0.95)
    const avgBass = this._getAverage(smoothBass)
    const avgRms = this._getAverage(smoothRms)

    const dropBassThreshold = avgBass + (p92Bass - avgBass) * 0.52
    const dropRmsThreshold = avgRms + (p85Rms - avgRms) * 0.48
    const isShortClip = duration <= 45

    // Beat-step sizing: shorter clips use tighter 4-beat segments so they still feel alive & edited
    const minSectionSec = isShortClip ? 2.4 : 4.5
    const introBeats = isShortClip ? Math.min(4, Math.floor(beatGrid.length / 6)) : Math.min(8, Math.floor(beatGrid.length / 8))
    const lookaheadBeats = isShortClip ? 4 : 8

    const rawSections = []
    let currentType = 'Intro'
    let currentStart = 0
    let inDrop = false
    let lastTransitionTime = 0
    let maxRmsInSection = 0
    let vocalSumInSection = 0
    let sampleCount = 0
    let prevContrastSnapshot = smoothContrast[0] || 1

    const pushSection = (endTime, nextType) => {
      const clampedEnd = Math.min(duration, endTime)
      if (clampedEnd - currentStart > 0.25) {
        const normIntensity = Math.min(1.0, Math.max(0.2, maxRmsInSection / (p95Rms || 1)))
        const avgVoc = sampleCount > 0 ? vocalSumInSection / sampleCount : 0.35
        rawSections.push({
          startTime: currentStart,
          endTime: clampedEnd,
          sectionType: currentType,
          intensity: normIntensity,
          isPeak: false,
          vocalActivity: avgVoc
        })
      }
      currentStart = clampedEnd
      currentType = nextType
      maxRmsInSection = 0
      vocalSumInSection = 0
      sampleCount = 0
    }

    const introEndBeat = Math.max(2, introBeats)
    if (beatGrid[introEndBeat] < duration * 0.3) {
      pushSection(beatGrid[introEndBeat], 'Verse')
      lastTransitionTime = beatGrid[introEndBeat]
    }

    for (let i = introEndBeat; i < beatGrid.length; i++) {
      const time = beatGrid[i]
      if (time >= duration - (isShortClip ? 2.0 : 5.0)) break

      const frameIdx = Math.min(totalFrames - 1, Math.floor(time * fps))
      const bassVal = smoothBass[frameIdx]
      const subVal = smoothSub[frameIdx]
      const rmsVal = smoothRms[frameIdx]
      const trebleVal = smoothTreble[frameIdx]
      const contrastVal = smoothContrast[frameIdx]
      const vocalVal = smoothVocal[frameIdx]

      if (rmsVal > maxRmsInSection) maxRmsInSection = rmsVal
      vocalSumInSection += vocalVal
      sampleCount++

      const timeSinceLast = time - lastTransitionTime
      if (timeSinceLast < minSectionSec) continue

      // 1. Lookahead Buildup -> PreDrop -> Drop
      if (!inDrop && i + lookaheadBeats < beatGrid.length) {
        const futureTime = beatGrid[i + lookaheadBeats]
        const futureIdx = Math.min(totalFrames - 1, Math.floor(futureTime * fps))
        const futureBass = smoothBass[futureIdx]
        const futureRms = smoothRms[futureIdx]
        const futureTreble = smoothTreble[futureIdx]

        const riserDetected =
          (futureTreble > trebleVal * 1.18 || futureRms > rmsVal * 1.25) &&
          futureBass > dropBassThreshold &&
          futureRms > dropRmsThreshold

        if (riserDetected) {
          pushSection(time, 'Buildup')
          // Insert a crisp 1.0s-1.3s PreDrop tension gap right before the drop!
          const preDropStart = Math.max(time + 0.8, futureTime - 1.15)
          if (preDropStart > time + 0.5) {
            pushSection(preDropStart, 'PreDrop')
          }
          pushSection(futureTime, 'Drop')
          inDrop = true
          lastTransitionTime = futureTime
          prevContrastSnapshot = smoothContrast[futureIdx]
          i += lookaheadBeats - 1
          continue
        }
      }

      // 2. Direct Drop impact detection (bass + sub + RMS jump)
      const prevIdx = Math.max(0, frameIdx - Math.floor(fps * 0.75))
      const bassJump = bassVal / Math.max(0.0001, smoothBass[prevIdx])
      const rmsJump = rmsVal / Math.max(0.0001, smoothRms[prevIdx])

      if (
        !inDrop &&
        ((bassVal > dropBassThreshold && rmsVal > dropRmsThreshold && bassJump > 1.35) ||
          (subVal > dropBassThreshold * 1.1 && rmsJump > 1.4))
      ) {
        const preDropTime = Math.max(currentStart + 0.5, time - 0.9)
        if (preDropTime > currentStart + 0.8) {
          pushSection(preDropTime, 'PreDrop')
        }
        pushSection(time, 'Drop')
        inDrop = true
        lastTransitionTime = time
        prevContrastSnapshot = contrastVal
        continue
      }

      // 3. Breakdown after a Drop
      if (inDrop && (bassVal < avgBass * 0.85 || rmsVal < avgRms * 0.82)) {
        pushSection(time, 'Breakdown')
        inDrop = false
        lastTransitionTime = time
        prevContrastSnapshot = contrastVal
        continue
      }

      // 4. Verse / Groove shift after Breakdown or on Timbral SpectralContrast change
      const contrastDelta = Math.abs(contrastVal - prevContrastSnapshot) / Math.max(0.1, prevContrastSnapshot)
      if (!inDrop && (currentType === 'Breakdown' || contrastDelta > 0.24)) {
        const nextType = vocalVal > 0.34 ? 'Verse' : 'Groove'
        if (nextType !== currentType || timeSinceLast > (isShortClip ? 5.0 : 9.0)) {
          pushSection(time, nextType)
          lastTransitionTime = time
          prevContrastSnapshot = contrastVal
          continue
        }
      }

      // 5. Sub-section refresh during long drops or long verses
      if (timeSinceLast > (isShortClip ? 6.5 : 12.0)) {
        const nextType = inDrop ? 'Drop' : vocalVal > 0.34 ? 'Verse' : 'Groove'
        pushSection(time, nextType)
        lastTransitionTime = time
        prevContrastSnapshot = contrastVal
      }
    }

    // Outro
    const outroStart = Math.max(currentStart + 1.0, duration - (isShortClip ? 2.8 : 7.0))
    if (outroStart < duration - 1.0) {
      pushSection(outroStart, 'Outro')
    }
    pushSection(duration, 'End')

    // Mark top 1-3 highest-intensity Drops as Peak Signature Moments
    const drops = rawSections
      .filter((s) => s.sectionType === 'Drop')
      .sort((a, b) => b.intensity - a.intensity)

    const maxPeaks = isShortClip ? 1 : Math.min(3, Math.max(1, Math.floor(drops.length * 0.5)))
    for (let k = 0; k < Math.min(maxPeaks, drops.length); k++) {
      drops[k].isPeak = true
    }

    // Ensure at least one high-energy Drop exists if track has strong peaks anywhere
    if (drops.length === 0 && rawSections.length >= 3) {
      let maxSec = rawSections[0]
      for (const s of rawSections) {
        if (s.sectionType !== 'Intro' && s.sectionType !== 'Outro' && s.sectionType !== 'End') {
          if (s.intensity >= maxSec.intensity) maxSec = s
        }
      }
      if (maxSec && maxSec.intensity > 0.65) {
        maxSec.sectionType = 'Drop'
        maxSec.isPeak = true
      }
    }

    return rawSections
  }

  _smoothArray(arr, windowSize) {
    if (!arr || windowSize <= 1) return arr
    const result = new Float32Array(arr.length)
    let sum = 0
    for (let i = 0; i < windowSize && i < arr.length; i++) sum += arr[i] || 0
    for (let i = 0; i < arr.length; i++) {
      const denom = Math.min(windowSize, arr.length - i + Math.min(i, windowSize))
      result[i] = sum / Math.max(1, denom)
      if (i >= windowSize) sum -= arr[i - windowSize] || 0
      if (i + windowSize < arr.length) sum += arr[i + windowSize] || 0
    }
    return result
  }

  _getPercentile(arr, p) {
    if (!arr || arr.length === 0) return 0
    const sorted = new Float32Array(arr).sort()
    const index = Math.min(sorted.length - 1, Math.floor(sorted.length * p))
    return sorted[index]
  }

  _getAverage(arr) {
    if (!arr || arr.length === 0) return 0
    let sum = 0
    for (let i = 0; i < arr.length; i++) sum += arr[i]
    return sum / arr.length
  }
}
