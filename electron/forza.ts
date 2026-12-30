import {createSocket,type Socket} from 'node:dgram'
import {performance} from 'node:perf_hooks'
import {validDrivePort,validSpeed,type DriveFrame,type DriveStatus} from '../src/drive'
import {identifyCar,SpeedLog,type CarInfo} from '../src/speedLog'

// Forza Support, FH6 Data Out: 324 bytes, little endian. There are three
// extra 32-bit fields between the common sled header and position XYZ.
// Only read activity, ordering, class, PI and speed. Never store the packet.
export function readForza(packet:Buffer){
  if(packet.length!==324)return
  const race=packet.readInt32LE(0)
  if(race!==0&&race!==1)return
  const time=packet.readUInt32LE(4)
  if(!race)return {time,kmh:null}
  const kmh=packet.readFloatLE(256)*3.6
  if(!validSpeed(kmh))return
  const car=identifyCar(packet.readInt32LE(216),packet.readInt32LE(220))
  return car?{time,kmh,car}:{time,kmh}
}

export class ForzaStream{
  private readonly log=new SpeedLog()
  summary(clear=false){
    if(clear===true)this.log.clear()
    return this.log.summaries()
  }
  private socket?:Socket
  private timer?:NodeJS.Timeout
  private retry?:NodeJS.Timeout
  private port:number|null=null
  constructor(private send:(value:DriveFrame)=>void){}
  watch(port:number|null){
    if(port!==null&&!validDrivePort(port))throw Error('Недопустимый порт Forza Data Out')
    if(port===this.port&&this.socket)return
    this.stop()
    if(port===null)return
    this.port=port
    this.open(port)
  }
  private open(port:number){
    const sock=this.socket=createSocket('udp4')
    let car:CarInfo|undefined
    const report=(status:DriveStatus,kmh:number|null=null)=>{
      if(this.socket===sock)this.send({port,status,kmh,at:Date.now(),...(kmh!==null&&car?{car}:{})})
    }
    let stamp:number|undefined
    let lastValid=-Infinity,lastInvalid=-Infinity
    let pending:number|null=null,dirty=false,seen=false
    let status:DriveStatus='ready'
    const tick=()=>{
      if(this.socket!==sock)return
      const now=performance.now()
      let next:DriveStatus
      if(now-lastValid<=850)next=pending===null?'menu':'driving'
      else{
        stamp=undefined
        this.log.cut()
        next=now-lastInvalid<900?'format':seen?'lost':'ready'
      }
      if(next!==status||(dirty&&next==='driving'))report(next,next==='driving'?pending:null)
      dirty=false;status=next
    }
    let failed=false
    const failure=(e:NodeJS.ErrnoException)=>{
      if(this.socket!==sock||failed)return
      failed=true
      report(e.code==='EADDRINUSE'?'busy':'unavailable')
      this.release()
      this.retry=setTimeout(()=>{if(this.port===port)this.open(port)},4500)
      this.retry.unref()
    }
    sock.on('error',failure)
    sock.on('message',(packet,remote)=>{
      if(this.socket!==sock||remote.address!=='127.0.0.1')return
      const now=performance.now()
      const frame=readForza(packet)
      if(!frame){lastInvalid=now;return}
      if(stamp!==undefined&&now-lastValid<850){
        const delta=(frame.time-stamp)>>>0
        // FH6 can freeze its clock while changing to the pause screen.
        // Only accept a repeated tick when it explicitly signals a menu.
        if((!delta&&frame.kmh!==null)||delta>=0x80000000)return
      }
      lastValid=now;stamp=frame.time
      car=frame.car
      this.log.add(frame,now)
      pending=frame.kmh;dirty=seen=true
    })
    try{
      sock.bind({address:'127.0.0.1',port,exclusive:true},()=>{
        if(this.socket!==sock){try{sock.close()}catch{};return}
        report('ready')
        this.timer=setInterval(tick,50)
        this.timer.unref()
      })
    }catch(error){failure(error as NodeJS.ErrnoException)}
  }
  private release(){
    this.log.cut()
    clearInterval(this.timer)
    const socket=this.socket
    this.socket=undefined
    if(socket)try{socket.close()}catch{ /* Already closed or bind failed */ }
  }
  stop(){
    this.port=null
    clearTimeout(this.retry)
    this.release()
  }
}
