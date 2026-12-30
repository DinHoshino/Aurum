import type { SoundProfile } from './types'

// Only 100 non-audio onset strengths per second are kept, in a rolling buffer.
// Per-sample accumulators are used to estimate relative bass, brightness and
// rhythmic variation without storing PCM or relying on the user's EQ settings.
const framesPerSecond=100
const maxFrames=3200
const clamp=(v:number)=>Math.max(0,Math.min(1,v))
function rounded(v:number){return Math.round(v*1000)/1000}

export type Measurement={summary:SoundProfile; pulses:Float32Array;frameRate:number}
export class ListeningAnalysis {
  private onset=new Float32Array(maxFrames)
  private ordered=new Float32Array(maxFrames)
  private readonly lowCoeff:number
  private readonly highCoeff:number
  private readonly hop:number
  private readonly frameRate:number
  private low=0
  private smoother=0
  private lowEnergy=0
  private highEnergy=0
  private totalEnergy=0
  private samples=0
  private frames=0
  private bassSum=0
  private highSum=0
  private variation=0
  private powers=new Float32Array(15)
  private lastBass=0
  private lastHigh=0
  private lastPower=0
  private nextReport=1200
  private quiet=0
  constructor(rate:number){
    this.hop=Math.round(rate/framesPerSecond)
    this.frameRate=rate/this.hop
    this.lowCoeff=1-Math.exp(-2*Math.PI*160/rate)
    this.highCoeff=1-Math.exp(-2*Math.PI*3200/rate)
  }
  reset(){
    this.low=this.smoother=this.lowEnergy=this.highEnergy=this.totalEnergy=0
    this.samples=this.frames=this.bassSum=this.highSum=this.variation=this.quiet=0
    this.lastBass=this.lastHigh=this.lastPower=0
    this.powers.fill(0)
    this.nextReport=1200
  }
  add(left:Float32Array,right?:Float32Array){
    if(this.frames>=9600)return
    let report:Measurement|undefined
    const a=this.lowCoeff,b=this.highCoeff
    for(let i=0;i<left.length;i++){
      const v=right?left[i]*.67+right[i]*.33:left[i]
      this.low+=a*(v-this.low)
      this.smoother+=b*(v-this.smoother)
      const residual=v-this.smoother
      this.lowEnergy+=this.low*this.low
      this.highEnergy+=residual*residual
      this.totalEnergy+=v*v
      if(++this.samples<this.hop)continue
      this.samples=0
      const power=this.totalEnergy/this.hop,bass=this.lowEnergy/this.hop,treble=this.highEnergy/this.hop
      this.totalEnergy=this.lowEnergy=this.highEnergy=0
      // Ignore pauses, continuous silence and the unloaded audio element.
      if(power<1e-7){
        if(!this.frames||++this.quiet>12)continue
      }else this.quiet=0
      // Compare overlapping 50 ms windows. Shorter windows can mistake a
      // steady low note's incomplete waveform cycle for a rhythmic burst.
      const offset=(this.frames%5)*3
      this.powers[offset]=bass;this.powers[offset+1]=power;this.powers[offset+2]=treble
      let low=0,all=0,high=0
      for(let j=0;j<15;j+=3){low+=this.powers[j];all+=this.powers[j+1];high+=this.powers[j+2]}
      const flux=.44*increase(low,this.lastBass)+.31*increase(all,this.lastPower)+.25*increase(high,this.lastHigh)
      this.lastBass=low;this.lastPower=all;this.lastHigh=high
      this.onset[this.frames%maxFrames]=flux
      this.frames++
      this.bassSum+=clamp(bass/(power+1e-7))
      this.highSum+=clamp(treble/(power+1e-7))
      this.variation+=flux
      if(this.frames>=this.nextReport){
        report=this.profile()
        this.nextReport*=2
      }
    }
    return report
  }
  profile():Measurement|undefined{
    if(this.frames<1200)return
    const n=Math.min(this.frames,maxFrames)
    for(let i=0;i<n;i++)this.ordered[i]=this.onset[(this.frames-n+i)%maxFrames]
    const result:SoundProfile={
      seconds:Math.round(this.frames/this.frameRate),bass:rounded(this.bassSum/this.frames),
      treble:rounded(this.highSum/this.frames),activity:rounded(clamp(this.variation/this.frames*10))
    }
    return {summary:result,pulses:this.ordered.slice(0,n),frameRate:this.frameRate}
  }
}

// Run the autocorrelation outside the real-time worklet. A few milliseconds
// of processing on the audio thread could otherwise produce audible glitches.
export function estimateTempo({summary:result,pulses,frameRate}:Measurement){
    const n=pulses.length,corr=new Float32Array(200)
    let sum=0,energy=0
    for(const v of pulses)sum+=v
    const avg=sum/n
    const centered=new Float32Array(n)
    for(let i=0;i<n;i++){
      const delta=pulses[i]-avg
      centered[i]=delta
      energy+=delta*delta
    }
    if(energy/n<.00026||avg<.002)return result
    // Normalized autocorrelation of onsets. Check support at two periods.
    // Avoid claiming a tempo for speech, irregular attacks and weak pulses.
    let short=0
    for(let lag=4;lag<=182;lag++){
      let total=0
      for(let j=lag;j<n;j++)total+=centered[j]*centered[j-lag]
      corr[lag]=total*n/((n-lag)*energy)
      if(lag<21)short=Math.max(short,corr[lag])
    }
    let peak=0,best=0
    for(let lag=33;lag<=89;lag++){
      const value=corr[lag]
      if(value<corr[lag-1]||value<corr[lag+1])continue
      const second=Math.max(corr[lag*2-1],corr[lag*2],corr[lag*2+1])
      const weight=value*.72+second*.28
      if(weight>peak+.018){peak=weight;best=lag}
    }
    if(peak>.25&&corr[best]>.2&&short<Math.max(.66,peak*.95)){
      const a=corr[best-1],b=corr[best],c=corr[best+1]
      const shift=(a-c)/(2*(a-2*b+c)||1)
      const period=best+Math.max(-.5,Math.min(.5,shift))
      const half=Math.max(corr[Math.floor(period*.5)],corr[Math.ceil(period*.5)])
      const subdivision=Math.max(corr[Math.floor(period*.75)],corr[Math.ceil(period*.75)])
      const double=period>=66&&result.activity>.4&&half>.4*peak&&subdivision>.4*peak
      result.bpm=Math.round((double?120:60)*frameRate/period)
      result.confidence=rounded(clamp(peak))
    }
    return result
}
function increase(power:number,prior:number){
  return power>prior?clamp((power-prior)/(power+prior+1e-6)):0
}
