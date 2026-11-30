import { StructuralSegmenter } from './src/renderer/src/audio/StructuralSegmenter.js';

// Create a dummy analysis object
const sampleRate = 44100;
const hopSize = 2048;
const fps = sampleRate / hopSize; // 21.53

// 60 seconds of audio
const numFrames = Math.floor(60 * fps);
const rms = new Float32Array(numFrames);

// 0-20s: Low energy
for (let i = 0; i < Math.floor(20 * fps); i++) {
  rms[i] = 0.1 + Math.random() * 0.05;
}
// 20s-40s: High energy (Drop)
for (let i = Math.floor(20 * fps); i < Math.floor(40 * fps); i++) {
  rms[i] = 0.8 + Math.random() * 0.2;
}
// 40s-60s: Low energy
for (let i = Math.floor(40 * fps); i < numFrames; i++) {
  rms[i] = 0.1 + Math.random() * 0.05;
}

// Dummy beat grid (120 BPM = 2 beats per second)
const beatGrid = [];
for (let i = 0; i < 60; i += 0.5) {
  beatGrid.push(i);
}

const analysis = {
  bpm: 120,
  beatGrid,
  contours: { rms },
  sampleRate,
  hopSize
};

const segmenter = new StructuralSegmenter();
const smoothedRms = segmenter._smoothArray(rms, Math.floor(fps * 2));
console.log('Smoothed RMS at 19.5s:', smoothedRms[Math.floor(19.5 * fps)], 'Raw:', rms[Math.floor(19.5 * fps)]);
console.log('Smoothed RMS at 20.0s:', smoothedRms[Math.floor(20.0 * fps)], 'Raw:', rms[Math.floor(20.0 * fps)]);
console.log('Smoothed RMS at 20.5s:', smoothedRms[Math.floor(20.5 * fps)], 'Raw:', rms[Math.floor(20.5 * fps)]);

const cues = segmenter.generateTimeline(analysis);

console.log('Total Cues Generated:', cues.length);
cues.forEach(cue => {
  console.log(`Time: ${cue.time.toFixed(2)}s | State: ${cue.state} | Palette: ${cue.paletteIndex}`);
});
