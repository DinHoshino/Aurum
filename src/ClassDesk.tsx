import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,Check,Download,RotateCcw,Trash2,Zap} from 'lucide-react'
import {boostSpeed} from './drive'
import type {GameSnapshot} from './gameMix'
import {player} from './player'
import {time} from './helpers'
import {carClasses,initialThresholds,enoughDriving,type CarClass,type SpeedSummary} from './speedLog'

const engine=player.game
const dec=(n:number)=>n.toFixed(1).replace('.',',')
const percent=(n:number)=>Math.round(n*100)+'%'
const speed=(n:number)=>Math.round(n)+' км/ч'
function Bars({data,limit}:{data?:SpeedSummary;limit:number}){
  const max=Math.max(.01,...(data?.bands??[]))
  const share=data?.thresholds[(limit-60)/10]
  return <div className="classBars">
    <div><span>Время в движении по скорости</span><strong>{share!==undefined&&data?.moving?'От '+limit+' км/ч · '+percent(share):'Порог '+speed(limit)}</strong></div>
    <div className="bandBar">
      {(data?.bands??Array(17).fill(0)).map((sec:number,i:number)=>
        <div key={i} title={(i===16?'320+':i*20+'–'+(i+1)*20)+' км/ч · '+dec(sec)+' с'}>
          <i className={(i*20>=limit?'above':i*20+10===limit?'split':'')+(sec?' real':'')} style={{height:Math.max(sec?4:0,100*sec/max)+'%'}}/>
        </div>)}
      <b style={{left:limit/340*100+'%'}}/>
    </div>
    <div className="bandTicks"><span>0</span><span>80</span><span>160</span><span>240</span><span>320+</span></div>
  </div>
}

