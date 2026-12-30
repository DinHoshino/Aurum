import type { Track, Taste, WaveOptions, Command, RemoteState, LanStatus, SongRef, TransferEvent, TransferData } from './types'
import { WaveQueue } from './waveQueue'
import { estimateTempo } from './listening'
import { GameMix } from './gameMix'
import { gameBaseVolume } from './gameBalance'
import { read,write,stream,cover,notice,message } from './helpers'

const api=window.aurum
import { equalizerGraph, identify, migrateEQ, presets } from './equalizer'
const savedEQ=migrateEQ(read('eq',[]))
const savedPreset=read<string>('tone','')
const currentTone=presets.some(p=>p.id===savedPreset&&(p.id==='car'||p.id==='meat'))?savedPreset:identify(savedEQ)
const empty:Taste={history:[],likes:[],dislikes:[]}
type State={
  queue:Track[]; index:number; current?:Track; playing:boolean; waiting:boolean
  wave?:WaveOptions; shuffle:boolean; repeat:0|1|2; volume:number; muted:boolean; volumeLocked:boolean
  taste:Taste; eq:number[]; tone:string
  transcode:boolean
}
type LastQueue={
  keys:string[]; index:number; position:number; heard?:number; submitted?:boolean; historyAt?:number
  radio?:{mode?:WaveOptions['mode'];genre?:string;seed?:string;focus?:WaveOptions['focus'];pinned?:number[];removed?:string[]}
}
function savedOutput(){
  const stored=read<unknown>('volume',.7)
  const volume=typeof stored==='number'&&Number.isFinite(stored)&&stored>=0&&stored<=1?stored:gameBaseVolume
  // 1.6 used zero for mute. Remember that intent separately from the fader
  // so a mode transition cannot unmute a song or restore an old loud level.
  return {volume:volume||gameBaseVolume,muted:volume===0||read<boolean>('volumeMuted',false)===true,volumeLocked:false}
}
function shuffled(items:Track[]) {
  const arr=[...items]
  for(let i=arr.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1))
    ;[arr[i],arr[j]]=[arr[j],arr[i]]
  }
  return arr
}

