// Exercise both renderers and the actual analyser, using only the three bundled demos.
import { _electron } from 'playwright-core'
import electron from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync,mkdirSync,rmSync } from 'node:fs'
import { join,resolve } from 'node:path'
import sharp from 'sharp'

const base=resolve('.test-data')
mkdirSync(base,{recursive:true})
const folder=mkdtempSync(join(base,'visual-'))
const target=process.env.AURUM_TEST_EXE
const snapshots=process.argv.includes('--screenshots')
async function run(software){
  const app=await _electron.launch({executablePath:target||electron,
    args:['--mute-audio','--user-data-dir='+join(folder,software?'canvas':'gpu'),
      '--disable-renderer-backgrounding',...(target?[]:['.']),...(software?['--disable-webgl']:[])]})
  const errors=[]
  try{
    const p=await app.firstWindow()
    p.setDefaultTimeout(7500)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',msg=>{if(msg.type()==='error'||msg.text().includes('Spectrum renderer:'))errors.push(msg.text())})
    const btn=(name,s=p)=>s.getByRole('button',{name,exact:true})
    const canvas=p.locator('.scene canvas'),footer=p.locator('footer')
    const wait=ms=>p.waitForTimeout(ms)
    const snap=async label=>{if(snapshots)await p.screenshot({path:join(base,(software?'2d-':'3d-')+label+'.png')})}
    await p.locator('.preview').waitFor()
    if(software)await p.evaluate(()=>{
      const get=HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext=function(kind,...args){
        return kind.startsWith('webgl')?null:get.call(this,kind,...args)
      }
    })
    await p.locator('.preview').click()
    await p.evaluate(()=>{
      // Test-only counters for the displayed frame rate, mesh size and audio response.
      const stats=window.aurumTestFrames={times:[],zones:[],counts:[],covers:[]}
      const proto=WebGL2RenderingContext.prototype
      const draw=proto.drawArraysInstanced,update=proto.uniform4f
      proto.drawArraysInstanced=function(...args){
        if(this.canvas.closest('.scene')){
          stats.counts.push(args[3])
          if(stats.counts.length%3===1)stats.times.push(performance.now())
        }
        if(this.canvas.closest('.lyricSleeve'))stats.covers.push(args[3])
        return draw.apply(this,args)
      }
      proto.uniform4f=function(...args){
        if(this.canvas.closest('.scene'))stats.zones.push(args.slice(1))
        return update.apply(this,args)
      }
    })
    await p.locator('.songStart').filter({hasText:'Solar Drift'}).click()
    await footer.getByTitle('Пауза').waitFor()
    await p.mouse.move(640,8)
    await p.keyboard.press('f')
    await canvas.waitFor()
    await wait(1250)
    await snap('solar')
    assert.equal(await canvas.getAttribute('data-renderer'),software?'canvas':'webgl2')
    const first=await canvas.screenshot()
    await wait(750)
    const pixels=async b=>sharp(b).resize(300,140,{fit:'fill'}).removeAlpha().raw().toBuffer()
    const delta=async (a,b)=>{
      const x=await pixels(a),y=await pixels(b)
      return x.reduce((n,v,i)=>n+Math.abs(v-y[i]),0)/x.length
    }
    const change=await delta(first,await canvas.screenshot())
    assert.ok(change>1.5,'Visual animation should be readily visible')
    if(!software){
      const measure=await p.evaluate(()=>{
        const {counts,times,zones}=window.aurumTestFrames
        const fps=(times.length-4)*1000/(times.at(-1)-times[3])
        return {fps:Math.round(fps),instances:counts.slice(0,3),
          range:[0,1,2,3].map(i=>Math.round((Math.max(...zones.map(z=>z[i]))-Math.min(...zones.map(z=>z[i])))*100))}
      })
      console.log('GPU playback:',JSON.stringify(measure),'frame delta',change.toFixed(2))
      assert.ok(measure.range.every(z=>z>4),'Expected movement on all four audio channels')
      assert.ok(measure.instances.reduce((a,b)=>a+b)>6000)
    }
    await footer.getByTitle('Пауза').click()
    await wait(1050)
    const still=await canvas.screenshot()
    await wait(340)
    assert.ok(await delta(still,await canvas.screenshot())<.1,'The scene should settle on pause')
    assert.equal(await p.locator('.scene .visual').getAttribute('data-style'),'orbit')
    assert.equal(await p.locator('.theater .visualModes').count(),0)
    await snap('orbit-still')
    await footer.getByTitle('Эквалайзер').click()
    await btn('Воксели').click()
    await p.keyboard.press('Escape')
    await p.locator('.scene .voxel canvas').waitFor()
    await wait(400)
    assert.ok(await delta(still,await canvas.screenshot())>1,'Voxel mode should look different')
    await footer.getByTitle('Эквалайзер').click()
    await btn('ASCII').click()
    await p.keyboard.press('Escape')
    await p.locator('.scene .ascii canvas').waitFor()
    const setDisplay=async(...names)=>{
      await footer.getByTitle('Эквалайзер').click()
      for(const name of names)await btn(name,p.getByRole('dialog')).click()
      await wait(180)
      await p.keyboard.press('Escape')
      await p.mouse.move(620,10)
      await wait(260)
    }
    await setDisplay('Крупные','Выкл.')
    await footer.getByTitle('Играть').click()
    await wait(550)
    const frozen=await canvas.screenshot()
    await wait(320)
    assert.ok(await delta(frozen,await canvas.screenshot())<.1,'Motion off should stop playback animation')
    await snap('large')
    await setDisplay('Микро','Яркое')
    await p.locator('.scene .ascii[data-density=micro]').waitFor()
    await wait(640)
    await snap('micro')
    await setDisplay('Мелкие','Обычное','Импульс')
    await wait(340)
    await snap('pulse')
    await setDisplay('Орбита')
    await p.keyboard.press('Escape')
    await p.getByRole('button',{name:'Медиатека',exact:true}).click()
    // Choosing the currently playing row toggles pause. Start a fresh library
    // queue on a different row, and verify that the playback clock advances.
    const now=footer.locator('.now b')
    if(await now.innerText()===await p.locator('.songStart b').first().innerText()){
      await p.locator('.songStart').nth(1).click()
      await p.waitForFunction(()=>document.querySelector('footer .now b')?.textContent===document.querySelectorAll('.songStart b')[1]?.textContent)
    }
    await p.locator('.songStart').first().click()
    await footer.getByTitle('Пауза').waitFor()
    await p.waitForFunction(()=>{
      const time=Number(document.querySelector('footer .timeline input')?.value)
      return time>.3&&time<4&&document.querySelector('footer .now b')?.textContent===document.querySelector('.songStart b')?.textContent
    })
    await p.keyboard.press('l')
    const cover=p.locator('.lyricSleeve')
    await cover.locator('.voxel canvas').waitFor()
    await setDisplay('Макс.')
    await wait(380)
    await snap('lyrics-window')
    const firstCover=await cover.screenshot()
    await wait(420)
    const relief=await delta(firstCover,await cover.screenshot())
    console.log('Lyrics cover change:',relief.toFixed(2))
    assert.ok(relief>1,'The cover reacts to the live analyser')
    await p.keyboard.press('F11')
    await p.locator('.fullLyrics .singing').waitFor()
    await wait(650)
    await snap('lyrics-max')
    if(!software){
      const mesh=await p.evaluate(()=>window.aurumTestFrames.covers)
      assert.ok(mesh.length>10&&mesh.every(count=>count===52*52),'Only the cover is drawn, with no side bars')
    }
    const last=await p.locator('.verseLines').innerText()
    await p.keyboard.press('Control+ArrowRight')
    await p.waitForFunction(old=>{
      const lines=document.querySelector('.fullLyrics .verseLines')
      return lines&&lines.innerText!==old&&lines.querySelector('.singing')
    },last)
    await wait(570)
    await snap('lyrics-next')
    assert.ok(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()))
    assert.ok(await delta(firstCover,await cover.screenshot())>6,'Next cover loaded while in fullscreen lyrics')
    await p.keyboard.press('Space')
    await p.mouse.move(5,5)
    await wait(1060)
    const resting=await cover.screenshot()
    await wait(340)
    assert.ok(await delta(resting,await cover.screenshot())<.1,'The lyrics cover should settle on pause')
    await p.keyboard.press('Escape')
    await p.locator('.songWords header').waitFor()
    await setDisplay('Выкл.')
    await footer.getByTitle('Играть').click()
    await wait(480)
    const fixed=await cover.screenshot()
    await wait(480)
    assert.ok(await delta(fixed,await cover.screenshot())<.1,'Motion off applies to lyrics')
    await setDisplay('Обычное')
    await p.keyboard.press('Escape')
    await p.getByRole('button',{name:'Главная',exact:true}).click()
    await p.locator('.hero .visual[data-style=orbit]').waitFor()
    console.log('Lyrics OK: audio-driven cover, no wings, fullscreen track switch, pause, sensitivity and preserved visualizer style')
    if(await now.innerText()!=='Redline')await p.locator('.songStart').filter({hasText:'Redline'}).click()
    await footer.getByTitle('Пауза').waitFor()
    await p.keyboard.press('f')
    await wait(730)
    await snap('rush')
    assert.ok(await delta(first,await canvas.screenshot())>4,'Different cover colors should affect the spectrum')
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(946,646))
    await wait(520)
    await snap('compact')
    assert.ok(await canvas.evaluate(c=>c.clientWidth<=946&&c.clientHeight>200))
    await p.keyboard.press('Escape')
    await p.locator('.songStart').filter({hasText:'Jade Tide'}).click()
    await p.keyboard.press('f')
    await wait(560)
    await snap('tide')
    if(!software){
      await canvas.evaluate(c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
      await p.locator('.scene canvas[data-renderer=canvas]').waitFor()
      await wait(600)
      const frame=await canvas.screenshot()
      await wait(440)
      assert.ok(await delta(frame,await canvas.screenshot())>1,'GPU reset fallback remains animated')
    }
    assert.deepEqual(errors,[])
    console.log(software?'Canvas':'WebGL2','OK, three covers, changing signal, pause, voxel, size, motion off and resize')
  }finally{await app.close()}
}
try{if(!process.argv.includes('--canvas-only'))await run(false);await run(true)}finally{
  if(folder.startsWith(join(base,'visual-')))rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:300})
}