export function ClassDesk({snapshot,initial,back}:{snapshot:GameSnapshot;initial?:CarClass;back:(c:CarClass)=>void}){
  const {drive,frame}=snapshot
  const [picked,pick]=useState<CarClass|undefined>(initial)
  const [summaries,load]=useState<SpeedSummary[]>([])
  const [ask,confirm]=useState(false)
  const [hint,show]=useState('')
  const seq=useRef(0)
  async function refresh(clear=false){
    const id=++seq.current
    try{
      const data=await window.aurum.speedSummary(clear)
      if(seq.current===id)load(data)
    }catch{show('Замеры недоступны')}
  }
  useEffect(()=>{
    void refresh()
    const timer=setInterval(()=>void refresh(),900)
    return ()=>{++seq.current;clearInterval(timer)}
  },[])
  useEffect(()=>{
    if(!ask&&!hint)return
    const t=setTimeout(()=>{confirm(false);show('')},3700)
    return ()=>clearTimeout(t)
  },[ask,hint])
  const active=frame?.car?.group
  const selected=picked??active??summaries.at(-1)?.group??'S2'
  const s=summaries.find(row=>row.group===selected)
  const limitFor=(group:CarClass)=>drive.byClass[group]??initialThresholds[group]
  const limit=limitFor(selected)
  const activeLimit=drive.useClass?limit:drive.fullSpeed
  const change=(n:number)=>{
    const byClass={...drive.byClass}
    if(n===initialThresholds[selected])delete byClass[selected]
    else byClass[selected]=n
    engine.configureDrive({byClass})
  }
  const exportCsv=async()=>{
    try{
      const r=await window.aurum.saveSpeedSummary()
      show(r==='saved'?'Сводка сохранена':r==='empty'?'Пока нет замеров':'')
    }catch{show('Не удалось сохранить CSV')}
  }
  const clear=async()=>{
    if(!ask){confirm(true);return}
    confirm(false)
    await refresh(true)
    show('Замеры обнулены')
  }
  return <div className="classDesk">
    <div className="classHeading">
      <button className="icon" title="К настройке скорости" onClick={()=>back(selected)}><ArrowLeft/></button>
      <h2>Классы и замеры</h2>
      <span>{drive.useClass?'По классу':'Общий порог · '+drive.fullSpeed}</span>
      <button className="gameToggle" role="switch" aria-label="Порог по классу" aria-checked={drive.useClass}
        onClick={()=>engine.configureDrive({useClass:!drive.useClass})}><span/></button>
    </div>
    <div className="classList" role="group" aria-label="Класс машины">
      {carClasses.map(group=>
        <button key={group} aria-pressed={group===selected} aria-label={'Класс '+group} className={active===group?'live':''}
          onClick={()=>pick(group)} title={group+' · '+speed(limitFor(group))+(active===group?' · в игре':'')}>
          <b>{group}</b><span>{limitFor(group)}</span></button>)}
    </div>
    <div className="classLimit">
      <label className="driveSlider">
        <span>Порог для {selected}</span>
        <input type="range" min={60} max={320} step={10} value={limit} aria-label={'Порог для '+selected} aria-valuetext={speed(limit)}
          onChange={e=>change(e.target.valueAsNumber)} onDoubleClick={()=>change(initialThresholds[selected])}
          style={{backgroundImage:'linear-gradient(90deg,#ffbf69 '+(limit-60)/2.6+'%,#31463b '+(limit-60)/2.6+'%)'}}/>
        <output>{speed(limit)}</output>
      </label>
      <button className="icon" title={'Сбросить порог '+selected} onClick={()=>change(initialThresholds[selected])}><RotateCcw size={15}/></button>
    </div>
    {drive.overdrive&&<div className="classBoost">
      <Zap size={13} fill="currentColor"/>Overdrive
      <span>{drive.useClass?selected:'Общий порог'} · 0 дБ на {activeLimit} км/ч</span>
      <b>+{drive.boost} дБ на {String(boostSpeed(activeLimit,drive.boostRange)).replace('.',',')} км/ч</b>
    </div>}
    <div className="classStats">
      <div className="classCaption">
        <strong>{selected}{active===selected&&frame?.car?' '+frame.car.pi:s?.pi.length===1?' '+s.pi[0]:''}</strong>
        <span>{s?time(s.moving)+' в движении · '+dec(s.distance)+' км':active===selected?'Начинаю замер…':'Пока нет замеров'}</span>
      </div>
      <div className="statRow">
        <div><span>В движении</span><strong>{s?.moving?dec(s.movingMean):'—'}</strong></div>
        <div><span>С остановками</span><strong>{s?dec(s.mean):'—'}</strong></div>
        <div><span>Медиана</span><strong>{s?.moving?dec(s.median):'—'}</strong></div>
        <div><span>Пик, км/ч</span><strong>{s?dec(s.peak):'—'}</strong></div>
      </div>
      <Bars data={s} limit={limit}/>
    </div>
    <div className="classSuggest">
      {!drive.useClass?<span>Включи «По классу», чтобы применить разные пороги.</span>:
        s?.suggestion?<><span>На {s.suggestion} км/ч и выше · {percent(s.thresholds[(s.suggestion-60)/10])} времени</span>
        <button disabled={limit===s.suggestion} onClick={()=>change(s.suggestion!)}>{limit===s.suggestion&&<Check size={14}/>}По замеру · {speed(s.suggestion)}</button></>:
        <span>{!drive.enabled?'Включи режим «По скорости» для замеров.':
          'До подсказки для '+selected+' осталось '+time(Math.ceil(enoughDriving-(s?.moving??0)))+' в движении.'}</span>}
    </div>
    <div className="classFoot">
      <span role="status">{hint||'Замеры до выхода из Aurum'}</span>
      <button disabled={!summaries.length} onClick={exportCsv}><Download size={15}/>CSV</button>
      <button disabled={!summaries.length} onClick={clear}><Trash2 size={14}/>{ask?'Подтвердить':'Очистить'}</button>
    </div>
  </div>
}
