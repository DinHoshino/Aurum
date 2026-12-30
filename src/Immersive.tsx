import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Minimize } from 'lucide-react'
import { Meter } from './Controls'
import { time } from './helpers'
import { player } from './player'
import type { Track } from './types'

export function Immersive({current,playing,leave,children}:{current?:Track;playing:boolean;leave:()=>void;children:ReactNode}){
  const rail=useRef<HTMLInputElement>(null)
  const elapsed=useRef<HTMLSpanElement>(null),length=useRef<HTMLSpanElement>(null)
  const timer=useRef(0)
  const [wake,show]=useState(true)
  function reveal(){
    show(true)
    window.clearTimeout(timer.current)
    timer.current=window.setTimeout(()=>show(false),2300)
  }
  useEffect(()=>{
    reveal()
    const sync=()=>{
      if(!rail.current)return
      const t=player.position,d=player.duration
      rail.current.value=String(d>0?Math.min(1,t/d):0)
      rail.current.style.setProperty('--played',(Number(rail.current.value)*100)+'%')
      rail.current.setAttribute('aria-valuetext',time(t)+' из '+time(d))
      if(elapsed.current)elapsed.current.textContent=time(t)
      if(length.current)length.current.textContent=time(d)
    }
    sync()
    const handle=setInterval(sync,66)
    return ()=>{clearInterval(handle);clearTimeout(timer.current)}
  },[])
  return <div className={'theater panorama '+(wake?'awake':'')} onMouseMove={reveal}>
    <div className="scene" onDoubleClick={leave} onClick={e=>{if(e.detail===1)reveal()}}>{children}</div>
    <div className="floatingTitle" key={current?.key}>
      <div className="overline"><Meter active={playing}/><span className="ellipsis">{current?.artist||'AURUM'}</span></div>
      <h1 className="ellipsis">{current?.title||'Моя волна'}</h1>
    </div>
    <button className="shrink" title="Выйти из полноэкранного режима" onClick={leave}><Minimize size={16}/>Esc</button>
    <div className="neonRail">
      <span ref={elapsed}/><span ref={length}/>
      <input type="range" min="0" max="1" defaultValue="0" step="any" ref={rail} aria-label="Позиция в треке" disabled={!current}
        onChange={e=>player.seek(e.target.valueAsNumber*player.duration)}/>
    </div>
  </div>
}
