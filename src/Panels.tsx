import { useEffect, useState } from 'react'
import { waveSummary } from './collections'
import { AudioLines, CarFront, Headphones, RotateCcw, Waves, ChevronRight, Pencil, Plus, Power, RefreshCw, Server as ServerIcon, Trash2, X } from 'lucide-react'
import { Art, Icon, Login, Meter, Slider, usePlayer } from './Controls'
import { player } from './player'
import { bands,presets } from './equalizer'
import './equalizer.css'
import type { Density,VisualStyle } from './ascii'
import type { Track, Server, WaveOptions } from './types'
import { message,notice,write } from './helpers'
import type { Catalog } from './catalog'

export function RetryStatus({source,retry}:{source:Pick<Catalog,'retryAt'|'retryAllowedAt'>;retry:()=>void}){
  const [now,tick]=useState(Date.now)
  const {retryAt,retryAllowedAt}=source
  useEffect(()=>{
    if(!retryAt)return
    tick(Date.now())
    const timer=setInterval(()=>tick(Date.now()),500)
    return ()=>clearInterval(timer)
  },[retryAt])
  if(!retryAt)return null
  const seconds=Math.max(1,Math.ceil((retryAt-now)/1000))
  const left=seconds>=120?Math.ceil(seconds/60)+' мин':seconds+' с'
  return <div className="retryStatus">
    <span>Повтор через {left}</span>
    <button className="secondary" disabled={(retryAllowedAt??0)>now} onClick={retry}><RefreshCw size={14}/>Повторить сейчас</button>
  </div>
}
export function Servers({sources,done,sync,retry}:{sources:Catalog[];done:(id?:string)=>void;sync:()=>void;retry:(id:string)=>void}){
  const [edit,change]=useState<Server|'new'>()
  const [confirm,ask]=useState('')
  const [pending,wait]=useState(false)
  const [err,warn]=useState('')
  async function action(s:Server,remove=false){
    try{
      wait(true)
      if(remove)await window.aurum.remove(s.id)
      else await window.aurum.enable(s.id,!s.enabled)
      done()
    }catch(e){warn(message(e))}finally{wait(false)}
  }
  if(edit)return <Login existing={edit==='new'?undefined:edit} done={s=>done(s.id)}/>
  return <>
    <h2>Серверы Navidrome</h2>
    <p>Включённые серверы образуют общую медиатеку.</p>
    {sources.map(({server:s,tracks,error,...state})=><div key={s.id} className="sourceRow">
      <div className="row">
        <ServerIcon size={20} className={s.enabled&&!error?'good':''}/>
        <div className="trackText"><b>{s.name}{s.temporary?' · До выхода':''}</b><span title={s.url}>{s.username&&s.username+'  •  '}{s.url}</span></div>
        <Icon title={s.enabled?'Отключить':'Включить'} on={s.enabled} disabled={pending} click={()=>action(s)}><Power/></Icon>
        <Icon title="Изменить" click={()=>change(s)}><Pencil/></Icon>
        <Icon title="Забыть сервер" click={()=>ask(confirm===s.id?'':s.id)}><Trash2/></Icon>
      </div>
      {confirm===s.id?<div className="confirm">Удалить подключение с этого ПК?<button disabled={pending} onClick={()=>action(s,true)}>Удалить</button></div>:
        error?<><div className="error">{error}</div><RetryStatus source={state} retry={()=>retry(s.id)}/></>:<small>{!s.enabled?'Отключён':state.loading?'Синхронизация…':tracks?'Треков • '+tracks.length:'Синхронизация…'}</small>}
    </div>)}
    {err&&<div className="error">{err}</div>}
    <div className="row actions"><button className="primary" onClick={()=>change('new')}><Plus size={18}/>Добавить сервер</button>
    {!!sources.length&&<button className="secondary" onClick={sync}><RefreshCw size={15}/>Обновить</button>}</div>
  </>
}

