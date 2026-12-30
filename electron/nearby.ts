import { randomUUID } from 'node:crypto'
import { existsSync,readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { adapters,isCommand,rateLimit,state,type Adapter } from './lan'
import { Discovery,deviceName,multicast,type Channel } from './discovery'
import { deviceIdentity,digest,saveFile,seal,unseal,validPin,type Account,type Identity } from './identity'
import { Handoff,translate,type Renderer } from './handoff'
import type { SecretStorage } from './navidrome'
import type { Command,LanStatus,MoveRequest,NearbyStatus,NearbyDevice,NearAction,RemoteState } from '../src/types'

type Contact={id:string;name:string;scopes:string[];last:number;favorite:boolean;temporary?:boolean}
type Invite={peer:Channel;id:string;incoming:boolean;until:number;timer:NodeJS.Timeout;playing?:boolean}
type Events={
  status:(value:LanStatus)=>void
  nearby:(value:NearbyStatus)=>void
  busy:()=>boolean
  command:(c:Command)=>void
  notify:(pending:NearbyStatus['pending'])=>void
  render:Renderer
}
const scopes=(peer:Channel)=>[...peer.scopes.values()].map(a=>a.scope).sort()
const contactId=(peer:Channel)=>digest(JSON.stringify([peer.id,scopes(peer)]))
const temporary=(peer:Channel)=>[...peer.scopes.values()].some(a=>a.temporary)
const valid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s)

