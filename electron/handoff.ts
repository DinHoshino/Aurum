import { randomUUID } from 'node:crypto'
import type { MoveRequest,MoveResult,RemoteState,SongRef,TransferData,TransferEvent,WaveOptions } from '../src/types'
import type { Channel } from './discovery'
import { bounded,clean,object } from './lan'

type Direction='send'|'receive'
export type Renderer=(event:TransferEvent)=>Promise<TransferData|boolean>
export function translate(peer:Channel,ref:unknown,way:Direction):SongRef|undefined{
  if(!object(ref)||typeof ref.serverId!=='string'||typeof ref.id!=='string'||!ref.id||ref.id.length>384)return
  const serverId=way==='send'?[...peer.scopes].find(([,a])=>a.id===ref.serverId)?.[0]:peer.scopes.get(ref.serverId)?.id
  if(serverId)return {serverId,id:ref.id}
}
const same=(a?:SongRef,b?:SongRef)=>!!a&&a.id===b?.id&&a.serverId===b.serverId
export function translateQueue(peer:Channel,value:unknown,way:Direction):TransferData|undefined{
  if(!object(value)||!Array.isArray(value.queue)||value.queue.length>224||
    typeof value.index!=='number'||!Number.isInteger(value.index)||value.index<0||value.index>=value.queue.length||
    typeof value.submitted!=='boolean'||!bounded(value.position,604800)||!bounded(value.heard,604800))return
  const song=translate(peer,value.song,way)
  if(!song)return
  let index=-1
  const queue:SongRef[]=[]
  for(let i=0;i<value.queue.length;i++){
    const row=translate(peer,value.queue[i],way)
    if(i===value.index){
      if(!same(song,row))return
      index=queue.length
    }
    if(!row){
      if(way==='receive')return
      continue
    }
    queue.push(row)
  }
  const data:TransferData={song,queue,index,heard:value.heard,position:value.position,submitted:value.submitted}
  if(object(value.wave)){
    const {mode,genre,focus,seed}=value.wave
    data.wave={
      mode:['balanced','discovery','familiar','calm','energy'].includes(String(mode))?mode as WaveOptions['mode']:undefined,
      focus:['balanced','recent','long'].includes(String(focus))?focus as WaveOptions['focus']:undefined,
      genre:typeof genre==='string'?clean(genre,160):undefined,seed:translate(peer,seed,way)
    }
  }
  return data
}
type Phase='request'|'prepare'|'check'|'ready'|'pause'|'commit'|'loading'|'done'
type Switch={
  id:string;fresh:boolean;phase:Phase;timer:NodeJS.Timeout;data?:TransferData;rollback?:SongRef
  done?:(result:MoveResult)=>void;fail?:(e:Error)=>void
}
const denied='Трек недоступен на другом ПК. Проверьте общую медиатеку.'
const failed='Не удалось перенести воспроизведение'
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id)

