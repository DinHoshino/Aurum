import { useEffect,useMemo,useRef,useState,type FormEvent } from 'react'
import { ArrowLeft,ChartNoAxesCombined,Check,ChevronRight,Flag,Gauge,RadioTower,RotateCcw,Square,Zap } from 'lucide-react'
import { activeDrive,boosts,boostRanges,boostSpeed,driveCorrection,driveDefaults,validDrivePort,type DriveOptions } from './drive'
import { maxCombinedDb,toDb,type MixStats } from './gameBalance'
import { initialThresholds,type CarClass } from './speedLog'
import { ClassDesk } from './ClassDesk'
import type { GameSnapshot } from './gameMix'
import { player } from './player'
import { nightRoad } from './nightRoad'

const engine=player.game
const dbText=(n:number)=>(Math.round(n*10)>0?'+':'')+String(Math.round(n*10)/10).replace('-','−').replace('.',',')
const peakSpeed=(p:DriveOptions)=>String(boostSpeed(p.fullSpeed,p.boostRange)).replace('.',',')
const dataTitle='Настроить Data Out'
const code='127.0.0.1'

function details({drive,trial,frame,error}:GameSnapshot){
  if(error)return 'Обработка недоступна'
  if(trial!==undefined)return 'Тест-драйв · демо'
  if(!drive.enabled)return 'Режим выключен'
  switch(frame?.status){
    case 'driving':return 'Скорость из игры'
    case 'menu':return 'Игра на паузе или в меню'
    case 'ready':return 'Жду данные Forza'
    case 'lost':return 'Нет сигнала скорости'
    case 'busy':return 'Порт занят'
    case 'format':return 'Другой формат данных'
    case 'unavailable':return 'Порт недоступен'
    default:return 'Подключаюсь…'
  }
}

function DataOut({snapshot,back}:{snapshot:GameSnapshot;back:()=>void}){
  const [text,set]=useState(String(snapshot.drive.port))
  const port=Number(text),valid=/^[0-9]{1,5}$/.test(text)&&validDrivePort(port)
  function apply(event:FormEvent){
    event.preventDefault()
    if(!valid)return
    engine.configureDrive({port})
    back()
  }
  return <form className="driveSetup" onSubmit={apply}>
    <div className="row"><button className="icon" title="К настройке скорости" type="button" onClick={back}><ArrowLeft/></button><h2>Телеметрия Forza</h2></div>
    <p>В Forza Horizon 6 открой «Настройки» → «Интерфейс и игровой процесс» (HUD and Gameplay).</p>
    <div className="dataSteps">
      <div><b>1</b><span>Data Out</span><strong>Вкл.</strong></div>
      <div><b>2</b><span>Data Out IP Address</span><code>{code}</code></div>
      <div><b>3</b><label htmlFor="drivePort">Data Out IP Port</label>
        <input id="drivePort" inputMode="numeric" autoComplete="off" maxLength={5} value={text} onChange={e=>set(e.target.value)}
          aria-invalid={!valid} aria-describedby="portHint" onFocus={e=>e.target.select()}/></div>
    </div>
    <p id="portHint" className={valid?'':'error'}>{!valid?'Выбери порт от 1024 до 65535, кроме 5200–5300.':
      snapshot.frame?.status==='busy'&&port===snapshot.drive.port?'Этот порт уже занят. Укажи другой здесь и в игре. Если используешь приборную панель, включи пересылку UDP на новый порт.':
      'Порт в игре и здесь должен совпадать. Включи режим «По скорости» и выезжай на дорогу.'}</p>
    <p className="drivePrivacy">Только этот ПК. Aurum считает скорость по классам без координат. Сводка остаётся в памяти до выхода. Её можно сохранить в CSV.</p>
    <div className="setupButtons">
      <button type="button" onClick={()=>set(String(driveDefaults.port))}>Стандартный порт</button>
      <button className="primary" type="submit" disabled={!valid}><Check size={17}/>Готово</button>
    </div>
  </form>
}

