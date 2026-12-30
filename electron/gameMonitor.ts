import { execFile,spawn,type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { release } from 'node:os'
import { gameName,type GameLevel,type GameApps } from '../src/gameBalance'

export function parseReading(app:string,line:string):GameLevel|undefined{
  const [status,value,detail,...extra]=line.split('\t')
  if(!gameName(app)||extra.length)return
  const at=Date.now()
  if(status==='active'){
    const level=Number(value)
    if(!value?.trim()||!Number.isFinite(level)||level<0||level>1)return
    if(detail===undefined)return {app,status,level,at}
    const weighted=Number(detail)
    if(!detail.trim()||!Number.isFinite(weighted)||weighted<0||weighted>4)return
    return {app,status,level,at,weighted}
  }
  if(value===undefined&&(status==='waiting'||status==='unavailable'||status==='device'||status==='muted'))
    return {app,status,level:0,at}
}

// The executable path is fixed at startup. The supplied name is a data
// argument to this one private meter, never a path or a command to execute.
export class GameMonitor {
  private process?:ChildProcessWithoutNullStreams
  private target:string|null=null
  private watchdog?:NodeJS.Timeout
  private retry?:NodeJS.Timeout
  private listing?:Promise<GameApps>
  private failures=0
  private last=0
  constructor(private helper:string,private send:(reading:GameLevel)=>void){}
  list():Promise<GameApps>{
    if(this.listing)return this.listing
    this.listing=new Promise<GameApps>(resolve=>{
      execFile(this.helper,['--list'],{windowsHide:true,encoding:'utf8',timeout:5500,maxBuffer:64000},(error,stdout)=>{
        if(error)return resolve({apps:[],status:'unavailable'})
        const [result,...lines]=stdout.trim().split(/\r?\n/)
        const apps=new Set<string>()
        for(const row of lines){
          if(!row.startsWith('app\t'))continue
          const s=Buffer.from(row.slice(4),'base64').toString('utf8')
          if(gameName(s))apps.add(s)
        }
        const status=result==='waiting'||result==='active'?'ok':result==='device'?'device':'unavailable'
        resolve({apps:Array.from(apps).sort((a,b)=>a.localeCompare(b,'ru')),status})
      })
    }).finally(()=>{this.listing=undefined})
    return this.listing
  }
  watch(app:string|null){
    if(app!==null&&!gameName(app))throw Error('Выберите приложение из звукового микшера')
    if(this.target===app)return
    this.stop()
    if(!app)return
    this.target=app
    this.start(app)
  }
  stop(){
    this.target=null
    this.failures=0
    clearTimeout(this.retry)
    this.close()
  }
  private close(){
    clearInterval(this.watchdog)
    const proc=this.process
    this.process=undefined
    if(!proc)return
    proc.stdin.end()
    const kill=setTimeout(()=>{if(proc.exitCode===null&&!proc.killed)proc.kill()},1300)
    kill.unref()
    proc.once('close',()=>clearTimeout(kill))
  }
  private start(app:string){
    if(this.target!==app)return
    const method=Number(release().split('.')[2])>=20348?'--game':'--watch'
    const proc=this.process=spawn(this.helper,[method,app],{windowsHide:true,stdio:'pipe'})
    this.last=Date.now()
    const lines=createInterface({input:proc.stdout,crlfDelay:Infinity})
    const lost=()=>{
      if(this.process!==proc)return
      this.close()
      this.send({app,status:'unavailable',level:0,at:Date.now()})
      const delay=Math.min(30000,1000*2**Math.min(5,this.failures++))
      this.retry=setTimeout(()=>this.start(app),delay)
      this.retry.unref()
    }
    proc.stdin.on('error',()=>{})
    proc.stderr.resume()
    proc.once('error',lost)
    lines.once('error',lost)
    proc.once('exit',lost)
    lines.on('line',line=>{
      if(this.process!==proc||line.length>64)return
      const reading=parseReading(app,line)
      if(!reading)return
      this.last=reading.at
      this.failures=0
      this.send(reading)
    })
    this.watchdog=setInterval(()=>{if(Date.now()-this.last>4800)lost()},1500)
    this.watchdog.unref()
  }
}
