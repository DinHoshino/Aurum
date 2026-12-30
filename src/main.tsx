import '@fontsource/manrope/500.css'
import '@fontsource/manrope/600.css'
import '@fontsource/manrope/700.css'
import '@fontsource/manrope/800.css'
import '@fontsource/orbitron/800.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/press-start-2p/400.css'
import './style.css'
import './library.css'
import { Genres } from './GenreBrowser'
import { byGenre } from './genres'
import { Lyrics } from './LyricsView'
import { Immersive } from './Immersive'
import { GamePanel } from './GamePanel'
import { createRoot } from 'react-dom/client'
import { useState, useMemo, useRef, useEffect, useDeferredValue } from 'react'
import { ArrowLeft, ChevronDown, ChevronRight, CircleAlert, Expand, Heart,
  History, House, LibraryBig, ListMusic, ListPlus, LoaderCircle, Maximize, MonitorSpeaker, Music2,
  Pause, Play, Plus, Radio, RefreshCw, Search, Server, Settings2, SlidersHorizontal, Layers3, Shapes, Shuffle, X } from 'lucide-react'
import type { Track, Playlist, LanStatus, WaveOptions } from './types'
import { CatalogLoader, type Catalog } from './catalog'
import { cover, demo, message, notice, read, time, write } from './helpers'
import { player } from './player'
import { recommend } from './wave'
import { collections } from './collections'
import { Spectrum } from './Spectrum'
import type { Density, VisualStyle } from './ascii'
import { PairPrompt, RemoteBadge, useNearby } from './Nearby'
import { Devices } from './Devices'
import { Art, Brand, Chrome, Icon, HeartButton, Meter, Transport, Welcome, usePlayer } from './Controls'
import { Equalizer, Queue, RetryStatus, Servers, Settings, Tune, modes, focusNames } from './Panels'

type Panel='settings'|'servers'|'eq'|'game'|'devices'|'wave'|'queue'
type Page='home'|'mixes'|'library'|'favorites'|'history'|'playlists'|'collection'|'recommendations'|'genres'
type Collection={name:string;tracks:Track[];genre?:boolean}
const api=window.aurum
const links=[
  ['home','Главная',House],['mixes','Подборки',Layers3],['library','Медиатека',LibraryBig],['genres','Жанры',Shapes],['favorites','Избранное',Heart],
  ['history','История',History],['playlists','Плейлисты',ListMusic],
] as const

const mixes=[
  ['discovery','Открытия','Больше незнакомых треков','city.png'],
  ['calm','Тихий час','Мягкий ритм для отдыха','tide.svg'],
  ['energy','На скорости','Для движения и тренировок','rush.svg']
] as const

function Mixes({active,genres,open}:{active:Track[];genres:string[];open:(x:Collection)=>void}){
  const {taste}=usePlayer()
  const [genre,choose]=useState('')
  const [version,reroll]=useState(0)
  const today=new Date()
  const daily=today.getFullYear()*10_000+(today.getMonth()+1)*100+today.getDate()+version
  const shelves=useMemo(()=>collections(active,taste,daily),[active,taste,daily])
  const songs=useMemo(()=>recommend(active,taste,{randomSeed:daily,genre,limit:30}),[active,daily,genre,taste])
  const show=(name:string,mode:WaveOptions['mode'])=>{
    open({name,tracks:recommend(active,taste,{mode,randomSeed:daily,limit:30}).map(r=>r.track)})
  }
  return <>
    <div className="mixes">{mixes.map(([id,name,sub,image])=>
      <button key={id} onClick={()=>show(name,id)}>
        <img src={'/'+image} alt=""/><span><b>{name}</b><small>{sub}</small></span><ChevronRight size={20}/>
      </button>
    )}</div>
    {!!shelves.length&&<div className="personalMixes">{shelves.map(m=><button key={m.name} onClick={()=>open(m)}>
      <div className="sleeves">{m.tracks.slice(0,3).reverse().map(t=><Art key={t.key} track={t} size={160}/>)}</div>
      <div className="trackText"><b title={m.name}>{m.name}</b><span>{m.detail}</span></div>
      <ChevronRight size={16}/>
    </button>)}</div>}
    <div className="heading daily">
      <h2>Микс дня</h2>
      <Icon title="Изменить подборку" click={()=>reroll(version+1)}><RefreshCw/></Icon>
      <div className="spacer"/>
      {genres.length>0&&<select value={genre} aria-label="Жанр микса" onChange={e=>choose(e.target.value)}>
        <option value="">Все жанры</option>{genres.map(g=><option key={g}>{g}</option>)}
      </select>}
      <button className="primary short" disabled={!songs.length} onClick={()=>player.start(songs.map(s=>s.track))}><Play size={14} fill="currentColor"/>Слушать</button>
    </div>
    <Tracks tracks={songs.map(s=>s.track)} reasons={songs.map(s=>s.reason)} names={new Map()}/>
  </>
}

