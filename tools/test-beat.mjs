import { analyzePcm } from '../src/renderer/src/analysis/dsp.js'
const sr = 22050
for (const [bpm, off] of [[128, 0.373], [174, 0.11], [92.5, 0.8], [140, 0.05]]) {
  const dur = 60, pcm = new Float32Array(sr*dur)
  const T = 60/bpm
  let rng=1; const rnd=()=>((rng=(rng*16807)%2147483647)/2147483647)*2-1
  for (let i=0;i<pcm.length;i++){ const t=i/sr; let s=0.02*rnd()
    const k = (t-off)/T; const ph = ((t-off)%T+T)%T
    if (t>=off){ s += Math.sin(2*Math.PI*(50+80*Math.exp(-ph*30))*ph)*Math.exp(-ph*9)*0.8
      const ph2 = ((t-off-T/2)%T+T)%T; s += rnd()*Math.exp(-ph2*40)*0.15 }
    pcm[i]=s }
  const r = analyzePcm(pcm, sr)
  let err=0, n=0
  for (const b of r.beats) { if (b<off) continue; const k=Math.round((b-off)/T); err+=Math.abs(b-(off+k*T)); n++ }
  console.log(`true ${bpm} @${off}: est ${r.bpm} locked=${r.gridLocked} meanErr=${(err/n*1000).toFixed(1)}ms first=${r.beats[0].toFixed(3)}`)
}
