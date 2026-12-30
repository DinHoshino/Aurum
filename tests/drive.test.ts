import test from 'node:test'
import assert from 'node:assert/strict'
import {createSocket} from 'node:dgram'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {ForzaStream,readForza} from '../electron/forza'
import {DriveEffect,driveOpen,driveDefaults,glassAmount,normalizeDrive,trialSpeed,validDrivePort,type DriveFrame} from '../src/drive'
import {amplitude,gameBaseVolume,gameDefaults,musicTarget,toDb,type MixCommand,type MixStats} from '../src/gameBalance'

function packet(ms:number,time=0,racing=1){
  const b=Buffer.alloc(324)
  b.writeInt32LE(racing,0);b.writeUInt32LE(time,4)
  // Decoys at the wheel, world position, and FM speed offsets.
  for(const off of [16,36,100,244,248,252,260])b.writeFloatLE(183,off)
  b.writeFloatLE(ms,256)
  return b
}
test('FH6 reads only the 324-byte Horizon speed in metres/sec and distinguishes stationary, inactive and absent',()=>{
  assert.deepEqual(readForza(packet(50,100)),{time:100,kmh:180})
  assert.deepEqual(readForza(packet(0)),{time:0,kmh:0})
  assert.deepEqual(readForza(packet(50,101,0)),{time:101,kmh:null})
  assert.deepEqual(readForza(packet(36,0xffffffff)),{time:0xffffffff,kmh:129.6})
  for(const n of [0,5,232,311,323,325,331,1024,65487])assert.equal(readForza(Buffer.alloc(n)),undefined)
  for(const n of [NaN,Infinity,-5,290])assert.equal(readForza(packet(n)),undefined)
  for(const racing of [3,-1,255])assert.equal(readForza(packet(3,0,racing)),undefined)
})
test('Data Out is opt in and never binds the FH6 source range or arbitrary addresses',()=>{
  assert.equal(driveDefaults.enabled,false)
  assert.equal(driveDefaults.fullSpeed,160)
  assert.equal(driveDefaults.port,20055)
  for(const p of [1024,5199,5301,65535,20055])assert.ok(validDrivePort(p))
  for(const p of [0,1.1,1000,5200,5250,5300,65536,NaN,'20055',[],{},null]){
    assert.equal(validDrivePort(p),false)
    const v=normalizeDrive({enabled:true,port:p})
    assert.equal(v.enabled,false)
    assert.equal(v.port,20055)
  }
  assert.deepEqual(normalizeDrive({enabled:true,port:20055,fullSpeed:900,depth:NaN,style:'anything'}),
    {...driveDefaults,enabled:true,fullSpeed:320})
  assert.equal(normalizeDrive({depth:-4}).depth,4)
  assert.equal(normalizeDrive({fullSpeed:64}).fullSpeed,60)
  assert.equal(normalizeDrive({style:'volume'}).style,'volume')
  assert.equal(normalizeDrive({fullSpeed:178}).fullSpeed,180)
})
test('UDP loopback rejects late packets, handles counter overflow, menu and stream loss and releases the port',async()=>{
  const send=createSocket('udp4')
  const received:DriveFrame[]=[]
  const receiver=new ForzaStream(m=>received.push(m))
  assert.throws(()=>receiver.watch(5240))
  const reserving=createSocket('udp4')
  reserving.bind(0,'127.0.0.1')
  await once(reserving,'listening')
  const port=reserving.address().port
  const clear=once(reserving,'close')
  reserving.close()
  await clear
  const check=async(test:(v:DriveFrame)=>boolean)=>{
    for(let i=0;i<120;i++){
      const latest=received.at(-1)
      if(latest&&test(latest))return latest
      await delay(20)
    }
    assert.fail(JSON.stringify(received.slice(-4)))
  }
  try{
    receiver.watch(port)
    await check(v=>v.status==='ready')
    const put=(p:Buffer)=>send.send(p,port,'127.0.0.1')
    put(packet(15,0xfffffff0))
    await check(v=>v.kmh===54)
    put(packet(10,11))
    await check(v=>v.kmh===36)
    put(packet(0,0xfffffff1));put(packet(0,11))
    await delay(130)
    assert.equal(received.at(-1)?.kmh,36)
    put(packet(0,11,0))
    await check(v=>v.status==='menu'&&v.kmh===null)
    put(packet(0,22))
    await check(v=>v.status==='driving'&&v.kmh===0)
    await check(v=>v.status==='lost'&&v.kmh===null)
    put(packet(15,4))
    await check(v=>v.kmh===54)
    receiver.stop()
    const n=received.length
    put(packet(45,34))
    await delay(100)
    assert.equal(received.length,n)
  }finally{receiver.stop();send.close()}
})
test('Curve: smooth idle, rising level through town, second rise at speed, bounded plateau and a clear test run',()=>{
  for(const full of [60,160,320]){
    assert.equal(driveOpen(0,full),0)
    assert.equal(driveOpen(3,full),0)
    assert.equal(driveOpen(full,full),1)
    assert.equal(driveOpen(550,full),1)
    let before=0
    for(let kmh=0;kmh<=full+10;kmh+=.1){
      const openness=driveOpen(kmh,full)
      assert.ok(openness>=before&&openness<=1&&openness-before<.008)
      before=openness
    }
    assert.ok(driveOpen(full*.55,full)<.45)
    assert.ok(driveOpen(full*.95,full)>.93)
    assert.equal(trialSpeed(0,full),0)
    assert.ok(trialSpeed(8,full)>full)
    assert.equal(trialSpeed(15,full),0)
  }
})
function audio(rate=48000,style:'night'|'volume'|'muffled'='night',depth=12){
  const drive=new DriveEffect(rate)
  drive.configure({...driveDefaults,style,enabled:true,depth})
  const n=128
  const l=new Float32Array(n),r=new Float32Array(n),a=new Float32Array(n),b=new Float32Array(n)
  let frame=0
  function play(seconds:number,speed?:number|null,freq=1000){
    let before=0,after=0,peak=0,delta=0
    for(let k=0;k<rate*seconds;k+=n){
      if(speed!==undefined&&k%2048===0)drive.read(speed)
      for(let i=0;i<n;i++){
        l[i]=Math.sin((frame++)*2*Math.PI*freq/rate)*.97;r[i]=0
      }
      const current=drive.db
      if(!drive.process(l,r,a,b)){a.set(l);b.set(r)}
      for(let j=0;j<n;j++){
        before+=l[j]**2;after+=a[j]**2
        peak=Math.max(peak,Math.abs(a[j]))
      }
      delta=Math.max(delta,Math.abs(drive.db-current))
    }
    assert.ok(b.every(n=>n===0),'no crosstalk')
    return {gain:toDb(Math.sqrt(after/before)),peak,delta}
  }
  return {drive,play}
}
test('Tone and volume options restore the original waveform at the chosen speed at all common sample rates',()=>{
  for(const rate of [44100,48000,96000]){
    const {drive,play}=audio(rate)
    const down=play(3.2,0)
    assert.ok(Math.abs(drive.db+12)<.001)
    assert.ok(down.delta<.08)
    const low=play(.4,0,45),mid=play(.4,0,630),high=play(.4,0,11000)
    assert.ok(low.gain<mid.gain-3&&high.gain<mid.gain-6)
    play(2.4,190)
    assert.equal(drive.neutral,true)
    assert.equal(play(.5,160,45).gain,0)
    assert.equal(play(.5,308,11000).gain,0)
    const clean=audio(rate,'volume')
    clean.play(3.2,0)
    for(const f of [45,630,11000])assert.ok(Math.abs(clean.play(.3,0,f).gain+12)<.01)
  }
})
test('Stall, pause or silence never leave the music stuck at the parking gain',()=>{
  const {drive,play}=audio(48000,'night',24)
  play(4.5,0)
  assert.equal(drive.db,-24)
  play(.45)
  assert.equal(drive.db,-24)
  play(11)
  assert.equal(drive.neutral,true)
  play(4,0)
  drive.reset(true)
  assert.ok(drive.db< -23.8)
  drive.reset(false)
  assert.equal(drive.neutral,true)
  play(2.2,55)
  play(8,null)
  assert.equal(drive.neutral,true)
})
test('Muffled retains bass at idle, rolls off higher frequencies, merges with Night before cruising and leaves no filter on dropout',()=>{
  assert.equal(glassAmount(0),1)
  assert.equal(glassAmount(3),1)
  assert.ok(glassAmount(25)>0&&glassAmount(25)<.5)
  assert.equal(glassAmount(40),0)
  for(const rate of [44100,48000,96000]){
    const glass=audio(rate,'muffled'),night=audio(rate,'night')
    glass.play(3.2,0);night.play(3.2,0)
    const low=glass.play(.4,0,45),mid=glass.play(.4,0,1200),high=glass.play(.4,0,8000)
    assert.ok(Math.abs(low.gain+12)<.1)
    assert.ok(mid.gain<low.gain-6)
    assert.ok(high.gain<low.gain-28)
    assert.ok(low.gain>night.play(.4,0,45).gain+4)
    assert.ok(high.gain<night.play(.4,0,8000).gain-15)
    glass.play(3,42);night.play(3,42)
    assert.ok(Math.abs(glass.play(.4,42,850).gain-night.play(.4,42,850).gain)<.1)
    glass.play(3,0)
    glass.play(8,null)
    assert.ok(glass.drive.neutral)
    glass.play(3,0)
    glass.play(3,200)
    assert.ok(glass.drive.neutral)
  }
})
test('Rapid changes in speed, depth and tone stay finite and bounded even on full-scale, asymmetric input',()=>{
  const effect=new DriveEffect(48000)
  const l=new Float32Array(128),r=new Float32Array(128),a=new Float32Array(128),b=new Float32Array(128)
  let seed=1
  for(let i=0;i<7500;i++){
    if(i%200===0){
      effect.configure({...driveDefaults,enabled:true,depth:i%600===0?24:4,style:i%800===0?'volume':i%600===0?'muffled':'night'})
      effect.read(i%1400===0?260:i%400===0?0:96)
    }
    for(let k=0;k<128;k++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      l[k]=seed%7<3?1:-1;r[k]=i%100<50?-1:1
    }
    if(!effect.process(l,r,a,b))continue
    for(let j=0;j<128;j++)assert.ok(Math.abs(a[j])<=1&&Math.abs(b[j])<=1)
  }
})
test('Actual worklet keeps the speed effect independent of sound balance and still limits the combined boosts',async()=>{
  type Processor={process:(input:Float32Array[][],output:Float32Array[][])=>boolean;port:{onmessage:(e:{data:MixCommand})=>void}}
  let Type!:new()=>Processor,stats!:MixStats
  const events:MixStats[]=[]
  class Base { port={postMessage:(frame:MixStats)=>{stats=frame;events.push(stats)}} }
  Object.assign(globalThis,{sampleRate:48000,AudioWorkletProcessor:Base,
    registerProcessor:(_key:string,cls:new()=>Processor)=>{Type=cls}})
  await import('../src/game.worklet')
  const processor=new Type()
  const send=(data:MixCommand)=>processor.port.onmessage({data})
  const a=new Float32Array(128),b=new Float32Array(128)
  function blocks(seconds:number,level:number,speed:number,game?:number){
    const l=new Float32Array(128).fill(level),r=new Float32Array(128).fill(-level/2)
    for(let k=0;k<48000*seconds;k+=128){
      if(k%2048===0){
        send({kind:'speed',kmh:speed})
        if(game!==undefined)send({kind:'reading',level:game})
      }
      processor.process([[l,r]],[[a,b]])
    }
    assert.ok(a.every(x=>Math.abs(x)<=1))
    assert.ok(Math.abs(a[0]+2*b[0])<.00001)
  }
  send({kind:'drive',settings:{...driveDefaults,style:'volume',enabled:true}})
  blocks(4,.3,0)
  assert.equal(stats.adjust,0)
  assert.equal(stats.driveDb,-12)
  assert.ok(Math.abs(stats.output/stats.music-amplitude(-12))<.0001)
  send({kind:'settings',settings:{...gameDefaults,enabled:true}})
  blocks(7,.2,0,.92)
  const expected=toDb(.92/.2)+musicTarget(gameBaseVolume)-.8
  assert.ok(Math.abs(stats.adjust-expected)<.0001)
  assert.equal(stats.driveDb,-12)
  assert.ok(Math.abs(stats.output/stats.music-amplitude(expected-12))<.0001)
  blocks(3,.2,260,.92)
  assert.ok(Math.abs(stats.adjust-expected)<.0001)
  assert.equal(stats.driveDb,0)
  blocks(.05,.99,260,.92)
  assert.ok(a[0]>.95)
  assert.ok(events.every(e=>Number.isFinite(e.driveDb)&&e.output<=1))
})
