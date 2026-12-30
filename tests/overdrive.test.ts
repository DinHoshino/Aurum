import test from 'node:test'
import assert from 'node:assert/strict'
import {activeDrive,boosts,boostRanges,boostSpeed,driveCorrection,driveDefaults,driveOpen,normalizeDrive,trialSpeed,
  type DriveOptions} from '../src/drive'
import {carClasses,initialThresholds} from '../src/speedLog'
import {gameBaseVolume,gameDefaults,gameTransitionSeconds,maxCombinedDb,normalizeGameTrim,parseGameTrim,toDb,type MixCommand,type MixStats} from '../src/gameBalance'

const normal:DriveOptions={...driveDefaults,enabled:true,overdrive:true}

test('Fixed game base, signed trim input and sanitized persisted values',()=>{
  assert.equal(gameBaseVolume,.3)
  for(const [text,db] of [['+2',2],[' -2 ',-2],['−1,5',-1.5],['0',0],['+9',9],['-12.0',-12],['.5',.5]] as const)
    assert.equal(parseGameTrim(text),db)
  for(const text of ['','-','++5','12','-12,1','9.1','+1abc','1e1','Infinity','NaN','0.001','0x1','1+2','2 дБ'])
    assert.equal(parseGameTrim(text),undefined)
  for(const value of [null,undefined,NaN,-Infinity,Infinity,65,-13,false,{},[],'.3'])assert.equal(normalizeGameTrim(value),0)
  assert.equal(normalizeGameTrim(-1.26),-1.3)
})

test('Overdrive is disabled on upgrade and preserves old port, slopes, per-class and global thresholds',()=>{
  const legacy={enabled:true,port:23050,style:'muffled',fullSpeed:210,useClass:true,byClass:{D:80,S1:180,S2:200},depth:21}
  const parsed=normalizeDrive(legacy)
  assert.deepEqual(parsed,{...driveDefaults,...legacy})
  assert.equal(activeDrive(parsed,'S2').fullSpeed,200)
  assert.equal(activeDrive({...parsed,useClass:false},'S1').fullSpeed,210)
  assert.equal(driveCorrection(500,parsed),0)
  for(const n of [undefined,null,-10,0,1,10,26,68,NaN,Infinity,'true','9','50',{},[]]){
    const v=normalizeDrive({...legacy,overdrive:n,boost:n,boostRange:n})
    assert.equal(v.overdrive,false)
    assert.equal(v.boost,6)
    assert.equal(v.boostRange,50)
  }
  for(const boost of boosts)for(const boostRange of boostRanges){
    const settings={...normal,boost,boostRange}
    assert.deepEqual(normalizeDrive(JSON.parse(JSON.stringify(settings))),settings)
  }
})

test('All class-relative boost curves meet unity without a step and preserve the original response below it',()=>{
  for(const fullSpeed of [60,...carClasses.map(c=>initialThresholds[c]),320])for(const boost of boosts)for(const boostRange of boostRanges){
    const params={...normal,fullSpeed,boost,boostRange}
    const high=fullSpeed+fullSpeed*boostRange/100
    assert.equal(boostSpeed(fullSpeed,boostRange),high)
    for(let v=0;v<fullSpeed;v+=.5){
      assert.equal(driveCorrection(v,params),-params.depth*(1-driveOpen(v,fullSpeed)))
    }
    assert.equal(driveCorrection(fullSpeed,params),0)
    assert.equal(driveCorrection(Math.fround(fullSpeed/3.6)*3.6,params),0)
    assert.equal(driveCorrection(Math.fround(high/3.6)*3.6,params),boost)
    assert.ok(driveCorrection(fullSpeed+.001,params)<.000001)
    assert.ok(driveCorrection(fullSpeed-.001,params)>-.000001)
    assert.equal(driveCorrection((fullSpeed+high)/2,params),boost/2)
    assert.equal(driveCorrection(high,params),boost)
    assert.equal(driveCorrection(900,params),boost)
    assert.equal(trialSpeed(8,fullSpeed,boostRange),high)
    let last=0
    for(let v=fullSpeed;v<high;v+=.25){
      const db=driveCorrection(v,params)
      assert.ok(db>=last&&db<=boost)
      last=db
    }
  }
  assert.deepEqual([160,180,200,220,240,350].map(v=>driveCorrection(v,activeDrive(normal,'S1'))),[0,.9375,3,5.0625,6,6])
  assert.equal(driveCorrection(255,activeDrive(normal,'S2')),6)
  assert.ok(Math.abs(driveCorrection(240,activeDrive({...normal,byClass:{S1:200}},'S1'))-2.112)<1e-10)
})