function Tracks({tracks,reasons,names}:{tracks:Track[];reasons?:string[];names:Map<string,string>}){
  const [cap,show]=useState(60)
  const {current,playing}=usePlayer()
  if(!tracks.length)return <div className="empty"><Music2/>Здесь пока нет треков</div>
  return <div className="table">
    {tracks.slice(0,cap).map((t,i)=>{
      const active=t.key===current?.key
      function play(){player.choose(tracks,i)}
      return <div key={i+':'+t.key} className={'song '+(active?'active':'')} onDoubleClick={e=>{if(!(e.target as HTMLElement).closest('button'))play()}}>
        <button className="songStart" onClick={play} title={active&&playing?'Пауза':'Слушать '+t.title}>
          <div className="thumb"><Art track={t}/><div className="hoverPlay">{active&&playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}</div></div>
          <div className="trackText"><b title={t.title}>{t.title}</b><span title={t.artist}>{t.artist}</span></div>
          {active&&playing&&<Meter/>}
        </button>
        <span className="album ellipsis" title={reasons?.[i]||t.album}>{reasons?.[i]||t.album}</span>
        <span className="tag ellipsis" title={names.get(t.serverId)}>{names.size>1?names.get(t.serverId):t.genre||t.suffix?.toUpperCase()}</span>
        <HeartButton t={t}/>
        <Icon title="Радио по треку" click={()=>player.radio({seed:t})}><Radio/></Icon>
        <Icon title="Добавить в очередь" click={()=>player.add(t)}><ListPlus/></Icon>
        <time>{time(t.duration)}</time>
      </div>
    })}
    {tracks.length>cap&&<button className="secondary more" onClick={()=>show(cap+100)}>Показать ещё</button>}
  </div>
}
function Groups({tracks,artist,open}:{tracks:Track[];artist:boolean;open:(x:Collection)=>void}){
  const [cap,show]=useState(40)
  const groups=useMemo(()=>{
    const map=new Map<string,Track[]>()
    for(const t of tracks){
      const key=artist?t.artist:t.serverId+':'+(t.albumId||t.album+' • '+t.artist)
      const group=map.get(key)||[]
      group.push(t);map.set(key,group)
    }
    return [...map.values()]
  },[tracks,artist])
  return <><div className="gallery">{groups.slice(0,cap).map(group=>{
    const t=group[0],name=artist?t.artist:t.album
    return <button className="tile" key={t.key} onClick={()=>open({name,tracks:group.slice().sort((a,b)=>
      (a.discNumber||0)-(b.discNumber||0)||(a.track||0)-(b.track||0))})}>
      <Art track={t} size={350}/><div className="trackText"><b>{name}</b><span>{artist?'Треков • '+group.length:t.artist}</span></div>
    </button>
  })}</div>{cap<groups.length&&<button className="secondary more" onClick={()=>show(cap+40)}>Показать ещё</button>}</>
}

