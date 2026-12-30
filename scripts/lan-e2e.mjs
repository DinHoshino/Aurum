// Explicit, short-lived integration check. Starts two isolated, muted instances of
// the application and pairs them via this machine's private IPv4 interface. This
// is opt-in and not part of npm test. No firewall changes or network discovery.
import { _electron } from 'playwright-core'
import electron from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync,mkdirSync,rmSync } from 'node:fs'
import { join,resolve } from 'node:path'

const base=resolve('.test-data')
mkdirSync(base,{recursive:true})
const folder=mkdtempSync(join(base,'lan-e2e-'))
const instances=[],errors=[]
const target=process.env.AURUM_TEST_EXE
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const slider=(p,name)=>p.getByRole('slider',{name,exact:true})
const snapshot=process.argv.includes('--screenshots')
async function launch(name){
  const app=await _electron.launch({executablePath:target||electron,
    args:['--mute-audio','--user-data-dir='+join(folder,name),'--disable-renderer-backgrounding',...(target?[]:['.'])]})
  instances.push(app)
  const p=await app.firstWindow()
  p.setDefaultTimeout(7500)
  p.on('pageerror',e=>errors.push(e.name))
  await p.locator('#host').waitFor()
  return p
}
async function waitFor(p,fn){
  const limit=Date.now()+7200
  do{
    if(await fn())return
    await p.waitForTimeout(75)
  }while(Date.now()<limit)
  throw Error('Timed out waiting for a change on the other player')
}
let stage='launch'
try{
  const host=await launch('speaker'),remote=await launch('remote')
  const hostFooter=host.locator('footer')
  const playerName=hostFooter.locator('.now b')
  const remoteName=remote.locator('.devices-track strong')
  const panel=remote.locator('.devices')
  await host.locator('.preview').click()
  await host.locator('.waveIntro .primary').click()
  await hostFooter.getByTitle('Пауза').waitFor()
  await hostFooter.getByTitle('Устройства в сети').click()
  await remote.locator('.linkDevice').click()
  stage='invitation'
  await button(host,'Разрешить управление').click()
  const address=await host.locator('.devices-addresses code').first().innerText()
  const code=await host.locator('.devices-code code').innerText()
  assert.match(address,/^\d+\.\d+\.\d+\.\d+:\d+$/)
  assert.ok(!address.startsWith('127.'))
  await panel.getByLabel('Адрес плеера').fill(address)
  await panel.getByLabel('Код сопряжения').fill(code)
  stage='pairing'
  await button(panel,'Подключиться').click()
  await remoteName.waitFor()
  await host.locator('.devices-peer').waitFor()
  assert.equal(await host.locator('.devices-code').count(),0)
  await button(host,'Готово').click()
  await waitFor(remote,async()=>await remoteName.innerText()===await playerName.innerText())
  const first=await playerName.innerText()
  stage='pause, seek, volume and like'
  await button(panel,'Пауза').click()
  await hostFooter.getByTitle('Играть').waitFor()
  await slider(panel,'Позиция в треке').press('Home')
  await waitFor(host,async()=>+await slider(hostFooter,'Позиция').inputValue()<.3)
  stage='seek to 75%'
  const pos=slider(panel,'Позиция в треке'),rect=await pos.boundingBox()
  await pos.click({position:{x:rect.width*.76,y:rect.height/2}})
  if(process.env.AURUM_SEEK_TRACE){
    for(let i=0;i<6;i++){
      await remote.waitForTimeout(280)
      console.log('seek',await pos.inputValue(),await pos.getAttribute('max'),
        await slider(hostFooter,'Позиция').inputValue(),await slider(hostFooter,'Позиция').getAttribute('max'),
        (await remote.evaluate(()=>window.aurum.status())).remote?.position)
    }
  }
  await waitFor(host,async()=>+await slider(hostFooter,'Позиция').inputValue()>15)
  stage='seek back to start'
  await slider(panel,'Позиция в треке').press('Home')
  await waitFor(host,async()=>+await slider(hostFooter,'Позиция').inputValue()<.3)
  stage='mute'
  await slider(panel,'Громкость').press('Home')
  await waitFor(host,async()=>+await slider(hostFooter,'Громкость').inputValue()===0)
  stage='unmute'
  await button(panel,'Включить звук').click()
  await waitFor(host,async()=>+await slider(hostFooter,'Громкость').inputValue()>0)
  stage='volume lock, stale remote volume and explicit mute'
  await slider(hostFooter,'Громкость').fill('0.81')
  await hostFooter.getByTitle('Игровой баланс').click()
  await host.getByLabel('Выбрать игру').click()
  await host.getByLabel('Поиск игры').fill('AurumLANFixture.exe')
  await host.getByText('Добавить по имени файла').click()
  await host.getByRole('switch',{name:'Автоматический баланс'}).click()
  await panel.locator('.remoteGameLock').waitFor()
  assert.equal(await slider(panel,'Громкость').count(),0)
  await host.keyboard.press('Escape')
  assert.equal(await slider(hostFooter,'Громкость').isDisabled(),true)
  assert.equal(await slider(hostFooter,'Громкость').inputValue(),'0.3')
  await remote.evaluate(()=>window.aurum.send({type:'volume',value:1}))
  await remote.keyboard.press('ArrowUp')
  await remote.waitForTimeout(360)
  assert.equal(await slider(hostFooter,'Громкость').inputValue(),'0.3')
  await button(panel,'Выключить звук').click()
  await hostFooter.getByTitle('Включить звук').waitFor()
  await button(panel,'Включить звук').click()
  await hostFooter.getByTitle('Выключить звук').waitFor()
  await hostFooter.getByTitle('Игровой баланс').click()
  await host.getByRole('switch',{name:'Автоматический баланс'}).click()
  await host.keyboard.press('Escape')
  await slider(panel,'Громкость').waitFor()
  assert.equal(await slider(panel,'Громкость').inputValue(),'0.3')
  assert.equal(await slider(hostFooter,'Громкость').isEnabled(),true)
  await slider(panel,'Громкость').press('ArrowRight')
  await waitFor(host,async()=>+await slider(hostFooter,'Громкость').inputValue()===.31)
  console.log('PASS remote volume lock, ignored ordinary command, mute, unmute and manual unlock at 30%')
  stage='like'
  await button(panel,'Нравится').click()
  await hostFooter.getByTitle('Убрать из избранного').waitFor()
  await waitFor(remote,async()=>await button(panel,'Нравится').getAttribute('aria-pressed')==='true')
  await button(panel,'Воспроизвести').click()
  await hostFooter.getByTitle('Пауза').waitFor()
  stage='upcoming song'
  await panel.locator('.remote-queue button').nth(1).waitFor()
  if(snapshot){
    await remote.mouse.move(568,65)
    await remote.waitForTimeout(1120)
    await remote.screenshot({path:join(base,'remote.png'),mask:[remote.locator('.devices-peer code')],maskColor:'#18372a'})
  }
  const picked=panel.locator('.remote-queue button').nth(1)
  const wanted=await picked.locator('b').innerText()
  await picked.click()
  await waitFor(host,async()=>await playerName.innerText()===wanted)
  await waitFor(remote,async()=>await remoteName.innerText()===wanted)
  assert.notEqual(wanted,first)
  stage='previous and next'
  await button(panel,'Предыдущий трек').click()
  await waitFor(host,async()=>await playerName.innerText()!==wanted)
  await button(panel,'Следующий трек').click()
  await waitFor(host,async()=>await playerName.innerText()===wanted)
  stage='wave and keyboard commands'
  await button(panel,'Моя волна').click()
  await host.locator('.waveIntro').getByText('Пауза',{exact:true}).waitFor()
  await remote.keyboard.press('Space')
  await hostFooter.getByTitle('Играть').waitFor()
  await remote.keyboard.press('Space')
  await hostFooter.getByTitle('Пауза').waitFor()
  assert.equal(await remote.locator('footer').count(),0)
  assert.equal(await remote.locator('#host').inputValue(),'')
  stage='access revocation'
  await hostFooter.getByTitle('Пульт подключён').click()
  await button(host,'Закрыть доступ').click()
  await panel.getByLabel('Адрес плеера').waitFor()
  await hostFooter.getByTitle('Пауза').waitFor()
  assert.deepEqual(errors,[])
  console.log('LAN UI OK, two app instances, private interface: pairing, sync, pause, play, seek, volume, like, choose, previous, next, wave, keyboard and revoke. No sign-in on controller.')
}catch(err){
  console.error('LAN UI failed during',stage,err.name,err.message.split('\n')[0])
  process.exitCode=1
}finally{
  await Promise.all(instances.map(app=>app.close().catch(()=>{})))
  if(folder.startsWith(join(base,'lan-e2e-')))rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:300})
}
