// Capture the final WebGL renderer using only the bundled, original Solar Drift.
import { _electron } from 'playwright-core'
import { mkdtempSync,mkdirSync,writeFileSync,rmSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const build=createRequire(import.meta.url)('../package.json').build
const base=resolve('.test-data')
mkdirSync(base,{recursive:true})
const dir=mkdtempSync(join(base,'preview-'))
const out=resolve(build.directories.output)
const focused=process.argv.includes('--lyrics')
const overdrive=process.argv.includes('--overdrive')
const bySpeed=overdrive||process.argv.includes('--speed')
const liveSpeed=bySpeed&&process.argv.includes('--live-forza')
const levels=process.argv.includes('--volume')
const gaming=process.argv.includes('--game')||bySpeed||levels
const movie=levels?'GameVolume':liveSpeed?'Forza':overdrive?'Overdrive':bySpeed?'Speed':gaming?'Game':focused?'Lyrics':'Preview'
const frames=[]
let origin=0
try{
  const app=await _electron.launch({executablePath:join(out,'win-unpacked','Aurum.exe'),
    args:['--mute-audio','--user-data-dir='+join(dir,'profile'),'--disable-renderer-backgrounding']})
  try{
    const p=await app.firstWindow()
    p.setDefaultTimeout(20000)
    if(process.env.AURUM_E2E_MONITOR==='left')assert.ok(await app.evaluate(({BrowserWindow,screen})=>{
      const w=BrowserWindow.getAllWindows()[0]
      return !w.isFocusable()&&screen.getDisplayMatching(w.getBounds()).id!==screen.getPrimaryDisplay().id
    }))
    await p.locator('#host').waitFor()
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1440,810))
    await p.mouse.move(640,5)
    await p.waitForTimeout(620)
    const snap=label=>p.screenshot({path:join(out,'Aurum-'+label+'.png')})
    if(!gaming)await snap('Login')
    await p.locator('.preview').click()
    const speaker=p.locator('footer').getByRole('slider',{name:'Громкость',exact:true})
    const gameButton=p.locator('footer').getByTitle('Игровой баланс')
    if(levels){
      // Isolate this preview from the game's real Data Out endpoint.
      const socket=createSocket('udp4')
      socket.bind(0,'127.0.0.1')
      await once(socket,'listening')
      const port=socket.address().port
      socket.close()
      await once(socket,'close')
      await gameButton.click()
      await p.getByRole('button',{name:'По скорости',exact:true}).click()
      await p.getByTitle('Настроить Data Out').click()
      await p.locator('#drivePort').fill(String(port))
      await p.getByRole('button',{name:'Готово',exact:true}).click()
      await p.keyboard.press('Escape')
      await speaker.fill('0.3')
      await speaker.blur()
    }
    await p.evaluate(()=>{
      // Test-only tap on the final Web Audio bus. It records only the bundled
      // demo playing in this isolated app, including preset changes.
      const connect=AudioNode.prototype.connect
      AudioNode.prototype.connect=function(destination,...args){
        if(this instanceof GainNode&&destination===this.context.destination&&!window.demoRecorder){
          const stream=this.context.createMediaStreamDestination()
          connect.call(this,stream)
          const rec=window.demoRecorder=new MediaRecorder(stream.stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:192000})
          const chunks=[]
          rec.ondataavailable=event=>chunks.push(event.data)
          window.demoSaved=new Promise(resolve=>{
            rec.onstop=()=>{
              const file=new FileReader()
              file.onload=()=>resolve(file.result.split(',')[1])
              file.readAsDataURL(new Blob(chunks))
            }
          })
          window.audioOrigin=(performance.timeOrigin+performance.now())/1000
          rec.start()
        }
        return connect.call(this,destination,...args)
      }
    })
    const cdp=await p.context().newCDPSession(p)
    cdp.on('Page.screencastFrame',evt=>{
      cdp.send('Page.screencastFrameAck',{sessionId:evt.sessionId}).catch(()=>{})
      frames.push({ts:evt.metadata.timestamp,data:evt.data})
    })
    await p.locator('.songStart').filter({hasText:'Solar Drift'}).click()
    await p.mouse.move(660,25)
    await p.locator('footer [title=Пауза]').waitFor()
    await p.waitForTimeout(750)
    if(!gaming)await snap('Player')
    origin=await p.evaluate(()=>window.audioOrigin)
    if(!origin)throw Error('Missing output recorder')
    if(gaming&&!levels){
      // Only the demo reaches the recorder. The optional live mode
      // receives the same numbers as the production renderer.
      await p.evaluate(()=>{
        window.levelCounts={frames:0,weighted:0,active:0}
        window.road={frames:0,min:Infinity,max:0}
        window.aurum.onDrive(data=>{
          if(data.kmh===null)return
          window.road.frames++
          window.road.min=Math.min(window.road.min,data.kmh)
          window.road.max=Math.max(window.road.max,data.kmh)
        })
        window.aurum.onGameLevel(r=>{
          if(r.app!=='ForzaHorizon6.exe')return
          window.levelCounts.frames++
          if(typeof r.weighted==='number')window.levelCounts.weighted++
          if(r.level>.0015)window.levelCounts.active++
        })
      })
      await p.locator('footer').getByTitle('Игровой баланс').click()
      if(bySpeed)await p.getByRole('button',{name:'По скорости',exact:true}).click()
      if(overdrive){
        await p.getByRole('button',{name:'Классы',exact:true}).click()
        await p.getByRole('button',{name:'Класс S1',exact:true}).click()
        await p.getByTitle('К настройке скорости').click()
        await p.getByRole('button',{name:'За стеклом',exact:true}).click()
        await p.getByRole('switch',{name:'Overdrive'}).click()
        await p.getByText('+6 дБ на 240 км/ч.',{exact:true}).waitFor()
      }
      if(liveSpeed){
        await p.getByRole('switch',{name:'Музыка по скорости'}).click()
        await p.waitForFunction(()=>window.road.frames>1)
      }
      await p.mouse.move(600,35)
      await p.waitForTimeout(370)
    }else if(focused){
      await p.keyboard.press('l')
      await p.locator('.lyricSleeve canvas').waitFor()
      await p.locator('footer').getByTitle('Эквалайзер').click()
      await p.getByRole('dialog').getByRole('button',{name:'Яркое',exact:true}).click()
      await p.keyboard.press('Escape')
      await p.keyboard.press('F11')
      await p.locator('.fullLyrics .singing').waitFor()
      await p.mouse.move(8,12)
      await p.waitForTimeout(550)
    }
    await cdp.send('Page.startScreencast',{format:'jpeg',quality:96,maxWidth:focused?1920:1440,maxHeight:focused?1080:810,everyNthFrame:gaming&&!bySpeed?2:1})
    if(levels){
      const start=Date.now()
      const until=ms=>p.waitForTimeout(Math.max(0,ms-Date.now()+start))
      const mode=p.getByRole('switch',{name:'Музыка по скорости'})
      const field=p.getByLabel('Поправка в дБ',{exact:true})
      const verify=async (locked,value='0.3')=>{
        assert.equal(await speaker.isDisabled(),locked)
        assert.equal(await speaker.inputValue(),value)
      }
      const move=async (from,to)=>{
        for(let i=from+5;i<=to;i+=5){
          await speaker.fill((i/100).toFixed(2))
          await p.waitForTimeout(70)
        }
        await speaker.blur()
      }
      await until(530)
      await move(30,80)
      await verify(false,'0.8')
      await until(2050)
      await gameButton.click()
      await p.getByRole('button',{name:'По скорости',exact:true}).click()
      await until(3200)
      await mode.click()
      await verify(true)
      await until(4200)
      await p.keyboard.press('Escape')
      await p.mouse.move(640,5)
      await until(5100)
      await p.locator('footer').screenshot({path:join(out,'Aurum-Toolbar.png')})
      await p.keyboard.press('ArrowUp')
      await verify(true)
      await until(6400)
      await gameButton.click()
      await until(7300)
      await field.fill('+2')
      await until(7900)
      await field.press('Enter')
      await p.mouse.move(640,5)
      await until(9150)
      await verify(true)
      assert.equal(await p.evaluate(()=>Number(localStorage.gameTrimDb)),2)
      await snap('GameVolume')
      await until(10400)
      await mode.click()
      await verify(false)
      await until(11500)
      await p.keyboard.press('Escape')
      await p.mouse.move(640,5)
      await until(13200)
      await move(30,50)
      await verify(false,'0.5')
      await until(15000)
      console.log('Verified 30 → 80 → 30 locked → +2 dB → 30 unlocked → 50')
    }else if(bySpeed){
      const start=Date.now()
      const until=ms=>p.waitForTimeout(Math.max(0,ms-Date.now()+start))
      const fader='0.3'
      if(!liveSpeed){
        await until(420)
        await p.getByRole('button',{name:'Тест-драйв',exact:true}).click()
        await p.mouse.move(55,40)
      }
      const read=async()=>p.evaluate(()=>[document.querySelector('[data-kmh]')?.dataset.kmh,document.querySelector('[data-speed-db]')?.dataset.speedDb])
      const results=[]
      for(const ms of [1700,3500,5080,6600,8700,10400,12400,14600]){
        await until(ms)
        results.push(await read())
        if(ms===(overdrive?8700:5080)&&(!liveSpeed||Number(results.at(-1)[0])>0))await snap(movie)
      }
      await until(15000)
      console.log('km/h, dB',results)
      if(liveSpeed){
        const road=await p.evaluate(()=>window.road)
        console.log('Game speed received',road)
        assert.ok(road.frames>=80&&road.max>10&&road.max-road.min>10,'Wait for an active drive')
      }else{
        assert.ok(Number(results[0][1])< -9&&Number(results[4][0])>160&&Number(results.at(-1)[1])< -9)
        if(overdrive)assert.ok(Number(results[4][0])===240&&Number(results[4][1])>=5.8)
        else assert.equal(Number(results[4][1]),0)
      }
      assert.equal(await p.locator('footer').getByLabel('Громкость').inputValue(),fader)
    }else if(gaming){
      const start=Date.now()
      const until=ms=>p.waitForTimeout(Math.max(0,ms-Date.now()+start))
      const fader='0.3'
      await until(580)
      await p.getByRole('switch',{name:'Автоматический баланс'}).click()
      await p.mouse.move(55,40)
      await p.locator('.roadStatus').filter({hasText:'Баланс активен'}).waitFor()
      await until(4600)
      await snap('Game')
      const volume=p.locator('.gainCorrection output')
      console.log('Forza, applied correction in dB',await volume.getAttribute('data-db'))
      await until(6100)
      const balance=p.getByLabel('Баланс игры и музыки')
      for(let j=0;j<4;j++){await balance.press('ArrowRight');await p.waitForTimeout(130)}
      await balance.blur()
      await until(10300)
      await p.getByTitle('Сбросить параметры баланса').click()
      await p.mouse.move(55,40)
      await until(14800)
      const counts=await p.evaluate(()=>window.levelCounts)
      console.log('Actual game metering',counts)
      assert.ok(counts.active>=60,'Forza must already be running with audible sound')
      assert.equal(await p.locator('footer').getByLabel('Громкость').inputValue(),fader)
    }else if(focused){
      await p.waitForTimeout(8300)
      await snap('Lyrics-Fullscreen')
      await p.waitForTimeout(8200)
    }else{
      await p.waitForTimeout(1650)
      await p.locator('nav').getByText('Жанры',{exact:true}).click()
      await p.mouse.move(690,13)
      await p.waitForTimeout(890)
      await snap('Genres')
      await p.waitForTimeout(840)
      await p.keyboard.press('l')
      await p.waitForTimeout(2180)
      await snap('Lyrics')
      await p.waitForTimeout(940)
      await p.keyboard.press('Escape')
      await p.keyboard.press('f')
      await p.waitForTimeout(1360)
      await snap('Spectrum')
      await p.waitForTimeout(620)
      const dialog=p.getByRole('dialog')
      const preset=async name=>dialog.getByRole('button',{name,exact:true}).click()
      await p.locator('footer').getByTitle('Эквалайзер').click()
      await p.waitForTimeout(400)
      await preset('Мясо')
      await p.waitForTimeout(340)
      await preset('Микро')
      await p.waitForTimeout(260)
      await preset('Яркое')
      await p.mouse.move(880,24)
      await p.waitForTimeout(570)
      await snap('Equalizer')
      await p.waitForTimeout(360)
      await p.keyboard.press('Escape')
      await p.waitForTimeout(1200)
      await snap('Micro')
      await p.waitForTimeout(520)
      await p.keyboard.press('F11')
      await p.locator('.panorama').waitFor()
      await p.waitForTimeout(3900)
      await snap('Immersive')
      await p.waitForTimeout(1920)
    }
    await cdp.send('Page.stopScreencast')
    const sound=await p.evaluate(async()=>{
      window.demoRecorder.stop()
      return window.demoSaved
    })
    writeFileSync(join(dir,'audio.webm'),Buffer.from(sound,'base64'))
    if(!focused&&!gaming){
      const preset=async name=>p.getByRole('dialog').getByRole('button',{name,exact:true}).click()
      await p.keyboard.press('Escape')
      await p.keyboard.press('Escape')
      await p.getByRole('button',{name:'Главная',exact:true}).click()
      await p.locator('.songStart').filter({hasText:'Redline'}).click()
      await p.keyboard.press('f')
      for(const mode of ['ASCII','Импульс','Воксели']){
        await p.locator('footer').getByTitle('Эквалайзер').click()
        await preset(mode)
        await p.keyboard.press('Escape')
        await p.mouse.move(760,10)
        await p.waitForTimeout(900)
        await snap(mode==='ASCII'?'ASCII':mode==='Импульс'?'Pulse':'Voxels')
      }
      await p.keyboard.press('Escape')
      await p.getByRole('button',{name:'Подборки',exact:true}).click()
      await p.mouse.move(680,8)
      await p.waitForTimeout(530)
      await snap('Mixes')
      await p.getByRole('button',{name:'Главная',exact:true}).click()
      await p.locator('.tune').click()
      await p.mouse.move(610,18)
      await p.waitForTimeout(360)
      await snap('Wave')
    }
  }finally{await app.close()}
  // Keep the entire video within the first original demo even on a busy GPU.
  frames.sort((a,b)=>a.ts-b.ts)
  if(gaming)while(frames.length&&frames.at(-1).ts-origin>21.5)frames.pop()
  if(frames.length<(gaming?85:150))throw Error('Insufficient video frames')
  const duration=frames.at(-1).ts-frames[0].ts,offset=frames[0].ts-origin
  console.log(frames.length,'frames',duration.toFixed(2),'seconds',offset.toFixed(3),'audio offset')
  if(!(offset>0&&offset+duration<24))throw Error('Unexpected clock offset')
  // Sample the frame nearest each output time. A fixed-rate image sequence
  // also avoids negative durations from out-of-order CDP callbacks.
  const fps=gaming?30:60
  let k=0
  for(let i=0;i<Math.round(fps*duration);i++){
    const time=frames[0].ts+i/fps
    while(k+1<frames.length&&time>=(frames[k].ts+frames[k+1].ts)/2)k++
    writeFileSync(join(dir,i+'.jpg'),Buffer.from(frames[k].data,'base64'))
  }
  execFileSync('ffmpeg',['-v','error','-y','-f','image2','-framerate',String(fps),'-i',join(dir,'%d.jpg'),
    '-ss',offset.toFixed(3),'-i',join(dir,'audio.webm'),'-vf',gaming?'fps=30,scale=1440:810,setsar=1':focused?'fps=60,scale=1920:1080,setsar=1':'fps=60,scale=1440:810,setsar=1',
    '-af',(levels?'volume=-6dB,':'')+'afade=t=in:st=0:d=0.25,afade=t=out:st='+(duration-.9).toFixed(3)+':d=0.88',
    '-c:v','libx264','-threads','3','-preset','fast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k',
    '-movflags','+faststart','-shortest',join(out,'Aurum-'+movie+'.mp4')],{windowsHide:true})
}finally{
  if(dir.startsWith(join(base,'preview-')))rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300})
}
