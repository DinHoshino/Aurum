// Verify unmodified x64 payloads in the two NSIS artifacts. No installation,
// shortcuts or changes to the normal Windows profile are made by this check.
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { execFileSync,spawn } from 'node:child_process'
import { join,resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdtempSync,mkdirSync,rmSync,existsSync,readFileSync,readdirSync,statSync } from 'node:fs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

const info=createRequire(import.meta.url)('../package.json')
const out=resolve(info.build.directories.output+(process.argv.includes('--signed')?'-signed':''))
const dir=join(out,'win-unpacked')
const portable=join(out,info.build.portable.artifactName)
const setup=join(out,info.build.nsis.artifactName)
const base=resolve('.test-data')
mkdirSync(base,{recursive:true})
const temp=mkdtempSync(join(base,'dist-check-'))
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const pe=readFileSync(join(dir,'Aurum.exe'))
assert.equal(pe.readUInt16LE(pe.readUInt32LE(60)+4),0x8664)
const archive=(...args)=>execFileSync('7z.exe',args,{windowsHide:true,stdio:'pipe'})
try{
  if(!process.argv.includes('--portable-only'))for(const [name,file] of [['setup',setup],['portable',portable]]){
    const dest=join(temp,name)
    archive('t',file)
    archive('e',file,'-o'+dest,'$PLUGINSDIR\\app-64.7z')
    const payload=join(dest,'app-64.7z')
    archive('t',payload)
    const files=readdirSync(dir,{recursive:true}).filter(f=>statSync(join(dir,f)).isFile())
    archive('x',payload,'-o'+dest)
    let verified=0
    for(const f of files){
      // The portable archive is made before the NSIS installer helper is added.
      if(name==='portable'&&f===join('resources','elevate.exe')&&!existsSync(join(dest,f)))continue
      assert.equal(hash(join(dir,f)),hash(join(dest,f)),name+' '+f)
      verified++
    }
    console.log(name,'x64, NSIS payload integrity and',verified,'file hashes OK')
  }
  if(!process.argv.includes('--payloads-only'))await checkPortable()
}finally{
  if(temp.startsWith(join(base,'dist-check-'))){
    try{rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:300})}
    catch(e){console.error('Temporary test profile still held by Windows:',e.code);process.exitCode=1}
  }
}
async function checkPortable(){
  const profile=join(temp,'app')
  const started=Date.now()
  const child=spawn(portable,['--user-data-dir='+profile,'--mute-audio','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0'],
    {windowsHide:true,stdio:'ignore'})
  const portFile=join(profile,'DevToolsActivePort')
  let browser,page
  let opened=false
  try{
    for(let i=0;i<1050&&!existsSync(portFile)&&child.exitCode===null;i++)await delay(200)
    assert.ok(existsSync(portFile),'Portable did not start')
    console.log('Portable extraction and first start in',Math.round((Date.now()-started)/1000),'seconds')
    for(let i=0;i<80&&!browser;i++){
      const port=Number(readFileSync(portFile,'utf8').split('\n')[0])
      if(port>0)browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:3500}).catch(()=>undefined)
      if(!browser)await delay(200)
    }
    assert.ok(browser,'DevTools not accessible inside disposable portable instance')
    for(let i=0;i<180&&!page;i++){
      page=browser.contexts().flatMap(c=>c.pages()).find(w=>w.url()==='aurum://app/')
      if(!page)await delay(200)
    }
    assert.ok(page,'No application window')
    opened=true
    page.setDefaultTimeout(25000)
    await page.locator('#host').waitFor()
    assert.equal(await page.locator('#port').inputValue(),'4533')
    assert.equal(await page.title(),'Aurum')
    await page.locator('.preview').click()
    await page.locator('.waveIntro .primary').click()
    await page.locator('footer').getByTitle('Пауза').waitFor()
    const speaker=page.locator('footer').getByRole('slider',{name:'Громкость',exact:true})
    const trim=page.getByLabel('Поправка в дБ',{exact:true})
    async function checkVolume(locked){
      assert.equal(await speaker.isDisabled(),locked)
      assert.equal(+await speaker.inputValue(),.3)
      assert.equal(await trim.isEnabled(),locked)
      assert.equal(await page.evaluate(()=>Number(localStorage.volume)),.3)
    }
    await speaker.fill('0.8')
    await page.locator('footer').getByTitle('Игровой баланс').click()
    assert.equal(await page.getByRole('switch',{name:'Автоматический баланс'}).getAttribute('aria-checked'),'false')
    assert.equal(await page.evaluate(async()=>(await window.aurum.gameApps()).status),'ok')
    await page.getByLabel('Выбрать игру').click()
    await page.getByLabel('Поиск игры').fill('AurumPortableFixture.exe')
    await page.getByText('Добавить по имени файла').click()
    await page.getByRole('switch',{name:'Автоматический баланс'}).click()
    await checkVolume(true)
    await trim.fill('+2')
    await trim.press('Enter')
    assert.equal(await page.evaluate(()=>Number(localStorage.gameTrimDb)),2)
    await checkVolume(true)
    await page.getByRole('button',{name:'Сбросить поправку до 0 дБ'}).click()
    await page.waitForFunction(()=>Number(document.querySelector('.gainRow.music [role=meter]')?.getAttribute('aria-valuenow'))> -60)
    await page.getByRole('switch',{name:'Автоматический баланс'}).click()
    await checkVolume(false)
    await page.getByRole('button',{name:'По скорости',exact:true}).click()
    assert.equal(await page.getByRole('switch',{name:'Музыка по скорости'}).getAttribute('aria-checked'),'false')
    await page.locator('.speedScene canvas').waitFor()
    await page.getByRole('button',{name:'Классы',exact:true}).click()
    assert.equal(await page.locator('.classList button').count(),8)
    await page.getByRole('button',{name:'Класс S2',exact:true}).click()
    assert.equal(await page.getByRole('slider',{name:'Порог для S2'}).inputValue(),'170')
    await page.getByTitle('К настройке скорости').click()
    await page.getByRole('button',{name:'За стеклом',exact:true}).click()
    const boost=page.getByRole('switch',{name:'Overdrive'})
    assert.equal(await boost.getAttribute('aria-checked'),'false')
    await boost.click()
    await page.getByText('+6 дБ на 255 км/ч.',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Тест-драйв',exact:true}).click()
    await checkVolume(true)
    await page.waitForFunction(()=>Number(document.querySelector('[data-speed-db]')?.dataset.speedDb)< -8)
    await page.waitForFunction(()=>Number(document.querySelector('[data-speed-db]')?.dataset.speedDb)>=5.8)
    await page.getByRole('button',{name:'Закончить'}).click()
    await checkVolume(false)
    console.log('Portable volume OK: 80% to 30%, +2 dB, trial, unlock at 30%')
    await page.keyboard.press('Escape')
    await page.waitForFunction(()=>Number(document.querySelector('footer .timeline input')?.value)>.4)
    await page.keyboard.press('f')
    await page.locator('.scene .ascii canvas').waitFor()
    await page.keyboard.press('l')
    await page.locator('.lyricSleeve .voxel canvas').waitFor()
    await page.keyboard.press('F11')
    await page.locator('.fullLyrics .singing').waitFor()
    assert.equal(await page.locator('header,footer,.neonRail,.timeline').count(),0)
    await page.keyboard.press('Escape')
    await page.locator('.songWords header').waitFor()
    console.log('Portable launched, login, demo, real session helper, game balance, class profiles, muffled DSP, Overdrive, wave, ASCII and fullscreen voxel lyrics OK')
  }catch(e){
    console.error('Portable check failed:',e.message.slice(0,200))
    throw e
  }finally{
    if(opened)await page.evaluate(()=>window.aurum.window('close')).catch(()=>{})
    await browser?.close().catch(()=>{})
    if(!page&&existsSync(portFile)){
      const latePort=Number(readFileSync(portFile,'utf8').split('\n')[0])
      const late=await chromium.connectOverCDP('http://127.0.0.1:'+latePort).catch(()=>null)
      const latePage=late?.contexts()[0]?.pages()[0]
      await latePage?.locator('.chrome').getByTitle('Закрыть',{exact:true}).click({timeout:3000}).catch(()=>{})
      await late?.close().catch(()=>{})
    }
    for(let i=0;i<480&&child.exitCode===null;i++)await delay(200)
    if(child.exitCode===null){child.unref();throw Error('Portable wrapper has not exited')}
  }
  assert.equal(child.exitCode,0)
}