export class Player {
  audio=new Audio()
  readonly game=new GameMix()
  analyser?:AnalyserNode
  private context?:AudioContext
  private updateTone?:ReturnType<typeof equalizerGraph>
  private master?:GainNode
  private profiler?:AudioWorkletNode
  private listeners=new Set<()=>void>()
  private lastTime=0
  private heard=0
  private submitted=false
  private started=false
  private offset=0
  private revision=0
  private historyAt=0
  private original?:Track[]
  private tasteKey='taste'
  private failures=0
  private restoring=false
  private allTracks:Track[]=[]
  private pendingStars=new Set<string>()
  private starRevision=0
  private queueRevision=0
  private planner?:WaveQueue
  private checkpoint=0
  private taking=false
  private pausedByMove=false
  private remoteRadio=false
  private resumeTarget=0
  private finishArrival?:(ok:boolean)=>void
  private link:LanStatus={mode:'off'}
  private completed=false
  tracks:Track[]=[]
  options:WaveOptions=read('options',{mode:'balanced'})
  state:State={ queue:[],index:-1,playing:false,waiting:false,shuffle:false,repeat:0,...savedOutput(),
    taste:read('taste',empty),eq:[...savedEQ],tone:currentTone,transcode:false }
  get=()=>this.state
  subscribe=(cb:()=>void)=>{this.listeners.add(cb);return ()=>{this.listeners.delete(cb)}}
  private set(patch:Partial<State>){
    if((patch.queue&&patch.queue!==this.state.queue)||(patch.index!==undefined&&patch.index!==this.state.index))this.queueRevision++
    this.state={...this.state,...patch}
    const {playing,waiting,volume,muted}=this.state
    this.game.playback(playing&&!waiting&&!muted,volume,waiting&&!muted)
    if(patch.taste)write(this.tasteKey,patch.taste)
    for(const fn of this.listeners)fn()
  }
  constructor(){
    const syncLock=()=>{
      const volumeLocked=this.game.requested()
      if(volumeLocked===this.state.volumeLocked)return
      // On both edges commit the safe level. There is deliberately no
      // cached pre-game volume that could come back on unlock or restart.
      if(this.state.muted)write('volumeMuted',true)
      write('volume',gameBaseVolume)
      this.set({volume:gameBaseVolume,volumeLocked})
    }
    this.game.subscribe(syncLock)
    syncLock()
    const a=this.audio
    a.crossOrigin='anonymous'
    a.onwaiting=()=>{if(!a.paused)this.set({waiting:true})}
    a.onpause=()=>{if(!a.ended)this.set({playing:false,waiting:false})}
    a.onplaying=()=>{
      const t=this.state.current
      if(!t)return
      if(this.link.automatic&&this.link.mode==='connected'&&!this.finishArrival){a.pause();return}
      this.set({playing:true,waiting:false})
      this.finishArrival?.(true)
      if(!this.started) {
        this.started=true
        this.historyAt ||= Math.max(Date.now(),(this.state.taste.history[0]?.at||0)+1)
        this.log(false)
        if(t.serverId!=='demo')void api.scrobble(t.serverId,t.id,false).catch(()=>{})
      }
    }
    a.onended=()=>this.next(true) // Account for the final samples before planning the next track.
    a.onerror=()=>{
      const t=this.state.current
      if(!t||!a.error)return
      if(t.serverId!=='demo' && !this.state.transcode){
        this.open(t,true,Math.floor(this.resumeTarget||this.position))
        return
      }
      this.set({waiting:false,playing:false})
      notice('Не удалось воспроизвести «'+t.title+'». Проверьте соединение и транскодирование.')
      if(this.finishArrival){this.finishArrival(false);return}
      if(++this.failures<3 && this.state.index+1<this.state.queue.length) {
        const rev=this.revision
        setTimeout(()=>{if(this.revision===rev)this.next(true,true)},1200)
      }
    }
    a.ontimeupdate=()=>{
      const t=this.state.current
      const delta=a.currentTime-this.lastTime
      this.lastTime=a.currentTime
      if(!t||!this.started||a.seeking||delta<=0||delta>2)return
      this.heard+=delta
      if(this.heard>2)this.failures=0
      const progress=this.heard/(this.duration||480)
      const checkpoint=progress>=.85?2:progress>=.5?1:0
      if(checkpoint>this.checkpoint){
        this.checkpoint=checkpoint
        this.log(false)
        this.replan()
      }
      if(!this.submitted&&this.heard>=Math.min(240,(this.duration||480)/2)){
        this.submitted=true
        if(t.serverId!=='demo')void api.scrobble(t.serverId,t.id,true).catch(()=>notice('Navidrome не сохранил прослушивание'))
      }
    }
    a.onseeking=()=>{this.lastTime=a.currentTime;this.game.resetTrack()}
    window.addEventListener('beforeunload',()=>{
      this.log(false)
      const {queue,index,current,wave}=this.state
      if(!queue.length||this.tasteKey!=='taste')return
      const start=Math.max(0,index-120)
      const saved=queue.slice(start,start+1000)
      const resume:LastQueue={
        keys:saved.map(t=>t.key),index:index-start,
        heard:this.completed?0:this.heard, submitted:!this.completed&&this.submitted,
        historyAt:this.completed?0:this.historyAt,
        position:current&&!this.audio.ended?Math.floor(this.position):0,
        radio:wave?{mode:wave.mode,genre:wave.genre,seed:wave.seed?.key,focus:wave.focus,...this.planner?.save(saved)}:undefined
      }
      write('resume',resume)
    })
    if(navigator.mediaSession){
      const session=navigator.mediaSession
      session.setActionHandler('play',()=>{if(a.paused)this.toggle()})
      session.setActionHandler('pause',()=>a.pause())
      session.setActionHandler('previoustrack',()=>this.previous())
      session.setActionHandler('nexttrack',()=>this.next())
      session.setActionHandler('seekto',d=>this.seek(d.seekTime??0))
    }
    api.onCommand(c=>this.command(c))
    api.onStatus?.(s=>{
      if(!s.automatic&&this.finishArrival)this.finishArrival(false)
      this.link=s
    })
    api.onTransfer?.(({id,event})=>{
      void this.handleTransfer(event).catch(()=>false).then(value=>api.transferred(id,value))
    })
  }
  private capture():TransferData|false{
    const {queue,index,current,wave}=this.state
    if(!current||index<0||this.completed)return false
    const ref=({id,serverId}:Track)=>({id,serverId})
    const start=Math.max(0,index-24)
    return {song:ref(current),queue:queue.slice(start,start+200).map(ref),index:index-start,
      position:this.position,heard:this.heard,submitted:this.submitted,
      wave:wave?{mode:wave.mode,genre:wave.genre,focus:wave.focus,seed:wave.seed?ref(wave.seed):undefined}:undefined}
  }
  private locate(ref:SongRef){
    return (this.allTracks.length?this.allTracks:this.tracks).find(t=>t.serverId===ref.serverId&&t.id===ref.id)
  }
  private async available(track:Track){
    for(const suffix of ['', '?format=mp3']){
      try{
        const res=await fetch(stream(track)+suffix,{headers:{Range:'bytes=0-2047'},signal:AbortSignal.timeout(3400)})
        const reader=res.body?.getReader()
        if(!reader)continue
        try{
          if(res.ok&&(await reader.read()).value?.length)return true
        }finally{void reader.cancel().catch(()=>{})}
      }catch{ /* Try the server's MP3 fallback before declining. */ }
    }
    return false
  }
  private async receive(data:TransferData,track:Track){
    const map=new Map((this.allTracks.length?this.allTracks:this.tracks).map(t=>[t.key,t]))
    const wave=data.wave?{...data.wave,seed:data.wave.seed?this.locate(data.wave.seed):undefined}:undefined
    const planner=wave?new WaveQueue(wave):undefined
    const queue:Track[]=[]
    let index=-1
    for(let i=0;i<data.queue.length;i++){
      const ref=data.queue[i]
      const t=map.get(ref.serverId+':'+ref.id)
      if(!t)continue
      if(i===data.index)index=queue.length
      if(i<=data.index)planner?.visit(t)
      queue.push(t)
    }
    if(index<0||queue[index].key!==track.key)return false
    this.log(false)
    this.started=false;this.completed=false;this.submitted=data.submitted;this.heard=data.heard
    this.historyAt=0;this.checkpoint=data.heard/(track.duration||480)>=.85?2:data.heard/(track.duration||480)>=.5?1:0
    this.failures=0;this.original=undefined;this.planner=planner;this.remoteRadio=!!planner
    this.set({queue,current:track,index,wave,shuffle:false,repeat:0})
    const resume=Math.max(0,Math.min(data.position,track.duration?Math.max(0,track.duration-.12):Infinity))
    return new Promise<boolean>(resolve=>{
      const finish=(ok:boolean)=>{
        clearTimeout(timer)
        this.finishArrival=undefined
        if(!ok){this.audio.pause();this.set({waiting:false,playing:false})}
        resolve(ok)
      }
      const timer=setTimeout(()=>finish(false),7400)
      this.finishArrival=finish
      this.open(track,false,0,true,resume)
    })
  }
  private async handleTransfer(event:TransferEvent):Promise<TransferData|boolean>{
    const current=this.state.current
    const matches=(ref:SongRef)=>current?.id===ref.id&&current?.serverId===ref.serverId
    switch(event.kind){
      case 'capture':return this.capture()
      case 'check':{
        const t=this.locate(event.data.song)
        return t?this.available(t):false
      }
      case 'pause':{
        if(event.expected&&!matches(event.expected))return false
        this.pausedByMove=!this.audio.paused
        this.audio.pause()
        this.set({playing:false,waiting:false})
        this.log(false)
        return this.capture()||!event.expected
      }
      case 'park':
        this.audio.pause()
        this.set({playing:false,waiting:false})
        return true
      case 'restore':
        if(this.pausedByMove&&matches(event.song)&&this.audio.paused)this.play()
        this.pausedByMove=false
        return true
      case 'arrive':{
        const t=this.locate(event.data.song)
        return !!t&&this.receive(event.data,t)
      }
    }
  }
  // An explicit choice of a different song switches ownership but keeps the
  // new local queue. A plain Play resumes the other device at its last sample.
  private takeControl(selected:Track|undefined,fresh:()=>void):boolean{
    if(!this.link.automatic)return false
    if(this.link.moving||this.taking)return true
    if(this.link.mode!=='connected')return false
    this.taking=true
    const {automatic}=this.link
    void api.transfer({kind:'play',selected:selected?{serverId:selected.serverId,id:selected.id}:undefined})
      .then(async result=>{
        // An IPC invoke response can arrive before the queued lan-state event.
        // Confirm the role before retrying an explicit local selection.
        if(result==='local'){
          const state=await api.status()
          if(state.automatic===automatic&&state.mode==='hosting'&&!state.moving){
            this.link=state
            this.taking=false
            fresh()
          }
        }
      }).catch(e=>notice(message(e))).finally(()=>{this.taking=false})
    return true
  }
  private init(){
    if(!this.context){
      const ctx=this.context=new AudioContext()
      const source=ctx.createMediaElementSource(this.audio)
      if(ctx.audioWorklet)void this.enableAnalysis(ctx,source)
      const analyser=this.analyser=ctx.createAnalyser()
      analyser.fftSize=ctx.sampleRate>128000?8192:ctx.sampleRate>64000?4096:2048
      analyser.smoothingTimeConstant=.19
      this.updateTone=equalizerGraph(ctx,source,analyser,this.state.eq,this.state.tone)
      const output=this.master=ctx.createGain()
      output.gain.value=this.state.muted?0:1
      this.game.bind(ctx,analyser,output,this.state.volume)
      output.connect(ctx.destination)
    }
    void this.context.resume()
  }
  private async enableAnalysis(ctx:AudioContext,source:MediaElementAudioSourceNode){
    try{
      await ctx.audioWorklet.addModule('/profile.worklet.js')
      const profiler=this.profiler=new AudioWorkletNode(ctx,'aurum-profile',{outputChannelCount:[1]})
      profiler.port.onmessage=e=>{
        const {revision,sample}=e.data
        const {current,taste}=this.state
        if(revision!==this.revision||!current||!this.started||this.completed)return
        const features=estimateTempo(sample)
        const prior=taste.sound?.[current.key]
        if(prior&&prior.seconds>features.seconds)return
        // Retain a confident pulse estimate when a quiet passage lacks a beat.
        if(prior?.bpm&&!features.bpm){
          features.bpm=prior.bpm;features.confidence=prior.confidence
        }
        const sound:NonNullable<Taste['sound']>={[current.key]:features}
        let size=1
        for(const [key,value] of Object.entries(taste.sound??{})){
          if(key===current.key)continue
          sound[key]=value
          if(++size===3500)break
        }
        this.set({taste:{...taste,sound}})
        this.replan()
      }
      source.connect(profiler).connect(ctx.destination)
      profiler.port.postMessage(this.revision)
    }catch{
      // An unavailable analysis module should never interrupt playback.
      console.warn('Анализ звучания недоступен. Волна продолжит подбор по тегам и истории.')
    }
  }
  private log(skipped:boolean){
    const {current:t,taste}=this.state
    if(!t||!this.started||this.completed)return
    const progress=Math.min(1,this.heard/(this.duration||240))
    const entry={key:t.key,at:this.historyAt,progress,skipped:skipped&&progress<.45&&!this.submitted}
    const history=[entry,...taste.history.filter(h=>h.at!==this.historyAt)].slice(0,2000)
    this.set({taste:{...taste,history}})
  }
  private wavePool(){
    const shared=this.link.shared
    if(this.remoteRadio&&shared){
      return (this.allTracks.length?this.allTracks:this.tracks).filter(t=>shared.includes(t.serverId))
    }
    return this.tracks
  }
  private replan() {
    const {queue,index,wave}=this.state
    if(!this.planner||!wave||index<0||!this.tracks.length)return
    this.set({queue:this.planner.plan(this.wavePool(),this.state.taste,queue,index)})
  }
  reason(t:Track){return this.planner?.explain(t)}
  get position(){return this.offset+this.audio.currentTime}
  get duration(){
    const d=this.audio.duration
    return (!this.state.transcode&&Number.isFinite(d)&&d>0?d:this.state.current?.duration)||0
  }
  private play(){
    this.init()
    if(this.restoring&&this.state.current){
      this.open(this.state.current,false,0,true,this.offset)
      return
    }
    const rev=this.revision
    this.audio.play().catch(e=>{
      if(rev===this.revision&&e.name!=='AbortError'&&e.name!=='NotSupportedError'){
        this.set({playing:false,waiting:false}); notice(message(e))
      }
    })
  }
  private async artwork(t:Track){
    if(!navigator.mediaSession)return
    const meta=new MediaMetadata({title:t.title, artist:t.artist, album:t.album})
    navigator.mediaSession.metadata=meta
    const img=new Image()
    img.crossOrigin='anonymous'
    img.src=cover(t,320)
    try {
      await img.decode()
      if(navigator.mediaSession.metadata!==meta)return
      const c=document.createElement('canvas')
      c.width=c.height=320
      c.getContext('2d')!.drawImage(img,0,0,320,320)
      meta.artwork=[{src:c.toDataURL('image/jpeg',.9),sizes:'320x320',type:'image/jpeg'}]
    }catch{ /* The system player can display the text alone. */ }
  }
  private open(t:Track,mp3=false,offset=0,autoplay=true,resume=0){
    this.revision++
    this.profiler?.port.postMessage(this.revision)
    this.restoring=false
    this.offset=offset
    this.lastTime=0
    this.resumeTarget=resume
    this.audio.onloadedmetadata=resume?()=>{this.audio.currentTime=resume;this.resumeTarget=0}:null
    this.set({transcode:mp3,waiting:autoplay,playing:false})
    this.audio.src=stream(t)+(mp3?'?format=mp3&timeOffset='+offset:'')
    void this.artwork(t)
    if(autoplay)this.play()
  }
  select(index:number, queue=this.state.queue, wave:WaveOptions|undefined=this.state.wave, ended=false){
    const t=queue[index]
    if(!t)return
    if(this.takeControl(t,()=>this.select(index,queue,wave,ended)))return
    this.log(!ended)
    this.started=false; this.submitted=false; this.heard=0
    this.historyAt=0; this.checkpoint=0; this.completed=false
    this.planner?.visit(t)
    this.set({queue,index,current:t,wave})
    this.open(t)
  }
  start(list:Track[], index=0, wave?:WaveOptions, planner?:WaveQueue){
    if(!list.length||!list[index])return notice('Нет подходящих треков. Попробуйте изменить настройки волны.')
    if(this.takeControl(list[index],()=>this.start(list,index,wave,planner)))return
    this.original=undefined
    this.planner=planner
    this.remoteRadio=false
    const mix=this.state.shuffle&&!wave
    if(mix){
      this.original=list
      list=[list[index],...shuffled(list.filter((_,i)=>i!==index))]
      index=0
    }
    this.set({wave,shuffle:mix,repeat:wave?0:this.state.repeat})
    this.select(index,list,wave)
  }
  choose(list:Track[],index:number){
    const t=list[index]
    if(!t)return
    if(t.key===this.state.current?.key){
      if(this.takeControl(t,()=>this.start(list,index)))return
      this.toggle()
    }else this.start(list,index)
  }
  genre(list:Track[]){
    if(!list.length)return
    const remote=this.link.remote?.song
    const other=list.find(t=>t.serverId!==remote?.serverId||t.id!==remote.id)
    if(this.takeControl(other||list[0],()=>this.genre(list)))return
    this.planner=undefined
    this.original=list
    const queue=shuffled(list)
    if(list.length>1&&queue[0].key===this.state.current?.key){
      const other=1+Math.floor(Math.random()*(list.length-1))
      ;[queue[0],queue[other]]=[queue[other],queue[0]]
    }
    this.set({wave:undefined,shuffle:true,repeat:0})
    this.select(0,queue)
  }
  radio(options:WaveOptions=this.options){
    const planner=new WaveQueue(options)
    this.start(planner.start(this.tracks,this.state.taste),0,options,planner)
  }
  next(ended=false,failed=false){
    const {queue,index,repeat,wave,current}=this.state
    if(this.link.moving||this.taking)return
    if(!current)return queue.length?this.select(0):this.radio()
    if(ended&&repeat===2&&!failed)return this.select(index,queue,wave,true)
    // Commit this listen before sampling the very next song. Do it once,
    // including when the queue is exhausted or playback cannot continue.
    this.log(!ended)
    this.completed=true
    let list=queue
    let to=index+1
    if(this.planner&&wave){
      if(failed)this.planner.exclude(current)
      list=this.planner.plan(this.wavePool(),this.state.taste,queue,index)
      if(to>120){list=list.slice(16);to-=16}
    }
    if(to<list.length||(!wave&&repeat===1))this.select(to%list.length,list,wave,ended)
    else if(!ended&&!wave)this.select(0)
    else {
      this.audio.pause()
      this.set({playing:false,waiting:false})
      if(wave)notice('Волна закончилась. Измените настройки подбора.')
    }
  }
  previous(){
    if(this.position>4||this.state.index<=0)this.seek(0)
    else this.select(this.state.index-1)
  }
  toggle(){
    if(this.takeControl(undefined,()=>this.toggle()))return
    if(!this.state.current)return this.state.queue.length?this.select(0):this.radio()
    if(!this.audio.paused){this.audio.pause();return}
    if(this.completed||this.audio.ended||this.audio.error)return this.select(this.state.index)
    this.play()
  }
  seek(value:number){
    if(!this.state.current||!this.duration)return
    const pos=Math.max(0,Math.min(value,this.duration))
    if(this.restoring){this.offset=pos;this.audio.dispatchEvent(new Event('timeupdate'));return}
    if(this.state.transcode)this.open(this.state.current,true,Math.floor(pos),!this.audio.paused)
    else this.audio.currentTime=pos
  }
  volume(v:number){
    // Gate all ordinary controls here, including keyboard, delayed LAN
    // packets from an older remote and a slider event queued before lock.
    if(this.game.requested()||!Number.isFinite(v))return
    if(v<=0){this.mute(true);return}
    const volume=Math.min(1,v)
    this.set({volume})
    write('volume',volume)
    if(this.state.muted)this.mute(false)
  }
  mute(muted:boolean){
    if(muted===this.state.muted)return
    if(!muted)write('volume',this.state.volume)
    write('volumeMuted',muted)
    this.set({muted})
    if(this.master){
      const now=this.master.context.currentTime
      this.master.gain.cancelAndHoldAtTime(now)
      this.master.gain.linearRampToValueAtTime(muted?0:1,now+.025)
    }
  }
  equalize(values:number[],preset?:string){
    const eq=migrateEQ(values)
    const base=this.state.tone
    const tone=preset??(base==='meat'||base==='car'?base:identify(eq))
    this.set({eq,tone});write('eq',eq);write('tone',tone)
    this.updateTone?.(eq,tone)
  }
  preset(id:string){
    const p=presets.find(p=>p.id===id)
    if(p)this.equalize([...p.gains],p.id)
  }
  repeat(){this.set({repeat:(([1,2,0] as const)[this.state.repeat])})}
  shuffle(){
    const {queue,index,current,shuffle,wave}=this.state
    if(wave&&this.planner){
      this.planner.reshuffle()
      this.replan()
      notice('Волна подобрала новые треки')
      return
    }
    if(shuffle&&this.original&&current){
      const i=this.original.indexOf(current)
      if(i>=0)this.set({queue:this.original,index:i})
      this.original=undefined
    }else if(!shuffle&&current){
      this.original=queue
      this.set({queue:[...queue.slice(0,index+1),...shuffled(queue.slice(index+1))]})
    }
    this.set({shuffle:!shuffle})
  }
  add(t:Track){
    this.set({queue:[...this.state.queue,this.planner?.pin(t)??t]})
    this.original=undefined
    notice('В очереди • '+t.title)
  }
  drop(index:number){
    if(index===this.state.index||!this.state.queue[index])return
    if(index>this.state.index)this.planner?.exclude(this.state.queue[index])
    this.original=undefined
    this.set({queue:this.state.queue.filter((_,i)=>i!==index),index:this.state.index-Number(index<this.state.index)})
  }
  liked(t:Track){return this.state.taste.likes.includes(t.key)||!!t.starred}
  async like(t=this.state.current){
    if(!t||this.pendingStars.has(t.key))return
    const value=!this.liked(t)
    const revision=this.tasteKey
    this.pendingStars.add(t.key)
    this.starRevision++
    try{
      if(t.serverId!=='demo')await api.star(t.serverId,t.id,value)
      if(this.tasteKey!==revision)return
      const at=value?Date.now():undefined
      for(const row of [t,...this.state.queue,...this.allTracks])if(row.key===t.key){
        row.starred=value; row.starredAt=at
      }
      const taste=this.state.taste, likedAt={...taste.likedAt}
      if(at)likedAt[t.key]=at
      else delete likedAt[t.key]
      this.set({taste:{...taste,likedAt,likes:value?[...new Set([...taste.likes,t.key])]:taste.likes.filter(k=>k!==t.key),
        dislikes:taste.dislikes.filter(k=>k!==t.key)}})
      this.starRevision++
      this.replan()
    }catch(e){notice(message(e))}
    finally{this.pendingStars.delete(t.key)}
  }
  dislike(t:Track){
    const taste=this.state.taste
    const undo=taste.dislikes.includes(t.key)
    this.set({taste:{...taste,dislikes:undo?taste.dislikes.filter(k=>k!==t.key):[t.key,...taste.dislikes]}})
    notice(undo?'Трек снова доступен для волны':'Исключено из волны • Отменить можно в настройках')
    if(!undo&&this.state.current?.key===t.key){
      if(this.state.queue.length===1&&!this.state.wave)this.audio.pause()
      else this.next()
    }else this.replan()
  }
  clearHistory(){
    this.started=false;this.historyAt=0
    this.profiler?.port.postMessage(-1)
    this.set({taste:{...this.state.taste,history:[],sound:{}}})
    this.replan()
  }
  reset(demo:boolean){
    this.log(false)
    this.revision++;this.profiler?.port.postMessage(-1);this.audio.pause();this.audio.removeAttribute('src');this.audio.load()
    this.started=false;this.original=undefined;this.offset=0;this.restoring=false
    this.planner=undefined;this.completed=false;this.checkpoint=0
    this.heard=0;this.historyAt=0;this.submitted=false;this.starRevision++
    this.tasteKey=demo?'sampleTaste':'taste'
    this.tracks=[];this.allTracks=[]
    if(navigator.mediaSession)navigator.mediaSession.metadata=null
    this.set({current:undefined,queue:[],index:-1,wave:undefined,waiting:false,playing:false,shuffle:false,taste:read(this.tasteKey,empty)})
  }
  async refreshStars(){
    if(!this.allTracks.length||this.pendingStars.size)return
    const revision=this.starRevision, tracks=this.allTracks
    const ids=[...new Set(tracks.map(t=>t.serverId).filter(id=>id!=='demo'))]
    const results=await Promise.all(ids.map(async id=>{
      try{return {id,stars:await api.stars(id)}}catch{return undefined}
    }))
    if(revision!==this.starRevision||tracks!==this.allTracks||this.pendingStars.size)return
    let changed=false
    for(const result of results){
      if(!result)continue // A failed server must not clear its cached favorites.
      const byKey=new Map(result.stars.map(s=>[s.key,s.at]))
      for(const t of tracks){
        if(t.serverId!==result.id)continue
        const value=byKey.has(t.key),at=byKey.get(t.key)
        if(!!t.starred===value&&t.starredAt===at)continue
        t.starred=value; t.starredAt=at; changed=true
      }
    }
    if(changed)this.syncStars(tracks,false)
  }
  syncStars(tracks:Track[],canRestore:boolean){
    this.allTracks=tracks
    this.starRevision++
    if(!tracks.length)return
    const byKey=new Map(tracks.map(t=>[t.key,t]))
    for(const entry of this.state.queue){
      const live=byKey.get(entry.key)
      if(live){entry.starred=live.starred;entry.starredAt=live.starredAt}
    }
    const taste=this.state.taste,likedAt={...taste.likedAt}
    const likes=taste.likes.filter(k=>!byKey.has(k)||byKey.get(k)?.starred)
    for(const k of Object.keys(likedAt))if(byKey.has(k)&&!byKey.get(k)?.starred)delete likedAt[k]
    this.set({taste:{...taste,likes,likedAt}})
    if(!canRestore||this.state.queue.length){this.replan();return}
    const last=read<LastQueue|undefined>('resume',undefined)
    if(!last||!Array.isArray(last.keys))return
    const radio=last.radio
    const wave=radio?{mode:radio.mode,genre:radio.genre,focus:radio.focus,seed:radio.seed?byKey.get(radio.seed):undefined}:undefined
    const planner=wave?new WaveQueue(wave,radio?.removed):undefined
    const queue:Track[]=[]
    let index=-1
    for(let i=0;i<last.keys.length;i++){
      const row=byKey.get(last.keys[i])
      if(!row)continue
      if(i===last.index)index=queue.length
      const entry=planner?radio?.pinned?.includes(i)?planner.pin(row):{...row}:row
      if(i<=last.index)planner?.visit(entry)
      queue.push(entry)
    }
    if(!queue.length)return
    const current=queue[index]
    if(current){
      this.restoring=true
      this.offset=Math.min(last.position,current.duration||0)
      this.heard=last.heard||0
      this.historyAt=last.historyAt||0
      this.submitted=!!last.submitted
      this.checkpoint=this.heard/(current.duration||480)>=.85?2:this.heard/(current.duration||480)>=.5?1:0
    }
    this.planner=planner
    this.set({queue,current,index,wave})
    this.replan()
  }
  command(c:Command){
    const shared=this.link.shared
    if(shared){
      const {queue,index,current}=this.state
      if(c.type==='wave'){
        const planner=new WaveQueue(this.options)
        const available=(this.allTracks.length?this.allTracks:this.tracks).filter(t=>shared.includes(t.serverId))
        const choices=planner.start(available,this.state.taste)
        if(choices.length){
          this.start(choices,0,this.options,planner)
          this.remoteRadio=true
        }
        return
      }
      if(!current||!shared.includes(current.serverId))return
      // Hidden entries must not be selectable by a stale queue command.
      if(c.type==='choose'&&c.offset>(this.remote().upcoming?.length??0))return
      if(c.type==='next'||c.type==='previous'){
        const next=c.type==='previous'?queue[Math.max(0,index-1)]:(queue[index+1]||queue[0])
        if(next&&!shared.includes(next.serverId))return
      }
    }
    switch(c.type){
      case 'choose':
        // Never play a different song if a like or a track transition re-ranked the queue in transit.
        if(c.revision===this.queueRevision&&Number.isInteger(c.offset)&&c.offset>=1&&c.offset<=5)
          this.select(this.state.index+c.offset)
        return
      case 'wave':return this.radio()
      case 'previous':return this.previous()
      case 'next':return this.next()
      case 'toggle':return this.toggle()
      case 'like':return void this.like()
      case 'volume':return this.volume(c.value)
      case 'mute':return this.mute(c.value)
      case 'seek':return this.seek(c.value)
    }
  }
  remote():RemoteState {
    const {current:t,volume,muted,volumeLocked,playing,queue,index}=this.state
    const next=queue.slice(index+1,index+6)
    const hidden=next.findIndex(item=>this.link.shared&&!this.link.shared.includes(item.serverId))
    const upcoming=next.slice(0,hidden<0?5:hidden).map(({title,artist})=>({title,artist}))
    return {title:t?.title??'',artist:t?.artist??'',volume:muted?0:volume,volumeLocked,
      playing,position:this.position,duration:this.duration,
      liked:t?this.liked(t):false,revision:this.queueRevision,upcoming,
      song:t?{serverId:t.serverId,id:t.id}:undefined}
  }
}
export const player=new Player()
