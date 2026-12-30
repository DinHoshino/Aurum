import type { Track } from './types'

export const demo:Track[]=[
  ['horizon','Solar Drift','Aurum • 01','Synthwave','city.png',105],
  ['tide','Jade Tide','Aurum • 02','Chillhop','tide.svg',76],
  ['rush','Redline','Aurum • 03','Breakbeat','rush.svg',148],
].map(([id,title,album,genre,art,bpm])=>({
  key:'demo:'+id,id:String(id),serverId:'demo', title:String(title),album:String(album),genre:String(genre),
  artist:'Aurum Sessions',coverArt:String(art),bpm:Number(bpm),duration:24,suffix:'mp3',
}))
export const fallback='/city.png'
export function cover(t?:Pick<Track,'serverId'|'coverArt'>,size=500) {
  if(!t?.coverArt) return fallback
  if(t.serverId==='demo') return '/'+t.coverArt
  return 'navmedia://cover/'+encodeURIComponent(t.serverId)+'/'+encodeURIComponent(t.coverArt)+'?size='+size
}
export function stream(t:Track) {
  if(t.serverId==='demo') return '/'+t.id+'.mp3'
  return 'navmedia://stream/'+encodeURIComponent(t.serverId)+'/'+encodeURIComponent(t.id)
}
export function time(seconds:number){
  return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
}
export function message(e:unknown) {
  return String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/,'')
}
export function read<T>(key:string, fallback:T):T{
  try {return JSON.parse(localStorage.getItem(key)!) ?? fallback} catch{return fallback}
}
export function write(key:string,data:unknown){
  try{localStorage.setItem(key,JSON.stringify(data))}catch{notice('Не хватает места для сохранения настроек')}
}
export function notice(detail:string){window.dispatchEvent(new CustomEvent('notice',{detail}))}
export function address(raw:string,scheme:string,port:string) {
  if(!raw.trim()) throw Error('Введите адрес сервера')
  if(port && (!/^\d{1,5}$/.test(port) || +port<1 || +port>65535)) throw Error('Укажите порт от 1 до 65535')
  try {
    if(/:\/\/|[?#\\]/.test(raw))throw Error()
    const url=new URL(scheme+'://'+raw.trim())
    if(url.username||url.password||url.search||!url.hostname||url.port) throw Error()
    url.port=port
    url.hash=''
    return url.href.replace(/\/+$/,'')
  }catch{throw Error('Проверьте адрес сервера')}
}