// Run the production worklet at its actual quantum size without rendering
// audio on the computer. Also exercise non-default quanta and sample rates.
type Worklet={process:(input:Float32Array[][],output:Float32Array[][])=>boolean;port:{onmessage:(e:{data:MixCommand})=>void}}
let Processor!:new()=>Worklet
class Base {
  latest?:MixStats
  port={postMessage:(frame:MixStats)=>{this.latest=frame}}
}
async function setup(rate=48000,size=128){
  Object.assign(globalThis,{sampleRate:rate,AudioWorkletProcessor:Base,
    registerProcessor:(_key:string,cls:new()=>Worklet)=>{Processor=cls}})
  await import('../src/game.worklet')
  const worklet=new Processor()
  const send=(data:MixCommand)=>worklet.port.onmessage({data})
  const [l,r,a,b]=Array.from({length:4},()=>new Float32Array(size))
  const input=[[l,r]],output=[[a,b]]
  const get=()=>(worklet as unknown as Base).latest!
  const drive=(patch:Partial<DriveOptions>={})=>send({kind:'drive',settings:{...normal,...patch}})
  const process=()=>worklet.process(input,output)
  const play=(seconds:number,kmh:number|null|undefined,level=.125,game?:number)=>{
    l.fill(level);r.fill(-level*.5)
    let peak=0,delta=0,prev=NaN
    for(let k=0;k<rate*seconds;k+=size){
      if(k%(size*8)===0){
        if(kmh!==undefined)send({kind:'speed',kmh})
        if(game!==undefined)send({kind:'reading',level:game})
      }
      process()
      for(let i=0;i<size;i++){
        assert.ok(Math.abs(a[i]+2*b[i])<.00001)
        peak=Math.max(peak,Math.abs(a[i]),Math.abs(b[i]))
        if(Number.isFinite(prev))delta=Math.max(delta,Math.abs(prev-a[i]))
        prev=a[i]
      }
    }
    assert.ok(peak<=1.000001)
    return {peak,delta,db:level===0?0:toDb(a.at(-1)!/level),...get()}
  }
  drive()
  return {a,b,l,r,send,play,process,drive,get}
}

test('Real worklet adds gain independently of auto-balance, slews on braking, exits cleanly, never raises mute',async()=>{
  for(const [rate,n] of [[44100,64],[48000,128],[96000,256]]){
    const {play,drive,send,a,l}=await setup(rate,n)
    const half=play(3,200)
    assert.equal(half.driveDb,3)
    assert.ok(Math.abs(half.db-3)<.001&&half.delta<.0001)
    const top=play(3,240)
    assert.equal(top.adjust,0)
    assert.equal(top.driveDb,6)
    assert.ok(Math.abs(top.db-6)<.001&&top.delta<.0001)
    assert.equal(top.limited,false)
    assert.equal(play(.5,600,0).peak,0)
    const slow=play(1.7,160)
    assert.equal(slow.driveDb,0)
    assert.ok(slow.delta<.0001)
    assert.deepEqual(a,l)
    drive({boost:9,boostRange:25})
    assert.equal(play(3,200).driveDb,9)
    drive({overdrive:false})
    const bypass=play(1.8,380)
    assert.equal(bypass.driveDb,0)
    assert.ok(bypass.delta<.0001)
    assert.deepEqual(a,l)
    drive()
    play(3,300)
    assert.equal(play(1.7,null).driveDb,0)
    play(3,300)
    assert.equal(play(2.6,undefined).driveDb,0)
    play(3,300)
    send({kind:'reset',discontinuity:true,keepCut:true})
    assert.ok(play(n/rate,300).db<.1,'The next song must not inherit the previous boost')
    assert.equal(play(4,0).driveDb,-12)
    send({kind:'reset',discontinuity:true,keepCut:true})
    assert.ok(play(.2,0).db< -11.9)
  }
})

test('Speed and auto-balance share a +9 dB cap, react to opposite corrections and guard either stereo channel',async()=>{
  const {drive,send,play,a,b,l,r,process}=await setup()
  drive({boost:9})
  send({kind:'settings',settings:{...gameDefaults,enabled:true,lift:9,speed:'fast'}})
  const cap=play(7,300,.11,.95)
  assert.equal(cap.adjust,9)
  assert.equal(cap.driveDb,9)
  assert.equal(cap.limited,true)
  assert.ok(Math.abs(cap.db-maxCombinedDb)<.001)
  assert.ok(Math.abs(toDb(cap.output/cap.music)-maxCombinedDb)<.001)
  for(const value of [-1,-.999,-.86,.51,.995,1,1.3]){
    l.fill(.08);r.fill(-.05);r[94]=value
    process()
    assert.ok(b.every(x=>Math.abs(x)<=1))
    assert.ok(Math.abs(a[94]/l[94]-b[94]/value)<.00001)
  }
  const lower=play(8,300,.4,.01)
  assert.equal(lower.adjust,-15)
  assert.equal(lower.driveDb,9)
  assert.ok(Math.abs(lower.db+6)<.001)
  assert.equal(lower.limited,false)
})

