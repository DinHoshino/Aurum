import { _electron } from 'playwright-core'
import electron from 'electron'
import { mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync,existsSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { startNavidrome } from './navidrome-local.mjs'

const root=resolve('.test-data')
mkdirSync(root,{recursive:true})
const folder=mkdtempSync(join(root,'nearby-e2e-'))
const target=process.env.AURUM_TEST_EXE
const errors=[],apps=new Set()
const instance=await startNavidrome()
const screenshots=process.argv.includes('--screenshots')
let stage='launch'
async function launch(name){
  const dir=join(folder,name)
  if(!existsSync(dir)){
    mkdirSync(dir)
    writeFileSync(join(dir,'nearby-settings.json'),JSON.stringify({name,enabled:true}))
  }
  const app=await _electron.launch({executablePath:target||electron,
    args:['--mute-audio','--user-data-dir='+dir,'--disable-renderer-backgrounding',...(target?[]:['.'])]})
  apps.add(app)
  const p=await app.firstWindow()
  p.setDefaultTimeout(10500)
  p.on('pageerror',e=>errors.push(e.message))
  await app.evaluate(({app,shell,Notification,BrowserWindow})=>{
    // Spy on the notification call. The user's speakers and desktop stay quiet.
    for(const w of BrowserWindow.getAllWindows())w.webContents.setAudioMuted(true)
    globalThis.chimes=0
    shell.beep=()=>globalThis.chimes++
    Notification.isSupported=()=>false
    app.commandLine.removeSwitch('mute-audio')
  })
  const {url,username,password}=instance.credentials
  if(!existsSync(join(dir,'servers.json'))){
    await p.locator('#host').fill(url)
    await p.locator('#user').fill(username); await p.locator('#pass').fill(password)
    await p.locator('.enter').click()
  }
  await p.locator('.sources button small').waitFor()
  const footer=p.locator('footer')
  return {app,p,footer,dir,dialog:p.locator('.devices'),close:async()=>{await app.close();apps.delete(app)},
    info:()=>p.evaluate(()=>window.aurum.nearby()),status:()=>p.evaluate(()=>window.aurum.status()),
    playing:async()=>!!await footer.getByTitle('Пауза').count(),name:()=>footer.locator('.now b').innerText(),
    open:()=>p.locator('.deviceLink').click(),exit:()=>p.keyboard.press('Escape'),
    clock:async()=>Number(await footer.locator('.timeline input').inputValue()),
    chimes:()=>app.evaluate(()=>globalThis.chimes)}
}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
async function until(description,condition,timeout=14000){
  const end=Date.now()+timeout
  do{if(await condition())return;await delay(60)}while(Date.now()<end)
  throw new Error(description)
}
async function snap(unit,key){
  if(!screenshots)return
  await unit.p.mouse.move(3,3);await delay(350)
  await unit.p.screenshot({path:join(root,'pair-'+key+'.png')})
}
const discover=async(a,b)=>{
  await until('two visible devices',async()=>(await a.info()).devices.some(d=>d.name==='Ноутбук'&&d.online)&&
    (await b.info()).devices.some(d=>d.name==='Студия'&&d.online),22000)
}
let a,b
try{
  a=await launch('Студия')
  b=await launch('Ноутбук')
  stage='same login discovery'
  await discover(a,b)
  await a.p.locator('nav').getByText('Медиатека',{exact:true}).click()
  await a.p.locator('.songStart').first().click()
  await a.footer.getByTitle('Пауза').waitFor()
  await a.footer.getByTitle('Текст трека').click()
  await a.p.locator('.verseLines.timed').waitFor()
  await a.p.getByText('Ещё одна строка',{exact:true}).click()
  await until('timed LRC from Navidrome',async()=>await a.clock()>3.3)
  await a.exit()
  await b.open()
  await snap(b,'discover')
  stage='deny and retry'
  await b.dialog.locator('.joinDevice').click()
  await a.p.locator('.pairPrompt').waitFor()
  assert.equal(await a.chimes(),1)
  await snap(a,'prompt')
  await button(a.p,'Отклонить').click()
  await b.p.getByText('Запрос отклонён',{exact:true}).waitFor()
  assert.equal((await a.info()).devices[0].known,false)
  await b.dialog.locator('.joinDevice').click()
  await button(a.p,'Разрешить').click()
  await a.p.locator('.pairPrompt').waitFor({state:'hidden'})
  await b.dialog.locator('.devices-track strong').waitFor()
  await until('remote song name',async()=>await b.dialog.locator('.devices-track strong').innerText()===await a.name())
  assert.equal(await a.chimes(),2)
  stage='control and favorite'
  await button(b.dialog,'Пауза').click()
  await a.footer.getByTitle('Играть').waitFor()
  await b.dialog.getByRole('slider',{name:'Позиция в треке'}).press('Home')
  await until('remote seek',async()=>await a.clock()<.1)
  await button(b.dialog,'Воспроизвести').click()
  await a.footer.getByTitle('Пауза').waitFor()
  await a.open()
  await a.dialog.getByTitle('В избранное · Разрешать без запроса').click()
  await until('trusted controller',async()=>(await a.info()).devices[0].favorite)
  await snap(b,'remote')
  await snap(a,'host')
  await button(b.dialog,'Отключиться').click()
  await until('disconnect',async()=>(await a.status()).mode==='off')
  await snap(a,'history')
  assert.ok(!readFileSync(join(a.dir,'nearby-trust.bin')).includes('Ноутбук'))
  await a.close()
  stage='offline history and restart'
  await until('offline status',async()=>(await b.info()).devices.some(d=>d.known&&!d.online))
  a=await launch('Студия')
  await discover(a,b)
  assert.ok((await a.info()).devices[0].favorite)
  await a.p.locator('nav').getByText('Медиатека',{exact:true}).click()
  await a.p.locator('.songStart').first().click()
  await a.footer.getByTitle('Пауза').waitFor()
  await b.dialog.locator('.joinDevice').click()
  await b.dialog.locator('.devices-track strong').waitFor()
  assert.equal(await a.chimes(),0)
  assert.equal(await a.p.locator('.pairPrompt').count(),0)
  await until('verified common song',async()=>!!(await b.status()).remote?.song)
  console.log('PASS discovery, timed lyrics, chime requests, rejection, approval, control, encrypted favorites, offline history, trusted restart')
  stage='receiver cannot open stream'
  await b.p.evaluate(()=>{
    const fetch=window.fetch
    window.restoreStream=()=>{window.fetch=fetch}
    window.fetch=(url,...args)=>String(url).startsWith('navmedia://stream')?Promise.resolve(new Response(null,{status:503})):fetch(url,...args)
  })
  await button(b.dialog,'Продолжить на этом ПК').click()
  await until('unavailable destination',async()=>!!(await b.status()).error)
  assert.ok(await a.playing()&&!await b.playing())
  await b.p.evaluate(()=>window.restoreStream())
  console.log('PASS unavailable destination does not silence the source')
  stage='transfer A to B'
  await until('position > 1 s',async()=>await a.clock()>1)
  const before=await a.clock(),song=await a.name()
  await button(b.dialog,'Продолжить на этом ПК').click()
  await until('playing only at B',async()=>!await a.playing()&&await b.playing()&&(await a.status()).mode==='connected')
  assert.equal(await b.name(),song)
  const at=await a.clock()
  await until('resumed position',async()=>await b.clock()>=at-.35)
  assert.ok(at>=before-.1&&await b.clock()-at<2.1)
  await snap(b,'moved')
  await b.exit()
  await delay(1050)
  stage='plain Play returns to A'
  await a.footer.getByTitle('Играть').click()
  await until('playing only at A',async()=>await a.playing()&&!await b.playing()&&(await b.status()).mode==='connected')
  await until('A caught up',async()=>await a.clock()>=await b.clock()-.35)
  assert.equal(await a.name(),song)
  assert.ok(await a.clock()-await b.clock()<2.1)
  stage='another track switches device'
  await b.p.locator('nav').getByText('Медиатека',{exact:true}).click()
  await b.p.locator('.songStart').nth(1).click()
  await until('A paused for new song on B',async()=>!await a.playing()&&await b.playing()&&(await a.status()).mode==='connected')
  assert.notEqual(await b.name(),song)
  const newSong=await b.name()
  await b.open()
  await button(b.dialog,'Перенести на другой ПК').click()
  await until('A plays the second song',async()=>!await b.playing()&&await a.playing()&&(await a.status()).mode==='hosting')
  assert.equal(await a.name(),newSong)
  await button(b.dialog,'Отключиться').click()
  stage='mutually trusted auto-connect'
  await until('history on second device',async()=>!!await b.dialog.locator('.deviceRow').count())
  await b.dialog.getByTitle('В избранное · Разрешать без запроса').click()
  await until('both trusted',async()=>(await b.info()).devices[0].favorite)
  await delay(350)
  await b.close()
  await until('disconnected for automatic test',async()=>!(await a.info()).devices[0]?.online)
  b=await launch('Ноутбук')
  await discover(a,b)
  await until('automatically rejoined',async()=>!!(await a.status()).automatic&&!!(await b.status()).automatic)
  assert.equal(await a.chimes()+await b.chimes(),0)
  assert.ok(await a.playing()&&!await b.playing())
  await b.p.locator('.remoteTake').waitFor()
  await snap(b,'badge')
  await b.p.locator('.remoteOpen').click()
  await button(b.dialog,'Отключиться').click()
  await delay(1200)
  assert.equal((await a.status()).mode,'off')
  console.log('PASS returning mutually trusted PCs, active output retained, explicit disconnect respected')
  stage='remove trust and opt out'
  await a.open()
  await a.dialog.getByTitle('Убрать из избранных устройств').click()
  await a.dialog.getByTitle('Забыть устройство').click()
  await button(a.dialog,'Забыть').click()
  await until('device forgotten',async()=>!(await a.info()).devices[0].known)
  await b.dialog.locator('.joinDevice').click()
  await a.p.locator('.pairPrompt').waitFor()
  assert.equal(await a.chimes(),1)
  await button(a.p,'Отклонить').click()
  await a.p.getByRole('switch',{name:'Автообнаружение'}).click()
  await until('discovery off',async()=>!(await a.info()).enabled&&!(await b.info()).devices[0]?.online)
  assert.deepEqual(errors,[])
  console.log('PASS transfer both ways, manual and automatic, pause, position, explicit selection, revoke, opt out')
}catch(e){
  console.log('failed at',stage)
  for(const [label,u] of [['A',a],['B',b]])if(u&&apps.has(u.app)){
    const info=await u.info().catch(()=>({}))
    const status=await u.status().catch(()=>({}))
    console.log(label,'ready',info.ready,'count',info.devices?.length,'mode',status.mode,'waiting',!!info.waiting,'moving',status.moving,'error',info.error||status.error,'playing',await u.playing())
    await snap(u,'fail-'+label)
  }
  throw e
}finally{
  for(const app of apps)await app.close().catch(()=>{})
  await instance.close()
  if(folder.startsWith(join(root,'nearby-e2e-')))rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:300})
}
