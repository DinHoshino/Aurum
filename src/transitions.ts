// A regularized first-order model of the next genre in a listening session.
// All counts are rebuilt from liked and positively played tracks. No global
// model, external requests or persistent embeddings are involved.
export type Evidence={key:string;genre:string;at:number;weight:number}
const day=86_400_000

export function transitions(events:Evidence[],now:number){
  const weights=new Map<string,number>()
  if(events.length<7)return weights
  const sorted=events.filter(e=>e.at<=now&&e.at>0&&e.genre&&e.weight>0)
    .sort((a,b)=>b.at-a.at)
  const timeline:Evidence[]=[]
  const seen=new Map<string,number>()
  for(const entry of sorted){
    if((seen.get(entry.key)??Infinity)-entry.at<8*60_000)continue
    seen.set(entry.key,entry.at)
    timeline.push(entry)
  }
  if(timeline.length<7)return weights
  const last=timeline[0]
  if(now-last.at>14*day)return weights
  const total=new Map<string,number>(),following=new Map<string,number>()
  let all=0,from=0
  for(let i=1;i<timeline.length;i++){
    const earlier=timeline[i],later=timeline[i-1]
    const elapsed=later.at-earlier.at
    // Equal timestamps often signal an import. Long gaps start a new session.
    if(elapsed<1200||elapsed>45*60_000)continue
    const weight=Math.sqrt(earlier.weight*later.weight)*2**(-(now-later.at)/(75*day))
    all+=weight
    total.set(later.genre,(total.get(later.genre)??0)+weight)
    if(earlier.genre!==last.genre)continue
    from+=weight
    following.set(later.genre,(following.get(later.genre)??0)+weight)
  }
  if(from<2.2||all<5)return weights
  const confidence=from/(from+7)*2**(-(now-last.at)/(4*day))
  for(const [tag,mass] of total){
    const baseline=(mass+1)/(all+total.size)
    const observed=following.get(tag)??0
    const conditional=(observed+8*baseline)/(from+8)
    const lift=Math.max(-.8,Math.min(1.7,Math.log2(conditional/baseline)))
    // Do not chase an isolated follow-up in a rare genre.
    if(lift>0&&observed<1.6)continue
    weights.set(tag,lift*confidence)
  }
  return weights
}