function Scene({value,power}:{value:number|null;power:number}){
  const canvas=useRef<HTMLCanvasElement>(null)
  const speed=useRef(value),boost=useRef(power)
  useEffect(()=>{speed.current=value;boost.current=power},[value,power])
  useEffect(()=>{if(canvas.current)return nightRoad(canvas.current,()=>speed.current??0,()=>boost.current)},[])
  return <canvas aria-hidden ref={canvas}/>
}

function Curve({speed,params,adjust,mix,showTotal}:{speed:number|null;params:DriveOptions;adjust:number|undefined;mix:MixStats;showTotal:boolean}){
  const {fullSpeed,overdrive,boost,depth,boostRange}=params
  const max=overdrive?boostSpeed(fullSpeed,boostRange):fullSpeed
  const top=overdrive?boost:0
  const axis=(kmh:number)=>6+Math.min(320,270*kmh/max)
  const height=(db:number)=>39-32*(db+depth)/(depth+top)
  const zeroX=axis(fullSpeed),zeroY=height(0)
  const path=useMemo(()=>{
    let result=''
    for(let i=0;i<=100;i++){
      const p=driveCorrection(i*max/100,params)
      result+=(i?'L':'M')+(6+i*2.7).toFixed(1)+' '+height(p).toFixed(2)
    }
    return result+'H326'
  },[max,fullSpeed,top,depth,overdrive])
  const x=axis(speed??0),y=height(driveCorrection(speed??0,params))
  const actual=mix.music>.0001?toDb(mix.output/mix.music):undefined
  return <div className="speedPlot">
    <div><svg viewBox="0 0 332 46" aria-hidden="true" preserveAspectRatio="none">
      <defs>
        <linearGradient id="speedRamp"><stop stopColor="#5ddca6"/><stop offset=".55" stopColor="#cee493"/><stop offset="1" stopColor="#ffba59"/></linearGradient>
        <linearGradient id="speedShade" x2="0" y2="1"><stop stopColor="#fbb351" stopOpacity=".22"/><stop offset="1" stopColor="#78ce91" stopOpacity=".015"/></linearGradient>
      </defs>
      <path d="M6 3V42M276 3V42M6 39H326" stroke="#264239" strokeDasharray="2 3"/>
      {overdrive?<g>
        <rect x={zeroX} y={2} width={326-zeroX} height={zeroY-2} fill="#ff9b3514"/>
        <path d={'M6 '+zeroY+'H326M'+zeroX+' 3V42'} stroke="#a98955" strokeDasharray="2 3"/>
        <text x="7" y={zeroY-3} fill="#abc7ae" fontSize="9">0 дБ</text>
      </g>:<path d="M141 3V42M6 23H326" stroke="#264239" strokeDasharray="2 3"/>}
      <path d={path+'V43H6Z'} fill="url(#speedShade)"/>
      <path d={path} fill="none" stroke="url(#speedRamp)" strokeWidth="2.4" strokeLinecap="round"/>
      {speed!==null&&<g><path d={'M'+x+' '+y+'V43'} stroke="#ffcd86" strokeDasharray="2 2"/>
        <circle cx={x} cy={y} r={8} fill="#ffb452" opacity=".22"/>
        <circle cx={x} cy={y} r={4.5} stroke="#fff2c6" strokeWidth="1.5" fill="#ffae45"/></g>}
    </svg>
    <div className="curveAxis"><span>0</span>
      {overdrive?<span style={{left:zeroX/332*100+'%'}}>{fullSpeed}</span>:<span>{max/2}</span>}
      <span>{overdrive?peakSpeed(params):max} км/ч</span></div></div>
    <div className="gainCorrection"><span>От скорости</span><output data-speed-db={adjust==null?'':Math.round(adjust*10)/10}>
      {adjust==null?'—':dbText(adjust)} <small>дБ</small></output>
      {(overdrive||showTotal)&&<span className={'driveTotal'+(mix.limited?' limited':'')} title={mix.limited?'Усиление ограничено для защиты от перегрузки':'Изменение сигнала с учётом ручной поправки, автобаланса и защиты пиков'}>
        Итог {actual===undefined?'—':dbText(actual)} дБ</span>}</div>
  </div>
}

