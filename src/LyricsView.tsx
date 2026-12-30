import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, LocateFixed, FilePlus2, Maximize, MicVocal, Minus, Plus, Trash2, LoaderCircle, RefreshCcw } from 'lucide-react'
import { Chrome, Icon, Meter, usePlayer } from './Controls'
import { Spectrum } from './Spectrum'
import { activeLine, demoLyrics, lyricBytes, parseText } from './lyrics'
import { player } from './player'
import type { Lyrics as Sheet, Track } from './types'
import { cover, message, notice, read, time, write } from './helpers'

// Only user-selected local files are stored, never lyrics loaded from the network.
const temp=new Map<string,Sheet>()
async function localLyrics(key:string,session:boolean,update?:Sheet|null):Promise<Sheet|undefined>{
  if(session){
    if(update===null)temp.delete(key)
    else if(update)temp.set(key,update)
    return temp.get(key)
  }
  return new Promise((resolve,reject)=>{
    const db=indexedDB.open('aurum-local-text',1)
    db.onupgradeneeded=()=>db.result.createObjectStore('lyrics')
    db.onerror=()=>reject(db.error)
    db.onsuccess=()=>{
      const tx=db.result.transaction('lyrics',update===undefined?'readonly':'readwrite')
      const store=tx.objectStore('lyrics')
      const request=update===undefined?store.get(key):update?store.put(update,key):store.delete(key)
      tx.oncomplete=()=>{db.result.close();resolve(update===undefined?request.result:update||undefined)}
      tx.onabort=()=>{db.result.close();reject(tx.error)}
    }
  })
}
const titleFor=(lang:string)=>{
  const langNames:Record<string,string>={rus:'Русский',ru:'Русский',en:'English',eng:'English',fra:'Français',deu:'Deutsch',spa:'Español',und:'Оригинал',xxx:'Оригинал'}
  return langNames[lang.toLowerCase()]??lang.toUpperCase()
}
function Lines({sheet,shift,fullscreen}:{sheet:Sheet;shift:number;fullscreen:boolean}){
  const box=useRef<HTMLDivElement>(null)
  const [following,auto]=useState(true)
  const {lines,synced}=sheet
  const resume=useRef(0)
  const browse=()=>{
    if(!synced)return
    auto(false)
    if(fullscreen){
      clearTimeout(resume.current)
      resume.current=window.setTimeout(()=>auto(true),4500)
    }
  }
  useLayoutEffect(()=>{
    if(fullscreen)auto(true)
    return ()=>clearTimeout(resume.current)
  },[fullscreen,lines])
  // Preserve the reader's place in an untimed file even if the change of
  // screen size reflows earlier paragraphs onto a different number of lines.
  useLayoutEffect(()=>{
    const pane=box.current
    if(synced||!pane)return
    let width=pane.clientWidth,height=pane.clientHeight
    let anchor:HTMLElement|undefined,offset=0
    const remember=()=>{
      if(width!==pane.clientWidth||height!==pane.clientHeight)return
      const rect=pane.getBoundingClientRect()
      const node=document.elementFromPoint(rect.x+width/2,rect.y+height/2)
      if(node instanceof HTMLParagraphElement&&node.parentElement===pane){
        anchor=pane.scrollTop>0?node:undefined
        offset=(pane.scrollTop+height/2-node.offsetTop)/node.offsetHeight
      }
    }
    const size=new ResizeObserver(()=>{
      if(width===pane.clientWidth&&height===pane.clientHeight)return
      width=pane.clientWidth;height=pane.clientHeight
      if(anchor)pane.scrollTop=anchor.offsetTop+offset*anchor.offsetHeight-height/2
    })
    size.observe(pane)
    pane.addEventListener('scroll',remember)
    return ()=>{pane.removeEventListener('scroll',remember);size.disconnect()}
  },[synced,lines])
  const measure=()=>{
    const now=player.position*1000+shift
    const index=synced?activeLine(lines,now):-1
    return {index,inLine:index>=0&&(lines[index]?.end??Infinity)>now}
  }
  const [{index,inLine},setClock]=useState(measure)
  useEffect(()=>{
    if(!synced)return
    const tick=()=>{
      const next=measure()
      setClock(last=>last.index===next.index&&last.inLine===next.inLine?last:next)
    }
    tick()
    const handle=setInterval(tick,55)
    player.audio.addEventListener('seeked',tick)
    return ()=>{clearInterval(handle);player.audio.removeEventListener('seeked',tick)}
  },[synced,shift,lines])
  useLayoutEffect(()=>{
    const parent=box.current
    if(!synced||!following||!parent)return
    const node=parent.children[Math.max(0,index)] as HTMLElement|undefined
    if(!node)return
    const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches
    const center=()=>{
      const top=node.offsetTop-parent.clientHeight*(fullscreen?.5:.42)+node.offsetHeight*.5
      parent.scrollTo({top,behavior:reduce||Math.abs(top-parent.scrollTop)>parent.clientHeight?'instant':'smooth'})
    }
    center()
    window.addEventListener('resize',center)
    return ()=>window.removeEventListener('resize',center)
  },[index,synced,following,lines,fullscreen])
  return <div className="linesFrame">
    <div className={'verseLines '+(synced?'timed':'plain')} ref={box} onWheel={browse}
      onPointerDown={e=>{if(e.target===box.current||e.pointerType==='touch')browse()}}
      onKeyDown={e=>{if(['PageUp','PageDown','ArrowUp','ArrowDown','Home','End'].includes(e.key))browse()}}>
      {lines.map(({text,start},i)=>synced?
        <button key={i} className={index===i&&inLine?'singing':i<=index?'past':''}
          aria-current={index===i&&inLine?'true':undefined}
          onClick={()=>{player.seek(Math.max(0,start!-shift)/1000);auto(true)}}
          title={fullscreen?undefined:'К '+time(Math.max(0,start!-shift)/1000)}>{text||'•••'}</button>:
        <p key={i}>{text||'\u00a0'}</p>)}
    </div>
    {!fullscreen&&!following&&synced&&<button className="followText secondary short" onClick={()=>auto(true)}><LocateFixed size={16}/>К текущей строке</button>}
  </div>
}
type LyricsProps={track:Track;close:()=>void;session:boolean;motion:number;fullscreen:boolean;toggleScreen:()=>void}
export function Lyrics({track,close,session,motion,fullscreen,toggleScreen}:LyricsProps){
  const [loading,busy]=useState(true),[error,warn]=useState(''),[attempt,retry]=useState(0)
  const [sheets,found]=useState<Sheet[]>([]),[own,setOwn]=useState<Sheet>()
  const [lang,change]=useState(0)
  const isDemo=track.serverId==='demo'
  const {playing}=usePlayer()
  const file=useRef<HTMLInputElement>(null)
  const stage=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(!fullscreen)return
    const root=stage.current!
    let timer:number
    const reveal=()=>{
      root.classList.add('pointing')
      clearTimeout(timer)
      timer=window.setTimeout(()=>root.classList.remove('pointing'),1800)
    }
    root.addEventListener('pointermove',reveal)
    return ()=>{clearTimeout(timer);root.removeEventListener('pointermove',reveal);root.classList.remove('pointing')}
  },[fullscreen])
  const savedKey='lyrics-delay:'+track.key
  const [shift,advance]=useState(()=>session?0:read(savedKey,0))
  const adjust=(n:number)=>{const v=Math.min(15000,Math.max(-15000,n));advance(v);if(!session)write(savedKey,v)}
  useEffect(()=>{
    let live=true
    busy(true);warn('')
    void (async()=>{
      try{
        const custom=await localLyrics(track.key,session).catch(()=>undefined)
        if(!live)return
        if(custom){setOwn(custom);return}
        const results=isDemo?[demoLyrics(track.id)]:await window.aurum.lyrics(track.serverId,track.id,track.artist,track.title)
        if(live){found(results);change(0)}
      }catch(e){if(live)warn(message(e))}
      finally{if(live)busy(false)}
    })()
    return ()=>{live=false}
  },[attempt,track.key,session])
  const sheet=own||sheets[lang]
  async function importText(f?:File){
    if(!f)return
    if(!/\.(txt|lrc)$/i.test(f.name)||f.size>lyricBytes)return notice('Выберите LRC или TXT до 512 КБ')
    try{
      const data=await f.arrayBuffer()
      let text:string
      try{text=new TextDecoder('utf-8',{fatal:true}).decode(data)}catch{text=new TextDecoder('windows-1251').decode(data)}
      const parsed=parseText(text)
      if(!parsed)return notice('В файле нет строк текста')
      setOwn(parsed);adjust(0)
      await localLyrics(track.key,session,parsed)
    }catch{notice('Не удалось сохранить текст на устройстве')}
  }
  async function remove(){
    try{await localLyrics(track.key,session,null);setOwn(undefined);adjust(0);retry(a=>a+1)}
    catch{notice('Не удалось убрать локальный текст')}
  }
  return <div ref={stage} className={'theater songWords'+(fullscreen?' fullLyrics':'')} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void importText(e.dataTransfer.files[0])}}>
    <div className="textAura" style={{backgroundImage:'url("'+cover(track,320)+'")'}}/>
    {!fullscreen&&<header className="drag"><button onClick={close}><ArrowLeft size={17}/>Назад</button><div className="spacer"/>
      <input hidden ref={file} type="file" accept=".lrc,.txt" aria-label="Файл текста" onChange={e=>{void importText(e.target.files?.[0]);e.target.value=''}}/>
      {own&&<Icon title="Убрать локальный текст" click={()=>void remove()}><Trash2/></Icon>}
      <Icon title={own?'Заменить текст':'Загрузить LRC или TXT'} click={()=>file.current?.click()}><FilePlus2/></Icon>
      <Icon title="Во весь экран (F11)" click={toggleScreen}><Maximize/></Icon>
      <Chrome/>
    </header>}
    <div className="verseLayout">
      <div className="lyricAlbum">
        <div className="lyricSleeve" onDoubleClick={toggleScreen} title={fullscreen?undefined:'Двойной щелчок — во весь экран'}>
          <Spectrum src={cover(track,800)} motion={motion} coverOnly/>
        </div>
        {!fullscreen&&<>
          <div className="overline"><Meter active={playing}/>{own?'ЛОКАЛЬНЫЙ ФАЙЛ':isDemo?'ДЕМОСТРОКИ':'ТЕКСТ ТРЕКА'}</div>
          <h1 className="ellipsis" title={track.title}>{track.title}</h1><p className="ellipsis">{track.artist}</p>
        </>}
      </div>
      <div className="versePanel">{sheet?<>
        {!fullscreen&&<div className="verseHead">
          <MicVocal size={17}/><span>{sheet.synced?'По времени':'Без таймкодов'}</span>
          {!own&&sheets.length>1&&<select value={lang} aria-label="Язык текста" onChange={e=>change(Number(e.target.value))}>
            {sheets.map((s,i)=><option key={i} value={i}>{titleFor(s.lang)}{s.synced?' ♪':''}</option>)}</select>}
          <div className="spacer"/>
          {sheet.synced&&<div className="timing">
            <Icon title="Строки позже на 0,25 с" click={()=>adjust(shift-250)}><Minus/></Icon>
            <button title="Сбросить сдвиг" onClick={()=>adjust(0)}>{shift>0?'+':''}{(shift/1000).toFixed(2)} с</button>
            <Icon title="Строки раньше на 0,25 с" click={()=>adjust(shift+250)}><Plus/></Icon>
          </div>}
        </div>}
        <Lines key={own?'local':lang} sheet={sheet} shift={shift} fullscreen={fullscreen}/>
      </>:fullscreen?<p className="versePlaceholder">{loading?'':error?'Текст недоступен':'У трека пока нет текста'}</p>:
      loading?<div className="empty"><LoaderCircle className="spin"/>Ищем текст…</div>:<div className="verseMissing">
        <MicVocal size={34}/><h2>{error?'Не удалось получить текст':'У трека пока нет текста'}</h2>
        <p>{error||'Перетащите сюда LRC с таймкодами или обычный TXT. Файл останется на этом компьютере.'}</p>
        <div className="row"><button className="primary short" onClick={()=>file.current?.click()}><FilePlus2 size={16}/>Выбрать файл</button>
        <Icon title="Проверить ещё раз" click={()=>retry(attempt+1)}><RefreshCcw/></Icon></div>
      </div>}</div>
    </div>
  </div>
}
