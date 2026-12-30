import test from 'node:test'
import assert from 'node:assert/strict'
import { collections,waveSummary } from '../src/collections'
import type { Taste, Track } from '../src/types'
const now=Date.now(),day=86_400_000
const a=(id:number,extra:Partial<Track>={}):Track=>({
  serverId:'home',key:'home:'+id,id:String(id),title:'Title '+id,artist:'Artist '+id,
  genre:id%2?'Jazz':'Metal',album:'',duration:210,...extra
})
const fresh=a(1,{starred:true,starredAt:now-120000})
const old=a(5,{starred:true,starredAt:now-90*day,played:now-80*day,playCount:5})
const unheard=a(3,{created:now-3*day}),newest=a(6,{created:now-30})
const hidden=a(9,{created:now-10})
const tracks=[fresh,old,unheard,newest,hidden,{...hidden,serverId:'second',key:'second:9'}]
const taste:Taste={likes:[],dislikes:[hidden.key],history:[]}
test('collections stick to their source, use real timestamps and respect blocks across servers',()=>{
  const result=collections(tracks,taste,12,now)
  assert.deepEqual(result.map(r=>r.tracks),[[unheard],[old],[newest,unheard]])
  assert.deepEqual(collections([fresh],taste,12,now),[])
  const recent={...taste,history:[{key:old.key,at:now,progress:.97,skipped:false}]}
  assert.equal(collections(tracks,recent,24,now).length,2)
})
test('wave indicators count only tracks in the active library and completed plays',()=>{
  const history=tracks.map((t,i)=>({key:t.key,at:now-i*10000,progress:i?.88:.2,skipped:!i}))
  const sound={[old.key]:{bass:.6,treble:.03,seconds:12,activity:.3}}
  assert.deepEqual(waveSummary([fresh,old,unheard],{...taste,history,sound}),{likes:2,completed:2,measured:1})
  assert.deepEqual(waveSummary([fresh],{...taste,history,sound}),{likes:1,completed:0,measured:0})
})
