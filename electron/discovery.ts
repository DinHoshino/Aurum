import { createHmac,randomBytes,timingSafeEqual } from 'node:crypto'
import { createSocket, type Socket as Datagram } from 'node:dgram'
import type { Socket } from 'node:net'
import { connect, createServer, type Server, type TLSSocket } from 'node:tls'
import { adapters,clean,object,rateLimit,read,sameNetwork,write,type Adapter } from './lan'
import { digest,validPin,type Account,type Identity } from './identity'

export const multicast={group:'239.255.49.76',port:49465}
const grace=7000,protocol='aurum/2'
type Host={adapter:Adapter;port:number;sender?:Datagram}
export type Channel={
  id:string;name:string;scopes:Map<string,Account>
  send:(packet:unknown)=>void; close:()=>void
}
type Events={
  up:(peer:Channel)=>void
  down:(peer:Channel)=>void
  message:(peer:Channel,packet:Record<string,unknown>)=>boolean
  issue:(message:string)=>void
}
export function deviceName(input:unknown){
  if(typeof input!=='string')return ''
  return clean(input,48).replace(/[\u202a-\u202e\u2066-\u2069]/g,'').trim()
}

// Only service, random session ID, certificate pin and port travel over UDP.
// A persistent link is established only after an authenticated account match.
// The peer's display name is not sent until both checks have succeeded.
export class Discovery {
  private socket?:Datagram
  private listeners=new Set<Server>()
  private hosts:Host[]=[]
  private sockets=new Set<Socket>()
  private peers=new Map<string,TLSSocket>()
  private announcements=new Map<string,{time:number;session:string}>()
  private attempts=new Map<string,number>()
  private timer?:NodeJS.Timeout
  private readonly session=randomBytes(12).toString('hex')
  private readonly inbound=rateLimit(60,60000)
  private readonly outbound=rateLimit(60,60000)
  private active=true
  constructor(private identity:Identity,private accounts:Account[],private name:string,private events:Events,
    private networks:Adapter[]=adapters(),private group=multicast){}

