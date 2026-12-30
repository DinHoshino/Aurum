import test from 'node:test'
import assert from 'node:assert/strict'
import {readForza} from '../electron/forza'
import {SpeedLog,initialThresholds,identifyCar,summaryCsv,carClasses,type CarInfo} from '../src/speedLog'
import {activeDrive,driveDefaults,normalizeDrive} from '../src/drive'

const s2={group:'S2',pi:835} as const
const a={group:'A',pi:700} as const
const close=(actual:number,expected:number,precision=1e-6)=>
  assert.ok(Math.abs(actual-expected)<precision,actual+' vs '+expected)

test('FH6 class bytes and index are independent of car ID and drivetrain, malformed data falls back to one global threshold',()=>{
  const b=Buffer.alloc(324)
  b.writeInt32LE(1)
  b.writeInt32LE(999,212);b.writeInt32LE(5,216);b.writeInt32LE(835,220);b.writeInt32LE(2,224)
  b.writeFloatLE(40,256)
  assert.deepEqual(readForza(b),{time:0,car:s2,kmh:144})
  b.writeInt32LE(3,216)
  assert.deepEqual(readForza(b),{time:0,kmh:144})
  for(const [id,p] of [100,401,501,601,701,801,901,999].entries()){
    assert.equal(identifyCar(id,p)?.group,carClasses[id])
    if(id)assert.equal(identifyCar(id,p-1),undefined)
  }
  assert.equal(identifyCar(6,999)?.group,'X')
  assert.equal(identifyCar(5,900)?.group,'S2')
  for(const n of [0,99,1000,835.7,NaN])assert.equal(identifyCar(5,n),undefined)
  assert.equal(identifyCar(15,999),undefined)
})
test('Class thresholds never replace the global fallback, neighboring profiles or a customized 1.4 setting',()=>{
  const user=normalizeDrive({port:20055,enabled:true,style:'muffled',fullSpeed:160,byClass:{D:20,S2:185,X:999,A:NaN,E:5}})
  assert.equal(user.useClass,true)
  assert.equal(user.style,'muffled')
  assert.deepEqual(user.byClass,{D:60,S2:190,X:320})
  assert.equal(activeDrive(user,'S2').fullSpeed,190)
  assert.equal(activeDrive(user,'A').fullSpeed,initialThresholds.A)
  assert.equal(activeDrive(driveDefaults,'S2').fullSpeed,170)
  assert.equal(activeDrive(user).fullSpeed,160)
  const old=normalizeDrive({port:20055,enabled:true,fullSpeed:210,style:'volume'})
  assert.equal(old.useClass,false)
  assert.equal(activeDrive(old,'S2').fullSpeed,210)
  assert.equal(activeDrive({...user,useClass:false},'X').fullSpeed,160)
  assert.equal(activeDrive(user,'X').fullSpeed,320)
})
function logger(){
  const stats=new SpeedLog()
  let now=0
  function point(time:number,kmh:number|null,car:CarInfo=s2,advance=25){
    now+=advance
    stats.add({time,kmh,car},now)
  }
  return {point,stats}
}
test('An uneven clock gives every millisecond equal weight, excludes pauses and does not count a stopped car as movement',()=>{
  const {point,stats}=logger()
  for(let i=0;i<=100;i++)point(10*i,100)
  stats.cut()
  for(let i=0;i<=4;i++)point(2000+250*i,220)
  stats.cut()
  for(let i=0;i<=8;i++)point(4000+250*i,0)
  const s=stats.summaries()[0]
  assert.equal(s.elapsed,4)
  assert.equal(s.moving,2)
  assert.equal(s.movingMean,160)
  assert.equal(s.mean,80)
  assert.equal(s.peak,220)
  close(s.above210,.5);close(s.above160,.5)
  close(s.distance,320/3600)
  close(s.bands.reduce((a,b)=>a+b),2)
  assert.equal(s.suggestion,null)
})
test('Ramps integrate crossings of 5, 160 and 210 km/h without assigning a whole slow frame to either side',()=>{
  const {point,stats}=logger()
  point(0,0);point(500,250)
  const s=stats.summaries()[0]
  close(s.elapsed,.5)
  close(s.mean,125)
  close(s.moving,.49)
  close(s.movingMean,127.5)
  close(s.median,127.5)
  close(s.p65,164.25)
  close(s.above160,90/245)
  close(s.above210,40/245)
  close(s.thresholds[11],80/245)
  close(s.bands.reduce((a,b)=>a+b),s.moving)
})
test('A, S2, PI changes, duplicates, unsigned wrap, loss, backwards packets and menu stay isolated',()=>{
  const {point,stats}=logger()
  point(0xfffffff0,180);point(24,180)
  point(22,0);point(24,0)
  point(74,180)
  point(75,60,a);point(175,60,a)
  point(180,240);point(200,240)
  point(320,null);point(370,0)
  point(400,0,s2,1200)
  point(2400,0)
  point(2450,160,{group:'S2',pi:900})
  point(2460,160,{group:'S2',pi:900})
  const [fast,slow]=stats.summaries()
  close(fast.elapsed,.12);close(fast.moving,.12)
  close(fast.movingMean,(180*90+240*20+160*10)/120)
  assert.deepEqual(fast.pi,[835,900])
  close(slow.elapsed,.1)
  assert.equal(slow.mean,60)
  stats.clear()
  point(2470,160)
  assert.deepEqual(stats.summaries(),[])
})
test('Class suggestion waits for two minutes of movement, CSV contains numeric class totals but no coordinate or packet data',()=>{
  const {point,stats}=logger()
  for(let i=0;i<1200;i++)point(i*100,170)
  assert.equal(stats.summaries()[0].suggestion,null)
  point(120000,170)
  const rows=stats.summaries()
  assert.equal(rows[0].suggestion,170)
  assert.equal(rows[0].above160,1)
  assert.equal(rows[0].above210,0)
  const csv=summaryCsv(rows)
  assert.ok(csv.startsWith('\uFEFFКласс;Индексы PI'))
  assert.match(csv,/S2;835;120,000;120,000;/)
  assert.doesNotMatch(csv,/Position|CarOrdinal|127\.0\.0\.1|Timestamp|Аккаунт/i)
  const [header,data]=csv.trim().split('\r\n')
  assert.equal(header.split(';').length,data.split(';').length)
})
