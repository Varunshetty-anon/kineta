import Meyda from 'meyda';
import fs from 'fs';

// Generate a dummy frame
const frame = new Float32Array(2048);
for (let i = 0; i < 2048; i++) {
  frame[i] = Math.random() * 2 - 1; // -1 to +1
}

Meyda.bufferSize = 2048;
Meyda.sampleRate = 44100;

try {
  const features = Meyda.extract(['rms', 'energy', 'amplitudeSpectrum'], frame);
  console.log('Meyda extraction successful:');
  console.log('RMS:', features.rms);
  console.log('Spectrum length:', features.amplitudeSpectrum.length);
} catch (e) {
  console.error('Meyda error:', e);
}
