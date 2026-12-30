import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../src/api'

function subscribe<T>(name: string, fn: (s:T)=>void) {
  const receive = (_event: unknown, value:T) => fn(value)
  ipcRenderer.on(name, receive)
  return () => { ipcRenderer.removeListener(name, receive) }
}
const bridge: Bridge = {
  watchDrive:port=>ipcRenderer.invoke('watchDrive',port),
  speedSummary:clear=>ipcRenderer.invoke('speedSummary',clear),
  saveSpeedSummary:()=>ipcRenderer.invoke('saveSpeedSummary'),
  onDrive:fn=>subscribe('drive-frame',fn),
  gameApps:()=>ipcRenderer.invoke('gameApps'),
  watchGame:app=>ipcRenderer.invoke('watchGame',app),
  onGameLevel:fn=>subscribe('game-level',fn),
  servers: ()=>ipcRenderer.invoke('servers'),
  save: c=>ipcRenderer.invoke('save',c),
  enable: (id,b)=>ipcRenderer.invoke('enable', id,b),
  remove: id=>ipcRenderer.invoke('remove', id),
  library: id=>ipcRenderer.invoke('library', id),
  onCatalogProgress: fn=>subscribe('catalog-progress',fn),
  lyrics: (id,t,a,n)=>ipcRenderer.invoke('lyrics',id,t,a,n),
  playlists: id=>ipcRenderer.invoke('playlists', id),
  playlist: (id,p)=>ipcRenderer.invoke('playlist', id,p),
  star: (id,t,b)=>ipcRenderer.invoke('star',id,t,b),
  stars: id=>ipcRenderer.invoke('stars',id),
  scrobble: (id,t,b)=>ipcRenderer.invoke('scrobble',id,t,b),
  nearby: ()=>ipcRenderer.invoke('nearby'),
  device: action=>ipcRenderer.invoke('device',action),
  transfer: request=>ipcRenderer.invoke('transfer',request),
  transferred: (id,result)=>ipcRenderer.invoke('transferred',id,result),
  onTransfer: fn=>subscribe('transfer-event',fn),
  onNearby: fn=>subscribe('nearby-state',fn),
  host: ()=>ipcRenderer.invoke('host'),
  connect: (address,code)=>ipcRenderer.invoke('connect',address,code),
  stop: ()=>ipcRenderer.invoke('stop'),
  status: ()=>ipcRenderer.invoke('status'),
  publish: state=>ipcRenderer.invoke('publish',state),
  send: cmd=>ipcRenderer.invoke('send',cmd),
  onStatus: fn=>subscribe('lan-state',fn),
  onCommand: fn=>subscribe('command',fn),
  window: action=>ipcRenderer.invoke('window',action),
}
contextBridge.exposeInMainWorld('aurum', bridge)
