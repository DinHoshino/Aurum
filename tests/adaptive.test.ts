import test from 'node:test'
import { strict as assert } from 'node:assert'
import type { Taste, Track } from '../src/types'
import { WaveQueue } from '../src/waveQueue'
import { recommend } from '../src/wave'
import { transitions } from '../src/transitions'

const now=new Date(2026,7,14,18,0).getTime(), day=86_400_000
const blank:Taste={history:[],likes:[],dislikes:[]}
const tracks=Array.from({length:24},(_,i):Track=>({
  key:'home:'+i,serverId:'home',id:String(i),title:'Title '+i,artist:'Artist '+i,
  duration:180,album:'',genre:i%2?'Jazz':'Synthwave',
}))
const [synth,jazz]=tracks
const options={randomSeed:864,now,exclude:[synth.key,jazz.key]}

test('recent and long-term listening have separate controls, with both server and local like dates',()=>{
  const rows=tracks.map(t=>({...t}))
  const [a,b]=rows
  a.starred=b.starred=true
  a.starredAt=now-80*day;b.starredAt=now-2
  const get=()=>recommend(rows,blank,options)
  assert.equal(get()[0].track.genre,'Jazz')
  assert.equal(get()[0].reason,'По свежим лайкам')
  const long=()=>recommend(rows,blank,{...options,focus:'long'}).map(x=>x.track.key)
  const before=long()
  b.starredAt=now-80*day;a.starredAt=now-2
  assert.equal(get()[0].track.genre,'Synthwave')
  assert.deepEqual(long(),before)
  assert.equal(recommend(tracks,{...blank,likes:[jazz.key,synth.key],likedAt:{[jazz.key]:now}},options)[0].track.genre,'Jazz')
  const old=recommend(rows,blank,{...options,now:now+270*day})
  assert.ok(old.every(p=>p.reason!=='По свежим лайкам'))
})
test('real progress is rewarded, a rapid skip suppresses similar music on the very next turn',()=>{
  const planner=new WaveQueue({randomSeed:200,now})
  const listen=(progress:number,skipped:boolean)=>planner.plan(tracks,
    {...blank,history:[{key:synth.key,at:now,progress,skipped}]},[synth,...tracks.slice(4,12)],0)
  const following=listen(.98,false).slice(1,4)
  assert.equal(following[0].genre,'Synthwave')
  assert.ok(following.filter(t=>t.genre==='Synthwave').length>=2)
  assert.deepEqual(listen(.03,true).slice(1,4).map(t=>t.genre),['Jazz','Jazz','Jazz'])
})
test('unchanged favorites, manual duplicates and prior visits survive automatic replanning',()=>{
  const planner=new WaveQueue({randomSeed:13,now})
  const initial=planner.start(tracks,blank)
  assert.equal(initial.length,8)
  const manual=planner.pin(jazz)
  initial.splice(3,0,manual)
  initial.push(planner.pin(jazz))
  planner.visit(initial[1])
  planner.exclude(initial[2])
  const next=planner.plan(tracks,{...blank,likes:[synth.key],likedAt:{[synth.key]:now}},initial,0)
  assert.equal(next[0],initial[0]);assert.equal(next[1],initial[1]);assert.equal(next[3],manual)
  assert.equal(next.filter(t=>t.key===jazz.key).length,2)
  assert.equal(planner.explain(manual),'Добавлено вручную')
  assert.ok(!next.some(t=>t.key===initial[2].key))
  assert.deepEqual(planner.save(next).pinned,[3,9])
})
test('the wave survives small catalogs without returning a dismissed track or its other server copy',()=>{
  const twin={...jazz,serverId:'other',key:'other:1'}
  const trio=[synth,jazz,twin]
  const planner=new WaveQueue({now,randomSeed:21})
  const next=planner.plan(trio,blank,[synth,jazz],1)
  assert.equal(next[2].key,synth.key)
  planner.exclude(jazz)
  const muted=planner.plan(trio,{...blank,dislikes:[synth.key]},[synth],0)
  assert.deepEqual(muted,[synth])
})
test('collaborators count as affinity even without genre tags',()=>{
  const [source,partner,unrelated]=tracks.map(t=>({...t,genre:undefined}))
  source.artist='Group, Vocalist'
  partner.artist='Vocalist'
  source.starred=true;source.starredAt=now
  const picks=recommend([source,partner,unrelated],blank,{...options,exclude:[source.key]})
  assert.equal(picks[0].track,partner)
})
test('context from several distinct days only affects matching hours',()=>{
  const history=Array.from({length:12},(_,i)=>({key:synth.key,at:now-(i+3)*day,progress:1,skipped:false}))
  const taste={...blank,history}
  const a=recommend(tracks,taste,options)
  const b=recommend(tracks,taste,{...options,now:now+day/2})
  assert.equal(a[0].reason,'В это время дня')
  assert.ok(b.every(x=>x.reason!=='В это время дня'))
})
test('engaged sessions form transitions, separated listen events and simultaneous imports do not',()=>{
  const trail=Array.from({length:31},(_,i)=>({key:String(i),genre:i%2?'Jazz':'Rock',at:now-i*150000,weight:1}))
  assert.ok(transitions(trail,now).get('Jazz')!>.3)
  assert.ok(transitions(trail,now).get('Rock')!<0)
  assert.equal(transitions(trail.map(x=>({...x,at:now})),now).size,0)
  assert.equal(transitions(trail.map((x,i)=>({...x,at:now-i*day})),now).size,0)
  assert.equal(transitions(trail,now+45*day).size,0)
})
test('measured sound helps radio, personal and mood modes when the server has no genre or BPM',()=>{
  const rows=tracks.slice(0,3).map(t=>({...t,genre:undefined,bpm:undefined}))
  const quiet={seconds:24,activity:.08,treble:.01,bass:.16,bpm:72,confidence:.62}
  const fast={seconds:24,activity:.68,treble:.23,bass:.72,bpm:151,confidence:.62}
  const taste={...blank,sound:{[rows[0].key]:fast,[rows[1].key]:quiet,[rows[2].key]:fast}}
  const settings={now,randomSeed:6,exclude:[rows[0].key]}
  assert.equal(recommend(rows,taste,{...settings,mode:'energy'})[0].track,rows[2])
  assert.equal(recommend(rows,taste,{...settings,mode:'calm'})[0].track,rows[1])
  const pick=recommend(rows,taste,{...settings,seed:rows[0]})[0]
  assert.equal(pick.track,rows[2]);assert.equal(pick.reason,'Похожее звучание')
  assert.equal(recommend(rows,{...taste,likes:[rows[0].key]},settings)[0].track,rows[2])
})
test('recent server listens help without local history and respect the preference horizon',()=>{
  const recent=tracks.map(t=>({...t}))
  for(let i=0;i<8;i+=2){recent[i].played=now-i*180000;recent[i].playCount=1}
  const opts={now,randomSeed:13,exclude:recent.filter(t=>t.played).map(t=>t.key)}
  assert.equal(recommend(recent,blank,opts)[0].reason,'По недавним прослушиваниям')
  assert.ok(recommend(recent,blank,{...opts,focus:'long'}).every(p=>p.reason!=='По недавним прослушиваниям'))
})
test('balanced selection makes room for discoveries in a large collection of favorites',()=>{
  const rows=Array.from({length:160},(_,i)=>({...synth,key:'k'+i,title:'t'+i,artist:'a'+i,starred:i<100}))
  const picks=recommend(rows,blank,{now,randomSeed:9,limit:40})
  assert.ok(picks.filter(x=>x.track.starred).length<=16)
  assert.ok(picks.filter(x=>!x.track.starred).length>=20)
})
