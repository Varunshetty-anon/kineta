const essentia = require('essentia.js');
async function run() {
  let wasm = essentia.EssentiaWASM;
  if (typeof wasm === 'function') wasm = await wasm();
  const e = new essentia.Essentia(wasm);
  const v = e.arrayToVector(new Float32Array(44100)); // 1 second of silence
  try {
    const res = e.RhythmExtractor2013(v, 208, 'multifeature', 40);
    console.log('Result keys:', Object.keys(res));
    console.log('bpm:', res.bpm);
    console.log('ticks type:', typeof res.ticks, res.ticks.constructor.name);
  } catch (err) {
    console.error(err);
  }
}
run();
