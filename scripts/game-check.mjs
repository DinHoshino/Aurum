// Real Windows audio session + built-in demo. Playback from Electron is
// muted. The calibration session emits at most -114 dBFS at 10 Hz. Only
// after testing its real readings do we scale the test numbers inside this
// harness to cover the controller's useful range without loud playback.
import { _electron } from 'playwright-core'
import { spawn } from 'node:child_process'
import { mkdtempSync,mkdirSync,rmSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { compileNative } from './native.mjs'

const base=resolve('.test-data')
mkdirSync(base,{recursive:true})
const folder=mkdtempSync(join(base,'game-'))
const profile=join(folder,'profile'),name='AurumFixture.exe'
const binary=join(folder,name)
const target=process.env.AURUM_TEST_EXE
const issues=[]
let app,p,fixture
const open=async()=>{
  app=await _electron.launch({executablePath:target||resolve('node_modules/electron/dist/electron.exe'),
    args:[...(target?[]:['.']),'--mute-audio','--user-data-dir='+profile]})
  p=await app.firstWindow()
  if(process.env.AURUM_E2E_MONITOR==='left')assert.ok(await app.evaluate(({BrowserWindow,screen})=>{
    const w=BrowserWindow.getAllWindows()[0]
    return !w.isFocusable()&&screen.getDisplayMatching(w.getBounds()).id!==screen.getPrimaryDisplay().id
  }),'Muted check stays on the secondary display')
  p.setDefaultTimeout(10500)
  p.on('pageerror',m=>issues.push(String(m)))
  await p.locator('.preview,footer').first().waitFor()
  await p.evaluate(()=>{
    window.readings=[]
    window.stats=[]
    window.aurum.onGameLevel(data=>window.readings.push(data))
    const Original=window.AudioWorkletNode
    window.AudioWorkletNode=class extends Original{
      constructor(ctx,key,options){
        super(ctx,key,options)
        if(key==='aurum-game'){
          this.port.addEventListener('message',e=>window.stats.push({...e.data,at:Date.now()}))
          this.port.start()
        }
      }
    }
  })
  if(await p.locator('.preview').isVisible())await p.locator('.preview').click()
  await p.locator('footer').waitFor()
}
const start=async()=>{
  fixture=spawn(binary,[],{windowsHide:true})
  fixture.stderr.on('data',d=>console.log(d.toString().slice(0,350)))
  const result=await Promise.race([once(fixture.stdout,'data'),once(fixture,'exit')])
  assert.equal(result[0]?.toString().trim(),'probe','WASAPI test fixture must start')
}
const stop=async()=>{
  if(fixture&&fixture.exitCode===null){
    const done=once(fixture,'exit')
    fixture.stdin.end()
    await done
    assert.equal(fixture.exitCode,0)
    fixture=undefined
  }
}
const set=command=>fixture.stdin.write(command+'\n')
const shot=async label=>{
  if(!process.argv.includes('--screenshots'))return
  await p.mouse.move(60,75)
  await delay(400)
  await p.screenshot({path:join(base,'game-'+label+'.png')})
}
const current=()=>p.evaluate(()=>[window.readings.at(-1),window.stats.at(-1)])
const read=async(status,min=0,max=0)=>{
  const found=await p.waitForFunction(([expected,a,b])=>{
    const f=window.readings.at(-1)
    return f&&f.status===expected&&f.level>=a&&f.level<=b?f:null
  },[status,min,max])
  try{return (await found.jsonValue()).level}finally{await found.dispose()}
}
// The 10 Hz fixture spans multiple mixer windows. Compare medians of
// fresh windows taken after each level settles, not two arbitrary phases.
const calibration=async(min,max)=>{
  const first=await p.evaluate(()=>window.readings.length)
  await p.waitForFunction(n=>window.readings.length>=n+9,first)
  const samples=await p.evaluate(n=>window.readings.slice(n,n+9),first)
  assert.ok(samples.every(f=>f.app===name&&f.status==='active'))
  const median=samples.map(f=>f.level).sort((a,b)=>a-b)[4]
  assert.ok(median>=min&&median<=max,'Unexpected calibration level '+median)
  return median
}
const meterStops=async()=>{
  await delay(300)
  const count=await p.evaluate(()=>window.readings.length)
  await delay(1150)
  assert.equal(await p.evaluate(()=>window.readings.length),count,'meter stays off')
  await p.evaluate(()=>{window.readings.length=0})
}
const adjust=async(min,max)=>{
  await p.waitForFunction(([a,b])=>{
    const d=window.stats.at(-1)
    return d&&d.adjust>=a&&d.adjust<=b&&d.music>.01
  },[min,max])
  return (await current())[1]
}
const adjustButton=()=>p.locator('footer').getByTitle('Игровой баланс')
const toggle=()=>p.getByRole('switch',{name:'Автоматический баланс'})
const choose=()=>p.getByLabel('Выбрать игру')
const statusText=()=>p.locator('.roadStatus')
const chooseSpeed=async title=>p.getByRole('group',{name:'Скорость реакции'}).getByText(title,{exact:true}).click()
const chooseLift=async title=>p.getByRole('group',{name:'Предел усиления'}).getByText(title,{exact:true}).click()
const gameSlider=()=>p.getByLabel('Баланс игры и музыки')
const settings=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('gameMix')))
const volume=()=>p.locator('footer').getByLabel('Громкость').inputValue()
const fmt=d=>({music:d.music.toFixed(3),out:d.output.toFixed(3),gain:d.adjust.toFixed(2),state:d.state})

