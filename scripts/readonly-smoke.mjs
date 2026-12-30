// Invoke from an in-memory test harness. No command-line passwords, screenshots,
// traces, identifying metadata or logs. Always use a new disposable profile.
// The app's fetch endpoint allowlist and disabled write IPC apply only to this test.
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require=createRequire(import.meta.url)
const { _electron }=require('playwright-core')
const electron=require('electron')

export async function readonlySmoke({url,username,password},target){
  const root=fileURLToPath(new URL('../',import.meta.url))
  const base=resolve(root,'.test-data')
  mkdirSync(base,{recursive:true})
  const profile=mkdtempSync(join(base,'readonly-'))
  writeFileSync(join(profile,'nearby-settings.json'),JSON.stringify({enabled:false}))
  let app,stage='launch'
  const output={}
  try{
    app=await _electron.launch({executablePath:target||electron,cwd:root,
      args:['--mute-audio','--user-data-dir='+profile,'--disable-renderer-backgrounding',...(target?[]:['.'])]})
    const page=await app.firstWindow()
    const where=new URL(url)
    page.setDefaultTimeout(16000)
    await page.locator('#host').waitFor()
    stage='read-only guards'
    await app.evaluate(({ipcMain},origin)=>{
      const allowed=new Set(['ping','getStarred2','search3','getPlaylists','getPlaylist','getCoverArt','stream','getLyricsBySongId','getLyrics'])
      const requests=Object.create(null)
      const fetch=globalThis.fetch
      globalThis.fetch=async (input,params)=>{
        const u=new URL(String(input))
        const action=u.pathname.split('/').pop().split('.')[0]
        if(u.origin!==origin||!allowed.has(action)||params?.method!=='POST'||u.search)throw Error('Read-only test')
        const res=await fetch(input,params)
        const key=action+'_'+res.status
        requests[key]=(requests[key]||0)+1
        return res
      }
      globalThis.aurumReadOnlyReport=()=>({...requests})
      ipcMain.removeHandler('scrobble');ipcMain.handle('scrobble',()=>{})
      ipcMain.removeHandler('star');ipcMain.handle('star',()=>{throw Error('Read-only test')})
    },where.origin)
    stage='temporary login'
    await page.locator('form.login input[type=checkbox]').uncheck()
    if(await page.locator('form.login input[type=checkbox]').isChecked())throw Error('Permanent login')
    await page.locator('#host').fill(where.hostname+(where.pathname==='/'?'':where.pathname))
    await page.locator('form.login select').selectOption(where.protocol.slice(0,-1))
    await page.locator('#port').fill(where.port)
    await page.locator('#user').fill(username)
    await page.locator('#pass').fill(password)
    await page.locator('.enter').click()
    await page.locator('form.login').waitFor({state:'hidden'})
    stage='catalog sync'
    await page.locator('.sources button small').waitFor({timeout:85000})
    output.tracks=Number(await page.locator('.sources button small').first().innerText())
    output.savedLogin=existsSync(join(profile,'servers.json'))
    if(output.savedLogin)throw Error('Unexpected storage')
    const server=await page.evaluate(async()=>{
      const [s]=await window.aurum.servers()
      const stars=await window.aurum.stars(s.id)
      return {starred:stars.length,withDates:stars.filter(x=>x.at).length,temporary:s.temporary}
    })
    Object.assign(output,server)
    stage='recommendation settings'
    await page.locator('.tune').click()
    const likes=Number(await page.locator('.waveStats b').first().innerText())
    output.likesInWave=likes
    if(likes!==server.starred)throw Error('Stars and ranking do not agree')
    await page.keyboard.press('Escape')
    await page.locator('nav').getByText('Подборки',{exact:true}).click()
    await page.locator('.mixes').waitFor()
    output.mixes=await page.locator('.personalMixes button').count()
    if(output.mixes){
      await page.locator('.personalMixes button').first().click()
      await page.locator('main .song').first().waitFor()
      output.mixItems=await page.locator('main .song').count()
    }
    await page.locator('nav').getByText('Главная',{exact:true}).click()
    stage='cover and radio'
    await page.locator('.waveIntro .primary').click()
    const footer=page.locator('footer')
    await footer.getByTitle('Пауза').waitFor()
    await page.waitForFunction(()=>Number(document.querySelector('footer .timeline input')?.value)>1)
    output.format=await footer.locator('.format').innerText()
    const art=footer.locator('img')
    output.initialArtwork=await art.evaluate(i=>({done:i.complete,native:i.src.startsWith('navmedia://cover/'),width:i.naturalWidth}))
    await page.waitForFunction(()=>document.querySelector('footer img')?.complete,undefined,{timeout:9000})
    output.artwork=await art.evaluate(i=>i.complete&&i.naturalWidth>0&&i.src.startsWith('navmedia://cover/'))
    await footer.getByTitle('Пауза').click()
    stage='seek'
    const bar=footer.locator('.timeline input')
    const rect=await bar.boundingBox()
    await bar.click({position:{x:rect.width*.35,y:rect.height/2}})
    await page.waitForFunction(()=>{const e=document.querySelector('footer .timeline input');return e&&+e.value>.25*+e.max})
    await footer.getByTitle('Играть').click()
    await footer.getByTitle('Пауза').waitFor()
    const cursor=Number(await bar.inputValue())
    await page.waitForFunction(v=>Number(document.querySelector('footer .timeline input')?.value)>v+.4,cursor)
    await footer.getByTitle('Пауза').click()
    output.seek=true
    stage='visualizer'
    await page.keyboard.press('f')
    await page.locator('.scene .ascii canvas').waitFor()
    output.renderer=await page.locator('.scene canvas').getAttribute('data-renderer')
    await footer.getByTitle('Играть').click()
    stage='measurement'
    await page.waitForFunction(()=>Object.keys(JSON.parse(localStorage.taste).sound||{}).length>0,undefined,{timeout:24000})
    output.audioProfile=true
    await footer.getByTitle('Пауза').click()
    await page.keyboard.press('Escape')
    await footer.getByTitle('Очередь').click()
    output.explanations=await page.locator('.mini .whyPick').count()
    await page.keyboard.press('Escape')
    stage='genre listing and shuffle'
    await page.locator('nav').getByText('Жанры',{exact:true}).click()
    await page.locator('.genreOpen').first().waitFor()
    output.genreTiles=await page.locator('.genreOpen').count()
    await page.locator('.genreOpen').first().click()
    output.largestGenre=Number(await page.locator('.pageTitle .count').innerText())
    await page.getByText('Слушать вперемешку',{exact:true}).click()
    await footer.getByTitle('Пауза').waitFor()
    await footer.getByTitle('Пауза').click()
    output.shuffle=await footer.getByTitle('Перемешать').evaluate(b=>b.classList.contains('on'))
    stage='timed lyrics'
    await page.locator('nav').getByText('Избранное',{exact:true}).click()
    const rows=page.locator('main .songStart')
    await rows.first().waitFor()
    const seed=await page.evaluate(async()=>{
      const [s]=await window.aurum.servers()
      const entries=(await window.aurum.stars(s.id)).sort((a,b)=>(b.at||0)-(a.at||0))
      for(const [i,t] of entries.slice(0,14).entries()){
        const row=document.querySelectorAll('main .songStart')[i]
        const data=await window.aurum.lyrics(s.id,t.key.slice(s.id.length+1),row.querySelector('.trackText span').innerText,row.querySelector('.trackText b').innerText)
        if(data.some(d=>d.synced&&d.lines.length>3))return i
      }
      return -1
    })
    if(seed>=0){
      await rows.nth(seed).click()
      if(!await footer.getByTitle('Пауза').count())await footer.getByTitle('Пауза').waitFor()
      await footer.getByTitle('Пауза').click()
      await footer.getByTitle('Текст трека').click()
      const lines=page.locator('.verseLines.timed button')
      await lines.first().waitFor()
      output.timedLines=await lines.count()
      await lines.nth(2).click()
      await page.waitForFunction(()=>document.querySelectorAll('.verseLines button')[2]?.classList.contains('singing'))
      output.lyricSeek=true
      stage='fullscreen lyrics'
      const position=Number(await bar.inputValue())
      await page.keyboard.press('F11')
      await page.locator('.fullLyrics .lyricSleeve canvas').waitFor()
      await page.waitForFunction(()=>{
        const node=document.querySelector('.fullLyrics .singing')
        if(!node)return false
        const b=node.getBoundingClientRect(),v=node.parentElement.getBoundingClientRect()
        return Math.abs(b.top+b.height/2-v.top-v.height/2)<4
      })
      output.fullLyrics=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen())
        &&!await page.locator('header,footer,.neonRail,.timeline,.verseHead,.caption').count()
      await page.keyboard.press('Space')
      await page.waitForTimeout(1500)
      await page.keyboard.press('Space')
      await page.keyboard.press('Escape')
      await footer.getByTitle('Играть').waitFor()
      output.playingThroughLyrics=Number(await bar.inputValue())>position+.3
      await page.keyboard.press('Escape')
    }
    output.discoveryDisabled=!(await page.evaluate(()=>window.aurum.nearby())).enabled
    output.passed=!!(output.artwork&&!output.savedLogin&&output.explanations>0&&output.genreTiles&&output.shuffle&&output.discoveryDisabled
      &&(seed<0||output.lyricSeek&&output.fullLyrics&&output.playingThroughLyrics))
  }catch{output.passed=false;output.stage=stage}
  finally{
    if(app){
      try{output.statuses=await app.evaluate(()=>globalThis.aurumReadOnlyReport?.())}catch{}
      await app.close().catch(()=>{})
    }
    if(profile.startsWith(join(base,'readonly-')))rmSync(profile,{recursive:true,force:true,maxRetries:7,retryDelay:400})
    output.profileRemoved=!existsSync(profile)
  }
  return output
}
