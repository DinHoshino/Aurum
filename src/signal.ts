// Log-spaced audio bands for both renderers, independent of the output volume.
// Only the live Web Audio analyser feeds this class. It does not record audio.
export const bandCount=96
const clamp=(v:number)=>Math.min(1,Math.max(0,v))
const response=(seconds:number,dt:number)=>1-Math.exp(-dt/seconds)

export class SpectrumSignal {
  readonly bins=new Uint8Array(bandCount)
  // Three spectral regions, broadband attack, bass strike, sustained pressure and particle release.
  readonly zones=new Float32Array(7)
  private rms=0
  private lastBass=0
  private readonly fast=new Float32Array(bandCount)
  private readonly floor=new Float32Array(bandCount)
  private readonly previous=new Float32Array(bandCount)
  private readonly starts=new Uint16Array(bandCount+1)
  private readonly peaks=new Float32Array(3)
  private readonly means=new Float32Array(3)
  private readonly flux=new Float32Array(3)
  private readonly memory=new Float32Array(3)
  private hz=0
  private count=0
  private configure(rate:number,length:number){
    this.hz=rate
    this.count=length
    const high=Math.min(17000,rate*.48)
    for(let i=0;i<=bandCount;i++){
      const hz=32*Math.pow(high/32,i/bandCount)
      this.starts[i]=Math.max(1,Math.min(length-1,Math.round(hz*2*length/rate)))
    }
  }
  update(raw:Float32Array|null,rate:number,seconds:number){
    if(raw&&(this.hz!==rate||this.count!==raw.length))this.configure(rate,raw.length)
    const dt=Math.max(.004,Math.min(.12,seconds))
    const rise=response(.014,dt),fall=response(.085,dt),meanRate=response(.56,dt)
    this.means.fill(0);this.peaks.fill(0);this.flux.fill(0)
    for(let i=0;i<bandCount;i++){
      let v=0
      if(raw){
        const lo=this.starts[i],hi=Math.max(lo+1,this.starts[i+1])
        let peak=-120
        for(let j=lo;j<hi;j++)if(raw[j]>peak)peak=raw[j]
        // Compensate for pink spectra. Keep real silence dark even at high frequencies.
        const tilt=14*i/(bandCount-1)
        const level=clamp((peak+78+tilt*.55)/(63-tilt*.45))
        v=level*level
      }
      const z=i<24?0:i<68?1:2
      this.flux[z]+=Math.max(0,v-this.previous[i])
      this.previous[i]=v
      this.fast[i]+=(v-this.fast[i])*(v>this.fast[i]?rise:fall)
      this.floor[i]+=(this.fast[i]-this.floor[i])*meanRate
      const strength=clamp(this.fast[i]*(1.8-1.08*this.floor[i])+1.1*(this.fast[i]-this.floor[i]))
      this.bins[i]=Math.round(strength*255)
      this.peaks[z]=Math.max(this.peaks[z],strength)
      this.means[z]+=strength
    }
    // Measure bass once per physical FFT bin. The 96 log bins duplicate the
    // lowest frequencies, which would otherwise let one steady tone dominate.
    let power=0
    if(raw){
      const size=rate/(2*raw.length)
      for(let i=Math.max(1,Math.round(34/size));i<=Math.min(raw.length-1,Math.floor(156/size));i++){
        if(Number.isFinite(raw[i]))power+=10**(Math.min(0,raw[i])/10)
      }
    }
    const level=clamp((10*Math.log10(Math.max(1e-10,power))+48)/34)
    const jump=Math.max(0,level-this.lastBass)
    const edge=Math.max(0,level-this.rms)
    const hit=clamp((jump*3.4+edge*1.35+this.flux[0]*.118-.065)*Math.min(1,level*2))
    this.lastBass=level
    this.rms+=(level-this.rms)*response(.32,dt)
    this.zones[4]=Math.max(hit,this.zones[4]*Math.exp(-dt/.094))
    const pressure=clamp(level*level*.88+edge*.84)
    this.zones[5]+=(pressure-this.zones[5])*(pressure>this.zones[5]?rise:response(.093,dt))
    const burst=clamp(this.zones[4]*1.18+Math.max(0,this.zones[5]-.36)*.59)
    this.zones[6]+=(burst-this.zones[6])*response(burst>this.zones[6]?.023:.117,dt)
    let attack=0
    for(let i=0;i<3;i++){
      const n=i===0?24:i===1?44:28
      const average=this.means[i]/n
      const value=clamp(this.peaks[i]*.39+average*.86)
      this.memory[i]+=(value-this.memory[i])*meanRate
      const target=clamp(value*.83+(value-this.memory[i])*.6)
      this.zones[i]+=(target-this.zones[i])*(target>this.zones[i]?rise:response(.055,dt))
      attack=Math.max(attack,clamp((this.flux[i]/n-.012)*(i===0?5.4:7)))
    }
    this.zones[3]=Math.max(this.zones[3]*Math.exp(-dt/.125),attack)
  }
}
