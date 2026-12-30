import { carClasses,fullThreshold,initialThresholds,type CarClass,type CarInfo } from './speedLog'

export const boosts=[3,6,9] as const
export const boostRanges=[25,50,75,100] as const

/** Local Forza Horizon 6 Data Out. Keep these preferences separate from the
 * automatic sound balance so either feature can run on its own. */
export type DriveOptions={
  enabled:boolean
  port:number
  fullSpeed:number
  useClass:boolean
  byClass:Partial<Record<CarClass,number>>
  depth:number
  overdrive:boolean
  boost:typeof boosts[number]
  boostRange:typeof boostRanges[number]
  style:'night'|'volume'|'muffled'
}
export const driveDefaults:DriveOptions={enabled:false,port:20055,fullSpeed:160,useClass:true,byClass:{},depth:12,style:'night',
  overdrive:false,boost:6,boostRange:50}
export type DriveStatus='opening'|'ready'|'driving'|'menu'|'lost'|'busy'|'unavailable'|'format'
export type DriveFrame={port:number;status:DriveStatus;kmh:number|null;at:number;car?:CarInfo}
export const validDrivePort=(value:unknown):value is number=>
  typeof value==='number'&&Number.isInteger(value)&&value>=1024&&value<=65535&&(value<5200||value>5300)
export const validSpeed=(value:unknown):value is number=>
  typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=900
const clamp=(v:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v))
const numberOr=(n:unknown,fallback:number)=>typeof n==='number'&&Number.isFinite(n)?n:fallback
export function normalizeDrive(raw:unknown):DriveOptions{
  if(!raw||typeof raw!=='object')return {...driveDefaults}
  const o=raw as Partial<DriveOptions>
  const customized=typeof o.fullSpeed==='number'&&o.fullSpeed>=60&&o.fullSpeed<=320&&o.fullSpeed%10===0&&o.fullSpeed!==160
  const byClass:DriveOptions['byClass']={}
  for(const key of carClasses){
    const value=o.byClass?.[key]
    if(typeof value==='number'&&Number.isFinite(value))byClass[key]=fullThreshold(value)
  }
  return {
    enabled:o.enabled===true&&validDrivePort(o.port),
    port:validDrivePort(o.port)?o.port:driveDefaults.port,
    // Keep an explicitly changed global setting from 1.4 until opted in.
    useClass:typeof o.useClass==='boolean'?o.useClass:!customized,
    fullSpeed:fullThreshold(numberOr(o.fullSpeed,160)),byClass,
    depth:clamp(Math.round(numberOr(o.depth,12)),4,24),
    overdrive:o.overdrive===true,
    boost:o.boost&&boosts.includes(o.boost)?o.boost:driveDefaults.boost,
    boostRange:o.boostRange&&boostRanges.includes(o.boostRange)?o.boostRange:driveDefaults.boostRange,
    style:o.style==='volume'||o.style==='muffled'?o.style:'night'
  }
}
export function activeDrive(options:DriveOptions,group?:CarClass){
  if(!group||!options.useClass)return options
  return {...options,fullSpeed:options.byClass[group]??initialThresholds[group]}
}
function smooth(x:number){
  const u=clamp(x)
  return u*u*(3-2*u)
}
// The first part lifts gradually. The last third opens the mix again as
// the chosen speed approaches. Both ends have zero slope.
export function driveOpen(kmh:number,fullSpeed:number){
  const p=clamp((kmh-3)/(fullSpeed-3))
  return .54*smooth(p/.93)+.46*smooth((p-.63)/.37)
}
export function boostSpeed(fullSpeed:number,range:DriveOptions['boostRange']){
  return fullSpeed*(100+range)/100
}
// The user's class threshold always means unity. Match the flat slope of
// the original curve at that point and of the boost plateau at the other end.
export function driveCorrection(kmh:number,options:DriveOptions){
  const {fullSpeed,depth,overdrive,boost,boostRange}=options
  // A float32 Data Out velocity can decode as 159.999994 at 160 km/h.
  // Snap the conversion noise to unity so the processor really bypasses.
  if(Math.abs(kmh-fullSpeed)<.0001)return 0
  if(kmh<fullSpeed)return (driveOpen(kmh,fullSpeed)-1)*depth
  if(!overdrive)return 0
  const top=boostSpeed(fullSpeed,boostRange)
  return kmh>=top-.0001?boost:boost*smooth((kmh-fullSpeed)/(top-fullSpeed))
}
// A closed-car sound at rest, open again before normal city speeds.
// The dead zone at the origin also ignores wheel creep on a hill.
export function glassAmount(kmh:number){
  return 1-smooth((kmh-3)/37)
}
export const trialSeconds=15
export function trialSpeed(seconds:number,fullSpeed:number,range?:DriveOptions['boostRange']){
  const high=range?boostSpeed(fullSpeed,range):fullSpeed*1.14
  if(seconds<1)return 0
  if(seconds<7)return high*smooth((seconds-1)/6)
  if(seconds<9)return high
  if(seconds<13.7)return high*(1-smooth((seconds-9)/4.7))
  return 0
}