  private listen(adapter:Adapter):Promise<Host|undefined>{
    return new Promise(resolve=>{
      const server=createServer({key:this.identity.key,cert:this.identity.cert,
        requestCert:true,rejectUnauthorized:false,minVersion:'TLSv1.3',handshakeTimeout:grace},socket=>{
        socket.on('error',()=>socket.destroy())
        if(!this.active||!sameNetwork(socket.remoteAddress||'',adapter))return socket.destroy()
        this.secure(socket)
      })
      this.listeners.add(server)
      server.on('connection',socket=>{
        if(!this.active||this.sockets.size>=24||!sameNetwork(socket.remoteAddress||'',adapter)||!this.inbound())
          return socket.destroy()
        this.track(socket)
      })
      server.on('tlsClientError',(_failure,socket)=>socket.destroy())
      server.on('error',()=>resolve(undefined))
      server.once('close',()=>resolve(undefined))
      server.listen({host:adapter.address,port:0,exclusive:true},()=>{
        if(!this.active)return server.close()
        const address=server.address()
        resolve(address&&typeof address!=='string'?{adapter,port:address.port}:undefined)
      })
    })
  }
  private track(socket:Socket){
    this.sockets.add(socket)
    socket.once('close',()=>this.sockets.delete(socket))
  }
  async start(){
    if(!this.active||this.socket)return
    const hosts=await Promise.all(this.networks.map(n=>this.listen(n)))
    if(!this.active)return
    this.hosts=hosts.filter((v):v is Host=>!!v)
    if(!this.hosts.length){this.events.issue('Нет доступной локальной сети IPv4');return}
    const sock=this.socket=createSocket({type:'udp4',reuseAddr:true})
    const limit=rateLimit(160,1000)
    sock.on('message',(buf,info)=>{
      if(!this.active||!limit()||buf.length>300)return
      const host=this.hosts.find(h=>sameNetwork(info.address,h.adapter))
      if(!host)return
      let packet:unknown
      try{packet=JSON.parse(buf.toString())}catch{return}
      if(!object(packet)||packet.p!==protocol||!validPin(packet.id)||packet.id===this.identity.id||
        typeof packet.port!=='number'||!Number.isInteger(packet.port)||packet.port<1024||packet.port>65535||
        typeof packet.session!=='string'||!/^[a-f0-9]{24}$/.test(packet.session))return
      this.found(packet.id,packet.session,info.address,packet.port,host)
    })
    sock.on('error',()=>{if(this.active)this.events.issue('Автопоиск недоступен. Проверьте доступ к локальной сети.')})
    sock.bind(this.group.port,'0.0.0.0',()=>{
      if(!this.active)return
      try{sock.setMulticastTTL(1);sock.setMulticastLoopback(true)}catch{}
      this.hosts=this.hosts.filter(({adapter})=>{
        try{sock.addMembership(this.group.group,adapter.address);return true}catch{return false}
      })
      if(!this.hosts.length){this.events.issue('Сеть не поддерживает локальный поиск');return}
      // An individual sender keeps multicast on the matching interface even
      // when multiple network interfaces queue datagrams on the same tick.
      for(const h of this.hosts){
        const sender=h.sender=createSocket('udp4')
        sender.on('error',()=>{try{sender.close()}catch{};h.sender=undefined})
        sender.bind(0,h.adapter.address,()=>{
          try{
            sender.setMulticastInterface(h.adapter.address)
            sender.setMulticastTTL(1);sender.setMulticastLoopback(true)
            this.announce()
          }catch{try{sender.close()}catch{};h.sender=undefined}
        })
      }
      this.events.issue('')
      this.timer=setInterval(()=>{
        const now=Date.now()
        for(const [id,ad] of this.announcements)if(now-ad.time>14500)this.announcements.delete(id)
        for(const [id,limit] of this.attempts)if(limit<=now)this.attempts.delete(id)
        this.announce()
      },3100)
    })
  }
  announce(){
    const socket=this.socket
    if(!this.active||!socket)return
    for(const {sender,port} of this.hosts)try{
      if(!sender||!sender.address().port)continue
      const message=Buffer.from(JSON.stringify({p:protocol,id:this.identity.id,session:this.session,port}))
      sender.send(message,this.group.port,this.group.group,()=>{})
    }catch{ /* The network configuration may have changed. */ }
  }
  private found(id:string,session:string,address:string,port:number,host:Host){
    const tag=id+':'+address,now=Date.now(),before=this.announcements.get(tag)
    if(!before&&this.announcements.size>=96)return
    this.announcements.set(tag,{time:now,session})
    if(!before||before.session!==session){
      this.attempts.delete(tag)
      this.announce()
    }
    // A deterministic initiator avoids duplicate channels on multihomed machines.
    if(this.identity.id>id||this.peers.has(id)||(this.attempts.get(tag)||0)>now||this.sockets.size>=24||!this.outbound())return
    this.attempts.set(tag,now+12000)
    const options={host:address,port,localAddress:host.adapter.address,
      key:this.identity.key,cert:this.identity.cert,minVersion:'TLSv1.3' as const,rejectUnauthorized:false}
    const socket=connect(options)
    this.peers.set(id,socket)
    this.track(socket)
    const timeout=setTimeout(()=>socket.destroy(),grace)
    socket.on('error',()=>socket.destroy())
    socket.once('close',()=>{
      clearTimeout(timeout)
      if(this.peers.get(id)===socket)this.peers.delete(id)
    })
    socket.once('secureConnect',()=>{
      clearTimeout(timeout)
      this.secure(socket,id)
    })
  }
  private secure(socket:TLSSocket,expected?:string){
    const raw=socket.getPeerCertificate()?.raw
    if(!raw||!this.active)return socket.destroy()
    const id=digest(raw)
    const name=id+':'+socket.remoteAddress
    if(expected?expected!==id:id>=this.identity.id||!this.announcements.has(name))return socket.destroy()
    if(this.peers.has(id)&&this.peers.get(id)!==socket)return socket.destroy()
    this.peers.set(id,socket)
    let channel:Channel|undefined
    let heartbeat:NodeJS.Timeout|undefined,last=Date.now()
    const timeout=setTimeout(()=>socket.destroy(),grace)
    socket.once('close',()=>{
      clearTimeout(timeout);clearInterval(heartbeat)
      if(this.peers.get(id)===socket)this.peers.delete(id)
      if(channel){
        this.attempts.delete(name)
        this.events.down(channel)
      }
    })
    socket.setNoDelay(true)
    let binding:Buffer
    try{binding=socket.exportKeyingMaterial(32,'EXPORTER-Aurum-Local-v2',Buffer.alloc(0))}
    catch{return socket.destroy()}
    const token=(key:string|Buffer,who:string)=>createHmac('sha256',key).update(binding).update(who).digest('hex')
    const accounts=new Map(this.accounts.slice(0,16).map(a=>[token(a.scope,'account'),a]))
    const inside=new Map<string,Account>(),matched=new Map<string,Account>()
    let stage='account'
    const send=(packet:unknown)=>write(socket,packet)
    const close=()=>socket.destroy()
    send({type:'account',tags:[...accounts.keys()]})
    read(socket,packet=>{
      if(!this.active||!object(packet))return false
      last=Date.now()
      if(channel){
        if(packet.type==='ping')return true
        if(packet.type==='name'){
          const name=deviceName(packet.name)
          if(!name)return false
          channel.name=name;this.events.up(channel);return true
        }
        return this.events.message(channel,packet)
      }
      if(stage!==packet.type)return false
      if(stage==='account'){
        if(!Array.isArray(packet.tags)||packet.tags.length>16)return false
        for(const tag of packet.tags){
          if(!validPin(tag))return false
          const a=accounts.get(tag)
          if(a)inside.set(tag,a)
        }
        if(!inside.size)return false
        stage='proof'
        // Domain separation by fingerprint prevents reflection of our own proof.
        send({type:'proof',items:[...inside].map(([tag,a])=>[tag,token(a.key,this.identity.id)])})
        return true
      }
      if(stage==='proof'){
        if(!Array.isArray(packet.items)||packet.items.length>16)return false
        for(const item of packet.items){
          if(!Array.isArray(item)||!validPin(item[0])||!validPin(item[1]))return false
          const a=inside.get(item[0])
          if(a&&timingSafeEqual(Buffer.from(token(a.key,id)),Buffer.from(item[1])))matched.set(item[0],a)
        }
        if(!matched.size)return false
        stage='name'
        send({type:'name',name:this.name})
        return true
      }
      const label=deviceName(packet.name)
      if(!label)return false
      clearTimeout(timeout)
      channel={id,name:label,scopes:matched,send,close}
      heartbeat=setInterval(()=>{
        if(Date.now()-last>18500)close()
        else send({type:'ping'})
      },5500)
      this.events.up(channel)
      return true
    },65536)
  }
  rename(name:string){this.name=name}
  stop(){
    this.active=false
    clearInterval(this.timer)
    try{this.socket?.close()}catch{}
    for(const {sender} of this.hosts)try{sender?.close()}catch{}
    for(const server of this.listeners)try{server.close()}catch{}
    for(const socket of this.sockets)socket.destroy()
    for(const socket of this.peers.values())socket.destroy()
    this.listeners.clear();this.peers.clear();this.sockets.clear()
  }
}