test('Overdrive by itself limits peaks and preserves channel balance on rapid speed and profile changes',async()=>{
  const {drive,send,play,a,b,l,r,process}=await setup(48000)
  drive({boost:9})
  const peak=play(3,300,.82)
  assert.ok(peak.peak<.989&&peak.peak>.985)
  assert.equal(peak.limited,true)
  let seed=127
  for(let block=0;block<5000;block++){
    if(block%100===0){
      drive({boost:block%400===0?3:9,style:'volume',fullSpeed:block%300===0?320:100})
      send({kind:'speed',kmh:block%600===0?0:450})
    }
    for(let i=0;i<l.length;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      r[i]=seed/2147483648-1
      l[i]=r[i]*-.25
    }
    process()
    for(let i=0;i<a.length;i++){
      assert.ok(Math.abs(a[i]+.25*b[i])<.000001)
      assert.ok(Math.abs(a[i])<=1&&Math.abs(b[i])<=1)
    }
  }
})

test('Leaving with opposed boosts and cuts never overshoots either endpoint, even for one sample',async()=>{
  for(const [rate,quantum] of [[44100,64],[48000,128],[96000,256]]){
    for(const [db,boost,speed,auto] of [[-12,9,300,0],[-6,6,300,0],[-2,3,300,0],[6,9,0,0],[-9,9,300,.92],[-9,9,160,.92],[9,9,300,.01]] as const){
      const {drive,send,play,l,a,process}=await setup(rate,quantum)
      drive({boost,style:'volume'})
      if(auto)send({kind:'settings',settings:{...gameDefaults,enabled:true,lift:9,speed:'fast'}})
      send({kind:'trim',db})
      play(6,speed,.125,auto||undefined)
      const start=gameBaseVolume*a.at(-1)!/l.at(-1)!
      const end=gameBaseVolume
      if(auto)send({kind:'reset'})
      send({kind:'trim',db:0,leaving:true})
      send({kind:'settings',settings:gameDefaults})
      drive({enabled:false})
      const frames=Math.ceil(rate*gameTransitionSeconds)
      for(let k=0;k<frames;k+=quantum){
        process()
        for(let i=0;i<quantum;i++){
          const x=Math.min(1,(k+i)/frames)
          const output=gameBaseVolume*((1-x)*a[i]/l[i]+x)
          assert.ok(Math.abs(output-((1-x)*start+x*end))<.00001)
        }
      }
      play(.08,null)
      assert.deepEqual(a,l)
      // Enter again without telemetry. Do not retain the old drive gain.
      drive({enabled:true})
      send({kind:'trim',db:-12})
      const again=play(.05,null)
      assert.ok(Math.abs(again.db+12)<.001)
      assert.ok(again.peak<.032)
    }
  }
})

test('Manual dB trim follows automatic corrections without feedback and keeps the combined ceiling',async()=>{
  const {drive,send,play}=await setup()
  drive({overdrive:false,style:'volume'})
  const trim=(db:number)=>send({kind:'trim',db})
  const plain=play(2,null)
  assert.equal(plain.db,0)
  trim(2)
  const plus=play(1,null)
  assert.ok(Math.abs(plus.db-2)<.0001)
  assert.equal(plus.driveDb,0)
  assert.equal(plus.adjust,0)
  assert.ok(plus.delta<.0001)
  trim(-2)
  const minus=play(1,180)
  assert.ok(Math.abs(minus.db+2)<.0001)
  assert.ok(minus.delta<.0001)
  assert.ok(Math.abs(play(4,0).db+14)<.001)
  drive({overdrive:true,boost:9,style:'volume'})
  assert.ok(Math.abs(play(5,300).db-7)<.001)
  trim(9)
  const capped=play(1,300)
  assert.equal(capped.limited,true)
  assert.ok(Math.abs(capped.db-9)<.001)
  send({kind:'settings',settings:{...gameDefaults,enabled:true,lift:9,speed:'fast'}})
  trim(-2)
  const both=play(7,300,.08,.92)
  assert.equal(both.adjust,9)
  assert.equal(both.driveDb,9)
  assert.ok(Math.abs(both.db-7)<.001)
  trim(0)
  const before=play(5,160,.12,.43)
  trim(2)
  const after=play(5,160,.12,.43)
  assert.equal(after.adjust,before.adjust)
  assert.ok(Math.abs(after.db-before.db-2)<.001)
  assert.equal(play(.5,180,0).peak,0)
})
