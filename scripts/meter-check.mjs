// Compare the two real back ends against one private sub-audible render
// session. Never send commands to a game, the endpoint, or another app.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {resolve,dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createInterface} from 'node:readline'
import {strict as assert} from 'node:assert'
import {compileNative} from './native.mjs'

const testDir=resolve('.test-data')
mkdirSync(testDir,{recursive:true})
const folder=mkdtempSync(join(testDir,'meter-check-'))
const target=process.env.AURUM_TEST_EXE
const helper=target?join(dirname(target),'resources','native','Aurum.Meter.exe'):resolve('dist-native/Aurum.Meter.exe')
const exe='Aurum Drive Calibration.exe'
const app=join(folder,exe)
const children=[]
function start(path,args=[]){
  const child=spawn(path,args,{windowsHide:true})
  children.push(child)
  child.stderr.on('data',d=>console.log(d.toString().slice(0,200)))
  return child
}
async function stop(c){
  if(c.exitCode===null){
    const exit=once(c,'exit')
    c.stdin.end()
    await exit
  }
  assert.equal(c.exitCode,0)
}
async function measure(mode,fixture){
  const child=start(helper,[mode,exe.toLowerCase()])
  const stream=createInterface({input:child.stdout,crlfDelay:Infinity})
  const frames=[]
  stream.on('line',line=>frames.push(line.split('\t')))
  const next=async (action,expected)=>{
    fixture.stdin.write(action+'\n')
    await delay(450)
    frames.length=0
    for(let i=0;i<55&&frames.filter(f=>f[0]===expected).length<6;i++)await delay(90)
    const selection=frames.filter(f=>f[0]===expected)
    assert.ok(selection.length>=6,mode+' '+action+' missed status '+expected)
    return selection
  }
  const median=frames=>frames.map(f=>Number(f[1])).sort((x,y)=>x-y)[Math.floor(frames.length/2)]
  const probe=await next('probe','active')
  const measured=median(probe)
  const processMeter=probe.filter(f=>f.length===3).length>=4
  if(mode==='--watch')assert.equal(processMeter,false)
  if(processMeter){
    const weighted=median(probe.map(f=>['rms',f[2]]))
    assert.ok(weighted>0&&weighted<measured*.2,'K-weighting attenuates 10 Hz')
  }
  const quarter=median(await next('quarter','active'))
  assert.ok(measured>1.3e-6&&measured<1.93e-6)
  assert.ok(Math.abs(measured/quarter-4)<.24)
  await next('mute','muted')
  assert.equal(median(await next('silent','active')),0)
  const soft=median(await next('soft','active'))
  assert.ok(Math.abs(measured/soft-7.6)<.5)
  await stop(child)
  console.log(mode,processMeter?'Windows process':'session meter','gain ratio',Number(measured/quarter).toFixed(2),'mute, silence, signal and shutdown passed')
}
try{
  compileNative('tests/AudioFixture.cs',app)
  const fixture=start(app)
  const entered=await Promise.race([once(fixture.stdout,'data'),once(fixture,'exit')])
  assert.equal(entered[0]?.toString().trim(),'probe')
  await measure('--watch',fixture)
  await measure('--game',fixture)
  await stop(fixture)
}finally{
  await Promise.all(children.map(stop))
  if(folder.startsWith(join(testDir,'meter-check-')))rmSync(folder,{recursive:true,force:true,maxRetries:10,retryDelay:300})
}