async function exercise(){
  compileNative('tests/AudioFixture.cs',binary)
  await open()
  await start()
  const footer=p.locator('footer')
  await p.locator('.songStart').filter({hasText:'Solar Drift'}).click()
  await footer.getByTitle('Пауза').waitFor()
  await footer.getByTitle('Повтор выключен').click()
  await footer.getByTitle('Повтор очереди').click()
  assert.equal(await volume(),'0.7')
  const initial='0.3'
  await adjustButton().click()
  assert.equal(await toggle().getAttribute('aria-checked'),'false')
  assert.equal(await statusText().textContent(),'Выключено')
  assert.equal(await p.evaluate(()=>window.readings.length),0)
  await shot('off')
  await toggle().click()
  await p.waitForFunction(()=>window.readings.length>0)
  assert.equal(await choose().locator('b').textContent(),'Forza Horizon 6')
  assert.equal((await current())[0].app,'ForzaHorizon6.exe')
  await shot('forza')
  const real=await current()
  console.log('Forza profile',real[0].status,'level',real[0].level.toFixed(5))
  await choose().click()
  await p.getByLabel('Поиск игры').fill('AurumFixture-NotRunning.exe')
  await p.getByText('Добавить по имени файла').click()
  await read('waiting')
  await statusText().filter({hasText:'Жду запуска игры'}).waitFor()
  const baseline=await adjust(0,0)
  console.log('Default profile ignores a different application',fmt(baseline))
  await choose().click()
  const search=p.getByLabel('Поиск игры')
  await search.fill('C:\\Folder\\Invalid.exe')
  await p.getByText('Укажи только имя файла игры',{exact:false}).waitFor()
  await search.fill('AurumFixture')
  await p.locator('.gameChoice[aria-pressed]').filter({hasText:name}).click()
  await read('active',1.35e-6,1.911e-6)
  await delay(460)
  const probe=await calibration(1.4e-6,1.911e-6)
  const precise=(await current())[0].weighted!==undefined
  console.log(precise?'Windows process + frequency weighting':'Windows session peaks',probe.toExponential(3))
  set('quarter')
  await delay(500)
  const scaled=await calibration(.345e-6,.48e-6)
  console.log('Quarter gain ratio',(probe/scaled).toFixed(3))
  assert.ok(Math.abs(probe/scaled-4)<.42)
  set('mute')
  await read('muted')
  await statusText().filter({hasText:'Звук игры выключен'}).waitFor()
  set('silent')
  await read('active')
  set('soft')
  await read('active',.176e-6,.26e-6)
  assert.equal((await current())[1].adjust,0)
  console.log('Actual Windows mixer, source selection, -114 dBFS, quarter gain, mute, silence, gate verified')
  await stop()
  await read('waiting')
  await start()
  await read('active',1.35e-6,1.911e-6)
  await chooseSpeed('Быстро')
  // Only the test process' measured numbers get scaled for the next checks.
  await app.evaluate(({BrowserWindow},appName)=>{
    const ctx=BrowserWindow.getAllWindows()[0].webContents,send=ctx.send.bind(ctx)
    ctx.send=(channel,data,...rest)=>{
      if(channel==='game-level'&&data?.app===appName&&data.status==='active'){
        // The 10 Hz test tone is sub-audible. Model broadband material
        // with roughly 8 dB between weighted RMS and short peaks here.
        const level=Math.min(1,data.level*560000)
        data={...data,level,weighted:data.weighted===undefined?undefined:level*.4}
      }
      return send(channel,data,...rest)
    }
  },name)
  await read('active',.72,1)
  await adjust(2,6)
  await statusText().filter({hasText:'Баланс активен'}).waitFor()
  await shot('active')
  const louder=(await current())[1]
  assert.ok(louder.output>louder.music*1.1)
  assert.equal(await volume(),initial)
  console.log('Automatic re-attach + music boost on larger scaled readings',fmt(louder))
  await p.keyboard.press('Escape')
  // The last five seconds of the demo fade into silence. Seek to a
  // sustained section and reacquire a boost before the cut measurement.
  await footer.getByLabel('Позиция').fill('3')
  await p.waitForFunction(()=>Number(document.querySelector('footer .timeline input')?.value)>=3.4)
  await adjust(2,6)
  await p.evaluate(()=>{window.stats.length=0})
  const time=Date.now()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].minimize())
  set('soft')
  await delay(4300)
  const background=await p.evaluate(()=>window.stats.slice())
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].restore())
  const softer=background.filter(m=>m.at>time+2000&&m.adjust< -1.5&&m.output<m.music*.92)
  assert.ok(softer.length>2,'Automatic cut while minimized: '+JSON.stringify(background.slice(-2)))
  console.log('Quieter game, active with the player minimized',fmt(softer.at(-1)))
  assert.equal(await volume(),initial)
  await adjustButton().click()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(946,646))
  await shot('small')
  const dims=await p.locator('.modal').evaluate(e=>[e.scrollHeight,e.clientHeight])
  assert.equal(dims[0],dims[1])
  await chooseLift('0 дБ')
  set('probe')
  await read('active',.8,1)
  await adjust(-.2,0)
  await delay(800)
  assert.ok((await current())[1].adjust<=0)
  await gameSlider().press('Home')
  assert.equal((await settings()).balance,-12)
  await gameSlider().press('End')
  assert.equal((await settings()).balance,12)
  await p.getByTitle('Сбросить параметры баланса').click()
  assert.deepEqual(await settings(),{app:name,enabled:true,speed:'drive',lift:6,balance:0})
  await chooseSpeed('Быстро')
  await adjust(1.3,6)
  await stop()
  await read('waiting')
  await adjust(-.01,.01)
  assert.equal(await volume(),initial)
  await start()
  await read('active',.8,1)
  await p.keyboard.press('Escape')
  await footer.getByTitle('Выключить звук').click()
  await meterStops()
  assert.equal(await volume(),'0.3')
  assert.equal(await footer.getByLabel('Громкость').isDisabled(),true)
  assert.equal(await p.evaluate(()=>localStorage.volumeMuted),'true')
  await footer.getByTitle('Включить звук').click()
  await read('active',.8,1)
  await footer.getByTitle('Пауза').click()
  await meterStops()
  await adjustButton().click()
  await chooseLift('+3 дБ')
  await chooseSpeed('Плавно')
  await gameSlider().press('ArrowLeft')
  await toggle().click()
  await meterStops()
  await toggle().click()
  await read('active',.8,1)
  await statusText().filter({hasText:'Жду музыку'}).waitFor()
  console.log('Manual slider, silence, loss, pause, recovery, caps, reset and compact layout OK')
  await app.close();app=undefined
  await open()
  await adjustButton().click()
  assert.deepEqual(await settings(),{app:name,enabled:true,speed:'smooth',lift:3,balance:-1})
  assert.equal(await toggle().getAttribute('aria-checked'),'true')
  await read('active',1.35e-6,1.911e-6)
  await toggle().click()
  await meterStops()
  assert.deepEqual(issues,[])
  console.log('PASS Game mix, private WASAPI audio session, desktop app, minimize, worklet, persistence')
}

