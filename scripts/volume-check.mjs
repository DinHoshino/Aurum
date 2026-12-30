// Verify real output after the EQ and the master bus, in a disposable
// profile. No system output / loopback audio is captured or played.
import { _electron } from 'playwright-core'
import { mkdtempSync,mkdirSync,rmSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root=resolve('.test-data')
mkdirSync(root,{recursive:true})
const folder=mkdtempSync(join(root,'levels-'))
const target=process.env.AURUM_TEST_EXE,old=process.env.AURUM_UPGRADE_FROM
const screenshots=process.argv.includes('--screenshots')
let app,p,stage='setup'
const issues=[]
const footer=()=>p.locator('footer')
const slider=()=>footer().getByRole('slider',{name:'Громкость',exact:true})
const panel=()=>footer().getByTitle('Игровой баланс').click()
const btn=name=>p.getByRole('button',{name,exact:true})
const sound=()=>p.getByRole('switch',{name:'Автоматический баланс'})
const drive=()=>p.getByRole('switch',{name:'Музыка по скорости'})
const trim=()=>p.getByRole('slider',{name:'Ручная поправка громкости'})
const field=()=>p.getByLabel('Поправка в дБ',{exact:true})
const back=()=>p.keyboard.press('Escape')
async function snap(tag){
  if(!screenshots)return
  await p.mouse.move(72,40)
  await wait(340)
  await p.screenshot({path:join(root,'level-'+tag+'.png')})
  if(tag==='locked')await footer().screenshot({path:join(root,'level-toolbar.png')})
}
async function resize(w,h){
  await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(...size),[w,h])
  await wait(250)
  const dims=await p.locator('.modal').evaluate(x=>[x.scrollWidth-x.clientWidth,x.scrollHeight-x.clientHeight])
  assert.deepEqual(dims,[0,0],'Game menu fits '+w+'x'+h)
}
const reserved=createSocket('udp4')
reserved.bind(0,'127.0.0.1')
await once(reserved,'listening')
const port=reserved.address().port
reserved.close()
await once(reserved,'close')
async function launch(exe=target){
  app=await _electron.launch({executablePath:exe||resolve('node_modules/electron/dist/electron.exe'),
    args:[...(exe?[]:['.']),'--mute-audio','--user-data-dir='+folder]})
  p=await app.firstWindow()
  p.setDefaultTimeout(15500)
  if(process.env.AURUM_E2E_MONITOR==='left')assert.ok(await app.evaluate(({BrowserWindow,screen})=>{
    const w=BrowserWindow.getAllWindows()[0]
    return !w.isFocusable()&&screen.getDisplayMatching(w.getBounds()).id!==screen.getPrimaryDisplay().id
  }))
  p.on('pageerror',e=>issues.push(e.message))
  await p.locator('.preview,footer').first().waitFor()
  if(await p.locator('.preview').isVisible())await p.locator('.preview').click()
  await slider().waitFor()
  await p.evaluate(()=>{
    const connect=AudioNode.prototype.connect
    let before,after
    const a=new Float32Array(4096),b=new Float32Array(4096)
    window.relativeLevel=()=>{
      if(!before||!after)return -1
      before.getFloatTimeDomainData(a);after.getFloatTimeDomainData(b)
      let x=0,y=0
      for(let i=0;i<a.length;i++){x+=a[i]*a[i];y+=b[i]*b[i]}
      return x<.00001?-1:Math.sqrt(y/x)
    }
    AudioNode.prototype.connect=function(node,...args){
      if(!before&&this instanceof AnalyserNode&&node instanceof GainNode){
        before=this.context.createAnalyser()
        before.fftSize=4096
        connect.call(this,before)
      }
      if(!after&&this instanceof GainNode&&node===this.context.destination){
        after=this.context.createAnalyser()
        after.fftSize=4096
        connect.call(this,after)
      }
      return connect.call(this,node,...args)
    }
  })
}
async function play(){
  await p.locator('.songStart').filter({hasText:'Solar Drift'}).click()
  await footer().getByTitle('Пауза').waitFor()
  if(await footer().getByTitle('Повтор выключен').count())await footer().getByTitle('Повтор выключен').click()
  if(await footer().getByTitle('Повтор очереди').count())await footer().getByTitle('Повтор очереди').click()
}
async function checkLevel(expected,label){
  await p.waitForFunction(goal=>Math.abs(window.relativeLevel()-goal)<.0006,expected)
  const samples=[]
  // Solar Drift has a fade and a silent tail before the next repeat. An
  // empty input carries no gain information, even when testing the mute.
  for(let i=0;i<120&&samples.length<6;i++){
    await wait(45)
    const level=await p.evaluate(()=>window.relativeLevel())
    if(level>=0)samples.push(level)
  }
  assert.equal(samples.length,6,label+': insufficient non-silent input')
  const value=samples.sort((a,b)=>a-b)[3]
  assert.ok(Math.abs(value-expected)<.001,label+' '+JSON.stringify(samples))
  console.log(label,value.toFixed(5))
}
async function checkLock(locked,level=.3){
  assert.equal(await slider().isDisabled(),locked)
  assert.equal(+await slider().inputValue(),level)
  assert.equal(await p.evaluate(()=>+localStorage.volume),level)
}
async function choosePort(){
  await p.getByTitle('Настроить Data Out').click()
  await p.locator('#drivePort').fill(String(port))
  await btn('Готово').click()
}
async function edit(db){
  await field().fill(db)
  await field().press('Enter')
}
async function close(){
  await app?.close()
  app=undefined
}
try{
  if(old){
    stage='legacy enabled profile'
    await launch(old)
    await slider().fill('0.8')
    await panel()
    await btn('По скорости').click()
    await choosePort()
    await drive().click()
    await checkLock(false,.8)
    await close()
  }
  stage='ordinary fader'
  await launch()
  if(old){
    await checkLock(true)
    await panel()
    await drive().click()
    await back()
    await checkLock(false)
    console.log('PASS upgraded 80% with an active mode to locked 30%, unlocked 30%')
  }
  await slider().fill('0.8')
  await play()
  await checkLock(false,.8)
  await checkLevel(.8,'Ordinary')
  await snap('ordinary')
  await panel()
  assert.equal(await trim().isDisabled(),true)
  await btn('По скорости').click()
  await choosePort()
  stage='driving without telemetry'
  await drive().click()
  await checkLock(true)
  await checkLevel(.3,'Game')
  await edit('+2')
  await checkLevel(.3*10**.1,'Game +2 dB')
  assert.equal(await trim().inputValue(),'2')
  await snap('speed')
  await back()
  await snap('locked')
  const box=await slider().boundingBox()
  await p.mouse.click(box.x+box.width*.95,box.y+box.height/2)
  await p.keyboard.press('ArrowUp')
  await p.keyboard.press('ArrowDown')
  await checkLock(true)
  await checkLevel(.3*10**.1,'Locked toolbar')
  await panel()
  stage='precise signed input'
  await edit('−2')
  await checkLevel(.3*10**(-.1),'Game −2 dB')
  await edit('-1,5')
  assert.equal(await trim().inputValue(),'-1.5')
  await edit('78')
  assert.equal(await trim().inputValue(),'-1.5')
  await field().fill('+8')
  await field().press('Escape')
  assert.equal(await trim().inputValue(),'-1.5')
  await trim().press('ArrowRight')
  assert.equal(await trim().inputValue(),'-1.4')
  await btn('Сбросить поправку до 0 дБ').click()
  await checkLevel(.3,'Trim reset')
  await edit('+2')
  stage='both enabled'
  await btn('По звуку').click()
  await p.getByLabel('Выбрать игру').click()
  await p.getByLabel('Поиск игры').fill('LevelTestNoGame.exe')
  await p.getByText('Добавить по имени файла').click()
  await sound().click()
  await checkLock(true)
  await checkLevel(.3*10**.1,'Both modes use a single trim')
  await snap('both')
  await resize(944,642)
  await snap('sound-small')
  await btn('По скорости').click()
  await resize(944,642)
  await snap('speed-small')
  await drive().click()
  await checkLock(true)
  await checkLevel(.3*10**.1,'Sound only')
  await btn('По звуку').click()
  await sound().click()
  await checkLock(false)
  await checkLevel(.3,'Ordinary after last switch')
  await back()
  await slider().fill('0.46')
  await checkLevel(.46,'Unlocked')
  await snap('unlocked')
  stage='trial and global mute'
  await panel()
  await btn('По скорости').click()
  await btn('Тест-драйв').click()
  await checkLock(true)
  await btn('Закончить').click()
  await checkLock(false)
  await checkLevel(.3,'Trial ended')
  await back()
  await slider().fill('0.85')
  await footer().getByTitle('Выключить звук').click()
  await checkLevel(0,'Mute')
  await panel()
  await btn('По скорости').click()
  await drive().click()
  await checkLock(true)
  await checkLevel(0,'Mute survives activation')
  await back()
  await footer().getByTitle('Включить звук').click()
  await checkLevel(.3*10**.1,'Unmute without previous 85%')
  await checkLock(true)
  await close()
  stage='persistent settings'
  await launch()
  await checkLock(true)
  await play()
  await checkLevel(.3*10**.1,'After restart')
  await panel()
  assert.equal(await trim().inputValue(),'2')
  await drive().click()
  await checkLock(false)
  await checkLevel(.3,'On return')
  await back()
  await slider().fill('0.63')
  await checkLevel(.63,'Final manual volume')
  await close()
  await launch()
  await checkLock(false,.63)
  assert.deepEqual(issues,[])
  console.log('PASS normal, 30% lock, exact trim, inactive telemetry, two switches, trial, mute, isolation and restart')
}catch(e){
  console.error(stage,issues)
  if(p&&!p.isClosed()){
    console.error(await p.evaluate(()=>({level:window.relativeLevel?.(),db:localStorage.gameTrimDb,volume:localStorage.volume,muted:localStorage.volumeMuted})).catch(()=>null))
    await snap('failure').catch(()=>{})
  }
  throw e
}finally{
  await close()
  if(folder.startsWith(join(root,'levels-')))rmSync(folder,{recursive:true,force:true,maxRetries:10,retryDelay:300})
}
