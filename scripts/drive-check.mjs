// Real renderer, IPC, UDP receiver and WebAudio processor. The default
// test owns an isolated localhost UDP port. --live-forza only receives.
import { _electron } from 'playwright-core'
import { mkdtempSync,mkdirSync,rmSync,readFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root=resolve('.test-data')
mkdirSync(root,{recursive:true})
const folder=mkdtempSync(join(root,'drive-'))
const target=process.env.AURUM_TEST_EXE
const live=process.argv.includes('--live-forza')
const library=process.argv.includes('--servers')
const classes=process.argv.includes('--classes')
const overdrive=process.argv.includes('--overdrive')
const replay=process.argv.find(arg=>arg.startsWith('--replay='))?.slice(9)
const screen=process.argv.includes('--screenshots')
let app,p,interval,sender,other
const errors=[]
async function open(exe=target){
  app=await _electron.launch({executablePath:exe||resolve('node_modules/electron/dist/electron.exe'),
    args:[...(exe?[]:['.']),'--mute-audio','--user-data-dir='+folder]})
  p=await app.firstWindow()
  p.setDefaultTimeout(12500)
  if(process.env.AURUM_E2E_MONITOR==='left')assert.ok(await app.evaluate(({BrowserWindow,screen})=>{
    const w=BrowserWindow.getAllWindows()[0]
    return !w.isFocusable()&&screen.getDisplayMatching(w.getBounds()).id!==screen.getPrimaryDisplay().id
  }))
  p.on('pageerror',e=>errors.push(String(e)))
  await p.locator('.preview,footer').first().waitFor()
  await p.evaluate(checkExit=>{
    window.telemetry=[];window.metrics=[];window.gameSound=0
    // Test only. Put one channel before and after the output routes in a
    // single buffer so we can inspect transitions sample by sample without
    // saving any audio. The only input here is the bundled demo.
    if(checkExit){
      let head,measuring=false
      const connect=AudioNode.prototype.connect
      AudioNode.prototype.connect=function(destination,...args){
        if(!head&&this instanceof AnalyserNode&&destination instanceof GainNode)head=this
        if(head&&this instanceof GainNode&&destination===this.context.destination&&!measuring){
          measuring=true
          const c=this.context,merge=c.createChannelMerger(2)
          for(const [index,bus] of [head,this].entries()){
            const split=c.createChannelSplitter(2)
            connect.call(bus,split)
            connect.call(split,merge,0,index)
          }
          const probe=c.createScriptProcessor(1024,2,1)
          probe.onaudioprocess=e=>{
            if(!window.exitLevels)return
            const x=e.inputBuffer.getChannelData(0),y=e.inputBuffer.getChannelData(1)
            let n=0,min=Infinity,max=0
            for(let i=0;i<x.length;i++){
              if(Math.abs(x[i])<.025)continue
              const v=Math.abs(y[i]/x[i])
              n++
              min=Math.min(min,v);max=Math.max(max,v)
            }
            if(n)window.exitLevels.push({n,min,max})
          }
          connect.call(merge,probe)
          connect.call(probe,c.destination)
          window.exitProbe=probe
        }
        return connect.call(this,destination,...args)
      }
    }
    window.aurum.onDrive(data=>window.telemetry.push(data))
    window.aurum.onGameLevel(()=>window.gameSound++)
    const Original=window.AudioWorkletNode
    window.AudioWorkletNode=class extends Original{
      constructor(ctx,key,options){
        super(ctx,key,options)
        if(key==='aurum-game'){
          this.port.addEventListener('message',e=>window.metrics.push({...e.data,at:Date.now()}))
          this.port.start()
        }
      }
    }
  },overdrive)
  if(library)return
  if(await p.locator('.preview').isVisible())await p.locator('.preview').click()
  await p.locator('.songStart').filter({hasText:'Solar Drift'}).click()
  await p.locator('footer').getByTitle('Пауза').waitFor()
  await p.locator('footer').getByTitle('Повтор выключен').click()
  await p.locator('footer').getByTitle('Повтор очереди').click()
  await panel().click()
}
const panel=()=>p.locator('footer').getByTitle('Игровой баланс')
const speedTab=()=>p.getByRole('button',{name:'По скорости',exact:true})
const toggle=()=>p.getByRole('switch',{name:'Музыка по скорости'})
const soundTab=()=>p.getByRole('button',{name:'По звуку',exact:true})
const audioToggle=()=>p.getByRole('switch',{name:'Автоматический баланс'})
const cfg=()=>p.getByTitle('Настроить Data Out')
const slider=name=>p.getByRole('slider',{name,exact:true})
const raw=()=>p.evaluate(()=>[window.telemetry.at(-1),window.metrics.at(-1)])
const resize=(width,height)=>app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(...size),[width,height])
const snap=async label=>{
  if(!screen)return
  await p.mouse.move(70,80)
  await delay(330)
  await p.screenshot({path:join(root,'speed-'+label+'.png')})
}
const fits=async()=>{
  const sizes=await p.locator('.modal').evaluate(x=>[x.scrollHeight-x.clientHeight,x.scrollWidth-x.clientWidth])
  assert.deepEqual(sizes,[0,0],'Content must fit the dialog')
}
async function status(state){
  await p.waitForFunction(state=>window.telemetry.at(-1)?.status===state,state)
}
async function gain(low,high){
  await p.waitForFunction(([low,high])=>{
    const s=window.metrics.at(-1)
    return s&&s.driveDb>=low&&s.driveDb<=high&&s.music>.01
  },[low,high])
  return (await raw())[1]
}
async function checkLive(){
  await speedTab().click()
  await toggle().click()
  await status('driving')
  await p.mouse.move(65,40)
  const recorded=await p.locator('footer').getByLabel('Громкость').inputValue()
  for(let i=0;i<10;i++){
    await delay(1700)
    const [frame,s]=await raw()
    console.log('FH6',frame.status,frame.kmh==null?'-':frame.kmh.toFixed(1),s?.driveDb?.toFixed(2),'dB')
    if(screen&&frame.status==='driving'&&[1,4,8].includes(i))await snap('live-'+i)
    if(i===5){
      await soundTab().click()
      await audioToggle().click()
      await speedTab().click()
    }
  }
  const metrics=await p.evaluate(()=>({
    driving:window.telemetry.filter(t=>t.status==='driving').length,
    sound:window.gameSound,
    active:window.metrics.filter(m=>Math.abs(m.driveDb)>.1&&m.music>.005).length,
    frequency:window.metrics.filter(m=>m.state==='tracking').length,
    speeds:window.telemetry.filter(f=>f.kmh!==null).map(f=>f.kmh),
    stable:window.metrics.every(m=>m.driveDb<=0&&m.driveDb>=-12.001&&m.output<=1.001)
  }))
  const {speeds,...result}=metrics
  console.log('Live Forza',result,{min:Math.round(Math.min(...speeds)),max:Math.round(Math.max(...speeds))})
  assert.ok(result.driving>20&&result.stable&&result.sound>0)
  assert.equal(await p.locator('footer').getByLabel('Громкость').inputValue(),recorded)
  await fits()
}
async function freeSocket(){
  const s=createSocket('udp4')
  s.bind(0,'127.0.0.1')
  await once(s,'listening')
  return s
}
const release=async s=>{if(s){const closed=once(s,'close');s.close();await closed}}
async function setPort(port){
  await cfg().click()
  await p.locator('#drivePort').fill(String(port))
  await p.getByRole('button',{name:'Готово'}).click()
}
let stamp=0
function send(port,kmh,valid=true,id=0,pi=0){
  clearInterval(interval)
  interval=setInterval(()=>{
    const packet=Buffer.alloc(valid?324:311)
    packet.writeInt32LE(kmh===null?0:1,0)
    packet.writeUInt32LE(stamp=(stamp+25)>>>0,4)
    packet.writeInt32LE(id,216);packet.writeInt32LE(pi,220)
    packet.writeFloatLE((kmh??0)/3.6,256)
    sender.send(packet,port,'127.0.0.1')
  },25)
}
async function prepareUpgrade(){
  await open(process.env.AURUM_UPGRADE_FROM)
  await speedTab().click()
  await p.getByRole('button',{name:'За стеклом',exact:true}).click()
  await slider('Тише на остановке').press('ArrowUp')
  await slider('Полная громкость').press('ArrowUp')
  await p.getByRole('button',{name:'Классы',exact:true}).click()
  await p.getByRole('button',{name:'Класс S2',exact:true}).click()
  await slider('Порог для S2').press('ArrowUp')
  await p.getByTitle('К настройке скорости').click()
  await setPort(21109)
  const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('gameDrive')))
  assert.equal(saved.overdrive,undefined,'Pass the previous 1.5 build for this migration check')
  assert.equal(saved.byClass.S2,180)
  assert.equal(saved.fullSpeed,170)
  assert.equal(saved.port,21109)
  await app.close();app=undefined
}
async function checkOverdrive(){
  const btn=name=>p.getByRole('button',{name,exact:true})
  const power=()=>p.getByRole('switch',{name:'Overdrive'})
  const volume=()=>p.locator('footer').getByLabel('Громкость').inputValue()
  const initial='0.3'
  await speedTab().click()
  assert.equal(await power().getAttribute('aria-checked'),'false')
  if(process.env.AURUM_UPGRADE_FROM){
    assert.equal(await slider('Полная громкость').inputValue(),'170')
    assert.equal(await slider('Тише на остановке').inputValue(),'13')
    assert.equal(await btn('За стеклом').getAttribute('aria-pressed'),'true')
    await cfg().click()
    assert.equal(await p.locator('#drivePort').inputValue(),'21109')
    await btn('Готово').click()
    await p.getByTitle('Сбросить параметры скорости').click()
    await btn('Классы').click()
    await btn('Класс S2').click()
    assert.equal(await slider('Порог для S2').inputValue(),'180')
    await p.getByTitle('Сбросить порог S2').click()
    await p.getByTitle('К настройке скорости').click()
    console.log('PASS 1.5 port, class profile, global speed, style and depth migrated with Overdrive off')
  }
  await fits()
  other=await freeSocket()
  const port=other.address().port
  await release(other);other=undefined
  await setPort(port)
  await toggle().click()
  await status('ready')
  sender=await freeSocket()
  const s1=n=>send(port,n,true,4,800)
  s1(240)
  await p.locator('[data-group="S1"]').waitFor()
  await gain(0,0)
  await snap('overdrive-off')
  await power().click()
  await fits()
  await p.getByText('+6 дБ на 240 км/ч.',{exact:true}).waitFor()
  assert.equal(await btn('+6 дБ').getAttribute('aria-pressed'),'true')
  assert.equal(await btn('+50%').getAttribute('aria-pressed'),'true')
  await gain(5.98,6)
  await snap('overdrive-s1')
  s1(160)
  await gain(0,.01)
  s1(200)
  await gain(2.98,3.01)
  await snap('overdrive-half')
  await p.waitForFunction(()=>window.metrics.slice(-4).some(v=>v.driveDb>2.9&&v.output>v.music*1.35))
  await btn('+9 дБ').click()
  await btn('+25%').click()
  await gain(8.99,9)
  // The old trim ramp could outrun Overdrive on exit and briefly lift
  // 21.24% to almost 50% instead of stopping at the unlocked 30% level.
  const trim=p.getByLabel('Поправка в дБ',{exact:true})
  await trim.fill('-12')
  await trim.press('Enter')
  await p.waitForFunction(()=>{
    const m=window.metrics.at(-1)
    return m.music>.01&&Math.abs(m.output/m.music-10**(-3/20))<.001
  })
  await p.evaluate(()=>{window.exitLevels=[]})
  await p.waitForFunction(()=>window.exitLevels.some(v=>Math.abs(v.max-.21238)<.0002))
  await toggle().click()
  await p.waitForFunction(()=>window.exitLevels.some(v=>Math.abs(v.min-.3)<.0001))
  await delay(120)
  const exit=await p.evaluate(()=>{
    const data=window.exitLevels
    window.exitLevels=null
    return {samples:data.reduce((n,x)=>n+x.n,0),min:Math.min(...data.map(x=>x.min)),max:Math.max(...data.map(x=>x.max))}
  })
  assert.ok(exit.samples>1500&&exit.min>.211&&exit.max<.3005,JSON.stringify(exit))
  assert.equal(await volume(),'0.3')
  console.log('PASS exit at +9 dB speed and −12 dB trim, actual sample gains',exit)
  await toggle().click()
  await btn('Сбросить поправку до 0 дБ').click()
  await gain(8.99,9)
  await resize(944,642)
  await fits()
  await snap('overdrive-compact')
  send(port,200,true,5,835)
  await p.locator('[data-group="S2"]').waitFor()
  await p.getByText('+9 дБ на 212,5 км/ч.',{exact:true}).waitFor()
  await gain(7.10,7.16)
  await btn('Классы').click()
  await p.locator('.classBoost').filter({hasText:'+9 дБ на 212,5 км/ч'}).waitFor()
  await btn('Класс D').click()
  await p.locator('.classBoost').filter({hasText:'+9 дБ на 112,5 км/ч'}).waitFor()
  await fits()
  await snap('overdrive-classes')
  await p.getByTitle('К настройке скорости').click()
  await p.getByText('+9 дБ на 212,5 км/ч.',{exact:true}).waitFor()
  await btn('+3 дБ').click()
  await btn('+100%').click()
  send(port,340,true,5,835)
  await gain(2.99,3)
  await slider('Полная громкость').press('ArrowUp')
  await p.getByText('+3 дБ на 360 км/ч.',{exact:true}).waitFor()
  await btn('+75%').click()
  await power().click()
  await gain(0,0)
  await power().click()
  await gain(2.99,3)
  await app.close();app=undefined
  await open()
  await p.locator('[data-group="S2"]').waitFor()
  assert.equal(await power().getAttribute('aria-checked'),'true')
  assert.equal(await btn('+3 дБ').getAttribute('aria-pressed'),'true')
  assert.equal(await btn('+75%').getAttribute('aria-pressed'),'true')
  await gain(2.99,3)
  send(port,null)
  await status('menu')
  await gain(0,0)
  s1(300)
  await gain(2.99,3)
  clearInterval(interval)
  await status('lost')
  await gain(0,0)
  await toggle().click()
  await p.getByTitle('Сбросить параметры скорости').click()
  assert.equal(await power().getAttribute('aria-checked'),'false')
  await power().click()
  assert.equal(await btn('+6 дБ').getAttribute('aria-pressed'),'true')
  assert.equal(await btn('+50%').getAttribute('aria-pressed'),'true')
  await btn('Тест-драйв').click()
  await gain(-12,-9)
  await gain(6,6)
  await btn('Закончить').click()
  await p.waitForFunction(()=>document.querySelector('[data-speed-db]')?.dataset.speedDb==='')
  const stats=await p.evaluate(()=>({
    peak:Math.max(...window.metrics.map(s=>s.output)),
    reached:Math.max(...window.metrics.map(s=>s.driveDb)),
    game:window.gameSound
  }))
  assert.ok(stats.peak<=1.00001&&stats.reached===6&&stats.game===0)
  assert.equal(await volume(),initial)
  console.log('PASS Overdrive S1, S2, custom speed, all levels/ranges, opt-in, unity, gain, restart, menu, dropout, reset and trial',stats)
}
async function checkClasses(){
  const btn=name=>p.getByRole('button',{name,exact:true})
  const logs=()=>p.evaluate(()=>window.aurum.speedSummary())
  const profiles=()=>p.getByRole('switch',{name:'Порог по классу'})
  const close=()=>p.getByTitle('К настройке скорости').click()
  await speedTab().click()
  await btn('За стеклом').click()
  await btn('Классы').click()
  await fits()
  await snap('classes-start')
  assert.equal(await profiles().getAttribute('aria-checked'),'true')
  for(const name of ['D','C','B','A','S1','S2','R','X'])await btn('Класс '+name).click()
  await btn('Класс S2').click()
  await close()
  await btn('Тест-драйв').click()
  await gain(-12.1,-10)
  await snap('muffled')
  await btn('Закончить').click()
  assert.deepEqual(await logs(),[])
  other=await freeSocket()
  const port=other.address().port
  await release(other);other=undefined
  await setPort(port)
  await toggle().click()
  await status('ready')
  sender=await freeSocket()
  // Replay only relative time, class, PI and speed, on the private test
  // port. Simulated time is accelerated here to exercise suggestions.
  const data=replay?readFileSync(resolve(replay),'utf8').trim().split(/\r?\n/).slice(1).map(l=>{
    const [ts,part,c,pi,v]=l.replaceAll(',','.').split(';')
    assert.equal(c,'S2')
    return [Math.round(Number(ts)*1000)+Number(part)*1000,Number(v),Number(pi)]
  }):Array.from({length:3001},(_,i)=>[i*50,Math.round(158+63*Math.sin(i/120)+26*Math.cos(i/73)),835])
  for(let i=0;i<data.length;i++){
    const [tick,v,pi]=data[i],packet=Buffer.alloc(324)
    packet.writeInt32LE(1);packet.writeUInt32LE(stamp=tick,4)
    packet.writeInt32LE(5,216);packet.writeInt32LE(pi,220)
    packet.writeFloatLE(v/3.6,256)
    sender.send(packet,port,'127.0.0.1')
    if(i%18===0)await delay(5)
  }
  await delay(190)
  const stat=(await logs())[0]
  assert.equal(stat.group,'S2')
  assert.ok(stat.moving>119&&stat.suggestion>0)
  console.log('S2 replay',stat.moving,stat.movingMean,stat.peak,stat.suggestion,stat.above160,stat.above210)
  if(replay){
    await btn('Классы').click()
    await btn('Класс S2').click()
    await p.locator('.classCaption').filter({hasText:'в движении'}).waitFor()
    await snap('recorded-S2')
    await fits()
    await close()
  }
  send(port,152,true,5,835)
  await p.locator('[data-group="S2"]').waitFor()
  await p.waitForFunction(()=>document.querySelector('[data-kmh]')?.dataset.kmh==='152')
  assert.equal(await slider('Полная громкость').inputValue(),'170')
  await gain(-2.2,-.4)
  await snap('auto-S2')
  await fits()
  await btn('Классы').click()
  await p.locator('.classSuggest button').waitFor()
  await snap('class-summary')
  await fits()
  await slider('Порог для S2').press('End')
  await p.locator('.classSuggest button').click()
  assert.ok(Number(await slider('Порог для S2').inputValue())<320)
  await p.getByTitle('Сбросить порог S2').click()
  await slider('Порог для S2').press('ArrowRight')
  assert.equal(await slider('Порог для S2').inputValue(),'180')
  await resize(944,642)
  await snap('classes-small')
  await fits()
  await close()
  await gain(-3.1,-2)
  await snap('auto-small')
  await fits()
  send(port,152,true,3,700)
  await p.locator('[data-group="A"]').waitFor()
  assert.equal(await slider('Полная громкость').inputValue(),'140')
  await gain(-.03,0)
  await slider('Полная громкость').press('ArrowDown')
  await btn('Классы').click()
  await btn('Класс S2').click()
  assert.equal(await slider('Порог для S2').inputValue(),'180')
  const csv=join(folder,'stats.csv')
  // Intercept the file picker, never show an OS dialog on the user's display.
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},csv)
  await btn('CSV').click()
  await p.getByText('Сводка сохранена').waitFor()
  const body=readFileSync(csv,'utf8')
  assert.ok(body.includes('S2;835;')&&body.includes('A;700;')&&!body.includes('127.0.0.1'))
  await profiles().click()
  await close()
  assert.equal(await slider('Полная громкость').inputValue(),'160')
  await btn('Классы').click()
  await profiles().click()
  await close()
  assert.equal(await slider('Полная громкость').inputValue(),'130')
  await app.close();app=undefined
  await open()
  await p.locator('[data-group="A"]').waitFor()
  assert.equal(await slider('Полная громкость').inputValue(),'130')
  assert.equal(await btn('За стеклом').getAttribute('aria-pressed'),'true')
  assert.ok((await logs()).every(s=>s.group==='A'))
  send(port,150,true,5,835)
  await p.locator('[data-group="S2"]').waitFor()
  assert.equal(await slider('Полная громкость').inputValue(),'180')
  await toggle().click()
  clearInterval(interval)
  await btn('Классы').click()
  await btn('Очистить').click()
  await btn('Подтвердить').click()
  assert.deepEqual(await logs(),[])
  console.log('PASS all classes, telemetry, independent profiles, class switching in DSP, summary, recommendation, local CSV, clear and restart')
}
async function checkSynthetic(){
  const f=p.locator('footer'),level='0.3'
  assert.equal(await audioToggle().getAttribute('aria-checked'),'false')
  await snap('audio')
  await speedTab().click()
  assert.equal(await toggle().getAttribute('aria-checked'),'false')
  await snap('off')
  await cfg().click()
  assert.equal(await p.locator('#drivePort').inputValue(),'20055')
  await snap('setup')
  await p.locator('#drivePort').fill('5250')
  assert.equal(await p.getByRole('button',{name:'Готово'}).isDisabled(),true)
  other=await freeSocket()
  const port=other.address().port
  await p.locator('#drivePort').fill(String(port))
  await p.getByRole('button',{name:'Готово'}).click()
  await toggle().click()
  await status('busy')
  await snap('busy')
  await release(other);other=undefined
  await status('ready')
  sender=await freeSocket()
  send(port,80,false)
  await status('format')
  send(port,0)
  await status('driving')
  await gain(-12.01,-11.8)
  const quiet=(await raw())[1]
  assert.ok(quiet.output<quiet.music*.32)
  assert.equal(await p.evaluate(()=>window.gameSound),0,'speed mode alone does not read Windows audio sessions')
  await snap('zero')
  send(port,88)
  await gain(-8.6,-7.2)
  await snap('cruise')
  await resize(944,642)
  await snap('small')
  await fits()
  await soundTab().click()
  await snap('audio-small')
  await fits()
  await speedTab().click()
  await p.keyboard.press('Escape')
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].minimize())
  send(port,201)
  await delay(3400)
  const [pkt,loud]=await raw()
  assert.ok(Math.abs(pkt.kmh-201)<.1)
  assert.ok(Math.abs(loud.driveDb)<.05)
  assert.ok(Math.abs(loud.output-loud.music)<.00001)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].restore())
  await panel().click()
  assert.equal(await toggle().getAttribute('aria-checked'),'true')
  await snap('fast')
  await slider('Полная громкость').press('End')
  assert.equal(await slider('Полная громкость').inputValue(),'320')
  await gain(-8,-5.7)
  await slider('Тише на остановке').press('Home')
  await p.getByRole('button',{name:'Только громкость'}).click()
  send(port,0)
  await gain(-4.05,-3.95)
  send(port,null)
  await status('menu')
  await gain(-.05,0)
  send(port,1)
  await gain(-4.05,-3.8)
  clearInterval(interval)
  await status('lost')
  await gain(-.05,0)
  assert.equal(await f.getByLabel('Громкость').inputValue(),level)
  console.log('UDP conflict, retry, format, stop, acceleration, minimized, brake, adjustment, pause and timeout OK')
  await toggle().click()
  await p.getByRole('button',{name:'Тест-драйв',exact:true}).click()
  await p.locator('.speedStatus').filter({hasText:'демо'}).waitFor()
  await gain(-4.1,-3.1)
  await p.getByRole('button',{name:'Закончить'}).click()
  await snap('trial-end')
  await toggle().click()
  await status('ready')
  // Change to a second free port with the receiver running, verify the
  // first socket is gone, and switch back while datagrams are arriving.
  other=await freeSocket()
  const second=other.address().port
  await release(other);other=undefined
  await setPort(second)
  await p.waitForFunction(port=>window.telemetry.at(-1)?.port===port&&window.telemetry.at(-1)?.status==='ready',second)
  send(second,112)
  await status('driving')
  assert.ok(Math.abs((await raw())[0].kmh-112)<.01)
  other=createSocket('udp4')
  other.bind(port,'127.0.0.1')
  await once(other,'listening')
  await release(other);other=undefined
  await setPort(port)
  await p.waitForFunction(port=>window.telemetry.at(-1)?.port===port&&window.telemetry.at(-1)?.status==='ready',port)
  await p.getByRole('button',{name:'Тест-драйв',exact:true}).click()
  await snap('trial')
  send(port,50)
  await status('driving')
  await p.locator('.liveSpeed').waitFor()
  assert.equal(await p.getByRole('button',{name:'Закончить'}).count(),0)
  await p.keyboard.press('Escape')
  await f.getByTitle('Пауза').click()
  await delay(500)
  const test=createSocket('udp4')
  test.bind(port,'127.0.0.1')
  await once(test,'listening')
  await release(test)
  await app.close();app=undefined
  await open()
  assert.equal(await toggle().getAttribute('aria-checked'),'true')
  await status('driving')
  assert.equal(await slider('Полная громкость').inputValue(),'320')
  assert.equal(await slider('Тише на остановке').inputValue(),'4')
  assert.equal(await p.getByRole('button',{name:'Только громкость'}).getAttribute('aria-pressed'),'true')
  await p.getByTitle('Сбросить параметры скорости').click()
  assert.equal(await slider('Полная громкость').inputValue(),'160')
  assert.equal(await slider('Тише на остановке').inputValue(),'12')
  await toggle().click()
  console.log('Trial, live takeover, port changes, socket lifecycle, persisted port, style, settings and reset OK')
}
// The two isolated music servers expose the same names under different
// identities. Carry the parked-car attenuation through an actual source
// change and a seek, then let an accelerated section play in My Wave.
async function checkServers(){
  const {startNavidrome}=await import('./navidrome-local.mjs')
  const servers=[]
  try{
    for(let i=0;i<2;i++){
      const instance=await startNavidrome()
      servers.push(instance)
      const {url,username,password}=instance.credentials
      if(i){
        await p.locator('aside').getByTitle('Добавить сервер').click()
        await p.getByRole('dialog').getByRole('button',{name:'Добавить сервер'}).click()
        await p.locator('form.login').getByPlaceholder('Например, Дом').fill('Вторая библиотека')
      }
      await p.locator('#host').fill(url)
      await p.locator('#user').fill(username)
      await p.locator('#pass').fill(password)
      await p.locator('.enter').click()
      await p.waitForFunction(count=>{
        const sizes=[...document.querySelectorAll('.sources button small')]
        return sizes.length===count&&sizes.every(x=>Number(x.textContent)>0)
      },i+1)
    }
    await p.locator('nav').getByRole('button',{name:'Медиатека',exact:true}).click()
    const records=p.locator('main .song')
    const label=p.locator('.tag').filter({hasText:'Вторая библиотека'})
    const first=records.filter({hasNot:label}),second=records.filter({has:label})
    assert.equal(await first.count(),servers[0].tracks.length)
    assert.equal(await second.count(),servers[1].tracks.length)
    await first.locator('.songStart').first().click()
    const footer=p.locator('footer')
    await footer.getByTitle('Пауза').waitFor()
    const level='0.3'
    await panel().click()
    await speedTab().click()
    other=await freeSocket()
    const port=other.address().port
    await release(other);other=undefined
    await setPort(port)
    await p.getByRole('button',{name:'Только громкость'}).click()
    await toggle().click()
    await status('ready')
    sender=await freeSocket()
    send(port,0)
    await gain(-12.01,-11.99)
    await p.keyboard.press('Escape')
    const source=await footer.locator('.now b').innerText()
    const next=second.filter({hasNotText:source}).first()
    const destination=await next.locator('.trackText b').innerText()
    assert.notEqual(source,destination)
    await p.evaluate(()=>{window.metrics.length=0})
    await next.locator('.songStart').click()
    await footer.locator('.now b').filter({hasText:destination}).waitFor()
    await footer.getByTitle('Пауза').waitFor()
    await delay(700)
    const position=footer.getByLabel('Позиция')
    const box=await position.boundingBox()
    await position.click({position:{x:box.width*.35,y:box.height/2}})
    await delay(1050)
    const cuts=await p.evaluate(()=>window.metrics.filter(m=>m.music>.01).map(m=>m.driveDb))
    assert.ok(cuts.length>6&&Math.max(...cuts)< -11.9,'Volume changed on track transition or seek '+JSON.stringify(cuts))
    await p.locator('nav').getByRole('button',{name:'Главная',exact:true}).click()
    await p.locator('.waveIntro .primary').click()
    await footer.getByTitle('Пауза').waitFor()
    send(port,180)
    const high=await gain(-.03,0)
    assert.ok(Math.abs(high.music-high.output)<.001)
    send(port,0)
    await gain(-12.01,-11.99)
    assert.equal(await footer.getByLabel('Громкость').inputValue(),level)
    await footer.getByTitle('Пауза').click()
    console.log('PASS stable attenuation across two Navidrome servers, seek, acceleration and braking in My Wave')
  }finally{
    await app?.close();app=undefined
    for(const s of servers)await s.close()
  }
}
try{
  if(overdrive&&process.env.AURUM_UPGRADE_FROM)await prepareUpgrade()
  await open()
  if(overdrive)await checkOverdrive()
  else if(classes)await checkClasses()
  else if(library)await checkServers()
  else if(live)await checkLive()
  else await checkSynthetic()
  assert.deepEqual(errors,[])
  console.log('PASS drive mode',library?'two isolated libraries':live?'real Forza':'test datagrams')
}catch(e){
  if(p&&!p.isClosed())console.error('Drive state',await raw().catch(()=>null),errors)
  throw e
}finally{
  clearInterval(interval)
  await release(sender)
  await release(other)
  await app?.close()
  if(folder.startsWith(join(root,'drive-')))rmSync(folder,{recursive:true,force:true,maxRetries:10,retryDelay:300})
}
