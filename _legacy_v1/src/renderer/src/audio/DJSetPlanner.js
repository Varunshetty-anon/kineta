/**
 * DJSetPlanner — Drop-Aware Beat-Grid Bar & Phrase Transition Planner
 *
 * Inspects outgoing & incoming tracks' sections, beatGrids, and BPMs to select
 * an intentional DJ transition (DROP_SWAP, PHRASE_BLEND, or FILTER_WASH_CUT)
 * snapped cleanly to 4-beat bar downbeats — never blindly fading out at the last 7s.
 */

export class DJSetPlanner {
  static snapToDownbeat(targetTime, beatGrid = [], barStride = 4) {
    if (!Array.isArray(beatGrid) || beatGrid.length === 0) return Math.max(0, targetTime)

    let bestBeat = targetTime
    let bestDist = Infinity
    const step = beatGrid.length >= barStride * 2 ? barStride : 1

    for (let i = 0; i < beatGrid.length; i += step) {
      const b = beatGrid[i]
      const d = Math.abs(b - targetTime)
      if (d < bestDist) {
        bestDist = d
        bestBeat = b
      }
    }
    return bestDist <= 3.5 ? bestBeat : Math.max(0, targetTime)
  }

  static computeBpmRatio(fromBpm = 120, toBpm = 120) {
    let ratio = (fromBpm || 120) / Math.max(50, toBpm || 120)
    if (ratio > 1.45) ratio *= 0.5
    if (ratio < 0.68) ratio *= 2.0
    return ratio
  }

