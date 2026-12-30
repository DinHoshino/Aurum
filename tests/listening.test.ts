import test from 'node:test'
import { strict as assert } from 'node:assert'
import { estimateTempo,ListeningAnalysis,type Measurement } from '../src/listening'

// Diagnostic gated test tones, never output or retained as audio.
function measure(rate:number,hz:number,bpm=0){
  const analyzer=new ListeningAnalysis(rate)
  const frame=new Float32Array(128)
  let result:Measurement|undefined
  for(let offset=0;offset<rate*13;offset+=frame.length){
    for(let i=0;i<frame.length;i++){
      const t=(offset+i)/rate
      const gain=bpm?.002+.9*Math.exp(-32*(t%(60/bpm))):.7
      frame[i]=Math.sin(t*hz*2*Math.PI)*gain
    }
    const report=analyzer.add(frame)
    if(report)result=report
  }
  assert.ok(result)
  return estimateTempo(result)
}
test('real-time metrics detect periodic energy at different playback rates',()=>{
  for(const [sampleRate,bpm] of [[44100,80],[48000,120],[96000,150]]){
    const sample=measure(sampleRate,90,bpm)
    assert.ok(sample.bpm&&Math.abs(sample.bpm-bpm)<=2,'Expected '+bpm+', got '+sample.bpm)
    assert.equal(sample.seconds,12)
    assert.ok(sample.confidence!>.25)
  }
})
test('relative band energies reflect sound, while steady signals get no tempo claim',()=>{
  const bass=measure(48000,80)
  const bright=measure(48000,8900)
  assert.ok(bass.bass>bright.bass+.5)
  assert.ok(bright.treble>bass.treble+.35)
  assert.equal(bright.bpm,undefined)
  assert.equal(bass.bpm,undefined)
})
test('pauses and short previews do not create a listening profile',()=>{
  const analysis=new ListeningAnalysis(44100)
  const samples=new Float32Array(441)
  for(let i=0;i<1600;i++)assert.equal(analysis.add(samples),undefined)
  analysis.add(samples.fill(.02))
  assert.equal(analysis.profile(),undefined)
  analysis.reset()
  assert.equal(analysis.profile(),undefined)
})