export class Nearby {
  private name=deviceName(hostname())||'Aurum'
  private enabled=true
  private accounts:Account[]=[]
  private channels=new Map<string,Channel>()
  private contacts:Contact[]=[]
  private current:LanStatus={mode:'off'}
  private discover?:Discovery
  private identity?:Promise<Identity>
  private invite?:Invite
  private link?:Channel
  private mover?:Handoff
  private playback?:RemoteState
  private issue=''
  private readonly config:string
  private readonly file:string
  private readonly load:Promise<void>
  private saving=Promise.resolve()
  private generation=0
  private lastNetwork=''
  private timer?:NodeJS.Timeout
  private incoming=rateLimit(12,60000)
  private discoverable=false
  private mutual=new Set<Channel>()
  private reconnect?:NodeJS.Timeout
  constructor(private dir:string,private vault:SecretStorage,private events:Events,
    private networks:()=>Adapter[]=adapters,private group=multicast){
    this.config=join(dir,'nearby-settings.json')
    this.file=join(dir,'nearby-trust.bin')
    if(existsSync(this.config))try{
      const data=JSON.parse(readFileSync(this.config,'utf8'))
      this.name=deviceName(data.name)||this.name
      this.enabled=data.enabled!==false
    }catch{this.enabled=false}
    this.load=this.loadContacts()
  }
  private async loadContacts(){
    if(!existsSync(this.file))return
    try{
      const rows=JSON.parse(await unseal(this.vault,readFileSync(this.file)))
      this.contacts=rows.filter((p:Contact)=>p&&validPin(p.id)&&deviceName(p.name)===p.name&&
        Number.isFinite(p.last)&&typeof p.favorite==='boolean'&&Array.isArray(p.scopes)&&p.scopes.length&&p.scopes.every(validPin))
        .slice(0,64)
    }catch{this.contacts=[]}
  }
  private persist(){
    const snapshot=JSON.stringify(this.contacts.filter(c=>!c.temporary))
    this.saving=this.saving.then(async()=>{
      saveFile(this.file,await seal(this.vault,snapshot))
    }).catch(()=>{this.issue='Windows не сохранила доверенные устройства';this.emit()})
    return this.saving
  }
  private known(peer:Channel){return this.contacts.find(c=>c.id===contactId(peer))}
  private remember(peer:Channel,favorite=false){
    const id=contactId(peer),old=this.known(peer)
    const row={id,name:peer.name,last:Date.now(),favorite:favorite||!!old?.favorite,scopes:scopes(peer),temporary:temporary(peer)}
    this.contacts=[row,...this.contacts.filter(c=>c.id!==id)].slice(0,64)
    if(!row.temporary)void this.persist()
  }
  private emit(){this.events.nearby(this.info())}
  private set(status:LanStatus){
    this.current=status;this.events.status(status)
  }
  info():NearbyStatus{
    const known=this.contacts.filter(c=>c.scopes.every(s=>this.accounts.some(a=>a.scope===s)))
    const rows=new Map<string,NearbyDevice>()
    for(const c of known)rows.set(c.id,{id:c.id,name:c.name,last:c.last,online:false,known:true,favorite:c.favorite})
    for(const [id,channel] of this.channels){
      const old=rows.get(id)
      rows.set(id,{id,name:channel.name,online:true,last:old?.last,known:!!old,favorite:!!old?.favorite})
    }
    const devices=[...rows.values()].sort((a,b)=>Number(b.online)-Number(a.online)||
      Number(b.favorite)-Number(a.favorite)||(b.last||0)-(a.last||0))
    const i=this.invite
    return {enabled:this.enabled,name:this.name,ready:this.discoverable,devices,
      temporary:this.accounts.some(a=>a.temporary),
      pending:i?.incoming?{id:contactId(i.peer),request:i.id,name:i.peer.name,until:i.until}:undefined,
      waiting:i&&!i.incoming?contactId(i.peer):undefined,error:this.issue||undefined}
  }
  status(){return this.current}
  get paired(){return !!this.link}
  private networkKey(){return JSON.stringify(this.networks().map(a=>[a.address,a.netmask]).sort())}
  async configure(accounts:Account[],force=false){
    const changed=this.accounts.length!==accounts.length||accounts.some(a=>!this.accounts.includes(a))
    if(!force&&!changed)return
    this.accounts=accounts
    this.suspend()
    this.issue=''
    const generation=this.generation
    await this.load
    if(generation!==this.generation)return
    this.emit()
    if(!this.enabled||!accounts.length)return
    this.lastNetwork=this.networkKey()
    this.timer=setInterval(()=>{
      if(this.lastNetwork!==this.networkKey())void this.configure(this.accounts,true)
    },12000)
    try{
      const identity=await (this.identity??=deviceIdentity(this.dir,this.vault))
      if(generation!==this.generation)return
      const discovery:Discovery=this.discover=new Discovery(identity,this.accounts,this.name,{
        up:peer=>{
          if(this.discover!==discovery)return
          const fresh=!this.channels.has(contactId(peer))
          this.channels.set(contactId(peer),peer);this.emit()
          // Rejoin a previous session on startup only if both devices marked
          // each other as favorites. Manual disconnect never queues a retry.
          if(fresh&&this.known(peer)?.favorite&&!temporary(peer))peer.send({type:'trusted'})
          if(this.link===peer)this.set({...this.current,peer:peer.name})
        },
        down:peer=>{
          if(this.discover!==discovery)return
          this.channels.delete(contactId(peer));this.mutual.delete(peer)
          if(this.invite?.peer===peer)this.clearInvite()
          if(this.link===peer)this.unlink('Связь с устройством прервана')
          this.emit()
        },
        message:(peer,m)=>this.discover===discovery&&this.packet(peer,m),
        issue:error=>{
          if(this.discover!==discovery)return
          this.discoverable=!error;this.issue=error;this.emit()
        }
      },this.networks(),this.group)
      await discovery.start()
    }catch{
      if(generation===this.generation){
        this.identity=undefined
        this.issue='Не удалось включить автопоиск устройств';this.emit()
      }
    }
  }
  private suspend(){
    this.generation++
    clearTimeout(this.reconnect);this.mutual.clear()
    clearInterval(this.timer)
    this.stop()
    const previous=this.discover
    this.discover=undefined;this.discoverable=false
    previous?.stop()
    this.channels.clear()
  }
  shutdown(){this.suspend();return this.saving}
  private clearInvite(){
    if(this.invite?.incoming)this.events.notify(undefined)
    clearTimeout(this.invite?.timer)
    this.invite=undefined
  }
  private cancel(){
    const i=this.invite
    if(!i)return
    i.peer.send({type:'reject',id:i.id})
    this.clearInvite();this.emit()
  }
  private startInvite(peer:Channel,id:string,incoming:boolean,playing?:boolean,automatic=false){
    const until=Date.now()+45000
    this.issue=''
    this.invite={peer,id,incoming,playing,until,timer:setTimeout(()=>{
      this.issue='Время подтверждения истекло';this.cancel()
    },45000)}
    this.emit()
    if(incoming)this.events.notify(this.info().pending)
    else peer.send({type:'invite',id,playing:!!this.playback?.playing,automatic})
  }
  private approve(peer:Channel,id:string,favorite:boolean,remotePlaying:boolean){
    const owner=!!this.playback?.playing||!remotePlaying
    this.clearInvite()
    peer.send({type:'accepted',id,owner})
    this.activate(peer,owner,favorite)
  }
  private activate(peer:Channel,owner:boolean,favorite:boolean){
    clearTimeout(this.reconnect);this.mutual.clear()
    this.link=peer
    this.issue=''
    this.remember(peer,favorite)
    const shared=[...peer.scopes.values()].map(a=>a.id)
    const automatic=contactId(peer)
    const linked=(local:boolean):LanStatus=>({mode:local?'hosting':'connected',peer:peer.name,automatic,shared})
    const handoff=this.mover=new Handoff(peer,this.events.render,()=>this.current.mode==='hosting',(flip,error)=>{
      if(this.link!==peer||this.mover!==handoff)return
      if(flip){
        const local=this.current.mode==='connected'
        this.set(linked(local))
      }else this.set({...this.current,moving:handoff.busy,error})
    })
    if(!owner)void this.events.render({kind:'park'}).catch(()=>{})
    this.set(linked(owner))
    this.emit()
  }
  private unlink(error?:string){
    const mover=this.mover
    this.link=undefined;this.mover=undefined
    mover?.close()
    this.set({mode:'off',error})
    this.emit()
  }
  stop(){
    clearTimeout(this.reconnect);this.mutual.clear()
    this.cancel()
    if(this.link){this.link.send({type:'bye'});this.unlink()}
  }
  async action(action:NearAction){
    await this.load
    switch(action?.kind){
      case 'enabled':{
        if(typeof action.value!=='boolean')break
        saveFile(this.config,JSON.stringify({name:this.name,enabled:action.value}))
        this.enabled=action.value
        await this.configure(this.accounts,true)
        return
      }
      case 'rename':{
        const name=deviceName(action.name)
        if(!name)throw Error('Укажите имя устройства')
        saveFile(this.config,JSON.stringify({name,enabled:this.enabled}))
        this.name=name;this.discover?.rename(name)
        for(const channel of this.channels.values())channel.send({type:'name',name})
        this.emit()
        return
      }
      case 'scan':{
        if(!this.discoverable)await this.configure(this.accounts,true)
        else{this.issue='';this.discover?.announce();this.emit()}
        return
      }
      case 'invite':{
        const peer=this.channels.get(action.id)
        if(!peer)throw Error('Устройство уже недоступно')
        if(this.link||this.events.busy()||this.invite)throw Error('Другое подключение уже активно')
        this.startInvite(peer,randomUUID(),false)
        return
      }
      case 'cancel':this.cancel();return
      case 'answer':{
        const i=this.invite
        if(!i?.incoming||i.id!==action.request||Date.now()>i.until)throw Error('Запрос уже закрыт')
        if(action.allow!==true||this.events.busy())this.cancel()
        else this.approve(i.peer,i.id,action.favorite===true,!!i.playing)
        return
      }
      case 'favorite':
      case 'forget':{
        const contact=this.contacts.find(c=>c.id===action.id)
        if(!contact)throw Error('Сначала подтвердите сопряжение')
        if(action.kind==='favorite')contact.favorite=action.value===true
        else{
          if(this.current.automatic===contact.id||this.invite&&contactId(this.invite.peer)===contact.id)this.stop()
          this.contacts=this.contacts.filter(c=>c!==contact)
        }
        this.emit()
        if(!contact.temporary)await this.persist()
        return
      }
    }
    throw Error('Неизвестная команда')
  }
  private packet(peer:Channel,m:Record<string,unknown>){
    if(m.type==='trusted'){
      if(!this.known(peer)?.favorite||temporary(peer)||this.link||this.invite)return true
      this.mutual.add(peer)
      clearTimeout(this.reconnect)
      this.reconnect=setTimeout(async()=>{
        const id=(await this.identity)?.id
        if(!id||this.mutual.size!==1||!this.mutual.has(peer)||id>=peer.id||this.events.busy()
          ||this.link||this.invite||!this.known(peer)?.favorite||!this.discoverable)return
        this.mutual.delete(peer)
        this.startInvite(peer,randomUUID(),false,undefined,true)
      },900)
      return true
    }
    if(m.type==='invite'&&valid(m.id)&&typeof m.playing==='boolean'){
      if(m.automatic===true&&(!this.known(peer)?.favorite||this.mutual.size!==1||!this.mutual.has(peer))){
        peer.send({type:'reject',id:m.id})
      }else if(this.link||this.invite||this.events.busy()||!this.incoming()){
        peer.send({type:'reject',id:m.id,busy:true})
      }else if(this.known(peer)?.favorite)this.approve(peer,m.id,true,m.playing)
      else this.startInvite(peer,m.id,true,m.playing)
      return true
    }
    if(m.type==='reject'||m.type==='accepted'){
      if(this.invite?.peer!==peer||this.invite.id!==m.id){
        if(m.type==='accepted')peer.send({type:'bye'})
        return true
      }
      const incoming=this.invite.incoming
      this.clearInvite()
      if(m.type==='accepted'&&!incoming&&typeof m.owner==='boolean'&&!this.events.busy())this.activate(peer,!m.owner,false)
      else{
        if(m.type==='accepted')peer.send({type:'bye'})
        if(!incoming)this.issue=m.busy?'Устройство занято':'Запрос отклонён'
        this.emit()
      }
      return true
    }
    if(m.type==='bye'){
      if(peer===this.link)this.unlink()
      return true
    }
    if(peer!==this.link)return false
    if(m.type==='control'){
      if(!isCommand(m.command))return false
      if(this.current.mode==='hosting'&&!this.mover?.busy)this.events.command(m.command)
      return true
    }
    if(m.type==='state'){
      const remote=state(m.state)
      if(!remote)return false
      if(m.song){
        remote.song=translate(peer,m.song,'receive')
        if(!remote.song)return false
      }
      if(this.current.mode==='connected')this.set({...this.current,remote})
      return true
    }
    return this.mover?.packet(m)??false
  }
  publish(value:RemoteState){
    const playback=this.playback=state(value)
    const peer=this.link
    if(!playback||!peer||this.current.mode!=='hosting')return
    const song=translate(peer,value.song,'send')
    if(value.song&&!song){
      peer.send({type:'state',state:{volume:playback.volume,volumeLocked:playback.volumeLocked,title:'',artist:'',liked:false,playing:playback.playing,position:0,duration:0}})
      return
    }
    peer.send({type:'state',state:playback,song})
  }
  send(c:Command){
    if(this.current.mode==='connected'&&!this.mover?.busy&&isCommand(c))
      this.link?.send({type:'control',command:c})
  }
  async move(request:MoveRequest){
    if(!this.mover)throw Error('Нет соединения с устройством')
    if(!['take','give','play'].includes(request?.kind))throw Error('Некорректный запрос')
    return this.mover.move(request,this.current.remote)
  }
}
