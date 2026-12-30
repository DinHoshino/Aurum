import { recommend } from './wave'
import type { Track, WaveOptions, Taste } from './types'

// Keep the public queue a simple ordered list. A pinned occurrence has its own
// identity, so deliberately adding the same song twice survives re-ranking.
export class WaveQueue {
  private pinned=new WeakSet<Track>()
  private reason=new WeakMap<Track,string>()
  private removed:string[]=[]
  private salt=0
  private previousVisits=new WeakSet<Track>()
  constructor(readonly options:WaveOptions, removed:string[]=[]){
    this.removed=removed.slice(-120)
    this.salt=options.randomSeed??Math.floor(Math.random()*2**32)
  }
  reshuffle(){this.salt=Math.floor(Math.random()*2**32)}
  pin(t:Track){
    const copy={...t}
    this.pinned.add(copy)
    return copy
  }
  explain(t:Track){
    return this.pinned.has(t)?'Добавлено вручную':
      this.reason.get(t)??(this.options.seed?.key===t.key?'Начало радио':'Подбор волны')
  }
  visit(t:Track){this.previousVisits.add(t)}
  exclude(t:Track){
    this.removed=[...new Set([t.key,...this.removed])].slice(0,120)
  }
  save(queue:Track[]){
    return {
      pinned:queue.flatMap((t,i)=>this.pinned.has(t)?[i]:[]),
      removed:this.removed,
    }
  }
  start(tracks:Track[],taste:Taste){
    const seed=this.options.seed
    const initial=seed?[seed]:[]
    const queue=this.plan(tracks,taste,initial,initial.length-1)
    // The seed itself is not a recommendation and may be the only available track.
    return queue
  }
  plan(tracks:Track[],taste:Taste,queue:Track[],index:number){
    if(!tracks.length)return queue
    const prefix=queue.slice(0,index+1)
    const future=queue.slice(index+1)
    // Back/forward navigation and explicitly queued tracks remain intact.
    const keep=(t:Track)=>this.pinned.has(t)||(this.previousVisits.has(t)&&!taste.dislikes.includes(t.key))
    const fixed=future.filter(keep)
    const exclude=[...this.removed,...fixed.map(t=>t.key)]
    const current=prefix.at(-1)
    const salt=this.salt
    const generate=(prior:Track[])=>recommend(tracks,taste,{
      ...this.options, limit:8, previous:prefix,
      randomSeed:salt, exclude:[...exclude,...prior.map(t=>t.key)],
    })
    let batch=generate(prefix)
    // On small servers re-open older songs before falling back to the current
    // one. Never lift a dislike, a genre constraint or an explicit removal.
    if(!batch.length && current && !fixed.length){
      if(prefix.length>1)batch=generate([current])
      if(!batch.length)batch=generate([])
    }
    const automatic=batch.map(p=>{
      // Copies distinguish previous visits from a legitimate new occurrence.
      const copy={...p.track}
      this.reason.set(copy,p.reason)
      return copy
    })
    let pos=0
    const next:Track[]=[]
    for(const t of future){
      if(keep(t))next.push(t)
      else if(pos<automatic.length)next.push(automatic[pos++])
    }
    return [...prefix,...next,...automatic.slice(pos)]
  }
}
