// Render the three styles from exactly the same part of our bundled
// Solar Drift demo. No speakers or capture devices are used.
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const require=createRequire(import.meta.url)
const {DriveEffect,driveDefaults,trialSpeed}=require('../src/drive.ts')
const out=resolve('.test-data','speed-demo')
mkdirSync(out,{recursive:true})
const rate=48000,seconds=18,N=128
const common={windowsHide:true,maxBuffer:16000000}
const pcm=execFileSync('ffmpeg',['-v','error','-ss','2','-i','public/horizon.mp3','-t',String(seconds),'-f','f32le','-ar',String(rate),'-ac','2','pipe:1'],common)
const data=new Float32Array(pcm.buffer,pcm.byteOffset,Math.floor(pcm.byteLength/4))
assert.equal(data.length,seconds*rate*2)
const fullSpeed=170,curve=[]
for(const style of ['muffled','night','volume']){
  const fx=new DriveEffect(rate)
  fx.configure({...driveDefaults,enabled:true,style,fullSpeed})
  const result=new Float32Array(data.length)
  const [l,r,a,b]=Array.from({length:4},()=>new Float32Array(N))
  // Start with the vehicle already at rest. Let the filter and fader
  // settle before the comparison, so the first syllable has no startup dip.
  for(let n=0;n<rate*4;n+=N){
    if(n%2048===0)fx.read(0)
    fx.process(l,r,a,b)
  }
  assert.equal(fx.db,-12)
  let countdown=0,peak=0
  for(let n=0;n<data.length/2;n+=N){
    if(n>=countdown){
      const speed=trialSpeed(n/rate-2,fullSpeed)
      fx.read(speed)
      if(style==='muffled')curve.push([+(n/rate).toFixed(4),+speed.toFixed(2),+fx.db.toFixed(2)])
      countdown+=rate/20
    }
    for(let i=0;i<N;i++){l[i]=data[2*(n+i)];r[i]=data[2*(n+i)+1]}
    if(!fx.process(l,r,a,b)){a.set(l);b.set(r)}
    for(let i=0;i<N;i++){
      const fade=Math.min(1,(n+i)/(.22*rate),(rate*seconds-n-i)/(.42*rate))
      result[2*(n+i)]=a[i]*fade
      result[2*(n+i)+1]=b[i]*fade
      peak=Math.max(peak,Math.abs(a[i]),Math.abs(b[i]))
    }
  }
  assert.ok(peak>.1&&peak<=1)
  const file=join(out,style+'.mp3')
  execFileSync('ffmpeg',['-v','error','-y','-f','f32le','-ar',String(rate),'-ac','2','-i','pipe:0','-af','volume=0.3','-codec:a','libmp3lame','-b:a','192k',file],{...common,input:Buffer.from(result.buffer)})
  console.log(style,peak.toFixed(3),file)
}
writeFileSync(join(out,'curve.json'),JSON.stringify(curve))
