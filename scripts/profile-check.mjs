import { _electron } from 'playwright-core'
import electron from 'electron'
import { mkdtempSync,mkdirSync,rmSync } from 'node:fs'
import { join,resolve } from 'node:path'
import assert from 'node:assert/strict'
const base=resolve('.test-data')
mkdirSync(base,{recursive:true})
const folder=mkdtempSync(join(base,'profile-test-'))
const target=process.env.AURUM_TEST_EXE
const app=await _electron.launch({executablePath:target||electron,
  args:['--mute-audio','--user-data-dir='+folder,'--disable-renderer-backgrounding',...(target?[]:['.'])]})
try{
  const p=await app.firstWindow()
  p.setDefaultTimeout(17500)
  p.on('console',m=>{if(['warning','error'].includes(m.type()))console.log(m.text().slice(0,250))})
  p.on('pageerror',m=>console.log(m))
  await p.locator('.preview').click()
  for(const name of ['Solar Drift','Jade Tide','Redline']){
    await p.getByRole('button',{name:'Главная',exact:true}).click()
    await p.locator('.songStart').filter({hasText:name}).click()
    await p.locator('footer [title=Пауза]').waitFor()
    const previous=await p.evaluate(()=>Object.keys(JSON.parse(localStorage.sampleTaste).sound??{}).length)
    await p.getByRole('button',{name:'Медиатека',exact:true}).click()
    await p.waitForFunction(count=>Object.keys(JSON.parse(localStorage.sampleTaste).sound??{}).length>count,previous)
    const result=await p.evaluate(()=>Object.values(JSON.parse(localStorage.sampleTaste).sound)[0])
    assert.equal(result.seconds,12)
    assert.ok(result.bass>0&&result.treble>0)
    console.log(name,result)
  }
  await p.locator('footer [title=Пауза]').click()
  await p.getByText('Настройки',{exact:true}).click()
  await p.getByRole('button',{name:/Очистить локальную историю/}).click()
  await p.getByRole('button',{name:/Подтвердите очистку/}).click()
  assert.equal(await p.evaluate(()=>Object.keys(JSON.parse(localStorage.sampleTaste).sound).length),0)
  console.log('AudioWorklet profiles and removal OK')
}finally{
  await app.close()
  if(folder.startsWith(join(base,'profile-test-')))rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:300})
}
