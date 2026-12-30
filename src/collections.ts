import type { Taste, Track } from './types'
import { recommend } from './wave'

export type Mix={name:string;detail:string;tracks:Track[]}
const day=86_400_000
const clean=(s:string)=>s.toLowerCase().normalize('NFKC').replaceAll('ё','е').trim()

export function waveSummary(tracks:Track[],taste:Taste){
  const wanted=new Set(tracks.map(t=>t.key))
  const liked=new Set(taste.likes)
  return {
    likes:tracks.filter(t=>t.starred||liked.has(t.key)).length,
    completed:taste.history.filter(h=>wanted.has(h.key)&&h.progress>=.85&&!h.skipped).length,
    measured:Object.keys(taste.sound??{}).filter(key=>wanted.has(key)).length,
  }
}

export function collections(tracks:Track[],taste:Taste,seed:number,now=Date.now()):Mix[]{
  if(!tracks.length)return []
  const liked=new Set(taste.likes),blocked=new Set(taste.dislikes)
  const hidden=new Set<string>()
  const identity=(t:Track)=>clean(t.artist)+'\0'+clean(t.title)
  for(const t of tracks)if(blocked.has(t.key))hidden.add(identity(t))
  const eligible=tracks.filter(t=>!hidden.has(identity(t)))
  const timestamp=(t:Track)=>t.starredAt||taste.likedAt?.[t.key]||0
  const favorites=eligible.filter(t=>t.starred||liked.has(t.key)).sort((a,b)=>timestamp(b)-timestamp(a))
  const out:Mix[]=[]
  function append(name:string,detail:string,source:Track[]){
    const unique=new Set<string>(),group:Track[]=[]
    for(const t of source){
      const id=identity(t)
      if(unique.has(id))continue
      unique.add(id);group.push(t)
      if(group.length===30)break
    }
    if(group.length)out.push({name,detail,tracks:group})
  }
  const dated=favorites.filter(t=>timestamp(t)).slice(0,12)
  if(dated.length){
    const artists=new Set(dated.map(t=>clean(t.artist)))
    const genres=new Set(dated.map(t=>clean(t.genre||'')).filter(Boolean))
    const pool=eligible.filter(t=>artists.has(clean(t.artist))||genres.has(clean(t.genre||'')))
    const similar=recommend(pool,taste,{mode:'discovery',focus:'recent',randomSeed:seed,limit:30,now,exclude:favorites.map(t=>t.key)})
    append('По свежим лайкам','Близкие жанры и артисты',similar.map(x=>x.track))
  }
  const recentlyHeard=new Set(taste.history.filter(h=>now-h.at<21*day).map(h=>h.key))
  const revisit=eligible.filter(t=>{
    const last=Math.max(t.played??0,timestamp(t))
    return last>0&&now-last>21*day&&!recentlyHeard.has(t.key)&&(t.starred||liked.has(t.key)||(t.playCount||0)>1)
  })
  if(revisit.length)append('Снова в эфире','Давно не звучали',recommend(revisit,taste,{mode:'familiar',focus:'long',randomSeed:seed,limit:30,now}).map(p=>p.track))
  const sorted=eligible.filter(t=>t.created&&t.created<=now).sort((a,b)=>b.created!-a.created!)
  append('Последние поступления','Из вашей медиатеки',sorted)
  return out
}