export const modes={balanced:'Для меня',discovery:'Открытия',familiar:'Знакомое',calm:'Спокойнее',energy:'Бодрее'}
export const focusNames={balanced:'Баланс',recent:'Сейчас',long:'За всё время'}
const focusDescriptions={
  balanced:'Свежие лайки и дослушанные треки дополняют ваш обычный вкус. Быстрые пропуски меняют подбор.',
  recent:'Больше влияния у последних лайков и того, что вы слушаете прямо сейчас.',
  long:'Больше влияния у всей истории и избранного. Свежие лайки не получают дополнительного веса.'
}
export function Tune({options,genres,done,tracks}:{options:WaveOptions;genres:string[];done:(o:WaveOptions)=>void;tracks:Track[]}){
  const [draft,set]=useState(options)
  const {taste}=usePlayer()
  const info=waveSummary(tracks,taste)
  return <>
    <h2>Настроить волну</h2>
    <div className="waveStats">
      <div title="Избранное на выбранных серверах"><b>{info.likes}</b>Лайков</div>
      <div title="На этом ПК прослушано не менее 85% трека"><b>{info.completed}</b>Дослушиваний</div>
      <div title="После 12 секунд прослушивания Aurum оценивает ритм и частоты на этом ПК"><b>{info.measured}</b>Разобрано по звуку</div>
    </div>
    <h3>Характер волны</h3>
    <div className="chips waveModes">{Object.entries(modes).map(([id,name])=><button key={id}
      className={draft.mode===id?'selected':''} onClick={()=>set({...draft,mode:id as WaveOptions['mode']})}>{name}</button>)}</div>
    <h3>На что опираться</h3>
    <div className="chips">{Object.entries(focusNames).map(([id,name])=><button key={id}
      className={(draft.focus||'balanced')===id?'selected':''} onClick={()=>set({...draft,focus:id as WaveOptions['focus']})}>{name}</button>)}</div>
    <p className="focusHint">{focusDescriptions[draft.focus||'balanced']}</p>
    <label>Жанр<select value={draft.genre||''} onChange={e=>set({...draft,genre:e.target.value})}><option value="">Все жанры</option>
      {genres.map(g=><option key={g}>{g}</option>)}</select></label>
    <button className="primary wide" onClick={()=>done(draft)}><AudioLines size={18}/>Запустить волну</button>
  </>
}
export type VisualSettings={
  motion:number;adjust:(n:number)=>void;
  style:VisualStyle;choose:(s:VisualStyle)=>void
  density:Density;size:(s:Density)=>void
}
const visualModes=[['orbit','Орбита'],['ascii','ASCII'],['pulse','Импульс'],['voxel','Воксели']] as const
const signatures=[Waves,CarFront,Headphones]
const sign=(n:number)=>(n>0?'+':'')+n
function VisualModes({style,choose}:Pick<VisualSettings,'style'|'choose'>){
  return <div className="visualModes">{visualModes.map(([v,m])=>
    <button key={v} aria-pressed={style===v} onClick={()=>choose(v)}>{m}</button>)}</div>
}
export function Equalizer({motion,adjust,style,choose,density,size}:VisualSettings){
  const {eq,tone}=usePlayer()
  const current=presets.find(p=>p.id===tone)
  const altered=current?.gains.some((v,i)=>eq[i]!==v)
  const motionSet=(n:number)=>{adjust(n);write('motion',n)}
  const change=(i:number,n:number)=>player.equalize(eq.map((v,j)=>j===i?n:v))
  const path=eq.map((n,i)=>{
    const y=60-n*5
    return i?'C '+(i*100)+' '+(60-eq[i-1]*5)+' '+(i*100)+' '+y+' '+(i*100+50)+' '+y:'M 0 '+y+' H 50'
  }).join(' ')+' H 800'
  return <div className="soundDesk">
    <div className="row eqTitle"><h2>Эквалайзер</h2><span>8 ПОЛОС</span></div>
    <div className="row eqActions">
      <select aria-label="Пресет эквалайзера" value={current?.id||'custom'} onChange={e=>player.preset(e.target.value)}>
        {!current&&<option value="custom">Своя настройка</option>}
        {presets.map(p=><option key={p.id} value={p.id}>{p.name}{current===p&&altered?' • изменён':''}</option>)}
      </select>
      <div className="spacer"/>
      <button onClick={()=>player.preset('flat')}><RotateCcw size={14}/>Сбросить</button>
    </div>
    <div className="signature">{presets.slice(1,4).map((p,i)=>{
      const Pict=signatures[i]
      return <button key={p.id} title={p.hint} aria-pressed={tone===p.id} onClick={()=>player.preset(p.id)}><Pict size={18}/>{p.name}</button>
    })}</div>
    <p className="presetHint">{current?.hint||'Свой баланс. Двойной щелчок по ползунку вернёт полосу к нулю.'}</p>
    <div className="bands">
      <div className="toneAxis"><span>+12</span><span>0</span><span>−12</span></div>
      <div className="toneCurve"><svg viewBox="0 0 800 120" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="tint" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#ffc46c" stopOpacity=".17"/><stop offset="1" stopColor="#ffc46c" stopOpacity="0"/></linearGradient></defs>
        <path d={path+' V 120 H 0 Z'} fill="url(#tint)"/>
        <path d={path} fill="none" stroke="#ffd079" strokeOpacity=".47" strokeWidth="1.25" vectorEffect="non-scaling-stroke"/>
      </svg></div>
      {bands.map((hz,i)=><label key={hz} className={eq[i]===0?'':eq[i]>0?'boost':'cut'}>
        <span>{sign(eq[i])}</span>
        <div className="bandRail">
          <i style={{bottom:Math.min(50,50+eq[i]*100/24)+'%',height:Math.abs(eq[i])*100/24+'%'}}/>
          <input type="range" min={-12} max={12} step={.5} value={eq[i]} title={hz+' Гц • '+sign(eq[i])+' дБ'} aria-label={hz+' Гц'}
            onDoubleClick={()=>change(i,0)} onChange={e=>change(i,e.target.valueAsNumber)}/>
        </div>
        <b>{hz>=1000?hz/1000+'k':hz}</b>
      </label>)}
      <small>Гц</small>
    </div>
    <div className="visualHeader"><h3>Визуализация</h3><VisualModes style={style} choose={choose}/></div>
    {style!=='voxel'&&<div className="visualOption"><span>Размер символов</span>
      <div className="chips">{([['large','Крупные'],['fine','Мелкие'],['micro','Микро']] as const).map(([v,m])=>
      <button key={v} aria-pressed={density===v} className={density===v?'selected':''} onClick={()=>size(v)}>{m}</button>)}</div></div>}
    <div className="visualOption strength"><span>Чувствительность волн</span>
      <div className="chips">{['Выкл.','Мягкое','Обычное','Яркое','Макс.'].map((m,i)=>{
        const value=[0,.5,1,1.65,2.5][i]
        return <button key={m} className={value===motion?'selected':''} onClick={()=>motionSet(value)}>{m}</button>
      })}</div>
    </div>
    <div className="row sense">
      <Slider label="Чувствительность волн" value={motion} max={2.5} step={.05} onChange={motionSet}/>
      <output>{Math.round(motion*100)}%</output>
    </div>
  </div>
}
export function Queue(){
  const {queue,index,playing,wave}=usePlayer()
  const [count,more]=useState(60)
  const from=Math.max(0,index-2)
  return <><h2>Очередь</h2>
    {!queue.length&&<p>Запустите волну или добавьте треки из медиатеки.</p>}
    <div className="scrollBox">
      {queue.slice(from,from+count).map((t,j)=>{
        const i=j+from
        return <div key={i} className={'row mini '+(i===index?'selected':'')}>
          <button onClick={()=>i===index?player.toggle():player.select(i)}><Art track={t}/><div className="trackText"><b>{t.title}</b><span>{t.artist}</span>{wave&&i>index&&<small className="whyPick">{player.reason(t)}</small>}</div></button>
          {i===index?<Meter active={playing}/>:<Icon title="Убрать" click={()=>player.drop(i)}><X/></Icon>}
        </div>
      })}
      {queue.length>count+from&&<button className="secondary wide" onClick={()=>more(count+60)}>Показать ещё</button>}
    </div>
  </>
}
export function Settings({tracks,open}:{tracks:Track[];open:(name:'servers'|'eq'|'devices'|'game')=>void}){
  const {taste}=usePlayer()
  const [confirm,ask]=useState(false)
  const blocked=tracks.filter(t=>taste.dislikes.includes(t.key))
  return <>
    <h2>Настройки</h2>
    {([['servers','Серверы Navidrome'],['devices','Устройства в сети'],['eq','Звук и визуализация'],['game','Игровой баланс']] as const).map(([id,text])=>
      <button key={id} className="setting" onClick={()=>open(id)}>{text}<ChevronRight size={17}/></button>)}
    <button className="setting" disabled={!taste.history.length} onClick={()=>{
      if(!confirm)return ask(true)
      player.clearHistory();ask(false);notice('Локальная история очищена')
    }}>{confirm?'Подтвердите очистку истории на этом ПК':'Очистить локальную историю'}<Trash2 size={16}/></button>
    {blocked.length>0&&<><h3>Исключены из волны</h3><div className="scrollBox mutedTracks">
      {blocked.map(t=><div key={t.key} className="row mini"><span className="ellipsis">{t.artist} • {t.title}</span><button onClick={()=>player.dislike(t)}>Вернуть</button></div>)}
    </div></>}
    <div className="version">AURUM • 1.7.1 • WINDOWS X64</div>
  </>
}
