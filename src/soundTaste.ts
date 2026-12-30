import type { SoundProfile } from './types'

const clamp=(x:number)=>Math.max(-1,Math.min(1,x))
export function tempoOf(p?:SoundProfile){
  return p?.bpm&&(p.confidence??0)>=.3?p.bpm:0
}

export function intensity(base:number,taggedBpm:number,p?:SoundProfile){
  if(!p)return base
  const tempo=taggedBpm||tempoOf(p)
  const movement=clamp((p.activity-.30)*3.2)
  const brightness=clamp((p.treble-.065)*6)
  const feel=.78*movement+.22*brightness
  if(taggedBpm)return .8*base+.2*feel
  const estimate=tempo?.69*clamp((tempo-112)/32)+.31*feel:feel
  return base?.64*base+.36*estimate:estimate
}

// Distance is relative, not a classifier for musical styles. Tempo has no
// influence if either profile lacks a reliable pulse estimate.
export function soundMatch(a:SoundProfile,b:SoundProfile){
  const ta=tempoOf(a),tb=tempoOf(b)
  const distance=2.7*Math.abs(a.bass-b.bass)+6.5*Math.abs(a.treble-b.treble)
    +3.5*Math.abs(a.activity-b.activity)+(ta&&tb?Math.min(1.3,Math.abs(ta-tb)/40):0)
  return Math.exp(-distance)
}

// A bounded set of positive and negative neighbors. One strong recent example can
// help immediately. More observations reduce the effect of an accidental skip.
type Observation={key:string;sample:SoundProfile;value:number;at:number}
export class SoundTaste {
  private observations:Observation[]=[]
  private normalizer=1
  add(key:string,sample:SoundProfile|undefined,value:number,at:number){
    if(sample&&Math.abs(value)>.12)this.observations.push({key,sample,value,at})
  }
  prepare(){
    this.observations.sort((a,b)=>b.at-a.at||Math.abs(b.value)-Math.abs(a.value))
    this.observations=this.observations.slice(0,32)
    this.normalizer=.8+Math.sqrt(this.observations.length)
  }
  score(key:string,sample:SoundProfile|undefined){
    if(!sample)return 0
    let weighted=0
    for(const entry of this.observations){
      if(entry.key===key)continue
      const neighbor=soundMatch(entry.sample,sample)
      weighted+=entry.value*(neighbor-.24)
    }
    return clamp(weighted*1.6/this.normalizer)
  }
}