function LoadingCatalog({loaded}:{loaded:number}){
  const [seconds,show]=useState(0)
  useEffect(()=>{
    const start=Date.now()
    const timer=setInterval(()=>show(Math.floor((Date.now()-start)/1000)),1000)
    return ()=>clearInterval(timer)
  },[])
  return <div className="empty" role="status">
    <LoaderCircle className="spin"/>Загружаем медиатеку…
    <span className="receivedCount">
      {loaded?<>{'Получено треков '}<b>{loaded.toLocaleString('ru-RU')}</b></>:'Ждём ответ Navidrome'}
      {seconds>=3&&<span aria-hidden="true"> · {time(seconds)}</span>}
    </span>
  </div>
}

function App(){
  const [sources,setSources]=useState<Catalog[]>([])
  const [loaders]=useState(()=>new Map<string,CatalogLoader>())
  const [received,setReceived]=useState<Record<string,number>>({})
  const retry=(id:string)=>loaders.get(id)?.retry()
  function stopLoaders(){
    for(const loader of loaders.values())loader.cancel()
    loaders.clear()
  }
  const [ready,setReady]=useState(false)
  const [sample,sampleMode]=useState(false)
  const [panel,setPanel]=useState<Panel>()
  const [lan,stateLan]=useState<LanStatus>({mode:'off'})
  const nearby=useNearby()
  const [page,go]=useState<Page>('home')
  const [collection,pick]=useState<Collection>()
  const [tab,setTab]=useState(0)
  const [filter,scope]=useState('')
  const [query,search]=useState('')
  const [sort,order]=useState('artist')
  const [options,tune]=useState(player.options)
  const [motion,adjust]=useState<number>(()=>Math.min(2.5,Math.max(0,Number(read('motion',matchMedia('(prefers-reduced-motion: reduce)').matches?0:1))||0)))
  const [style,selectStyle]=useState<VisualStyle>(read('visualStyle','orbit'))
  const [density,setDensity]=useState<Density>(read('glyphSize','fine'))
  const choose=(s:VisualStyle)=>{selectStyle(s);write('visualStyle',s)}
  const size=(s:Density)=>{setDensity(s);write('glyphSize',s)}
  const visual={motion,style,density}
  const [seed,refresh]=useState(()=>Math.random()*1e8)
  const [full,expand]=useState(false)
  const [maximized,maximize]=useState(false)
  const [lyrics,showWords]=useState(false)
  const [toast,notify]=useState('')
  const [fatal,fail]=useState('')
  const {current,playing,taste,wave}=usePlayer()
  const main=useRef<HTMLElement>(null),searchRef=useRef<HTMLInputElement>(null)
  const generation=useRef(0),resume=useRef(true)
  const inside=sample||!!sources.length
  const syncing=sources.some(s=>s.loading)
  const loaded=sources.reduce((sum,s)=>sum+(s.loading?received[s.server.id]||0:0),0)
  const problems=sources.filter(s=>s.error)
  const tracks=useMemo(()=>sample?demo:sources.flatMap(s=>s.tracks||[]),[sources,sample])
  const active=useMemo(()=>filter?tracks.filter(t=>t.serverId===filter):tracks,[tracks,filter])
  const lists=useMemo(()=>sources.flatMap(s=>s.lists||[]).filter(p=>!filter||p.serverId===filter),[sources,filter])
  const names=useMemo(()=>new Map(sources.map(s=>[s.server.id,s.server.name])),[sources])
  const grouped=useMemo(()=>byGenre(active),[active])
  const genres=useMemo(()=>grouped.filter(g=>!g.unmarked).map(g=>g.name).sort((a,b)=>a.localeCompare(b,'ru')),[grouped])
  const results=useMemo(()=>recommend(active,taste,{...options,limit:40,randomSeed:seed}),[active,taste,options,seed])
  const q=useDeferredValue(query.trim().toLowerCase())
  const history=useMemo(()=>{
    const byId=new Map(active.map(t=>[t.key,t]))
    return [...new Set(taste.history.map(e=>e.key))].map(k=>byId.get(k)).filter(Boolean) as Track[]
  },[taste.history,active])
  const rows=useMemo(()=>{
    if(q)return active.filter(t=>(t.title+' '+t.artist+' '+t.album+' '+(t.genres?.join(' ')||t.genre||'')).toLowerCase().includes(q))
    if(page==='collection')return collection?.tracks||[]
    if(page==='history')return history
    if(page==='favorites'){
      const at=(t:Track)=>t.starredAt||taste.likedAt?.[t.key]||0
      return active.filter(t=>t.starred||taste.likes.includes(t.key)).sort((a,b)=>at(b)-at(a))
    }
    if(page==='home'||page==='recommendations')return results.map(r=>r.track)
    if(page!=='library')return []
    const collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'})
    return active.slice().sort((a,b)=>sort==='recent'?(b.created||0)-(a.created||0)
      :sort==='popular'?(b.playCount||0)-(a.playCount||0)
      :sort==='title'?collator.compare(a.title,b.title):collator.compare(a.artist,b.artist)||collator.compare(a.album,b.album))
  },[q,active,page,results,history,taste.likes,taste.likedAt,sort,collection])

  function navigate(to:Page){
    search('');go(to);main.current?.scrollTo(0,0)
  }
  function showCollection(x:Collection){pick(x);navigate('collection')}
  async function playlist(p:Playlist){
    const id=generation.current
    try{
      const data=await api.playlist(p.serverId,p.id)
      if(id===generation.current){
        const byId=new Map(active.map(t=>[t.key,t]))
        showCollection({name:p.name,tracks:data.map(t=>byId.get(t.key)||t)})
      }
    }catch(e){notice(message(e))}
  }
  async function sync(reset=false){
    const id=++generation.current
    stopLoaders()
    try{
      const servers=await api.servers()
      if(id!==generation.current)return
      if(reset){
        resume.current=false;localStorage.removeItem('resume')
        player.reset(false);sampleMode(false);scope('');pick(undefined);navigate('home')
        const config:WaveOptions=read('options',{mode:'balanced'})
        tune(config);player.options=config
      }
      fail('')
      setReceived({})
      setSources(previous=>servers.map(server=>{
        const old=!reset&&server.enabled?previous.find(s=>s.server.id===server.id&&s.server.url===server.url&&s.server.username===server.username):undefined
        return {server,tracks:old?.tracks,lists:old?.lists,loading:server.enabled}
      }))
      setReady(true)
      for(const server of servers){
        if(!server.enabled)continue
        const loader=new CatalogLoader(api,server.id,patch=>{
          if(id!==generation.current)return
          if(patch.loading)setReceived(old=>({...old,[server.id]:0}))
          setSources(list=>list.map(x=>x.server.id===server.id?{...x,...patch}:x))
        },notice)
        loaders.set(server.id,loader)
        void loader.load()
      }
    }catch(e){fail(message(e));setReady(true)}
  }
  function startSample(){
    player.reset(true);sampleMode(true);navigate('home')
    const o:WaveOptions={mode:'balanced'}
    tune(o);player.options=o
  }
  function immerse(on:boolean){
    if(on&&!textView)expand(true)
    maximize(on)
    void api.window(on?'fullscreen':'windowed')
  }
  function toggleText(){
    if(!current)return
    if(maximized&&textView)expand(true)
    showWords(!textView)
  }
  function leaveFull(){
    showWords(false);expand(false)
    if(maximized)immerse(false)
  }
  useEffect(()=>{player.tracks=active},[active])
  useEffect(()=>{
    if(!syncing&&!sample&&tracks.length){
      // When only a secondary library is available, wait for the source
      // of the saved track. A new play selection always takes precedence.
      let waiting=false
      if(resume.current&&!player.state.queue.length&&sources.some(s=>s.retryAt)){
        const saved=read<{keys?:string[];index?:number}>('resume',{})
        const key=saved.keys?.[saved.index??-1]
        waiting=typeof key==='string'&&sources.some(s=>s.retryAt&&key.startsWith(s.server.id+':'))
      }
      player.syncStars(tracks,resume.current&&!waiting)
      resume.current=waiting
    }
  },[syncing,sample,tracks,sources])
  useEffect(()=>{
    if(sample||syncing||!tracks.length)return
    let last=Date.now()
    const refresh=()=>{
      if(Date.now()-last<15_000)return
      last=Date.now()
      void player.refreshStars()
    }
    const timer=setInterval(refresh,120_000)
    window.addEventListener('focus',refresh)
    return ()=>{clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[sample,syncing,tracks])
  useEffect(()=>{
    const unsubscribe=api.onCatalogProgress(({id,count:total})=>{
      if(loaders.has(id))setReceived(old=>({...old,[id]:total}))
    })
    const reconnect=()=>{for(const loader of loaders.values())loader.retry()}
    window.addEventListener('online',reconnect)
    void sync()
    void api.status().then(stateLan)
    const detach=api.onStatus(stateLan)
    let id:number
    const handle=(e:Event)=>{
      notify((e as CustomEvent).detail)
      clearTimeout(id);id=window.setTimeout(()=>notify(''),4000)
    }
    window.addEventListener('notice',handle)
    return ()=>{
      generation.current++
      stopLoaders()
      unsubscribe();detach();clearTimeout(id)
      window.removeEventListener('online',reconnect)
      window.removeEventListener('notice',handle)
    }
  },[])
  useEffect(()=>{
    const send=()=>api.publish(player.remote())
    void send()
    const id=lan.mode==='hosting'?setInterval(send,450):undefined
    // Send commands back to the controller immediately, including while the
    // renderer is backgrounded and Chromium throttles periodic timers.
    const unsubscribe=player.subscribe(send)
    return ()=>{unsubscribe();clearInterval(id)}
  },[lan.mode,lan.automatic])
  useEffect(()=>{
    if(lan.error)notice(lan.error)
  },[lan.error])
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){
        if(panel)setPanel(undefined)
        else if(maximized)immerse(false)
        else if(lyrics)showWords(false)
        else if(full)leaveFull()
        else if(query)search('')
        else if(page==='collection'&&collection?.genre)navigate('genres')
        else if(page!=='home')navigate('home')
        return
      }
      if(lan.mode==='connected'&&(panel==='devices'||(!inside&&!panel))){
        if((e.target as HTMLElement)?.closest('input,textarea,select'))return
        const remote=lan.remote
        if(e.code==='Space'){e.preventDefault();if(!e.repeat)void api.send({type:'toggle'});return}
        if(e.code==='ArrowRight'||e.code==='ArrowLeft'){
          e.preventDefault()
          const sign=e.code==='ArrowRight'?1:-1
          if(e.ctrlKey)void api.send({type:sign>0?'next':'previous'})
          else if(remote)void api.send({type:'seek',value:Math.max(0,Math.min(remote.duration,remote.position+sign*5))})
          return
        }
        if(remote&&(e.code==='ArrowUp'||e.code==='ArrowDown')){
          e.preventDefault()
          if(remote.volumeLocked)return
          void api.send({type:'volume',value:Math.max(0,Math.min(1,remote.volume+(e.code==='ArrowUp'?.05:-.05)))})
        }
        return
      }
      if(panel||!inside)return
      if(e.code==='F11'){e.preventDefault();if(!e.repeat)immerse(!maximized);return}
      if(e.ctrlKey&&e.code==='KeyK'){
        e.preventDefault();if(!full&&!lyrics)searchRef.current?.focus();return
      }
      if((e.target as HTMLElement)?.closest('input,textarea,select'))return
      if(e.code==='Space'){e.preventDefault();if(!e.repeat)player.toggle()}
      if(e.code==='ArrowRight')e.ctrlKey?player.next():player.seek(player.position+5)
      if(e.code==='ArrowLeft')e.ctrlKey?player.previous():player.seek(player.position-5)
      if(e.code==='ArrowUp'||e.code==='ArrowDown'){
        e.preventDefault()
        if(!player.state.volumeLocked)player.volume((player.state.muted?0:player.state.volume)+(e.code==='ArrowUp'?.05:-.05))
      }
      if(e.code==='KeyL'&&!e.repeat)toggleText()
      if(e.code==='KeyF'&&!e.repeat){if(lyrics)toggleText();else full?leaveFull():expand(true)}
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  const close=()=>setPanel(undefined)
  const done=()=>{close();leaveFull();void sync(true)}
  const art=cover(current||results[0]?.track,800)
  const title=q?'Результаты поиска':page==='collection'?collection?.name:page==='recommendations'?'Для вас':links.find(l=>l[0]===page)?.[1]
  const isHome=page==='home'&&!q
  const genreView=page==='collection'&&collection?.genre&&!q
  const textView=lyrics&&!!current
  const activeWave=wave&&!wave.seed&&wave.mode===options.mode&&wave.genre===options.genre&&wave.focus===options.focus
  const openDevices=()=>setPanel('devices')
  const openServers=()=>setPanel('servers')
  return <>
    {!ready?<div className="splash"><Brand/></div>:!inside?<Welcome done={done} preview={startSample} devices={openDevices} linked={lan.mode==='connected'}/>:
    <div className={'shell '+(full||textView||maximized?'expanded':'')+(maximized?' immersive':'')}>
      {textView?<Lyrics key={current.key} track={current} motion={motion} fullscreen={maximized} toggleScreen={()=>immerse(!maximized)}
        session={!!sources.find(s=>s.server.id===current.serverId)?.server.temporary} close={()=>showWords(false)}/>:!full&&!maximized?<><aside><Brand/>
        <nav>{links.map(([k,label,Item])=><button key={k} className={(page===k||genreView&&k==='genres')&&!q?'selected':''} onClick={()=>navigate(k)}><Item/>{label}</button>)}</nav>
        <div className="divider"/>
        <div className="asideLabel">ИСТОЧНИКИ<Icon click={openServers} title="Добавить сервер"><Plus/></Icon></div>
        <div className="sources">
          {sample?<button onClick={openServers}><span className="led"/>Деморежим</button>:
          sources.map(({server:s,error,tracks,loading})=><button key={s.id} className={filter===s.id?'chosen':''}
            title={s.url+(error?' • '+error:'')} onClick={()=>{
              if(!s.enabled||error)return openServers()
              scope(filter===s.id?'':s.id);navigate('home')
            }}>
            <span className={'led '+(!s.enabled?'off':loading?'pulse':error?'bad':'')}/><span className="ellipsis">{s.name}</span>
            {loading&&received[s.id]>0?<span className="sourceCount">{received[s.id]}…</span>:tracks&&<small>{tracks.length}</small>}
          </button>)}
        </div>
        {sample&&<button className="addServer" onClick={openServers}><Plus size={16}/>Добавить сервер</button>}
        <div className="asideBottom">
          <button className={'deviceLink '+(lan.mode!=='off'?'connected':'')} onClick={openDevices}><MonitorSpeaker/>{lan.mode==='connected'?'Пульт':'Устройства'}</button>
          <button onClick={()=>setPanel('settings')}><Settings2/>Настройки</button>
          {sample&&<button className="exitDemo" onClick={done}><ArrowLeft/>Выйти из демо</button>}
        </div>
      </aside>
      <header className="top drag">
        {page!=='home'&&<Icon title={genreView?'К жанрам':'На главную'} click={()=>navigate(genreView?'genres':'home')}><ArrowLeft/></Icon>}
        <div className="search"><Search size={17}/><input ref={searchRef} value={query} onChange={e=>{search(e.target.value);main.current?.scrollTo(0,0)}} placeholder="Трек, альбом, исполнитель" aria-label="Поиск"/>
          {query?<button title="Очистить" onClick={()=>search('')}><X size={15}/></button>:<kbd>Ctrl K</kbd>}</div>
        <div className="spacer"/>
        <RemoteBadge status={lan} open={openDevices}/>
        {!sample&&<Icon title="Синхронизировать" disabled={syncing} click={()=>sync()}><RefreshCw className={syncing?'spin':''}/></Icon>}
        <button className="serverSelect" onClick={openServers}><Server size={15}/><span className="ellipsis">{sample?'Деморежим':filter?names.get(filter):'Серверы'}</span><ChevronDown size={14}/></button>
        <Chrome/>
      </header>
      <main ref={main}>
        {problems.map(source=><div key={source.server.id} className="connectionNotice">
          <button className="warning" onClick={openServers}>
            <CircleAlert size={18}/><span><b>{source.server.name}</b> {source.error}</span><ChevronRight/>
          </button>
          <RetryStatus source={source} retry={()=>retry(source.server.id)}/>
        </div>)}
        {filter&&<button className="filter" onClick={()=>{scope('');navigate('home')}}>{names.get(filter)} <X size={15}/></button>}
        {isHome&&<section className="hero">
          <div className="heroArt" onDoubleClick={()=>expand(true)}><Spectrum src={art} {...visual}/></div>
          <div className="waveIntro">
            <div className="overline"><Meter active={!!activeWave&&playing}/>ПЕРСОНАЛЬНОЕ РАДИО</div>
            <h1>Моя волна</h1>
            <button className="mode" onClick={()=>setPanel('wave')}>{modes[options.mode||'balanced']} <i/> <span className="ellipsis">{options.genre||'Все жанры'}</span>{options.focus&&options.focus!=='balanced'&&<><i/>{focusNames[options.focus]}</>} <ChevronDown size={14}/></button>
            <div className="row">
              <button className="primary" disabled={!active.length} onClick={()=>activeWave?player.toggle():player.radio()}>
                {activeWave&&playing?<><Pause fill="currentColor"/>Пауза</>:<><Play fill="currentColor"/>{activeWave?'Продолжить':'Слушать'}</>}
              </button>
              <button className="tune" title="Настроить волну" onClick={()=>setPanel('wave')}><SlidersHorizontal size={19}/></button>
            </div>
          </div>
          <button className="zoom" title="Открыть визуализатор" onClick={()=>expand(true)}><Expand size={18}/></button>
        </section>}
        {syncing&&!tracks.length?<LoadingCatalog loaded={loaded}/>:!tracks.length?
          <div className="empty"><LibraryBig/>{problems.length?problems.some(s=>s.retryAt)?'Ждём ответа Navidrome':'Проверьте подключение к Navidrome':'Нет доступных треков'}<button className="secondary" onClick={openServers}>Проверить серверы</button></div>:
        isHome?<section>
          <div className="heading"><h2>Для вас</h2><Icon title="Обновить рекомендации" click={()=>refresh(Math.random()*1e8)}><RefreshCw/></Icon>
            <div className="spacer"/>{rows.length>6&&<button className="all" onClick={()=>navigate('recommendations')}>Все треки <ChevronRight size={16}/></button>}
          </div>
          {rows.length?<Tracks names={names} tracks={rows.slice(0,6)} reasons={results.map(r=>r.reason)}/>:<div className="empty">Измените жанр или верните треки в настройках волны.</div>}
        </section>:
        <>
          <div className="heading pageTitle"><h2 className="ellipsis">{title}</h2><span className="count">{!q&&page==='genres'?grouped.length:!q&&page==='playlists'?lists.length:!q&&page==='mixes'?'':rows.length}</span>
            <div className="spacer"/>
            {genreView?<button className="primary short" onClick={()=>player.genre(rows)}><Shuffle size={16}/>Слушать вперемешку</button>:!!rows.length&&<button className="primary short" onClick={()=>player.start(rows)}><Play size={15} fill="currentColor"/>Слушать</button>}
          </div>
          {page==='library'&&!q&&<div className="row libraryNav">
            <div className="chips">{['Треки','Альбомы','Исполнители'].map((name,i)=><button key={i} className={tab===i?'selected':''} onClick={()=>setTab(i)}>{name}</button>)}</div>
            <div className="spacer"/>
            <select aria-label="Сортировка" value={sort} onChange={e=>order(e.target.value)}>
              <option value="artist">По исполнителю</option><option value="title">По названию</option><option value="recent">Сначала новые</option><option value="popular">По прослушиваниям</option>
            </select>
          </div>}
          {!q&&page==='genres'?<Genres groups={grouped} open={g=>showCollection({...g,genre:true})}/>:
          !q&&page==='mixes'?<Mixes active={active} genres={genres} open={showCollection}/>:
          !q&&page==='playlists'?lists.length?<div className="gallery">{lists.map(l=><button key={l.serverId+l.id} className="tile" onClick={()=>playlist(l)}>
            <Art track={l} size={350}/><div className="trackText"><b>{l.name}</b><span>{names.get(l.serverId)} • {l.songCount}</span></div>
          </button>)}</div>:<div className="empty"><ListMusic/>Плейлисты из Navidrome появятся здесь</div>:
          !q&&page==='library'&&tab!==0?<Groups tracks={rows} artist={tab===2} open={showCollection}/>:
          <Tracks key={page+q} names={names} tracks={rows} reasons={!q&&page==='recommendations'?results.map(r=>r.reason):undefined}/>}
        </>}
      </main></>:maximized?<Immersive current={current} playing={playing} leave={()=>immerse(false)}>
        <Spectrum src={art} {...visual}/>
      </Immersive>:<div className="theater">
        <header className="drag"><button onClick={leaveFull}><ArrowLeft size={17}/>Назад</button><div className="spacer"/>
          <Icon title="Во весь экран" click={()=>immerse(true)}><Maximize/></Icon><Chrome/></header>
        <div className="scene" onDoubleClick={leaveFull}><Spectrum src={art} {...visual}/></div>
        <div className="caption"><div className="overline"><Meter active={playing}/>{current?.genre||'AURUM'}</div>
          <h1 className="ellipsis">{current?.title||'Моя волна'}</h1><p>{current?.artist||'Персональное радио'}</p></div>
      </div>}
      {!maximized&&<Transport openPanel={setPanel} lan={lan} full={full&&!textView} expand={()=>{if(textView){showWords(false);expand(true)}else full?leaveFull():expand(true)}}
        lyrics={textView} showText={toggleText} zoomText={()=>immerse(true)}/>}
    </div>}
    {panel&&<div className="veil" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><section className="modal" key={panel} role="dialog" aria-modal>
      <button className="dismiss icon" title="Закрыть окно" onClick={close}><X size={20}/></button>
      {panel==='servers'?<Servers sources={sources} done={done} retry={retry} sync={()=>{close();void sync()}}/>:
       panel==='devices'?<Devices status={lan} info={!sample&&sources.length?nearby:undefined} close={close} remoteFirst={!inside}/>:
       panel==='game'?<GamePanel/>:
       panel==='eq'?<Equalizer {...visual} choose={choose} size={size} adjust={adjust}/>:
       panel==='wave'?<Tune options={options} tracks={active} genres={genres} done={o=>{
         tune(o);player.options=o;if(!sample)write('options',o);player.radio(o);close()
       }}/>:panel==='queue'?<Queue/>:<Settings tracks={tracks} open={setPanel}/>}
    </section></div>}
    {nearby.pending&&<PairPrompt key={nearby.pending.request} pending={nearby.pending}/>}
    {(toast||fatal)&&<div className="toast" role="status">{toast||fatal}</div>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
