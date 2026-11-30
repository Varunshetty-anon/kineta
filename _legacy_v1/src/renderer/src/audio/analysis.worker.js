import Meyda from 'meyda'

let essentia = null

async function initEssentia() {
  if (!essentia) {
    try {
      const { Essentia, EssentiaWASM } = await import('essentia.js')
      essentia = new Essentia(EssentiaWASM)
    } catch (e) {
      console.error('Essentia dynamic import failed', e)
      throw new Error('Failed to load Essentia: ' + e.message)
    }
  }
}

self.onmessage = async (e) => {
  const { type, payload } = e.data
  
  if (type === 'ANALYZE') {
    try {
      const { channelData, sampleRate } = payload
      
      // Initialize Essentia WASM if needed
      await initEssentia()
      
      // Convert Float32Array to Essentia's expected format (vector)
      const audioVector = essentia.arrayToVector(channelData)
      
      self.postMessage({ type: 'PROGRESS', payload: 10 })
      
      // 1. Essentia: RhythmExtractor2013 for accurate beat grid
      const rhythm = essentia.RhythmExtractor2013(
        audioVector,
        208, // max tempo
        40,  // min tempo
        true // output confidence
      )
      
      const bpm = rhythm.bpm
      const beatGrid = essentia.vectorToArray(rhythm.ticks)
      const beatConfidence = rhythm.confidence
      
      self.postMessage({ type: 'PROGRESS', payload: 40 })
      
      // 2. Meyda/Custom: RMS and 3-band energy over time
      // We process the track in chunks (e.g. 512 or 1024 samples) to build an energy contour
      const bufferSize = 2048
      const hopSize = 2048
      const numFrames = Math.floor(channelData.length / hopSize)
      
      const contours = {
        rms: new Float32Array(numFrames),
        bass: new Float32Array(numFrames),
        mid: new Float32Array(numFrames),
        treble: new Float32Array(numFrames)
      }
      
      Meyda.bufferSize = bufferSize
      Meyda.sampleRate = sampleRate
      
      for (let i = 0; i < numFrames; i++) {
        const start = i * hopSize
        const frame = channelData.slice(start, start + bufferSize)
        
        // Ensure frame is exact size for Meyda
        if (frame.length !== bufferSize) break
        
        const features = Meyda.extract(['rms', 'energy'], frame)
        contours.rms[i] = features.rms
        
        // Very basic band pass simulation using FFT would be slow here,
        // so we'll just use RMS for the macro contour which is sufficient for StructuralSegmenter
        // If we need true bands offline, we would use Meyda's 'amplitudeSpectrum'
        const spectrum = Meyda.extract('amplitudeSpectrum', frame)
        
        // Approximate bins like in AudioEngine.js
        const binCount = spectrum.length
        const nyquist = sampleRate / 2
        const binWidth = nyquist / binCount
        
        let bassSum = 0, midSum = 0, trebleSum = 0
        const bassEnd = Math.min(Math.floor(250 / binWidth), binCount)
        const midEnd = Math.min(Math.floor(2000 / binWidth), binCount)
        const trebleEnd = Math.min(Math.floor(8000 / binWidth), binCount)
        
        for (let j = 0; j < bassEnd; j++) bassSum += spectrum[j]
        for (let j = bassEnd; j < midEnd; j++) midSum += spectrum[j]
        for (let j = midEnd; j < trebleEnd; j++) trebleSum += spectrum[j]
        
        contours.bass[i] = bassSum
        contours.mid[i] = midSum
        contours.treble[i] = trebleSum
        
        if (i % 1000 === 0) {
          const progress = 40 + (i / numFrames) * 50
          self.postMessage({ type: 'PROGRESS', payload: progress })
        }
      }
      
      self.postMessage({ type: 'PROGRESS', payload: 100 })
      
      // Cleanup
      audioVector.delete()
      
      self.postMessage({
        type: 'COMPLETE',
        payload: {
          bpm,
          beatGrid,
          beatConfidence,
          contours,
          sampleRate,
          hopSize
        }
      })
      
    } catch (err) {
      self.postMessage({ type: 'ERROR', payload: err.message })
    }
  }
}
