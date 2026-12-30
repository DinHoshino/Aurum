import { ListeningAnalysis } from './listening'
declare const sampleRate:number
declare class AudioWorkletProcessor{readonly port:MessagePort}
declare function registerProcessor(name:string,ctor:typeof AudioWorkletProcessor):void

// This node is a separate, silent measurement branch. The audible signal
// always goes directly through the EQ, analyser and volume nodes.
class ProfileProcessor extends AudioWorkletProcessor{
  private readonly analysis=new ListeningAnalysis(sampleRate)
  private revision=-1
  constructor(){
    super()
    this.port.onmessage=e=>{
      this.revision=e.data
      this.analysis.reset()
    }
  }
  process(inputs:Float32Array[][]){
    if(this.revision>=0&&inputs[0]?.[0]){
      const sample=this.analysis.add(inputs[0][0],inputs[0][1])
      if(sample)this.port.postMessage({revision:this.revision,sample},[sample.pulses.buffer])
    }
    return true
  }
}
registerProcessor('aurum-profile',ProfileProcessor)