// The old player retains ownership while the destination verifies the track.
// Only a successful prepare can freeze the source. Final timing is sampled
// AFTER pausing. No audio, stream URLs, credentials or local server IDs travel.
export class Handoff {
  private transaction?:Switch
  constructor(private peer:Channel,private render:Renderer,private owner:()=>boolean,
    private change:(flip:boolean,error?:string)=>void){}
  get busy(){return !!this.transaction}
  private create(id:string,fresh:boolean,phase:Phase){
    const t:Switch={id,fresh,phase,timer:setTimeout(()=>{
      if(this.transaction===t)this.abort('Время переноса истекло')
    },20000)}
    this.transaction=t;this.change(false)
    return t
  }
  private abort(error:string,tell=true,restore=false){
    const t=this.transaction
    if(!t)return
    clearTimeout(t.timer);this.transaction=undefined
    if(tell)this.peer.send({type:'cancel-move',id:t.id})
    if(t.rollback&&(restore||t.phase!=='done'))void this.render({kind:'restore',song:t.rollback}).catch(()=>{})
    this.change(false,error)
    t.fail?.(Error(error))
  }
  close(){this.abort('Устройство отключилось',false)}
  private finish(t:Switch){
    if(t!==this.transaction)return
    clearTimeout(t.timer);this.transaction=undefined
    this.change(true)
    t.done?.(t.fresh?'local':'started')
  }
  async move(request:MoveRequest,remote?:RemoteState){
    if(this.busy)throw Error('Музыка уже переносится')
    const give=request.kind==='give'
    if(give!==this.owner())throw Error('Устройство воспроизведения изменилось')
    const fresh=request.kind==='play'&&(!remote?.song||!!request.selected&&!same(request.selected,remote.song))
    const t=this.create(randomUUID(),fresh,give?'prepare':'request')
    const result=new Promise<MoveResult>((ok,fail)=>{t.done=ok;t.fail=fail})
    if(give)void this.offer(t)
    else this.peer.send({type:'claim',id:t.id,fresh})
    return result
  }
  private async offer(t:Switch){
    try{
      const data=t.fresh?undefined:await this.render({kind:'capture'})
      if(t!==this.transaction)return
      const packet=t.fresh?null:translateQueue(this.peer,data,'send')
      if(!t.fresh&&!packet)return this.abort(denied)
      if(typeof data==='object')t.data=data
      t.phase='ready'
      this.peer.send({type:'offer',id:t.id,data:packet})
    }catch{if(this.transaction===t)this.abort(failed)}
  }
  private async check(t:Switch){
    try{
      const ok=t.fresh||!!t.data&&await this.render({kind:'check',data:t.data})
      if(this.transaction!==t)return
      if(!ok)return this.abort(denied)
      t.phase='commit'
      this.peer.send({type:'ready',id:t.id})
    }catch{if(this.transaction===t)this.abort(denied)}
  }
  private async pause(t:Switch){
    try{
      const paused=await this.render({kind:'pause',expected:t.data?.song})
      if(this.transaction!==t){
        if(typeof paused==='object')void this.render({kind:'restore',song:paused.song}).catch(()=>{})
        return
      }
      if(!paused)return this.abort('Трек изменился. Повторите перенос.')
      if(typeof paused==='object')t.rollback=paused.song
      const packet=t.fresh?null:translateQueue(this.peer,paused,'send')
      if(!t.fresh&&!packet)return this.abort(denied)
      t.phase='done'
      this.peer.send({type:'commit',id:t.id,data:packet})
    }catch{if(this.transaction===t)this.abort(failed)}
  }
  private async load(t:Switch,data?:TransferData){
    try{
      const ok=t.fresh||data&&same(t.data?.song,data.song)&&await this.render({kind:'arrive',data})
      if(this.transaction!==t)return
      if(!ok)return this.abort(denied)
      this.peer.send({type:'done',id:t.id})
      this.finish(t)
    }catch{if(this.transaction===t)this.abort(failed)}
  }
  packet(m:Record<string,unknown>){
    if(!validId(m.id))return false
    const t=this.transaction
    if(m.type==='cancel-move'){
      if(t?.id===m.id)this.abort('Воспроизведение осталось на прежнем устройстве',false,true)
      return true
    }
    if(this.owner()){
      if(m.type==='claim'&&typeof m.fresh==='boolean'){
        if(t)this.peer.send({type:'cancel-move',id:m.id})
        else void this.offer(this.create(m.id,m.fresh,'prepare'))
        return true
      }
      if(m.id!==t?.id)return true
      if(m.type==='ready'&&t.phase==='ready'){t.phase='pause';void this.pause(t);return true}
      if(m.type==='done'&&t.phase==='done'){this.finish(t);return true}
    }else{
      if(m.type==='offer'){
        if(t&&(t.id!==m.id||t.phase!=='request')){
          this.peer.send({type:'cancel-move',id:m.id})
          return true
        }
        const op=t||this.create(m.id,false,'check')
        op.phase='check'
        op.data=translateQueue(this.peer,m.data,'receive')
        void this.check(op)
        return true
      }
      if(m.id!==t?.id)return true
      if(m.type==='commit'&&t.phase==='commit'){
        t.phase='loading'
        void this.load(t,translateQueue(this.peer,m.data,'receive'))
        return true
      }
    }
    return false
  }
}
