import { app, BrowserWindow, ipcMain, Menu, net, Notification, protocol, safeStorage, session, shell, powerMonitor, screen,dialog } from 'electron'
import {writeFile} from 'node:fs/promises'
import {summaryCsv} from '../src/speedLog'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { Nearby } from './nearby'
import type { NearbyStatus,TransferEvent,TransferData } from '../src/types'
import { Lan } from './lan'
import { Navidrome } from './navidrome'
import { demoResponse } from './demo'
import { GameMonitor } from './gameMonitor'
import { ForzaStream } from './forza'
import type { Bridge } from '../src/api'

const origin = 'aurum://app/'
protocol.registerSchemesAsPrivileged(['aurum','navmedia'].map(scheme => ({
  scheme, privileges: { standard:true, secure:true, supportFetchAPI:true, corsEnabled:true, stream:true }
})))
let win: BrowserWindow | undefined
const emit = (name:string, value:unknown) => {
  if (win && !win.isDestroyed()) win.webContents.send(name,value)
}
const lan = new Lan(s=>emit('lan-state',s), c=>emit('command',c))
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance',()=>{
    if (win?.isMinimized()) win.restore()
    win?.show()
    win?.focus()
  })
  app.on('before-quit',()=>lan.stop())
  app.on('window-all-closed',()=>app.quit())
  app.whenReady().then(start)
}
function start() {
  app.setAppUserModelId('music.aurum.player')
  Menu.setApplicationMenu(null)
  const library = new Navidrome(app.getPath('userData'), safeStorage, progress=>emit('catalog-progress',progress))
  session.defaultSession.setPermissionRequestHandler((_w,_p,callback)=>callback(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  protocol.handle('aurum', req=>{
    const url = new URL(req.url)
    const page = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    if (url.host !== 'app' || !/^(?:assets\/)?[a-zA-Z0-9_@.-]+\.(?:html|css|js|png|svg|mp3|woff2?)$/.test(page))
      return new Response(null,{status:404})
    if(page.endsWith('.mp3'))return demoResponse(page,req)
    return net.fetch(pathToFileURL(join(__dirname,'../dist',page)).href,{headers:req.headers})
  })
  protocol.handle('navmedia',req=>library.media(req))
  const replies=new Map<string,(result:boolean|TransferData)=>void>()
  const render=(event:TransferEvent)=>new Promise<TransferData|boolean>(resolve=>{
    const id=randomUUID()
    const timer=setTimeout(()=>{replies.delete(id);resolve(false)},8500)
    replies.set(id,value=>{clearTimeout(timer);replies.delete(id);resolve(value)})
    emit('transfer-event',{id,event})
  })
  let native: Notification|undefined
  function notify(request:NearbyStatus['pending']){
    native?.close();native=undefined
    if(!request||!win||win.isDestroyed())return
    if(app.commandLine.hasSwitch('mute-audio'))return
    shell.beep()
    if(!win.isFocused()&&Notification.isSupported()){
      native=new Notification({title:'Запрос на подключение',body:request.name+' хочет управлять музыкой в Aurum',silent:true})
      native.on('click',()=>{if(win?.isMinimized())win.restore();win?.show();win?.focus()})
      native.show()
    }
  }
  let manual=false
  const nearby=new Nearby(app.getPath('userData'),safeStorage,{
    status:s=>emit('lan-state',s),nearby:s=>emit('nearby-state',s),command:c=>emit('command',c),
    busy:()=>manual||lan.status().mode!=='off',render,notify
  })
  let revision=0
  async function refresh(force=false){
    const id=++revision
    const accounts=await library.accounts()
    if(id===revision)await nearby.configure(accounts,force)
  }
  async function manualSession<T>(run:()=>Promise<T>){
    manual=true;nearby.stop()
    try{return await run()}finally{manual=false}
  }
  const helperDir=app.isPackaged?join(process.resourcesPath,'native'):join(__dirname,'..','dist-native')
  const meter=new GameMonitor(join(helperDir,'Aurum.Meter.exe'),value=>emit('game-level',value))
  const driving=new ForzaStream(frame=>emit('drive-frame',frame))
  const stopInputs=()=>{meter.stop();driving.stop()}
  powerMonitor.on('resume',()=>void refresh(true))
  app.on('before-quit',()=>{revision++;void nearby.shutdown();native?.close();stopInputs()})
  const handlers: Omit<Bridge,'onStatus'|'onCommand'|'onTransfer'|'onNearby'|'onGameLevel'|'onDrive'|'onCatalogProgress'> = {
    watchDrive:async port=>driving.watch(port),
    speedSummary:async clear=>driving.summary(clear),
    saveSpeedSummary:async()=>{
      const current=driving.summary()
      if(!current.length||!win)return 'empty'
      const result=await dialog.showSaveDialog(win,{
        title:'Сохранить замеры по классам',defaultPath:'Aurum-Forza-'+new Date().toISOString().slice(0,10)+'.csv',
        filters:[{name:'Таблица CSV',extensions:['csv']}]
      })
      if(result.canceled||!result.filePath)return 'cancel'
      if(!result.filePath.toLowerCase().endsWith('.csv'))throw Error('Нужно расширение .csv')
      await writeFile(result.filePath,summaryCsv(current),'utf8')
      return 'saved'
    },
    gameApps:()=>meter.list(),
    watchGame:async name=>meter.watch(name),
    servers: async ()=>library.list(),
    save: async c=>{const s=await library.save(c);void refresh();return s},
    enable: async (id,b)=>{library.enable(id,b);await refresh()},
    remove: async id=>{library.remove(id);await refresh()},
    library: async id=>{try{return await library.catalog(id)}finally{void refresh()}},
    playlists: id=>library.playlists(id), playlist: (id,p)=>library.playlist(id,p),
    lyrics: (id,t,a,n)=>library.lyrics(id,t,a,n),
    star: (id,t,b)=>library.star(id,t,b), stars:id=>library.stars(id), scrobble: (id,t,b)=>library.scrobble(id,t,b),
    nearby:async ()=>nearby.info(), device:a=>nearby.action(a), transfer:r=>nearby.move(r),
    transferred:async (id,v)=>{replies.get(id)?.(v)},
    host: ()=>manualSession(()=>lan.host()),connect: (a,c)=>manualSession(()=>lan.connect(a,c)),
    stop:async ()=>{nearby.stop();lan.stop()},
    status:async ()=>nearby.paired?nearby.status():lan.status(),
    send:async c=>nearby.paired?nearby.send(c):lan.send(c),
    publish:async s=>{nearby.publish(s);lan.publish(s)},
    window: async action=>{
      if (!win) return
      if (action==='close') win.close()
      if (action==='minimize') win.minimize()
      if (action==='maximize') win.isMaximized() ? win.unmaximize() : win.maximize()
      if (action==='fullscreen'||action==='windowed') win.setFullScreen(action==='fullscreen')
    }
  }
  for (const [name,handler] of Object.entries(handlers)) {
    ipcMain.handle(name, (event,...args)=>{
      if (!win || event.senderFrame !== win.webContents.mainFrame || event.senderFrame?.url !== origin)
        throw new Error('Недоступно')
      return Reflect.apply(handler,null,args)
    })
  }
  // Keep isolated, muted UI checks on a spare monitor from the first frame.
  // No focus, taskbar entry, or fallback onto the primary display.
  const secondary=process.env.AURUM_E2E_MONITOR==='left'&&app.commandLine.hasSwitch('mute-audio')&&app.commandLine.hasSwitch('user-data-dir')
  const testDisplay=secondary?screen.getAllDisplays().filter(d=>d.id!==screen.getPrimaryDisplay().id)
    .sort((a,b)=>a.bounds.x-b.bounds.x)[0]?.workArea:undefined
  const width=1330,height=850
  const position=testDisplay?{x:testDisplay.x+Math.max(0,Math.floor((testDisplay.width-width)/2)),
    y:testDisplay.y+Math.max(0,Math.floor((testDisplay.height-height)/2))}:{}
  win = new BrowserWindow({
    title:'Aurum', width, height, minWidth:940, minHeight:640, show:false, ...position,
    ...(secondary?{focusable:false,skipTaskbar:true}:{}),
    frame:false, backgroundColor:'#09110f', icon:join(__dirname,'../dist/icon.png'),
    webPreferences:{ preload:join(__dirname,'preload.cjs'), sandbox:true, contextIsolation:true, nodeIntegration:false,
      webSecurity:true, webviewTag:false, devTools:!app.isPackaged }
  })
  win.webContents.on('render-process-gone',stopInputs)
  win.webContents.on('did-start-loading',stopInputs)
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate', e=>e.preventDefault())
  win.webContents.on('will-attach-webview',e=>e.preventDefault())
  win.once('ready-to-show',()=>{
    if(!secondary)win?.show()
    else if(testDisplay)win?.showInactive()
  })
  win.loadURL(origin)
}