  static planTransition(outTrack, inTrack) {
    const outAnalysis = outTrack?.analysis || {}
    const inAnalysis = inTrack?.analysis || {}
    const outDur = outAnalysis.duration || outTrack?.duration || 90
    const inDur = inAnalysis.duration || inTrack?.duration || 90

    const outSecs = Array.isArray(outAnalysis.sections) ? outAnalysis.sections : []
    const inSecs = Array.isArray(inAnalysis.sections) ? inAnalysis.sections : []
    const outGrid = Array.isArray(outAnalysis.beatGrid) ? outAnalysis.beatGrid : []
    const inGrid = Array.isArray(inAnalysis.beatGrid) ? inAnalysis.beatGrid : []

    const outBpm = outAnalysis.bpm || outTrack?.bpm || 120
    const inBpm = inAnalysis.bpm || inTrack?.bpm || 120
    const barDur = (60 / Math.max(60, Math.min(185, outBpm))) * 4
    const bpmRatio = this.computeBpmRatio(outBpm, inBpm)
    const bpmTight = bpmRatio >= 0.88 && bpmRatio <= 1.13

    // Minimum play floor so songs develop at least one verse + chorus/drop before mixing
    const minMixOut = Math.min(40, outDur * 0.46)
    const maxMixOut = Math.max(minMixOut + 2, outDur - 6.5)

    const outDrop = outSecs.find((s) => s.sectionType === 'Drop' && s.endTime >= Math.min(36, outDur * 0.4))
    const outSecondBuildup = outSecs.find(
      (s) => (s.sectionType === 'Buildup' || s.sectionType === 'PreDrop') && s.startTime >= 38 && s.endTime < outDur - 10
    )
    const inDrop = inSecs.find((s) => s.sectionType === 'Drop' && s.startTime < inDur - 14)
    const inBuildup = inSecs.find(
      (s) => (s.sectionType === 'Buildup' || s.sectionType === 'PreDrop') && s.endTime <= (inDrop?.startTime || 999) + 1
    )

    // 1. DROP_SWAP: Buildup -> Incoming Drop or Post-Drop Peak Swap
    if (bpmTight && (outDrop || outSecondBuildup) && inDrop) {
      const mixDuration = Math.max(5.5, Math.min(9.0, barDur * 4))
      let rawOut = maxMixOut
      let rawCueIn = Math.max(0, inDrop.startTime - mixDuration * 0.5)

      if (outSecondBuildup && outSecondBuildup.endTime >= minMixOut && outSecondBuildup.endTime <= maxMixOut) {
        // Align Track A's buildup end -> midpoint Drop Swap directly into Track B's Drop!
        rawOut = outSecondBuildup.endTime - mixDuration * 0.5
        rawCueIn = inBuildup
          ? Math.max(0, inDrop.startTime - mixDuration * 0.5)
          : Math.max(0, inDrop.startTime - mixDuration * 0.5)
      } else if (outDrop) {
        const tailAnchor = Math.max(minMixOut, outDrop.endTime - barDur * 2)
        rawOut = Math.min(maxMixOut, tailAnchor)
        rawCueIn = Math.max(0, inDrop.startTime - mixDuration * 0.5)
      }

      const mixOutTime = Math.min(maxMixOut, Math.max(minMixOut, this.snapToDownbeat(rawOut, outGrid, 4)))
      const cueIn = Math.max(
        0,
        Math.min(inDur - mixDuration - 8, this.snapToDownbeat(rawCueIn, inGrid, 4))
      )

      return {
        mode: 'DROP_SWAP',
        label: 'DROP SWAP',
        mixOutTime,
        cueIn,
        mixDuration: Math.min(mixDuration, Math.max(3.0, outDur - mixOutTime - 0.8)),
        bpmRatio
      }
    }

    // 2. FILTER_WASH_CUT: Large BPM / genre shift — crisp 4-bar HPF/echo cut on section boundary
    if (!bpmTight) {
      const candidateSec =
        outSecs.find((s) => (s.sectionType === 'Breakdown' || s.sectionType === 'Outro') && s.startTime >= minMixOut) ||
        null
      const rawOut = candidateSec ? candidateSec.startTime : Math.max(minMixOut, outDur - Math.max(8, barDur * 4))
      const mixOutTime = Math.min(maxMixOut, Math.max(minMixOut, this.snapToDownbeat(rawOut, outGrid, 4)))
      const inActive =
        inSecs.find((s) => (s.sectionType === 'Verse' || s.sectionType === 'Groove') && s.startTime <= 24) ||
        inSecs[1] ||
        null
      const rawCueIn = inActive ? inActive.startTime : 0
      const cueIn = Math.max(0, Math.min(inDur - 12, this.snapToDownbeat(rawCueIn, inGrid, 4)))
      const mixDuration = Math.max(3.5, Math.min(6.5, barDur * 3, outDur - mixOutTime - 0.5))

      return {
        mode: 'FILTER_WASH_CUT',
        label: 'FILTER CUT',
        mixOutTime,
        cueIn,
        mixDuration,
        bpmRatio
      }
    }

    // 3. PHRASE_BLEND: Smooth 6-8 bar club EQ blend across Breakdown/Outro -> Verse/Groove
    const mixDuration = Math.max(7.0, Math.min(12.5, barDur * 6))
    const blendSec =
      outSecs.find(
        (s) =>
          (s.sectionType === 'Breakdown' || s.sectionType === 'Outro') &&
          s.startTime >= minMixOut &&
          s.startTime <= maxMixOut
      ) || null

    const rawOut = blendSec ? blendSec.startTime : Math.max(minMixOut, outDur - mixDuration - 1.5)
    const mixOutTime = Math.min(maxMixOut, Math.max(minMixOut, this.snapToDownbeat(rawOut, outGrid, 4)))

    const inEntry =
      inSecs.find((s) => (s.sectionType === 'Verse' || s.sectionType === 'Groove') && s.startTime <= 24) ||
      inSecs[1] ||
      null
    const rawCueIn = inEntry ? Math.min(20, inEntry.startTime) : 0
    const cueIn = Math.max(0, Math.min(inDur - mixDuration - 10, this.snapToDownbeat(rawCueIn, inGrid, 4)))

    return {
      mode: 'PHRASE_BLEND',
      label: 'PHRASE BLEND',
      mixOutTime,
      cueIn,
      mixDuration: Math.min(mixDuration, Math.max(4.0, outDur - mixOutTime - 0.5)),
      bpmRatio
    }
  }
}
