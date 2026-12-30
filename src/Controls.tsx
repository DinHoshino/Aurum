import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, ChevronDown, Eye, EyeOff, Heart, ListMusic, LockKeyhole, Minus, MonitorSpeaker, Square,
  Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX, X, UserRound, LoaderCircle,
  AudioLines, Gamepad2, MicVocal, SlidersVertical, ThumbsDown, ShieldCheck, Maximize, Wifi } from 'lucide-react'
import type { LanStatus,Server,Track } from './types'
import { address,cover,fallback,message,time } from './helpers'
import { player } from './player'

export const usePlayer=()=>useSyncExternalStore(player.subscribe,player.get)
const api=window.aurum
export function Brand(){
  return <div className="brand"><svg viewBox="0 0 64 64" aria-hidden="true">
    <defs><linearGradient id="goldMark" x2="0.22" y2="1"><stop stopColor="#ffe2a3"/><stop offset="1" stopColor="#fb972b"/></linearGradient></defs>
    <path fill="url(#goldMark)" d="M5 38h6v-8h6v-9h6v-9h6V6h6v6h6v9h6v9h6v8h6v16H47V44h-6v-9h-6v-9h-6v9h-6v10H5zM27 44h10v10H27z"/>
  </svg>AURUM</div>
}
export function Chrome(){
  return <div className="chrome">
    <button title="Свернуть" onClick={()=>api.window('minimize')}><Minus size={16}/></button>
    <button title="Развернуть или восстановить" onClick={()=>api.window('maximize')}><Square size={12}/></button>
    <button title="Закрыть" onClick={()=>api.window('close')}><X size={16}/></button>
  </div>
}
export function Meter({active=true}:{active?:boolean}){
  return <span aria-hidden className={'meter'+(active?' live':'')}>{[9,15,22,12,17,8].map((h,i)=><i key={i} style={{height:h,animationDelay:(-i*.23)+'s',animationDuration:(.55+.18*(i%3))+'s'}}/>)}</span>
}
export function Login({existing,done,first=false}:{existing?:Server;done:(s:Server)=>void;first?:boolean}){
  const initial=existing?new URL(existing.url):undefined
  const [scheme,setScheme]=useState(initial?.protocol.slice(0,-1)||'http')
  const [host,setHost]=useState(initial?initial.hostname+(initial.pathname==='/'?'':initial.pathname):'')
  const [port,setPort]=useState(initial?(initial.port||''):'4533')
  const [username,user]=useState(existing?.username||'')
  const [password,secret]=useState('')
  const [name,alias]=useState(existing?.name||'')
  const [remember,saveLogin]=useState(!existing?.temporary)
  const [visible,reveal]=useState(false)
  const [busy,work]=useState(false)
  const [error,warn]=useState('')
  function updateHost(value:string,commit=false){
    const v=value.trim()
    const absolute=/^https?:\/\//i.test(v)
    if(commit&&(absolute||/^(?:\[[^\]]+\]|[^\/:]+):\d{1,5}(?:\/|$)/.test(v))){
      try{
        const url=new URL(absolute?v:scheme+'://'+v)
        if(!url.username&&!url.password&&!url.search){
          setScheme(url.protocol.slice(0,-1));setPort(url.port)
          setHost(url.hostname+(url.pathname==='/'?'':url.pathname))
          return
        }
      }catch{}
    }
    setHost(value)
  }
  async function submit(e:FormEvent){
    e.preventDefault();warn('');work(true)
    try{
      const url=address(host,scheme,port)
      const result=await api.save({id:existing?.id,name,url,username,password,temporary:!remember})
      done(result)
    }catch(e){warn(message(e))}finally{work(false)}
  }
  return <form className={'login '+(first?'initial':'')} onSubmit={submit}>
    {first?<><div className="overline"><Meter active={false}/> NAVIDROME</div>
      <h1>Вход на сервер</h1>
      <p className="subtitle">Подключите свою музыкальную библиотеку</p></>:<h2>{existing?'Настройки сервера':'Новый сервер'}</h2>}
    <fieldset disabled={busy}>
      {!first&&<label>Название<input value={name} onChange={e=>alias(e.target.value)} placeholder="Например, Дом" maxLength={70}/></label>}
      <div className="address">
        <div><label htmlFor="host">Адрес сервера</label>
          <div className="field joined">
            <div className="protocol">
              <select aria-label="Протокол" value={scheme} onChange={e=>{
                setScheme(e.target.value)
                if(e.target.value==='https'&&port==='4533')setPort('')
                else if(e.target.value==='http'&&!port)setPort('4533')
              }}><option value="http">HTTP</option><option value="https">HTTPS</option></select><ChevronDown size={13}/>
            </div>
            <input id="host" placeholder="192.168.1.100" autoComplete="off" spellCheck={false} value={host}
              onChange={e=>updateHost(e.target.value,Math.abs(e.target.value.length-host.length)>3)}
              onBlur={e=>updateHost(e.target.value,true)}
              onKeyDown={e=>{if(e.key==='Enter')updateHost(host,true)}}/>
          </div>
        </div>
        <label>Порт<input id="port" inputMode="numeric" maxLength={5} value={port} onChange={e=>setPort(e.target.value)} placeholder={scheme==='https'?'443':'80'}/></label>
      </div>
      <div><label htmlFor="user">Имя пользователя</label>
        <div className="field"><UserRound size={17}/><input id="user" autoComplete="username" spellCheck={false} value={username} placeholder="Логин Navidrome" onChange={e=>user(e.target.value)}/></div>
      </div>
      <div><label htmlFor="pass">Пароль</label><div className="field">
        <LockKeyhole size={17}/><input id="pass" autoComplete="current-password" value={password} type={visible?'text':'password'} onChange={e=>secret(e.target.value)} placeholder={existing?'Оставить прежний пароль':'Пароль или API-ключ'}/>
        <button type="button" className="icon" title={visible?'Скрыть пароль':'Показать пароль'} onClick={()=>reveal(!visible)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button>
      </div></div>
      <label className="remember"><input type="checkbox" checked={remember} onChange={e=>saveLogin(e.target.checked)}/>Сохранить вход на этом ПК</label>
      {error&&<div className="error" role="alert">{error}</div>}
      <button className="primary enter" type="submit">{busy?<><LoaderCircle className="spin" size={18}/>Проверка соединения</>:<>{existing?'Сохранить':'Подключиться'} <ArrowRight size={19}/></>}</button>
      <div className="privacy"><ShieldCheck size={15}/>{scheme==='http'?'Используйте HTTP только в доверенной сети':remember?'Пароль хранится на этом ПК в зашифрованном виде':'Вход до закрытия приложения'}</div>
    </fieldset>
  </form>
}