// Two complementary one-pole bands, identical timing for both channels.
// The filters are mixed out completely at speed. The master EQ is untouched.
class CabinChannel{
  private low=0
  private mid=0
  private glass1=0
  private glass2=0
  private readonly lowCoeff:number
  private readonly midCoeff:number
  private readonly glassCoeff:number
  constructor(sampleRate:number){
    this.lowCoeff=1-Math.exp(-2*Math.PI*145/sampleRate)
    this.midCoeff=1-Math.exp(-2*Math.PI*2150/sampleRate)
    this.glassCoeff=1-Math.exp(-2*Math.PI*1120/sampleRate)
  }
  reset(){this.low=this.mid=this.glass1=this.glass2=0}
  sample(x:number,tone:number,glass:number){
    this.low+=(x-this.low)*this.lowCoeff
    this.mid+=(x-this.mid)*this.midCoeff
    const night=x-tone*(.54*this.low+.84*(x-this.mid))
    // Two cascaded, non-resonant poles keep the low end through the
    // "glass". Crossfade from the night sound, without stacking filters.
    this.glass1+=(x-this.glass1)*this.glassCoeff
    this.glass2+=(this.glass1-this.glass2)*this.glassCoeff
    return glass===0?night:night+(this.glass2-night)*glass
  }
}

// Audio-clock envelope. New speed targets arrive at most 20 times/s,
// while gain and timbre are continuous even across a lost UDP stream.
export class DriveEffect {
  private left:CabinChannel
  private right:CabinChannel
  private age=Infinity
  private speed:number|null=null
  private gain=1
  private tone=0
  private glass=0
  db=0
  options:DriveOptions={...driveDefaults}
  constructor(private rate:number){
    this.left=new CabinChannel(rate);this.right=new CabinChannel(rate)
  }
  configure(options:DriveOptions){
    if(!options.enabled||options.port!==this.options.port)this.read(null)
    this.options=options
  }
  read(speed:number|null){
    this.speed=validSpeed(speed)?speed:null
    this.age=0
  }
  reset(continuous:boolean){
    this.left.reset();this.right.reset()
    if(!continuous)this.read(null)
    if(!continuous||this.db>0){
      this.db=this.tone=this.glass=0;this.gain=1
    }
  }
  get linear(){return this.gain}
  get neutral(){return this.gain===1&&this.tone===0&&this.glass===0}
  // Apply only cuts and timbre into the worklet's scratch space. Positive
  // gain is applied together with auto-balance behind ONE stereo peak guard.
  // On false the caller can use the original input as that stage's source.
  process(l:Float32Array|undefined,r:Float32Array|undefined,a:Float32Array,b?:Float32Array,hold=false){
    const dt=a.length/this.rate
    this.age+=dt
    const {enabled,style,depth}=this.options
    const live=enabled&&this.age<1&&this.speed!==null
    const target=hold?this.db:live?driveCorrection(this.speed!,this.options):0
    const tint=hold?this.tone:style!=='volume'?Math.max(0,-target/depth):0
    const closed=hold?this.glass:live&&style==='muffled'?glassAmount(this.speed!):0
    if(target===0&&this.neutral)return false
    const change=target-this.db
    // Open eagerly on acceleration, linger on short braking events.
    // In a menu or on lost data, recover the original level gently.
    // Ease into extra gain. Give it back promptly on braking or telemetry
    // loss. Defer the extra rise until we have reached the original level.
    const boosted=this.db>0||(this.db>=0&&target>0)
    const tau=boosted?(change>0?.28:.16):live?(change>0?.19:.36):enabled?.70:.16
    const limit=dt*(boosted?(change>0?12:30):live?24:enabled?6:20)
    const nextDb=this.db+clamp(change*(1-Math.exp(-dt/tau)),-limit,limit)
    this.db=Math.abs(nextDb-target)<.006?target:nextDb
    const nextGain=10**(this.db/20)
    if(this.gain>=1&&nextGain>=1&&!this.tone&&!this.glass&&!tint&&!closed){
      this.gain=nextGain
      return false
    }
    const colour=this.tone+(tint-this.tone)*(1-Math.exp(-dt/.15))
    // Give the subtractive low band enough headroom even at maximum
    // sample amplitude, including during an abrupt settings change.
    const nextTone=Math.min(Math.abs(colour-tint)<.0005?tint:colour,Math.max(0,-this.db/5))
    const windowMix=this.glass+(closed-this.glass)*(1-Math.exp(-dt/(closed>this.glass?.28:.12)))
    const nextGlass=Math.abs(windowMix-closed)<.0001?closed:windowMix
    const dg=(nextGain-this.gain)/a.length,dc=(nextTone-this.tone)/a.length,dw=(nextGlass-this.glass)/a.length
    let gain=this.gain,tone=this.tone,glass=this.glass
    for(let i=0;i<a.length;i++){
      gain+=dg;tone+=dc;glass+=dw
      const cut=Math.min(gain,1)
      a[i]=this.left.sample(l?.[i]??0,tone,glass)*cut
      if(b)b[i]=this.right.sample(r?.[i]??0,tone,glass)*cut
    }
    this.gain=nextGain;this.tone=nextTone;this.glass=nextGlass
    if(this.gain>=1&&!this.tone&&!this.glass){this.left.reset();this.right.reset()}
    return true
  }
}
