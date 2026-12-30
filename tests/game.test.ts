import test from 'node:test'
import assert from 'node:assert/strict'
import { GameBalance,amplitude,forza,gameDefaults,gameName,KWeight,musicTarget,normalizeGame,StereoCeiling,toDb,
  type GameOptions,type MixCommand,type MixStats } from '../src/gameBalance'
import { GameMonitor, parseReading } from '../electron/gameMonitor'
import { resolve } from 'node:path'

const engine=(options:Partial<GameOptions>={})=>new GameBalance({...gameDefaults,enabled:true,...options})
function run(balance:GameBalance,n:number,game:number|null,music:number){
  for(let i=0;i<n;i++)balance.tick(game,music)
  return balance.adjust
}
test('Game mode is opt-in. Accept an audio process name only, refuse paths and self-feedback',()=>{
  assert.equal(gameDefaults.enabled,false)
  assert.equal(gameDefaults.app,forza)
  assert.equal(run(new GameBalance(),70,1,.04),0)
  for(const name of ['Race 2026.exe','Дрифт на закате.exe','FORZAHORIZON6.EXE','Drive-Win64-Shipping.exe'])assert.equal(gameName(name),true)
  for(const name of [null,42,'','C:\\Games\\app.exe','a/b.exe','Aurum.exe','ELECTRON.exe','app.exe\n','app*\u0000.exe','.exe','System.exe','a'.repeat(221)+'.exe'])
    assert.equal(gameName(name),false)
  assert.deepEqual(normalizeGame({enabled:true,app:'../../foo.exe',speed:'zoom',lift:99,balance:NaN}),gameDefaults)
  assert.deepEqual(normalizeGame({enabled:true,app:forza,speed:'fast',lift:0,balance:-555}),
    {enabled:true,app:forza,speed:'fast',lift:0,balance:-12})
  assert.equal(normalizeGame({app:forza,enabled:'yes',balance:22}).balance,12)
  assert.equal(normalizeGame({app:forza,enabled:'yes'}).enabled,false)
})
test('Parse only finite levels in the Windows session meter protocol',()=>{
  for(const line of ['active','active\t','active\tNaN','active\t-1','active\t1.1','active\tInfinity','active\t.1\t-1','active\t.1\t5','active\t.1\tNaN','active\t1\t0\t1','stopped','waiting\t1'])
    assert.equal(parseReading(forza,line),undefined)
  for(const status of ['waiting','device','muted','unavailable'])assert.equal(parseReading(forza,status)?.level,0)
  assert.equal(parseReading(forza,'active\t1.9000000293090125E-06')?.level,1.9000000293090125e-6)
  assert.equal(parseReading(forza,'active\t0')?.status,'active')
  assert.equal(parseReading(forza,'active\t.48\t.188')?.weighted,.188)
  assert.equal(parseReading(forza,'active\t.5')?.weighted,undefined)
  assert.equal(parseReading('Aurum.exe','active\t.2'),undefined)
})
test('Missing helper fails quietly, can be stopped and never starts the selected executable',async()=>{
  let done!:(status:string)=>void
  const first=new Promise<string>(r=>{done=r})
  const monitor=new GameMonitor(resolve('.test-data/nonexistent-meter-for-unit-test.exe'),frame=>done(frame.status))
  try{
    assert.throws(()=>monitor.watch('C:\\Games\\game.exe'))
    assert.throws(()=>monitor.watch('Aurum.exe'))
    assert.deepEqual(await monitor.list(),{apps:[],status:'unavailable'})
    monitor.watch(forza)
    assert.equal(await first,'unavailable')
    monitor.watch(null)
  }finally{monitor.stop()}
})
test('Rises only when the game masks music, lowers music again, converges without feedback',()=>{
  const b=engine()
  assert.equal(run(b,5,.65,.16),0)
  assert.equal(b.state,'measuring')
  assert.equal(run(b,72,.65,.16),6)
  assert.equal(b.state,'tracking')
  assert.equal(run(b,100,.045,.58),-15)
  assert.equal(run(b,100,.42,.42),0)
  assert.equal(run(b,100,.42,.4),0)
})
test('Constrain volume slew, faster cuts, different reaction speeds, user trim & lift cap',()=>{
  const fast=engine({speed:'fast'}),smooth=engine({speed:'smooth'}),normal=engine()
  assert.ok(run(fast,13,.83,.09)>run(normal,13,.83,.09))
  assert.ok(normal.adjust>run(smooth,13,.83,.09))
  const b=engine({balance:-6})
  assert.ok(Math.abs(run(b,60,.33,.33)+5.2)<.01)
  b.options.balance=6
  assert.ok(Math.abs(run(b,60,.33,.33)-5.2)<.01)
  b.options.lift=0
  assert.equal(run(b,50,.95,.1),0)
  for(const cap of [0,3,6,9] as const){
    const c=engine({lift:cap})
    for(const g of [.99,.011,.99]){
      for(let j=0;j<90;j++){
        const old=c.adjust,value=c.tick(g,.27)
        assert.ok(value>=-15&&value<=cap)
        assert.ok(value-old<=.301&&old-value<=.501)
      }
    }
  }
})
test('An isolated hit or brief gap does not pump the volume',()=>{
  const b=engine({speed:'fast'})
  run(b,20,.17,.17)
  for(let i=0;i<220;i++){
    const g=i%10<2?.99:i%10===5?0:.17
    const m=i%13===4?.94:i%13===9?.006:.17
    assert.equal(b.tick(g,m),0)
  }
})
test('Frequency-aware balance follows K weighting at different device sample rates',()=>{
  for(const rate of [44100,48000,96000]){
    function response(frequency:number){
      const filter=new KWeight(rate)
      let sum=0
      for(let i=0;i<rate;i++){
        const out=filter.run(Math.sin(2*Math.PI*frequency*i/rate))
        if(i>=rate/2)sum+=out*out
      }
      filter.reset()
      assert.equal(filter.run(0),0)
      return toDb(Math.sqrt(4*sum/rate))
    }
    assert.ok(response(10)< -22)
    assert.ok(Math.abs(response(1000)-.7)<.2)
    assert.ok(Math.abs(response(6000)-4)<.15)
  }
  const c=engine()
  for(let i=0;i<90;i++)c.tick(.4,.4,0,.06,.24)
  assert.ok(c.adjust< -4)
  for(let i=0;i<90;i++)c.tick(.4,.4,0,.24,.06)
  assert.ok(c.adjust>4)
  // Both sources use the same kind of measurement on legacy Windows.
  assert.equal(run(c,120,.4,.4),0)
})
test('Return to base on quiet, missing device, invalid readings or a music fade',()=>{
  for(const g of [0,null,.00001,-1,1.001,NaN,Infinity]){
    const b=engine()
    run(b,65,.93,.12)
    assert.equal(run(b,65,g,.12),0)
  }
  const b=engine()
  assert.equal(run(b,90,.98,.0002),0)
  assert.equal(b.state,'quiet')
  assert.equal(run(b,40,.98,0),0)
  run(b,50,.12,.87)
  assert.ok(b.adjust< -10)
  assert.equal(run(b,80,null,.2),0)
  assert.equal(b.state,'bypass')
  run(b,60,.93,.12)
  assert.equal(run(b,80,.97,0),0)
})
test('Music stays below gameplay by default. Manual changes remain effective',()=>{
  assert.ok(Math.abs(musicTarget(.7)+3.098)<.01)
  let previous=-Infinity
  for(const volume of [.01,.03,.1,.25,.5,.7,.9,1]){
    const b=engine()
    for(let i=0;i<80;i++)b.tick(.25,.25*volume,musicTarget(volume))
    const result=toDb(.25*volume)+b.adjust
    assert.ok(result>previous)
    previous=result
  }
})
test('Boost protection anticipates one-sided peaks, recovers smoothly and preserves stereo',()=>{
  const guard=new StereoCeiling(48000),gain=amplitude(9)
  const l=new Float32Array(128).fill(.12),r=new Float32Array(128).fill(-.06)
  r[110]=-.99
  guard.prepare(l,r,128,gain)
  const factors=Array.from(l,(_,i)=>guard.apply(i,gain))
  assert.equal(factors[0],gain)
  assert.ok(factors[100]<factors[70]&&factors[110]<factors[100])
  assert.equal(factors[110],1)
  assert.ok(factors[127]<1.02)
  r[110]=-.06
  for(let block=0;block<300;block++){
    guard.prepare(l,r,l.length,gain)
    for(let j=0;j<128;j++)guard.apply(j,gain)
  }
  assert.ok(Math.abs(guard.apply(0,gain)-gain)<.001)
  for(const n of [64,128,256]){
    const left=Float32Array.from({length:n},(_,i)=>Math.sin(i*.132)*.89)
    const right=Float32Array.from({length:n},(_,i)=>Math.cos(i*.168)*.99)
    guard.prepare(left,right,n,gain)
    for(let i=0;i<n;i++){
      const applied=guard.apply(i,gain)
      assert.ok(applied>=1&&applied<=gain)
      assert.ok(Math.abs(left[i]*applied)<=1&&Math.abs(right[i]*applied)<=1)
    }
  }
})
type Processor={
  process:(input:Float32Array[][],output:Float32Array[][])=>boolean
  port:{onmessage:(e:{data:MixCommand})=>void}
}
test('Real audio processor at 48 and 44.1 kHz. Stereo samples, fresh frames, stale timeout, reset and bypass',async()=>{
  let Ctor!:new()=>Processor
  let stats!:MixStats
  class Base{
    port={postMessage:(frame:MixStats)=>{stats=frame}}
  }
  Object.assign(globalThis,{sampleRate:48000,AudioWorkletProcessor:Base,
    registerProcessor:(name:string,ctor:new()=>Processor)=>{assert.equal(name,'aurum-game');Ctor=ctor}})
  await import('../src/game.worklet')
  for(const sampleRate of [48000,44100]){
    Object.assign(globalThis,{sampleRate})
    const processor=new Ctor()
    const command=(data:MixCommand)=>processor.port.onmessage({data})
    const signal=(level:number|null)=>command({kind:'reading',level})
    const l=new Float32Array(128),r=new Float32Array(128),a=new Float32Array(128),b=new Float32Array(128)
    const process=(seconds:number,peak:number,game?:number)=>{
      l.fill(peak);r.fill(-peak/3)
      for(let k=0;k<sampleRate*seconds;k+=128){
        if(game!==undefined&&k%4096===0)signal(game)
        assert.ok(processor.process([[l,r]],[[a,b]]))
      }
    }
    process(.4,.13)
    assert.deepEqual(a,l);assert.deepEqual(b,r)
    command({kind:'settings',settings:{...gameDefaults,enabled:true}})
    process(6,.13,.8)
    assert.equal(stats.adjust,6)
    assert.ok(Math.abs(a[0]/l[0]-amplitude(6))<.001)
    assert.ok(Math.abs(b[0]/r[0]-amplitude(6))<.001)
    process(.04,.97,.8)
    assert.ok(a.every(x=>x<=1&&x>.95))
    assert.ok(a.every((x,i)=>Math.abs(x+3*b[i])<.00001))
    command({kind:'reset',discontinuity:true})
    process(.002,.31)
    assert.deepEqual(a,l)
    command({kind:'trim',db:0})
    process(6,.13,.8)
    assert.equal(stats.adjust,6)
    process(6,.13)
    assert.equal(stats.adjust,0)
    assert.equal(stats.state,'bypass')
    assert.deepEqual(a,l)
    process(7,.5,.06)
    assert.equal(stats.adjust,-15)
    assert.ok(Math.abs(a[0]/l[0]-amplitude(-15))<.001)
    command({kind:'reset',discontinuity:true,keepCut:true})
    process(.4,0,.06)
    process(.4,.51,.06)
    assert.equal(stats.adjust,-15,'a short transition must not blast the next song at full volume')
    command({kind:'reset'})
    process(.9,.2)
    assert.equal(stats.adjust,0)
    assert.deepEqual(b,r)
    command({kind:'settings',settings:gameDefaults})
    process(.3,.4,.7)
    assert.deepEqual(a,l)
  }
})