function Overdrive({drive}:{drive:DriveOptions}){
  const {overdrive,boost,boostRange,fullSpeed}=drive
  return <div className="driveBoost">
    <button className="boostToggle" role="switch" aria-label="Overdrive" aria-checked={overdrive}
      onClick={()=>engine.configureDrive({overdrive:!overdrive})}>
      <Zap size={15} fill={overdrive?'currentColor':'none'}/>Overdrive
      <span className="gameToggle" aria-hidden="true"><span/></span>
    </button>
    {overdrive?<div className="boostOptions">
      <div className="gameSegments" role="group" aria-label="Усиление Overdrive">
        {boosts.map(n=><button key={n} aria-pressed={boost===n} onClick={()=>engine.configureDrive({boost:n})}>+{n} дБ</button>)}
      </div>
      <span>при</span>
      <div className="gameSegments" role="group" aria-label="Превышение порога для полного усиления">
        {boostRanges.map(n=><button key={n} aria-pressed={boostRange===n}
          title={'Максимум на '+String(boostSpeed(fullSpeed,n)).replace('.',',')+' км/ч'}
          onClick={()=>engine.configureDrive({boostRange:n})}>+{n}%</button>)}
      </div>
    </div>:<span>Прибавлять громкость после {fullSpeed} км/ч</span>}
  </div>
}

function Slide({name,unit,min,max,value,step,update,standard,label}:{name:string;unit:string;min:number;max:number;value:number;step:number;update:(x:number)=>void;standard:number;label?:string}){
  const percent=(value-min)/(max-min)*100
  const mark=(unit==='дБ'?'−':'')+value+' '+unit
  return <label className="driveSlider">
    <span>{label??name}</span>
    <input type="range" min={min} max={max} value={value} step={step} onChange={e=>update(e.target.valueAsNumber)}
      onDoubleClick={()=>update(standard)} aria-label={name} aria-valuetext={mark}
      style={{backgroundImage:'linear-gradient(90deg,#ffbf69 '+percent+'%,#31463b '+percent+'%)'}}/>
    <output>{mark}</output>
  </label>
}

