// Exercise a saved account across an actual TCP shutdown, a slow paged
// response, service recovery, and a second independent local account.
import { _electron } from 'playwright-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root=resolve('.test-data')
const demo=readFileSync(resolve('public/horizon.mp3'))
mkdirSync(root,{recursive:true})
const folder=mkdtempSync(join(root,'reconnect-'))
writeFileSync(join(folder,'nearby-settings.json'),JSON.stringify({enabled:false}))
const target=process.env.AURUM_TEST_EXE
const errors=[]
let app,p,stage='startup'
function source(name,size){
  const cfg={mode:'ok',pages:0,lists:0,port:0,release:undefined}
  const http=createServer(async (req,res)=>{
    let body=''
    for await(const part of req)body+=part
    const params=new URLSearchParams(body)
    const reply=patch=>{
      res.setHeader('content-type','application/json')
      res.end(JSON.stringify({'subsonic-response':{status:'ok',type:'navidrome',version:'1.16.1',...patch}}))
    }
    const method=req.url.split('/').pop().split('.')[0]
    if(method==='ping'||method==='scrobble')return reply({})
    if(method==='stream'){
      res.writeHead(200,{'content-type':'audio/mpeg','content-length':demo.length})
      return res.end(demo)
    }
    if(method==='getPlaylists'){cfg.lists++;return reply({playlists:{}})}
    if(method==='getStarred2')return reply({starred2:{}})
    if(method==='getScanStatus')return reply({scanStatus:{scanning:cfg.mode==='scan'}})
    if(method!=='search3')return res.writeHead(404).end()
    cfg.pages++
    const start=+params.get('songOffset')
    if(start>0&&cfg.mode==='hold')await new Promise(resolve=>{cfg.release=resolve})
    if(cfg.mode==='busy')return res.writeHead(503).end('Not ready')
    if(cfg.mode==='rejected')return reply({status:'failed',error:{code:40,message:'Private server text'}})
    if(cfg.mode==='scan')return reply({searchResult3:{}})
    const n=Math.max(0,Math.min(size-start,Number(params.get('songCount'))))
    reply({searchResult3:{song:Array.from({length:n},(_,i)=>({
      id:String(start+i),title:'Запись '+(start+i+1),artist:'Aurum',album:name,duration:180,genre:'Ambient'
    }))}})
  })
  cfg.start=async()=>{
    http.listen(cfg.port,'127.0.0.1')
    await once(http,'listening')
    cfg.port=http.address().port
  }
  cfg.close=async()=>{
    cfg.release?.()
    if(!http.listening)return
    const done=once(http,'close')
    http.close()
    http.closeAllConnections()
    await done
  }
  cfg.credentials=()=>({name,url:'http://127.0.0.1:'+cfg.port,username:'fixture',password:randomBytes(18).toString('hex')})
  return cfg
}
const first=source('Дом',503),second=source('Вторая библиотека',7)
async function open(exe=target){
  app=await _electron.launch({executablePath:exe||resolve('node_modules/electron/dist/electron.exe'),
    args:['--mute-audio','--user-data-dir='+folder,'--disable-renderer-backgrounding',...(exe?[]:['.'])]})
  p=await app.firstWindow()
  if(process.env.AURUM_E2E_MONITOR==='left')assert.ok(await app.evaluate(({BrowserWindow,screen})=>{
    const w=BrowserWindow.getAllWindows()[0]
    return !w.isFocusable()&&screen.getDisplayMatching(w.getBounds()).id!==screen.getPrimaryDisplay().id
  }))
  p.setDefaultTimeout(20000)
  p.on('pageerror',e=>errors.push(e.message))
  await p.locator('.preview,footer').first().waitFor()
}
const card=()=>p.locator('main .connectionNotice')
const retry=()=>card().getByRole('button',{name:'Повторить сейчас'})
const footer=()=>p.locator('footer')
const refresh=()=>p.getByTitle('Синхронизировать',{exact:true})
const ready=async()=>{
  await p.waitForFunction(()=>!document.querySelector('.connectionNotice')&&document.querySelector('.sources small')?.textContent==='503')
}
const snap=async label=>{
  if(!process.argv.includes('--screenshots'))return
  await p.mouse.move(60,40)
  await p.waitForTimeout(200)
  await p.screenshot({path:join(root,'connection-'+label+'.png')})
}
try{
  await first.start()
  await second.start()
  await open(process.env.AURUM_UPGRADE_FROM||target)
  const saved=await p.evaluate(c=>window.aurum.save(c),first.credentials())
  await app.close();app=undefined
  await first.close()
  stage='cold start, connection refused'
  await open()
  await retry().waitFor()
  await snap('offline')
  assert.equal(await p.getByText('Нет доступных треков').count(),0)
  first.mode='hold'
  await first.start()
  stage='automatic recovery, page progress'
  await p.locator('.receivedCount').filter({hasText:'500'}).waitFor()
  assert.equal(await card().count(),0)
  await snap('progress')
  first.mode='ok'
  for(let i=0;!first.release&&i<100;i++)await delay(50)
  assert.ok(first.release,'Second page was requested')
  first.release()
  await ready()
  await p.waitForFunction(()=>!document.querySelector('.sources .pulse'))
  assert.equal(first.pages,2)
  console.log('PASS saved login, refused TCP connection, automatic retry, real progress at 500, all 503 songs')
  stage='manual retry and preserved catalog'
  first.mode='busy'
  await refresh().click()
  await retry().waitFor()
  assert.equal(await p.locator('.sources small').innerText(),'503')
  const normal=await p.evaluate(()=>({width:innerWidth,height:innerHeight}))
  await p.setViewportSize({width:944,height:642})
  assert.equal(await p.evaluate(()=>innerWidth),944)
  await snap('compact')
  assert.equal(await p.locator('main').evaluate(e=>e.scrollWidth-e.clientWidth),0)
  await p.setViewportSize(normal)
  first.mode='ok'
  await retry().click()
  await ready()
  stage='independent retry with second library'
  const additional=await p.evaluate(c=>window.aurum.save(c),second.credentials())
  await p.evaluate(([a,b])=>{
    localStorage.setItem('resume',JSON.stringify({keys:[a+':6',b+':3'],index:0,position:42}))
  },[saved.id,additional.id])
  first.mode='scan'
  await p.reload()
  await card().filter({hasText:'сканирует'}).waitFor()
  await p.locator('.sources button small').filter({hasText:'7'}).waitFor()
  assert.equal(await footer().isVisible(),true)
  await snap('scan')
  const goodCount=second.pages
  first.mode='ok'
  await ready()
  assert.equal(second.pages,goodCount)
  assert.deepEqual(await p.locator('.sources small').allTextContents(),['503','7'])
  await footer().locator('.now b').filter({hasText:'Запись 7'}).waitFor()
  assert.equal(await footer().getByTitle('Пауза').count(),0)
  assert.equal(await footer().getByLabel('Позиция').inputValue(),'42')
  console.log('PASS manual retry, last known catalog, two servers, scanning without refreshing healthy library')
  stage='keep a new selection while a saved queue is waiting for its server'
  first.mode='scan'
  await p.reload()
  await card().filter({hasText:'сканирует'}).waitFor()
  await p.locator('.sources button small').filter({hasText:'7'}).waitFor()
  await p.locator('nav').getByRole('button',{name:'Медиатека',exact:true}).click()
  await p.locator('main .songStart').filter({hasText:'Запись 2'}).first().click()
  await footer().getByTitle('Пауза').waitFor()
  const position=footer().getByLabel('Позиция')
  await p.waitForFunction(()=>Number(document.querySelector('footer input[aria-label="Позиция"]')?.value)>0)
  const played=Number(await position.inputValue())
  first.mode='ok'
  await ready()
  await footer().locator('.now b').filter({hasText:'Запись 2'}).waitFor()
  await footer().getByTitle('Пауза').waitFor()
  assert.ok(Number(await position.inputValue())>played)
  await footer().getByTitle('Пауза').click()
  await p.locator('nav').getByRole('button',{name:'Главная',exact:true}).click()
  console.log('PASS new playback continues when the original library returns')
  stage='auth failure does not retry or display private messages'
  first.mode='rejected'
  await refresh().click()
  await card().filter({hasText:'логин'}).waitFor()
  assert.equal(await retry().count(),0)
  assert.equal(await p.getByText('Private server text').count(),0)
  const rejectedCount=first.pages
  await p.evaluate(()=>window.dispatchEvent(new Event('online')))
  await delay(3300)
  assert.equal(first.pages,rejectedCount)
  assert.deepEqual(await p.locator('.sources small').allTextContents(),['7'])
  stage='network restored'
  first.mode='busy'
  await refresh().click()
  await retry().waitFor()
  first.mode='ok'
  await p.evaluate(()=>window.dispatchEvent(new Event('online')))
  await ready()
  stage='disabled during backoff'
  first.mode='busy'
  await refresh().click()
  await retry().waitFor()
  await card().locator('.warning').click()
  const row=p.locator('.sourceRow').filter({hasText:'Дом'})
  await row.getByTitle('Отключить',{exact:true}).click()
  await p.locator('.sources .off').waitFor()
  const count=first.pages
  await p.evaluate(()=>window.dispatchEvent(new Event('online')))
  await delay(3300)
  assert.equal(first.pages,count)
  assert.deepEqual(errors,[])
  console.log('PASS login errors, link restored, no background retries after disabling the source')
}catch(error){
  console.error(stage,errors)
  await snap('problem').catch(()=>{})
  throw error
}finally{
  await app?.close()
  await Promise.all([first.close(),second.close()])
  if(folder.startsWith(join(root,'reconnect-')))rmSync(folder,{recursive:true,force:true,maxRetries:10,retryDelay:300})
}
