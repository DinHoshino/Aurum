import { _electron } from 'playwright-core'
import { mkdtempSync,mkdirSync,rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import assert from 'node:assert/strict'
mkdirSync('.test-data',{recursive:true})
const profile=mkdtempSync(resolve('.test-data/eq-'))
const target=process.env.AURUM_TEST_EXE
const app=await _electron.launch({executablePath:target||resolve('node_modules/electron/dist/electron.exe'),
  args:[...(target?[]:['.']),'--mute-audio','--user-data-dir='+profile,'--disable-renderer-backgrounding']})
const issues=[]
try{
  const p=await app.firstWindow()
  p.setDefaultTimeout(7500)
  p.on('pageerror',m=>issues.push(String(m)))
  const snap=async(name)=>{
    if(!process.argv.includes('--screenshots'))return
    await p.mouse.move(70,80)
    await p.waitForTimeout(420)
    await p.screenshot({path:'.test-data/'+name+'.png'})
  }
  await p.locator('.preview').click()
  await p.locator('.songStart').first().click()
  await p.locator('footer').getByTitle('Пауза').waitFor()
  await p.locator('footer').getByTitle('Эквалайзер').click()
  const modal=p.locator('.modal')
  const sliders=modal.locator('.bands input')
  assert.equal(await sliders.count(),8)
  const setting=modal.locator('select')
  assert.equal(await setting.locator('option').count(),11)
  await modal.getByText('Мясо',{exact:true}).last().click()
  assert.equal(await sliders.first().inputValue(),'11')
  await modal.getByText('Яркое',{exact:true}).click()
  await snap('eq')
  await setting.selectOption('car')
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(946,646))
  await snap('eq-small')
  const dims=await modal.evaluate(e=>[e.scrollHeight,e.clientHeight])
  assert.equal(dims[0],dims[1])
  await modal.getByRole('button',{name:'Аудиофилл'}).click()
  await sliders.first().press('ArrowUp')
  assert.equal(await sliders.first().inputValue(),'4')
  await modal.getByText('Сбросить',{exact:true}).click()
  assert.equal(await sliders.first().inputValue(),'0')
  await p.keyboard.press('Escape')
  const js=(await build({entryPoints:['src/equalizer.ts'],bundle:true,format:'iife',globalName:'eqLab',write:false})).outputFiles[0].text
  // Offline fixtures never reach the speakers. Verify the actual Web Audio filters.
  const metrics=await p.evaluate('(async()=>{'+js+`
    async function run(preset,frequency,amplitude){
      const ctx=new OfflineAudioContext(2,24000,48000)
      const wave=ctx.createBuffer(2,24000,48000),amp=wave.getChannelData(0)
      for(let i=0;i<amp.length;i++)amp[i]=amplitude*Math.sin(2*Math.PI*frequency*i/48000)
      const src=ctx.createBufferSource()
      src.buffer=wave
      const gains=eqLab.presets.find(p=>p.id===preset)?.gains||Array(8).fill(12)
      eqLab.equalizerGraph(ctx,src,ctx.destination,gains,preset)
      src.start()
      const out=await ctx.startRendering()
      const left=out.getChannelData(0),right=out.getChannelData(1)
      const mag=f=>{
        let x=0,y=0
        for(let i=4800;i<left.length;i++){
          x+=left[i]*Math.cos(2*Math.PI*f*i/48000)
          y+=left[i]*Math.sin(2*Math.PI*f*i/48000)
        }
        return Math.hypot(x,y)/9600
      }
      const peak=a=>a.reduce((v,s)=>Math.max(v,Math.abs(s)),0)
      return {peak:peak(left),other:peak(right),gain:mag(frequency)/amplitude,harmonics:mag(frequency*3)}
    }
    const checks={}
    for(const preset of ['flat','meat','car','hifi','custom']){
      checks[preset]=[await run(preset,60,.13),await run(preset,1000,.13),await run(preset,80,1)]
    }
    return checks
  })()`)
  for(const [name,[bass,mid,loud]] of Object.entries(metrics)){
    console.log(name,{ratio:(bass.gain/mid.gain).toFixed(2),harmonic:bass.harmonics.toFixed(5),right:bass.other.toFixed(4),peak:loud.peak.toFixed(4)})
    assert.ok(loud.peak<=1&&loud.peak>0)
  }
  assert.ok(Math.abs(metrics.flat[0].gain-1)<.00001)
  assert.ok(metrics.meat[0].gain>1.0&&metrics.meat[0].gain/metrics.meat[1].gain>2.7)
  assert.ok(metrics.meat[0].harmonics>metrics.hifi[0].harmonics+.0001)
  assert.ok(metrics.car[0].other>.001&&metrics.meat[0].other<.00001)
  assert.deepEqual(issues,[])
  console.log('PASS 8 bands, all presets, controls, 2 sizes and offline Web Audio measurements')
}finally{
  await app.close()
  if(profile.startsWith(resolve('.test-data/eq-')))rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300})
}
