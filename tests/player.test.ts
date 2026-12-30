import test from 'node:test'
import { strict as assert } from 'node:assert'
import type { Star, Track } from '../src/types'

const storage=new Map<string,string>()
const listeners=new Map<string,()=>void>()
const reports:boolean[]=[]
let starRequest:(id:string)=>Promise<Star[]>=async()=>[]
let failLike=false
class FakeAudio {
  duration=100
  currentTime=0
  paused=true
  seeking=false
  ended=false
  onplaying=()=>{}
  ontimeupdate=()=>{}
  onpause=()=>{}
  onseeking=()=>{}
  async play(){this.paused=false;this.onplaying()}
  pause(){this.paused=true;this.onpause()}
  set src(_v:string){this.currentTime=0}
  removeAttribute(){}
  load(){this.currentTime=0}
}
class Context {
  createMediaElementSource(){return this}
  createBiquadFilter(){return this}
  createAnalyser(){return this}
  createWaveShaper(){return new Context()}
  createChannelMerger(){return this}
  createChannelSplitter(){return this}
  createDelay(){return this}
  delayTime={value:0}
  Q={value:0}
  createGain(){return this}
  connect(){return this}
  resume(){}
  gain={value:0,setTargetAtTime(v:number){this.value=v},cancelAndHoldAtTime(){},linearRampToValueAtTime(v:number){this.value=v}}
  frequency={value:0}
}
Object.assign(globalThis,{
  Audio:FakeAudio,AudioContext:Context,
  localStorage:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v)},
  window:{
    addEventListener:(event:string,handler:()=>void)=>listeners.set(event,handler),
    dispatchEvent:()=>true,
    aurum:{
      onCommand:()=>{},
      watchDrive:async()=>{},
      watchGame:async()=>{},
      scrobble:async(_id:string,_key:string,report:boolean)=>{reports.push(report)},
      star:async()=>{if(failLike)throw Error('offline')},
      stars:(id:string)=>starRequest(id),
    },
  },
})
const catalog=()=>Array.from({length:24},(_,i):Track=>({
  key:'home:'+i,serverId:'home',id:String(i),title:'Title '+i,artist:'Artist '+i,
  duration:100,album:'',genre:i%2?'Jazz':'Synthwave',
}))
const fresh=async()=>{
  storage.clear();reports.length=0;failLike=false
  const {Player}=await import('../src/player')
  const p=new Player()
  p.tracks=catalog()
  p.syncStars(p.tracks,false)
  return p
}
const tick=(audio:HTMLAudioElement,n:number)=>{
  const a=audio as unknown as FakeAudio
  for(let i=0;i<n;i++){a.currentTime++;a.ontimeupdate()}
}
test('Game mode owns the volume in any switch order and hands back exactly 30% after the last switch',async()=>{
  const p=await fresh()
  const check=(locked:boolean,level:number)=>{
    assert.equal(p.state.volumeLocked,locked)
    assert.equal(p.state.volume,level)
    assert.equal(p.remote().volumeLocked,locked)
    assert.equal(p.remote().volume,level)
    assert.equal(JSON.parse(storage.get('volume')!),level)
  }
  for(const initial of [.11,.3,.8,1]){
    p.volume(initial)
    check(false,initial)
    p.game.configureDrive({enabled:true})
    check(true,.3)
    for(const n of [1,0,.47,NaN]){
      p.volume(n)
      p.command({type:'volume',value:n})
      check(true,.3)
    }
    p.game.configure({enabled:true})
    p.game.configureDrive({enabled:false})
    check(true,.3)
    p.game.configureDrive({enabled:true})
    p.game.configure({enabled:false})
    check(true,.3)
    p.game.configureDrive({enabled:false})
    check(false,.3)
    p.volume(.87)
    p.game.configure({enabled:true})
    check(true,.3)
    p.game.configure({enabled:false})
    check(false,.3)
  }
  p.volume(.57)
  p.game.setTrim(8)
  assert.equal(p.game.get().trimDb,0)
  p.game.panel(true)
  p.game.startTrial('S1')
  check(true,.3)
  p.game.setTrim(-2)
  p.game.panel(false)
  check(false,.3)
  p.volume(.62)
  check(false,.62)
  assert.equal(p.game.get().trimDb,-2)
})
test('A profile upgraded while gaming forgets a loud fader and keeps mute independent across restarts',async()=>{
  await fresh()
  const {Player}=await import('../src/player')
  storage.set('volume','0.97')
  storage.set('gameDrive',JSON.stringify({enabled:true,port:20124,fullSpeed:230}))
  storage.set('gameTrimDb','-2.5')
  const p=new Player()
  assert.equal(p.state.volume,.3)
  assert.equal(p.state.volumeLocked,true)
  assert.equal(p.game.get().trimDb,-2.5)
  p.command({type:'mute',value:true})
  assert.equal(p.remote().volume,0)
  p.game.configureDrive({enabled:false})
  assert.equal(p.remote().volume,0)
  assert.equal(p.state.volume,.3)
  const q=new Player()
  assert.equal(q.state.muted,true)
  assert.equal(q.state.volumeLocked,false)
  q.mute(false)
  assert.equal(q.remote().volume,.3)
  q.volume(.81)
  q.mute(true)
  q.game.configure({enabled:true})
  q.mute(false)
  assert.equal(q.remote().volume,.3)
  q.game.configure({enabled:false})
  assert.equal(new Player().remote().volume,.3)
  storage.set('volume','0')
  const oldMuted=new Player()
  oldMuted.game.configureDrive({enabled:true})
  assert.equal(oldMuted.state.muted,true)
  oldMuted.mute(false)
  assert.equal(oldMuted.remote().volume,.3)
})
test('player counts audible seconds, ignores seeks and decides on skips before choosing next',async()=>{
  const p=await fresh()
  p.radio({mode:'balanced',randomSeed:62})
  const t=p.state.current!
  tick(p.audio,5);p.seek(90);tick(p.audio,1)
  p.next()
  const e=p.state.taste.history[1]
  assert.equal(e.key,t.key)
  assert.equal(e.skipped,true)
  assert.equal(e.progress,.05)
  assert.notEqual(p.state.current!.genre,t.genre)
  assert.deepEqual(reports,[false,false])
  tick(p.audio,50)
  assert.equal(p.state.taste.history[0].progress,.5)
  assert.equal(p.state.taste.history[0].skipped,false)
  tick(p.audio,35)
  assert.equal(p.state.taste.history[0].progress,.85)
  assert.deepEqual(reports,[false,false,true])
  p.next()
  assert.equal(p.state.taste.history[1].skipped,false)
  assert.equal(p.state.taste.history.length,3)
})
test('real player keeps manual entries and the active song after like, skip, reshuffle and dismissal',async()=>{
  const p=await fresh()
  p.radio({randomSeed:4,focus:'recent'})
  const t=p.state.current!, pinned=p.tracks[0]
  p.add(pinned)
  const closing=p.state.queue.at(-1)!
  const dismissed=p.state.queue[2]
  p.drop(2)
  await p.like()
  assert.equal(p.state.current,t)
  assert.equal(p.state.queue[7],closing)
  assert.equal(p.liked(t),true)
  assert.ok(p.state.taste.likedAt?.[t.key])
  assert.equal(p.state.queue[1].genre,t.genre)
  assert.ok(!p.state.queue.some(x=>x.key===dismissed.key&&x!==closing))
  p.shuffle()
  assert.equal(p.state.queue[7],closing)
  p.next()
  assert.equal(p.state.queue[7],closing)
  assert.equal(p.reason(closing),'Добавлено вручную')
  await p.like(t)
  assert.equal(p.state.taste.likedAt?.[t.key],undefined)
  assert.ok(!p.liked(t))
  failLike=true
  await p.like(t)
  assert.ok(!p.liked(t))
})
test('genre playback includes every matching entry exactly once and restores the original order',async()=>{
  const p=await fresh()
  const matching=p.tracks.filter(t=>t.genre==='Jazz')
  p.start(matching)
  const before=p.state.current
  p.repeat();p.repeat();p.genre(matching)
  assert.equal(p.state.repeat,0)
  assert.equal(p.state.shuffle,true)
  assert.notEqual(p.state.current,before)
  assert.deepEqual(new Set(p.state.queue),new Set(matching))
  assert.equal(p.state.queue.length,matching.length)
  p.shuffle()
  assert.deepEqual(p.state.queue,matching)
})
test('late remote selection is ignored after an automatic queue change',async()=>{
  const p=await fresh()
  p.radio({randomSeed:551})
  const original=p.state.current!,revision=p.remote().revision!
  await p.like()
  p.command({type:'choose',offset:3,revision})
  assert.equal(p.state.current,original)
  const wanted=p.state.queue[3]
  p.command({type:'choose',offset:3,revision:p.remote().revision!})
  assert.equal(p.state.current,wanted)
})