export function Welcome({done,preview,devices,linked}:{done:(s:Server)=>void;preview:()=>void;devices:()=>void;linked:boolean}){
  return <section className="welcome">
    <header className="drag"><Chrome/></header>
    <div className="landscape">
      <Brand/>
      <div className="fireflies">{Array.from({length:34},(_,i)=><i key={i} style={{left:(i*17.53%99)+'%',bottom:(i*9.52%80)+'%',animationDelay:(-i*.42)+'s'}}/>)}</div>
      <button className="preview" onClick={preview} title="Открыть деморежим с тремя треками">
        <div className="listen"><Play size={18} fill="currentColor"/></div><div><strong>Попробовать демо</strong><small>Без подключения к серверу</small></div>
        <Meter/>
      </button>
    </div>
    <div className="access">
      <div className="loginBox"><Login done={done} first/>
        <button className="linkDevice" onClick={devices}>{linked?<Wifi/>:<MonitorSpeaker/>}{linked?'Открыть пульт':'Управлять другим ПК'}</button>
      </div>
    </div>
  </section>
}

export function Art({track,size=120}:{track?:Pick<Track,'serverId'|'coverArt'>;size?:number}){
  return <img crossOrigin="anonymous" alt="" loading={size===320?'eager':'lazy'} fetchPriority={size===320?'high':'auto'} src={cover(track,size)} onError={e=>{if(!e.currentTarget.src.endsWith(fallback))e.currentTarget.src=fallback}}/>
}
export function Icon({title,click,children,on=false,disabled=false}:{title:string;click:()=>void;children:ReactNode;on?:boolean;disabled?:boolean}){
  return <button aria-label={title} className={'icon '+(on?'on':'')} disabled={disabled} title={title} onClick={click}>{children}</button>
}
export function HeartButton({t}:{t:Track}){
  const liked=player.liked(t)
  return <Icon title={liked?'Убрать из избранного':'Нравится'} on={liked} click={()=>player.like(t)}><Heart fill={liked?'currentColor':'none'}/></Icon>
}
export function Slider({value,max=1,onChange,label,step=.01,disabled=false}:{value:number;max?:number;onChange:(n:number)=>void;label:string;step?:number;disabled?:boolean}){
  const pct=Math.min(100,value/Math.max(.0001,max)*100)+'%'
  return <input className="slider" type="range" min={0} max={max||1} step={step} disabled={disabled||!max}
    aria-valuetext={label==='Громкость'?Math.round(value*100)+'%'+(disabled?' · Игровой баланс':''):undefined}
    aria-label={label} value={Math.min(max,value)} onChange={e=>onChange(e.target.valueAsNumber)}
    style={{backgroundImage:'linear-gradient(90deg,var(--gold) '+pct+',#35433d '+pct+')'}}/>
}
function Timeline(){
  const [,render]=useState(0)
  const [draft,setDraft]=useState<number>()
  const timer=useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(()=>{
    const tick=()=>render(x=>x+1)
    const a=player.audio
    a.addEventListener('timeupdate',tick);a.addEventListener('durationchange',tick)
    return ()=>{a.removeEventListener('timeupdate',tick);a.removeEventListener('durationchange',tick);clearTimeout(timer.current)}
  },[])
  const value=draft??player.position
  return <div className="timeline"><span>{time(value)}</span><Slider label="Позиция" value={value} max={player.duration} step={.1} onChange={n=>{
    if(!player.state.transcode)return player.seek(n)
    setDraft(n);clearTimeout(timer.current)
    timer.current=setTimeout(()=>{player.seek(n);setDraft(undefined)},180)
  }}/><span>{time(player.duration)}</span></div>
}
export function Transport({openPanel,full,expand,lan,lyrics,showText,zoomText}:{lyrics:boolean;showText:()=>void;zoomText:()=>void;openPanel:(p:'eq'|'queue'|'devices'|'game')=>void;full:boolean;expand:()=>void;lan:LanStatus}){
  const game=useSyncExternalStore(player.game.subscribe,player.game.indicator)
  const {current:t,playing,waiting,volume,volumeLocked,muted,repeat,shuffle,taste,transcode}=usePlayer()
  const shown=muted&&!volumeLocked?0:volume
  const percent=Math.round(shown*100)+'%'
  const blocked=t&&taste.dislikes.includes(t.key)
  return <footer>
    <div className="now">
      {t?<><button className="thumb" onClick={expand} title="Обложка и спектр"><Art track={t} size={320}/></button>
        <div className="trackText"><b title={t.title}>{t.title}</b><span title={t.artist}>{t.artist}</span>
        </div>
        <HeartButton t={t}/>
        <Icon title={blocked?'Вернуть в волну':'Не предлагать в волне'} click={()=>player.dislike(t)} on={blocked}><ThumbsDown/></Icon></>:
        <><div className="thumb idle"><AudioLines/></div><div className="trackText"><b>Сейчас не играет</b><span>Выберите трек или волну</span></div></>}
    </div>
    <div className="deck">
      <div className="buttons">
        <Icon title="Перемешать" click={()=>player.shuffle()} on={shuffle}><Shuffle/></Icon>
        <Icon title="Предыдущий трек" click={()=>player.previous()}><SkipBack fill="currentColor"/></Icon>
        <button className="play" title={playing?'Пауза':'Играть'} onClick={()=>player.toggle()}>{waiting?<LoaderCircle className="spin"/>:playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}</button>
        <Icon title="Следующий трек" click={()=>player.next()}><SkipForward fill="currentColor"/></Icon>
        <Icon title={['Повтор выключен','Повтор очереди','Повтор трека'][repeat]} click={()=>player.repeat()} on={!!repeat}>{repeat===2?<Repeat1/>:<Repeat/>}</Icon>
      </div>
      <Timeline key={t?.key}/>
    </div>
    <div className="extras">
      {t&&<span className="format">{transcode?'MP3':t.suffix?.toUpperCase()}</span>}
      <Icon title="Текст трека" on={lyrics} disabled={!t} click={showText}><MicVocal/></Icon>
      <Icon title={lan.mode==='connected'?'Открыть пульт':lan.peer?'Пульт подключён':'Устройства в сети'} click={()=>openPanel('devices')} on={lan.mode!=='off'}><MonitorSpeaker/></Icon>
      <Icon title="Эквалайзер" click={()=>openPanel('eq')}><SlidersVertical/></Icon>
      <button className={'icon gameIcon '+game} title="Игровой баланс" aria-label="Игровой баланс" onClick={()=>openPanel('game')}><Gamepad2/></button>
      <Icon title="Очередь" click={()=>openPanel('queue')}><ListMusic/></Icon>
      <Icon title={muted?'Включить звук':'Выключить звук'} click={()=>player.mute(!muted)}>{muted?<VolumeX/>:<Volume2/>}</Icon>
      <div className={'toolbarVolume'+(volumeLocked?' locked':'')}
        title={volumeLocked?'База '+percent+' · Регулируй музыку в «Игровом балансе»':percent}>
        <Slider label="Громкость" value={shown} disabled={volumeLocked} onChange={v=>player.volume(v)}/>
        {volumeLocked&&<span aria-hidden="true"><LockKeyhole size={11}/>{percent}</span>}
      </div>
      <Icon title={lyrics?'Текст на весь экран':full?'К медиатеке':'Визуализатор'} click={lyrics?zoomText:expand}>{full?<X/>:<Maximize/>}</Icon>
    </div>
  </footer>
}
