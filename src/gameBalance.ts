import type { DriveOptions } from './drive'

export const forza='ForzaHorizon6.exe'
export const lifts=[0,3,6,9] as const
export const maxCombinedDb=9
export const gameBaseVolume=.30
export const gameTransitionSeconds=.14
export const minGameTrimDb=-12
export function normalizeGameTrim(value:unknown){
  if(typeof value!=='number'||!Number.isFinite(value)||value<minGameTrimDb||value>maxCombinedDb)return 0
  return Math.round(value*10)/10||0
}
export function parseGameTrim(text:string){
  const input=text.trim().replace('−','-').replace(',','.')
  if(!/^[+-]?(?:\d{1,2}(?:\.\d)?|\.\d)$/.test(input))return
  const db=Number(input)
  if(db>=minGameTrimDb&&db<=maxCombinedDb)return normalizeGameTrim(db)
}
export const reactions=['smooth','drive','fast'] as const
export type GameOptions={
  enabled:boolean
  app:string
  balance:number
  lift:typeof lifts[number]
  speed:typeof reactions[number]
}
export const gameDefaults:GameOptions={enabled:false,app:forza,balance:0,lift:6,speed:'drive'}
export type MeterStatus='active'|'waiting'|'unavailable'|'device'|'muted'
export type GameLevel={app:string;status:MeterStatus;level:number;at:number;weighted?:number}
export type GameApps={apps:string[];status:'ok'|'device'|'unavailable'}
export type BalanceState='quiet'|'measuring'|'tracking'|'bypass'
export type MixStats={music:number;output:number;adjust:number;state:BalanceState;driveDb?:number;limited?:boolean}
export type MixCommand={kind:'reading';level:number|null;weighted?:number}|{kind:'settings';settings:GameOptions}
  |{kind:'drive';settings:DriveOptions}|{kind:'speed';kmh:number|null}
  |{kind:'trim';db:number;leaving?:boolean}|{kind:'reset';discontinuity?:boolean;keepCut?:boolean}
export const emptyMix:MixStats={music:0,output:0,adjust:0,state:'bypass'}
export function gameName(value:unknown):value is string {
  return typeof value==='string'&&value.length<=220&&value.trim()===value&&
    /^[^\\/:*?"<>|\x00-\x1f]+\.exe$/iu.test(value)&&
    !/^(?:Aurum|Aurum\.Meter|electron|System|audiodg|Idle)\.exe$/i.test(value)
}
export function normalizeGame(raw:unknown):GameOptions{
  if(!raw||typeof raw!=='object')return {...gameDefaults}
  const o=raw as Partial<GameOptions>
  const app=gameName(o.app)?o.app:undefined
  return {
    enabled:o.enabled===true&&!!app,app:app??forza,
    balance:typeof o.balance==='number'&&Number.isFinite(o.balance)?Math.max(-12,Math.min(12,Math.round(o.balance))):0,
    lift:o.lift!==undefined&&lifts.includes(o.lift)?o.lift:gameDefaults.lift,
    speed:o.speed&&reactions.includes(o.speed)?o.speed:gameDefaults.speed
  }
}

export function toDb(v:number){return Number.isFinite(v)&&v>0?Math.max(-100,20*Math.log10(v)):-100}
export function amplitude(db:number){return 10**(db/20)}
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v))
// Retain the balance calibration for a 30% source from 1.6. Neither the
// ordinary fader nor the manual in-game trim changes the reference.
export function musicTarget(volume:number){
  const trim=toDb(clamp(volume,0,1))
  return Math.min(trim+6,(trim+toDb(.7))*.5)
}
// Remap the 48 kHz reference biquads to the actual AudioContext rate
// through the bilinear transform. A channel owns all of its filter state.
class Biquad {
  private z1=0
  private z2=0
  private b0:number
  private b1:number
  private b2:number
  private a1:number
  private a2:number
  constructor(rate:number,b0:number,b1:number,b2:number,a1:number,a2:number){
    const k=(48000-rate)/(48000+rate),p=k*k,n=1+a1*k+a2*p
    this.b0=(b0+b1*k+b2*p)/n
    this.b1=(2*k*(b0+b2)+b1*(1+p))/n
    this.b2=(b0*p+b1*k+b2)/n
    this.a1=(2*k*(1+a2)+a1*(1+p))/n
    this.a2=(p+a1*k+a2)/n
  }
  reset(){this.z1=this.z2=0}
  run(x:number){
    const y=this.b0*x+this.z1
    this.z1=this.b1*x-this.a1*y+this.z2
    this.z2=this.b2*x-this.a2*y
    return y
  }
}
// ITU-R BS.1770-5, Annex 1, Tables 1 & 2. Same K weighting as the
// selected Windows process. Use short windows, not integrated LUFS.
export class KWeight {
  private shelf:Biquad
  private rolloff:Biquad
  constructor(rate:number){
    this.shelf=new Biquad(rate,1.53512485958697,-2.69169618940638,1.19839281085285,-1.69065929318241,.73248077421585)
    this.rolloff=new Biquad(rate,1,-2,1,-1.99004745483398,.99007225036621)
  }
  reset(){this.shelf.reset();this.rolloff.reset()}
  run(x:number){return this.rolloff.run(this.shelf.run(x))}
}
// Keep some peak information for transients and limit the effect of
// unusually bass-heavy or sparse material on the short-window RMS.
function perceived(peakDb:number,weighted:number){
  return peakDb+.65*clamp(toDb(weighted)-peakDb+8,-7,7)
}
const rates={
  smooth:{up:1.55,down:2.5,follow:1.7},
  drive:{up:3,down:5,follow:.94},
  fast:{up:5,down:8,follow:.48}
}

