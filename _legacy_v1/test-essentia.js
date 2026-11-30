import('file:///c:/Users/varun/OneDrive/Documents/MY%20APP/PULSE/node_modules/essentia.js/dist/essentia-wasm.es.js')
  .then(m => console.log('Type of EssentiaWASM:', typeof m.EssentiaWASM, Object.keys(m.EssentiaWASM)))
  .catch(console.error);