// Optional live check. This never launches the game or changes its state.
// Only peak/energy values are inspected. No audio from the game is stored.
async function live(){
  await open()
  await p.locator('.songStart').filter({hasText:'Solar Drift'}).click()
  const footer=p.locator('footer')
  await footer.getByTitle('Пауза').waitFor()
  const before='0.3'
  await adjustButton().click()
  await toggle().click()
  await statusText().filter({hasText:'Баланс активен'}).waitFor()
  await p.mouse.move(55,20)
  let first=await footer.locator('.now b').textContent()
  for(let i=0;i<14;i++){
    await delay(2000)
    const [frame,mix]=await current()
    if(frame&&mix)console.log(i*2+2,frame.status,frame.level.toFixed(3),fmt(mix))
    if(i===3&&mix?.state==='tracking')await shot('forza-live')
  }
  const status=await p.evaluate(()=>({
    frames:window.readings.length,
    active:window.readings.filter(r=>r.level>.0015).length,
    weighted:window.readings.filter(r=>r.weighted>0).length,
    framesWithCorrection:window.stats.filter(m=>Math.abs(m.adjust)>1&&m.music>.005).length,
    stable:window.stats.every(m=>m.adjust>=-15&&m.adjust<=6&&m.output<=1.001)
  }))
  console.log('Live Forza results',status)
  assert.notEqual(await footer.locator('.now b').textContent(),first)
  assert.equal(await volume(),before)
  assert.ok(status.active>=65&&status.stable&&status.framesWithCorrection>=15)
  assert.deepEqual(issues,[])
  console.log('PASS live game levels, uninterrupted full demo track and transition to next')
}
try{
  if(process.argv.includes('--live-forza'))await live()
  else await exercise()
}catch(error){
  if(p&&!p.isClosed())console.error('State at failure',await current().catch(()=>[]),await statusText().allTextContents(),issues)
  throw error
}finally{
  await stop()
  await app?.close()
  if(folder.startsWith(join(base,'game-')))rmSync(folder,{recursive:true,force:true,maxRetries:10,retryDelay:300})
}
