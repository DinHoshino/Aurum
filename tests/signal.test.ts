import test from 'node:test'
import { strict as assert } from 'node:assert'
import { SpectrumSignal } from '../src/signal'

test('independent spectral bands react at different sample rates and silence releases them',()=>{
  for(const rate of [44100,48000,96000]){
    const s=new SpectrumSignal()
    const frame=new Float32Array(rate>64000?2048:1024)
    for(const [zone,hz] of [86,900,9200].entries()){
      frame.fill(-Infinity)
      const bin=Math.round(hz*frame.length*2/rate)
      frame.fill(-24,Math.max(1,bin-1),bin+(zone===0?2:4))
      s.update(frame,rate,.023)
      assert.ok(s.zones[zone]>.25)
      assert.ok([...s.zones.slice(0,3)].every((v,i)=>i===zone||v<.04))
      assert.ok(s.bins.some(x=>x>155))
      for(let i=0;i<80;i++)s.update(null,rate,.016)
      assert.ok(s.bins.every(x=>x===0))
      assert.ok(s.zones.every(x=>x<.001))
    }
  }
})
test('bass throws and reassembles particles, treble alone does not trigger a bass explosion',()=>{
  const s=new SpectrumSignal(),f=new Float32Array(1024).fill(-Infinity)
  f.fill(-20,200,260)
  for(let i=0;i<30;i++)s.update(f,48000,1/60)
  assert.equal(s.zones[6],0)
  f.fill(-17,2,6)
  for(let i=0;i<6;i++)s.update(f,48000,1/60)
  assert.ok(s.zones[6]>.83)
  for(let i=0;i<120;i++)s.update(f,48000,1/60)
  assert.ok(s.zones[5]>.7&&s.zones[4]<.001)
  f.fill(-Infinity)
  for(let i=0;i<72;i++)s.update(f,48000,1/60)
  assert.ok(s.zones[6]<.001)
})
test('onsets are stronger than steady tones, malformed bins remain bounded',()=>{
  const s=new SpectrumSignal(),f=new Float32Array(1024).fill(-34)
  f[21]=NaN
  s.update(f,48000,.016)
  assert.ok(s.zones[3]>.7)
  const peak=s.zones[0]
  for(let i=0;i<150;i++)s.update(f,48000,.016)
  assert.ok(s.zones[3]<.001)
  assert.ok(s.zones[0]<peak)
  assert.ok(s.zones.every(x=>Number.isFinite(x)&&x>=0&&x<=1))
})