test('a late poll cannot overwrite a newer like and a failed server keeps its cached stars',async()=>{
  const p=await fresh()
  const t=p.tracks[1],second=p.tracks[5]
  second.serverId='other';second.key='other:1';second.starred=true
  let resolve!:(s:Star[])=>void
  starRequest=id=>id==='home'?new Promise(r=>resolve=r):Promise.reject(Error('offline'))
  const check=p.refreshStars()
  await p.like(t)
  resolve([])
  await check
  assert.ok(p.liked(t))
  starRequest=async id=>{if(id==='other')throw Error('offline');return [{key:p.tracks[3].key,at:777}]}
  await p.refreshStars()
  assert.equal(p.liked(t),false)
  assert.equal(p.liked(second),true)
  assert.equal(p.tracks[3].starredAt,777)
  assert.equal(p.state.taste.likedAt?.[t.key],undefined)
})
test('restoring a half-finished wave keeps the same event, scrobble, position, focus and explicit additions',async()=>{
  const p=await fresh()
  p.radio({focus:'recent',randomSeed:4});p.add(p.tracks[0]);tick(p.audio,61)
  listeners.get('beforeunload')!()
  const {Player}=await import('../src/player')
  const other=new Player()
  other.tracks=catalog()
  other.syncStars(other.tracks,true)
  assert.equal(other.position,61)
  assert.equal(other.state.wave?.focus,'recent')
  assert.equal(other.state.current?.key,p.state.current?.key)
  assert.equal(other.reason(other.state.queue[8]),'Добавлено вручную')
  other.toggle()
  tick(other.audio,30)
  assert.equal(other.state.taste.history.length,1)
  assert.equal(other.state.taste.history[0].progress,.85)
  assert.deepEqual(reports,[false,true,false])
})
