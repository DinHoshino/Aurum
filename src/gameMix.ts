import { read,write } from './helpers'
import { amplitude,emptyMix,gameBaseVolume,gameDefaults,gameTransitionSeconds,normalizeGame,normalizeGameTrim,type GameLevel,type GameOptions,type MixCommand,type MixStats } from './gameBalance'
import { activeDrive,driveDefaults,normalizeDrive,trialSeconds,trialSpeed,type DriveOptions,type DriveFrame } from './drive'
import type { CarClass } from './speedLog'

type Route='normal'|'dry'|'wet'
type Graph={context:AudioContext;source:GainNode;normal:GainNode;dry:GainNode;wet:GainNode;route:Route}
export type GameSnapshot={
  options:GameOptions
  trimDb:number
  reading?:GameLevel
  drive:DriveOptions
  frame?:DriveFrame
  trial?:number
  previewGroup?:CarClass
  mix:MixStats
  error:boolean
  playing:boolean
}
export class GameMix{
  private value:GameSnapshot={options:normalizeGame(read('gameMix',gameDefaults)),
    trimDb:normalizeGameTrim(read('gameTrimDb',0)),
    drive:normalizeDrive(read('gameDrive',driveDefaults)),mix:emptyMix,error:false,playing:false}
  private subscriptions=new Set<()=>void>()
  private graph?:Graph
  private node?:AudioWorkletNode
  private loading=false
  private ordinary=.7
  private buffering=false
  private watched:string|null=null
  private listened:number|null=null
  private trialTimer?:ReturnType<typeof setInterval>
  private visible=false
  constructor(){
    window.aurum.onGameLevel?.(reading=>{
      if(reading.app!==this.watched||Date.now()-reading.at>1400)return
      this.set({reading})
      this.forward()
    })
    window.aurum.onDrive?.(frame=>{
      if(frame.port!==this.listened||Date.now()-frame.at>900)return
      if(frame.status==='driving'&&this.value.trial!==undefined)this.stopTrial()
      const changed=frame.car?.group!==this.value.frame?.car?.group
      this.set({frame})
      if(changed)this.driveSettings()
      this.sendSpeed()
    })
  }
  get=()=>this.value
  soundIndicator=()=>!this.value.options.enabled?'off':
    this.value.error||this.value.reading?.status==='device'||this.value.reading?.status==='unavailable'?'error':
    this.value.playing&&this.value.mix.state==='tracking'?'active':'waiting'
  // The volume lock follows the switches, including while waiting for the
  // game, during a telemetry gap and during a standalone test drive.
  requested=()=>this.value.drive.enabled||this.value.trial!==undefined||this.value.options.enabled
  indicator=()=>{
    const sound=this.soundIndicator(),{playing,trial,frame}=this.value
    if(!this.requested())return 'off'
    if(this.value.error)return 'error'
    if(sound==='active'||(playing&&(trial!==undefined||frame?.status==='driving')))return 'active'
    if(sound==='error'||frame?.status==='busy'||frame?.status==='unavailable'||frame?.status==='format')return 'error'
    return 'waiting'
  }
  subscribe=(cb:()=>void)=>{this.subscriptions.add(cb);return ()=>{this.subscriptions.delete(cb)}}
  private set(patch:Partial<GameSnapshot>){
    this.value={...this.value,...patch}
    for(const cb of this.subscriptions)cb()
  }
  private command(data:MixCommand){this.node?.port.postMessage(data)}
  private settings(){
    const {options,playing}=this.value
    const active=playing||this.buffering
    const requested=this.requested()
    this.command({kind:'trim',db:requested?this.value.trimDb:0,leaving:!requested})
    this.command({kind:'settings',settings:{...options,enabled:options.enabled&&active}})
    this.driveSettings()
  }
  private driveSettings(){
    const {drive,playing,trial,frame}=this.value
    const actual=activeDrive(drive,trial===undefined?frame?.car?.group:this.value.previewGroup)
    this.command({kind:'drive',settings:{...actual,enabled:(drive.enabled||trial!==undefined)&&(playing||this.buffering)}})
  }
  private sendSpeed(){
    const {drive,frame,playing,trial}=this.value
    const live=drive.enabled&&frame?.status==='driving'&&Date.now()-frame.at<900
    this.command({kind:'speed',kmh:playing||this.buffering?trial??(live?frame.kmh:null):null})
  }
  private forward(){
    const {reading,playing}=this.value
    const active=(playing||this.buffering)&&reading?.status==='active'&&Date.now()-reading.at<1300
    this.command({kind:'reading',level:active?reading.level:null,weighted:active?reading.weighted:undefined})
  }
  setTrim(value:number){
    if(!this.requested())return
    const trimDb=normalizeGameTrim(value)
    if(trimDb===this.value.trimDb)return
    this.set({trimDb})
    write('gameTrimDb',trimDb)
    this.command({kind:'trim',db:trimDb})
    if(this.graph?.route==='dry')this.route('dry',.05,true)
  }
  configure(patch:Partial<GameOptions>){
    const previous=this.value.options
    const options=normalizeGame({...previous,...patch})
    const switched=options.app!==previous.app||options.enabled!==previous.enabled
    write('gameMix',options)
    this.set(switched?{options,reading:undefined,mix:emptyMix,error:false}:{options})
    if(switched)this.command({kind:'reset'})
    this.settings()
    this.reconcile()
  }
  configureDrive(patch:Partial<DriveOptions>){
    const prev=this.value.drive
    const drive=normalizeDrive({...prev,...patch})
    const changed=prev.port!==drive.port||prev.enabled!==drive.enabled
    if(changed)this.stopTrial()
    write('gameDrive',drive)
    this.set(changed?{drive,frame:undefined,error:false}:{drive})
    this.settings()
    this.reconcile()
    this.sendSpeed()
  }
  startTrial(previewGroup?:CarClass){
    if(!this.visible||this.value.frame?.status==='driving'||this.value.trial!==undefined)return
    const start=performance.now()
    this.set({trial:0,previewGroup,error:false})
    this.settings()
    this.reconcile()
    this.sendSpeed()
    this.trialTimer=setInterval(()=>{
      const t=(performance.now()-start)/1000
      if(t>=trialSeconds){this.stopTrial();return}
      const current=activeDrive(this.value.drive,previewGroup)
      this.set({trial:trialSpeed(t,current.fullSpeed,current.overdrive?current.boostRange:undefined)})
      this.sendSpeed()
    },50)
  }
  stopTrial(){
    if(this.value.trial===undefined)return
    clearInterval(this.trialTimer)
    this.set({trial:undefined,previewGroup:undefined})
    this.settings()
    this.sendSpeed()
    this.reconcile()
  }
  resetTrack(){
    if(!this.node)return
    this.command({kind:'reset',discontinuity:true,keepCut:true})
    this.forward()
    this.sendSpeed()
    this.set({mix:emptyMix})
  }
  playback(playing:boolean,volume:number,buffering=false){
    if(volume!==this.ordinary){
      this.ordinary=volume
      if(!this.requested()&&this.graph?.route==='normal')this.route('normal',.025,true)
    }
    if(playing===this.value.playing&&this.buffering===buffering)return
    this.buffering=buffering
    this.set(playing?{playing}:{playing,mix:emptyMix})
    if(!playing)this.command({kind:'reset',discontinuity:true,keepCut:buffering})
    this.settings()
    this.reconcile()
    this.forward()
    this.sendSpeed()
  }
  panel(visible:boolean){
    this.visible=visible
    if(!visible)this.stopTrial()
    this.reconcile()
  }
  bind(context:AudioContext,input:AudioNode,master:GainNode,ordinary:number){
    this.ordinary=ordinary
    const source=context.createGain(),normal=context.createGain(),dry=context.createGain(),wet=context.createGain()
    // Independent parallel paths after the EQ. No ordinary gain node in
    // series with the game's meter, speed effect or manual trim.
    const game=this.requested()
    normal.gain.value=game?0:ordinary
    source.gain.value=gameBaseVolume
    dry.gain.value=game?amplitude(this.value.trimDb):0
    wet.gain.value=0
    input.connect(normal).connect(master)
    input.connect(source).connect(dry).connect(master)
    wet.connect(master)
    this.graph={context,source,normal,dry,wet,route:game?'dry':'normal'}
    this.reconcile()
  }
  private route(next:Route,seconds=gameTransitionSeconds,refresh=false){
    const g=this.graph
    if(!g||(!refresh&&g.route===next))return
    const now=g.context.currentTime
    // End the old path at exactly zero. Interrupting a transition, even
    // with an immediate slider change after unlock, keeps all ramps aligned.
    const ramp=(node:GainNode,value:number)=>{
      node.gain.cancelAndHoldAtTime(now)
      node.gain.linearRampToValueAtTime(value,now+seconds)
    }
    ramp(g.normal,next==='normal'?this.ordinary:0)
    ramp(g.dry,next==='dry'?amplitude(this.value.trimDb):0)
    ramp(g.wet,next==='wet'?1:0)
    g.route=next
  }
  private async prepare(g:Graph){
    this.loading=true
    try{
      await g.context.audioWorklet.addModule('/game.worklet.js')
      const filter=new AudioWorkletNode(g.context,'aurum-game',{channelCount:2,channelCountMode:'explicit',outputChannelCount:[2]})
      filter.port.onmessage=(event:MessageEvent<MixStats>)=>{
        if(this.node===filter&&this.requested()&&this.value.playing)this.set({mix:event.data})
      }
      filter.onprocessorerror=()=>{
        if(this.node!==filter)return
        g.source.disconnect(filter)
        filter.disconnect();filter.port.close()
        this.node=undefined
        this.set({error:true,mix:emptyMix})
        this.reconcile()
      }
      g.source.connect(filter).connect(g.wet)
      this.node=filter
      this.settings()
      this.forward()
      this.sendSpeed()
    }catch{this.set({error:true,mix:emptyMix})}
    finally{this.loading=false;this.reconcile()}
  }
  private reconcile(){
    const {options,drive,playing,error}=this.value
    const on=this.requested()&&!error
    // A disabled graph stops publishing stats as soon as its dry path
    // takes over. Never leave a stale test-drive gain on the controls.
    if(!on&&this.value.mix!==emptyMix)this.set({mix:emptyMix})
    const listening=on&&(playing||this.visible||this.buffering)
    // Do not poll Windows at login, while idle or on the remote controller.
    const wanted=listening&&options.enabled?options.app:null
    if(wanted!==this.watched){
      this.watched=wanted
      this.set({reading:undefined})
      void window.aurum.watchGame(wanted).catch(()=>{
        if(wanted===this.watched&&wanted!==null){
          this.set({error:true})
          this.reconcile()
        }
      })
    }
    const port=listening&&drive.enabled?drive.port:null
    if(this.listened!==port){
      this.listened=port
      this.set({frame:port===null?undefined:{port,status:'opening',at:Date.now(),kmh:null}})
      this.sendSpeed()
      void window.aurum.watchDrive(port).catch(()=>{
        if(port===this.listened&&port!==null){
          this.set({frame:{port,status:'unavailable',at:Date.now(),kmh:null}})
          this.sendSpeed()
        }
      })
    }
    if(this.graph&&on&&playing&&!this.node&&!this.loading)void this.prepare(this.graph)
    // A worklet failure still leaves the 30% fallback and the user's trim.
    this.route(!this.requested()?'normal':this.node&&on?'wet':'dry',error?.025:gameTransitionSeconds)
  }
}