export function SpeedPanel({snapshot}:{snapshot:GameSnapshot}){
  const [setup,showSetup]=useState(false)
  const [classes,showClasses]=useState(false)
  const [picked,pick]=useState<CarClass>()
  const {drive:settings,frame,mix,trial,playing,error}=snapshot
  const demo=trial!==undefined
  const car=frame?.car
  const group=demo?snapshot.previewGroup:frame?.status==='driving'?car?.group:picked
  const scoped=settings.useClass&&group?group:undefined
  const drive=activeDrive(settings,scoped)
  const value=trial??frame?.kmh??null
  const receiving=frame?.status==='driving'
  const warning=error||['busy','unavailable','format'].includes(frame?.status??'')
  const active=demo||receiving
  const set=engine.configureDrive.bind(engine)
  const setFull=(fullSpeed:number)=>scoped?set({byClass:{...settings.byClass,[scoped]:fullSpeed}}):set({fullSpeed})
  const reset=()=>{
    const byClass={...settings.byClass}
    if(scoped)delete byClass[scoped]
    const {style,depth,overdrive,boost,boostRange}=driveDefaults
    set({byClass,style,depth,overdrive,boost,boostRange,...(!scoped?{fullSpeed:driveDefaults.fullSpeed}:{})})
  }
  useEffect(()=>()=>engine.stopTrial(),[])
  if(setup)return <DataOut snapshot={snapshot} back={()=>showSetup(false)}/>
  if(classes)return <ClassDesk snapshot={snapshot} initial={car?.group??picked} back={selected=>{pick(selected);showClasses(false)}}/>
  return <div className="speedPanel">
    <div className={'speedScene '+(warning?'fault':demo?'trial':active?'tracking':'')}>
      <Scene value={value} power={drive.overdrive&&value!==null?Math.max(0,driveCorrection(value,drive))/drive.boost:0}/>
      <div className="speedInfo">
        <b><Gauge size={14}/>FORZA HORIZON 6 {group&&<em data-group={group}>{group}{car?' '+car.pi:''}</em>}</b>
        <div><output aria-label="Скорость машины" data-kmh={value===null?'':Math.round(value)}>{value===null?'—':Math.round(value)}</output><span>км/ч</span></div>
        <span className="speedStatus"><i/>{details(snapshot)}</span>
      </div>
    </div>
    <Curve speed={value} params={drive} mix={mix} showTotal={snapshot.trimDb!==0||snapshot.options.enabled}
      adjust={playing&&(active||Math.abs(mix.driveDb??0)>.05)?mix.driveDb:undefined}/>
    <div className="driveControls">
      <Slide name="Тише на остановке" unit="дБ" min={4} max={24} step={1} value={drive.depth}
        update={depth=>set({depth})} standard={driveDefaults.depth}/>
      <Slide name="Полная громкость" label={scoped?'Порог для '+scoped:drive.overdrive?'Порог 0 дБ':undefined} unit="км/ч" min={60} max={320} step={10} value={drive.fullSpeed}
        update={setFull} standard={scoped?initialThresholds[scoped]:driveDefaults.fullSpeed}/>
    </div>
    <Overdrive drive={drive}/>
    <div className="gameLine driveStyle">
      <span>Звучание</span>
      <div className="gameSegments" role="group" aria-label="Звучание">
        <button aria-pressed={drive.style==='night'} onClick={()=>set({style:'night'})}>Ночной заезд</button>
        <button aria-pressed={drive.style==='muffled'} onClick={()=>set({style:'muffled'})} title="Muffled · глухой звук на остановке">За стеклом</button>
        <button aria-pressed={drive.style==='volume'} onClick={()=>set({style:'volume'})}>Только громкость</button>
      </div>
    </div>
    <p className="speedHelp">{active&&!playing?'Включи музыку в Aurum, чтобы услышать эффект.':
      drive.overdrive?<><strong>+{drive.boost} дБ на {peakSpeed(drive)} км/ч.</strong> Суммарное усиление до +{maxCombinedDb} дБ.</>:
      (drive.style==='muffled'?'Бас остаётся, к 40 км/ч звук проясняется.':drive.style==='night'?'Разгон возвращает бас и высокие частоты.':'Тембр музыки остаётся прежним.')+
      (snapshot.options.enabled&&active?' Автобаланс тоже включён.':'')}</p>
    <div className="driveActions">
      <button className={'dataLink'+(warning?' fault':'')} title={dataTitle} aria-label={dataTitle} onClick={()=>{engine.stopTrial();showSetup(true)}}>
        <RadioTower size={18}/><span>Data Out<small>{code}:{drive.port}</small></span><ChevronRight size={15}/>
      </button>
      <button className="classLink" title="Пороги и замеры по классам" onClick={()=>{engine.stopTrial();showClasses(true)}}>
        <ChartNoAxesCombined size={16}/>Классы</button>
      {receiving?<div className="liveSpeed"><span/>{(value??0)<.5?'На месте':'В пути'}</div>:
        <button className="driveTrial" onClick={()=>demo?engine.stopTrial():engine.startTrial(picked)} title="Проверить эффект за 15 секунд без игры">
          {demo?<Square size={13} fill="currentColor"/>:<Flag size={15}/>}{demo?'Закончить':'Тест-драйв'}</button>}
      <button title="Сбросить параметры скорости" className="driveReset" onClick={reset}><RotateCcw size={14}/>Сбросить</button>
    </div>
  </div>
}