// A window of recent block levels. The middle of five observations is
// insensitive to a single collision, drum hit or short gap between words.
class MedianLevel {
  private ring=new Float32Array(5)
  private scratch=new Float32Array(5)
  private cursor=0
  private count=0
  reset(){this.count=this.cursor=0}
  add(db:number) {
    this.ring[this.cursor]=db
    this.cursor=(this.cursor+1)%5
    this.count=Math.min(this.count+1,5)
    for(let i=0;i<this.count;i++){
      const n=this.ring[i]
      let j=i
      while(j>0&&this.scratch[j-1]>n){this.scratch[j]=this.scratch[j-1];j--}
      this.scratch[j]=n
    }
    return this.scratch[this.count>>1]
  }
}

// Feed-forward control in dB. Always compare *pre-correction* music with
// the game to avoid the volume chasing its own changes. Called every 100 ms.
export class GameBalance {
  private game=new MedianLevel()
  private music=new MedianLevel()
  private gameEnvelope=0
  private musicEnvelope=0
  private blocks=0
  private gap=0
  private silence=0
  private goal=0
  adjust=0
  state:BalanceState='bypass'
  constructor(public options:GameOptions={...gameDefaults}){}
  reset(){
    this.game.reset();this.music.reset()
    this.blocks=this.gap=this.silence=0
    this.goal=0
    this.state='bypass'
  }
  private move(towards:number,up:number,down:number,tau:number){
    const difference=towards-this.adjust
    this.adjust+=clamp(difference*(1-Math.exp(-.1/tau)),-down*.1,up*.1)
    if(Math.abs(this.adjust-towards)<.025)this.adjust=towards
    return this.adjust
  }
  tick(game:number|null,music:number,targetDb=0,gameRms?:number,musicRms?:number){
    const config=this.options,rate=rates[config.speed]
    const g=toDb(game??0),m=toDb(music)
    if(!config.enabled||game===null||!Number.isFinite(game)||game<0||game>1){
      this.reset()
      return this.move(0,5,8,.52)
    }
    // Never amplify digital silence, a fade-out or a quiet lead-in. Allow
    // brief game dropouts before returning to the user's chosen base level.
    this.gap=g< -57?this.gap+1:0
    this.silence=m< -52?this.silence+1:0
    if(this.gap||this.silence){
      this.state='quiet'
      if(this.gap>6||this.silence>(this.adjust<0?60:3)){
        this.blocks=0;this.music.reset();this.game.reset();this.goal=0
        return this.move(0,3.8,8,.7)
      }
      return this.move(Math.min(this.adjust,config.lift),rate.up,rate.down,.5)
    }
    const precise=gameRms!==undefined&&musicRms!==undefined
    const gameDb=this.game.add(precise?perceived(g,gameRms):g)
    const musicDb=this.music.add(precise?perceived(m,musicRms):m)
    this.blocks++
    if(this.blocks<=5){
      this.state='measuring'
      this.gameEnvelope=gameDb;this.musicEnvelope=musicDb
      return this.move(Math.min(0,this.adjust),4,8,.6)
    }
    this.state='tracking'
    const smooth=(next:number,old:number,seconds:number)=>old+(next-old)*(1-Math.exp(-.1/seconds))
    this.gameEnvelope=smooth(gameDb,this.gameEnvelope,rate.follow*.56)
    // Music falls more slowly than it rises. Don't crank up quiet breaks
    // and then leave a boosted chorus playing over the engine.
    this.musicEnvelope=smooth(musicDb,this.musicEnvelope,rate.follow*(musicDb<this.musicEnvelope?1.95:.53))
    const offset=this.gameEnvelope-this.musicEnvelope+targetDb+config.balance
    const desired=clamp(Math.sign(offset)*Math.max(0,Math.abs(offset)-.8),-15,config.lift)||0
    if(Math.abs(desired-this.goal)>.48||desired===0)this.goal=desired
    this.goal=Math.min(this.goal,config.lift)
    return this.move(this.goal,rate.up,rate.down,rate.follow*(this.goal>this.adjust?.71:.48))
  }
}

// Peak guard for a stereo render quantum. Look forward within the available
// samples so both channels can ride down together before a transient. The
// guard only takes away boost, does not delay playback and never reshapes a
// single channel independently. No per-block allocation on a stable device.
export class StereoCeiling{
  private bounds=new Float32Array(128)
  private scale=1
  private readonly attack:number
  private readonly release:number
  constructor(rate:number){
    this.attack=1/(.0025*rate)
    this.release=1-Math.exp(-1/(.095*rate))
  }
  reset(){this.scale=1}
  prepare(l:Float32Array|undefined,r:Float32Array|undefined,n:number,gain:number){
    if(n>this.bounds.length)this.bounds=new Float32Array(n)
    let safe=1
    for(let i=n-1;i>=0;i--){
      const peak=gain*Math.max(Math.abs(l?.[i]??0),Math.abs(r?.[i]??0))
      safe=Math.min(peak>.988?.988/peak:1,safe+this.attack)
      this.bounds[i]=safe
    }
  }
  apply(i:number,gain:number,floor=1){
    this.scale=Math.min(this.bounds[i],this.scale+(1-this.scale)*this.release)
    return Math.max(floor,gain*this.scale)
  }
}
