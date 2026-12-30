import { amplitude,gameBaseVolume,gameTransitionSeconds,GameBalance,KWeight,maxCombinedDb,musicTarget,normalizeGameTrim,StereoCeiling,type MixCommand,type MixStats } from './gameBalance'
import { DriveEffect } from './drive'

declare const sampleRate:number
declare class AudioWorkletProcessor{readonly port:MessagePort}
declare function registerProcessor(name:string,ctor:typeof AudioWorkletProcessor):void
const maxCombined=amplitude(maxCombinedDb)

// The game input is a separate post-EQ bus with a fixed 30% level.
// Run on the audio thread so minimizing Aurum cannot freeze the control.
class GameProcessor extends AudioWorkletProcessor{
  private readonly dynamics=new GameBalance()
  private readonly drive=new DriveEffect(sampleRate)
  private readonly ceiling=new StereoCeiling(sampleRate)
  private readonly leftWeight=new KWeight(sampleRate)
  private readonly rightWeight=new KWeight(sampleRate)
  private gameRms?:number
  private weightedEnergy=0
  private readonly reference=musicTarget(gameBaseVolume)
  private trim=1
  private trimTarget=1
  private leavingFrames=0
  private cold=true
  private readonly window=Math.max(1,Math.round(sampleRate*.010))
  private readonly slew=1-Math.exp(-1/(.032*sampleRate))
  private signal:number|null=null
  private age=0
  private frames=0
  private windows=0
  private peak=0
  private outPeak=0
  private energy=0
  private outEnergy=0
  private factor=1
  private target=1
  private limited=false
  constructor(){
    super()
    this.port.onmessage=(event:MessageEvent<MixCommand>)=>{
      const cmd=event.data
      if(cmd.kind==='reading'){
        this.age=0;this.signal=cmd.level;this.gameRms=cmd.weighted
      }else if(cmd.kind==='drive'){
        this.drive.configure(cmd.settings)
      }else if(cmd.kind==='speed'){
        this.drive.read(cmd.kmh)
      }else if(cmd.kind==='trim'){
        this.trimTarget=amplitude(normalizeGameTrim(cmd.db))
        // The dry fallback is already trimmed when the worklet loads.
        if(this.cold&&!cmd.leaving)this.trim=this.trimTarget
        // Keep all three envelopes together until the outgoing bus has
        // faded away. Releasing a cut before a boost would cause a spike.
        this.leavingFrames=cmd.leaving?Math.ceil((gameTransitionSeconds+.025)*sampleRate):0
      }else if(cmd.kind==='settings'){
        this.dynamics.options=cmd.settings
        if(!cmd.settings.enabled)this.signal=null
      }else{
        // A new track may start much louder. Keep any recent attenuation
        // during a short transition, never a boost from the previous song.
        const keep=cmd.keepCut?Math.min(0,this.dynamics.adjust):0
        if(cmd.discontinuity)this.drive.reset(!!cmd.keepCut)
        this.dynamics.reset()
        this.dynamics.adjust=keep
        this.target=amplitude(keep)
        if(cmd.discontinuity)this.factor=this.target
        this.ceiling.reset()
        this.limited=false
        this.leftWeight.reset();this.rightWeight.reset()
        this.gameRms=undefined;this.weightedEnergy=0
        this.signal=null
        this.frames=this.windows=this.peak=this.outPeak=this.energy=this.outEnergy=0
      }
    }
  }
  process(inputs:Float32Array[][],outputs:Float32Array[][]){
    const l=inputs[0]?.[0],r=inputs[0]?.[1]??l
    const a=outputs[0][0],b=outputs[0][1]
    if(!a)return true
    if(this.leavingFrames<0){
      this.leavingFrames=0
      this.drive.reset(false)
      this.dynamics.reset()
      this.dynamics.adjust=0
      this.factor=this.target=this.trim=this.trimTarget=1
      this.frames=this.windows=this.peak=this.outPeak=this.energy=this.outEnergy=this.weightedEnergy=0
      this.leftWeight.reset();this.rightWeight.reset()
      this.ceiling.reset()
      this.cold=true
    }
    const leaving=this.leavingFrames>0
    if(leaving)this.leavingFrames=this.leavingFrames>a.length?this.leavingFrames-a.length:-1
    if(!this.dynamics.options.enabled&&!this.drive.options.enabled&&this.drive.neutral&&this.factor===1&&this.target===1&&this.trim===1&&this.trimTarget===1){
      if(l)a.set(l)
      if(r&&b)b.set(r)
      return true
    }
    this.cold=false
    // Both controllers see the original post-fader music. Split the speed
    // envelope at unity and combine all positive gain before peak protection.
    let driveGain=this.drive.linear
    const processed=this.drive.process(l,r,a,b,leaving)
    const driveStep=(this.drive.linear-driveGain)/a.length
    const maxBoost=Math.max(1,driveGain,this.drive.linear)
    const maxAuto=Math.min(maxCombined,(leaving?this.factor:Math.max(this.factor,this.target))*maxBoost)
    const maxGain=Math.min(maxCombined,maxAuto*(leaving?this.trim:Math.max(this.trim,this.trimTarget)))
    if(maxGain>1)this.ceiling.prepare(processed?a:l,processed?b:r,a.length,maxGain)
    else this.ceiling.reset()
    // Apply each new control target at a quantum boundary so the guard can
    // inspect the entire block using a valid gain bound.
    let next=this.target
    for(let i=0;i<a.length;i++){
      const left=l?.[i]??0,right=r?.[i]??0
      this.peak=Math.max(this.peak,Math.abs(left),Math.abs(right))
      const m=this.leftWeight.run(left),n=this.rightWeight.run(right)
      this.weightedEnergy+=m*m+n*n
      if(!leaving){
        this.factor+=(this.target-this.factor)*this.slew
        if(Math.abs(this.target-this.factor)<.000001)this.factor=this.target
      }
      driveGain+=driveStep
      const x=processed?a[i]:left,y=processed&&b?b[i]:right
      // Apply the user's offset after both automatic corrections. A negative
      // trim must still work when both controllers already hit the ceiling.
      if(!leaving){
        this.trim+=(this.trimTarget-this.trim)*this.slew
        if(Math.abs(this.trimTarget-this.trim)<.000001)this.trim=this.trimTarget
      }
      const auto=this.factor*Math.max(1,driveGain)
      const requested=Math.min(maxCombined,auto)*this.trim
      if(auto>maxCombined*1.005)this.limited=true
      let gain=requested
      if(requested>1){
        // A hot EQ input can itself exceed full scale. In that case the
        // guard must be allowed to go below unity on both channels together.
        const floor=Math.max(Math.abs(x),Math.abs(y))>1?0:1
        gain=this.ceiling.apply(i,Math.min(maxCombined,requested),floor)
        if(gain<requested*.995)this.limited=true
      }
      a[i]=x*gain
      if(b)b[i]=y*gain
      if(leaving)continue
      this.outPeak=Math.max(this.outPeak,Math.abs(a[i]),b?Math.abs(b[i]):0)
      if(++this.frames<this.window)continue
      this.frames=0
      this.energy+=this.peak*this.peak
      this.outEnergy+=this.outPeak*this.outPeak
      this.peak=this.outPeak=0
      if(++this.windows<10)continue
      // RMS of short peaks matches the Windows meter's observation window.
      const music=Math.sqrt(this.energy/this.windows),output=Math.sqrt(this.outEnergy/this.windows)
      const weighted=Math.sqrt(this.weightedEnergy/(2*this.window*this.windows))
      this.weightedEnergy=0
      const adjust=this.dynamics.tick(++this.age>10?null:this.signal,music,this.reference,this.gameRms,weighted)
      next=amplitude(adjust)
      this.port.postMessage({music,output,adjust,state:this.dynamics.state,driveDb:this.drive.db,limited:this.limited} satisfies MixStats)
      this.limited=false
      this.windows=this.energy=this.outEnergy=0
    }
    this.target=next
    return true
  }
}
registerProcessor('aurum-game',GameProcessor)
