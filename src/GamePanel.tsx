import { useEffect,useState,useSyncExternalStore } from 'react'
import { ArrowLeft,AudioLines,Check,ChevronDown,Gamepad2,Gauge as Speedometer,Headphones,LoaderCircle,MonitorSpeaker,RefreshCw,RotateCcw,ShieldCheck,Volume2,VolumeX } from 'lucide-react'
import { player } from './player'
import { forza,gameBaseVolume,gameDefaults,gameName,lifts,maxCombinedDb,minGameTrimDb,parseGameTrim,reactions,toDb,type GameApps,type GameOptions } from './gameBalance'
import { notice } from './helpers'
import type { GameSnapshot } from './gameMix'
import { SpeedPanel } from './SpeedPanel'
import './game.css'

const engine=player.game
const labels={smooth:'Плавно',drive:'Обычно',fast:'Быстро'}
const signed=(n:number)=>n>0?'+'+n:String(n).replace('-','−')
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase()
const label=(s:string)=>same(s,forza)?'Forza Horizon 6':s.slice(0,-4)

function status({playing,options,reading,mix,error}:GameSnapshot){
  if(!options.enabled)return 'Выключено'
  if(error)return 'Обработка недоступна'
  if(!reading)return 'Ищу игру…'
  if(reading.status==='device')return 'Нет устройства вывода'
  if(reading.status==='unavailable')return 'Нет данных от микшера'
  if(reading.status==='waiting')return 'Жду запуска игры'
  if(reading.status==='muted')return 'Звук игры выключен'
  if(!playing)return 'Жду музыку'
  if(mix.state==='quiet')return reading.level<.0015?'В игре тихо':'Тихий фрагмент'
  if(mix.state!=='tracking')return 'Сравниваю уровни…'
  return 'Баланс активен'
}

function Sources({selected,back}:{selected:string;back:()=>void}){
  const [results,set]=useState<GameApps>()
  const [query,filter]=useState('')
  const [revision,load]=useState(0)
  useEffect(()=>{
    let current=true
    set(undefined)
    void window.aurum.gameApps().then(data=>{if(current)set(data)})
      .catch(()=>{if(current)set({apps:[],status:'unavailable'})})
    return ()=>{current=false}
  },[revision])
  const pick=(app:string)=>{
    engine.configure({app})
    back()
  }
  const input=query.trim()
  const manual=input.toLowerCase().endsWith('.exe')?input:input+'.exe'
  const apps=[forza,selected,...(results?.apps||[])].filter((app,i,all)=>
    all.findIndex(x=>same(x,app))===i&&[app,label(app)].some(l=>l.toLowerCase().includes(input.toLowerCase())))
  return <div className="gamePicker">
    <div className="row"><button className="icon" title="К игровому балансу" onClick={back}><ArrowLeft/></button><h2>Выбрать игру</h2></div>
    <p>Запусти звук в игре и выбери её в списке. Aurum запомнит имя приложения для следующих запусков.</p>
    <div className="row gameSearch">
      <input type="text" autoFocus maxLength={220} placeholder="Поиск или имя файла .exe" aria-label="Поиск игры" value={query} onChange={e=>filter(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'&&input){const hit=apps.find(x=>same(x,manual))??apps[0];if(hit)pick(hit);else if(gameName(manual))pick(manual)}}}/>
      <button className="icon" title="Обновить список" disabled={!results} onClick={()=>load(revision+1)}><RefreshCw className={results?'':'spin'}/></button>
    </div>
    <div className="gameChoices">
      {apps.map(app=><button type="button" className="gameChoice" key={app} aria-pressed={same(app,selected)} onClick={()=>pick(app)}>
        {same(app,forza)?<Gamepad2/>:<MonitorSpeaker/>}
        <span><b className="ellipsis">{label(app)}</b><small className="ellipsis">{app}</small></span>
        {same(app,selected)&&<Check size={18}/>}
      </button>)}
      {!!input&&!apps.some(s=>same(s,manual))&&gameName(manual)&&<button className="gameChoice" onClick={()=>pick(manual)}>
        <Gamepad2/><span><b className="ellipsis">{manual}</b><small>Добавить по имени файла</small></span>
      </button>}
      {!!input&&!apps.length&&!gameName(manual)&&<p>Укажи только имя файла игры, без пути к папке.</p>}
    </div>
    <p className="gameNote">{!results?<><LoaderCircle className="spin" size={15}/>Читаю микшер Windows…</>:results.status==='unavailable'?'Микшер недоступен. Можно указать имя файла.':
      results.status==='device'?'Подключи наушники или динамики.':'В списке видны приложения из микшера Windows. Выбранный файл не запускается.'}</p>
  </div>
}

function Gauge({name,value,source}:{name:string;value:number;source:'game'|'music'}){
  const db=toDb(value)
  const pct=Math.min(100,Math.max(0,(db+60)/60*100))
  return <div className={'gainRow '+source}>
    <span>{source==='game'?<Gamepad2 size={16}/>:<Headphones size={16}/>}{name}</span>
    <div className="gainTrack" role="meter" aria-label={name} aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.min(0,Math.max(-60,Math.round(db)))}>
      <i style={{width:pct+'%'}}/>
    </div>
    <output>{db<=-60?'−∞':signed(Math.round(db))} дБ</output>
  </div>
}

function Choices<K extends GameOptions['lift']|GameOptions['speed']>({title,items,current,text,choose}:{
  title:string;items:readonly K[];current:K;text:(value:K)=>string;choose:(value:K)=>void
}){
  return <div className="gameLine">
    <span>{title}</span>
    <div role="group" aria-label={title} className="gameSegments">
      {items.map(item=><button key={item} aria-pressed={current===item} onClick={()=>choose(item)}>{text(item)}</button>)}
    </div>
  </div>
}

const trimText=(value:number)=>signed(value).replace('.',',')
const trimGuide='Ручная поправка от −12 до +9 дБ. Введи число и нажми Enter. Суммарное усиление до +9 дБ.'
function MusicTrim({value,active}:{value:number;active:boolean}){
  const muted=useSyncExternalStore(player.subscribe,()=>player.state.muted)
  const [draft,edit]=useState<string>()
  useEffect(()=>{if(!active)edit(undefined)},[active])
  const set=(db:number)=>engine.setTrim(db)
  const position=(v:number)=>(v-minGameTrimDb)/(maxCombinedDb-minGameTrimDb)*100+'%'
  const a=position(Math.min(0,value)),b=position(Math.max(0,value))
  const range='linear-gradient(90deg,#314a3e '+a+',#ffbe6e '+a+' '+b+',#314a3e '+b+')'
  function commit(text:string){
    edit(undefined)
    if(!active)return
    const db=parseGameTrim(text)
    if(db===undefined){notice('Введи поправку от −12 до +9 дБ, например +2 или −1,5');return}
    set(db)
  }
  return <div className={'musicTrim'+(active?' live':'')} title={active?trimGuide:'Включи «По звуку» или «По скорости», чтобы настроить громкость музыки'}>
    <button className="trimBase" disabled={!active} onClick={()=>player.mute(!muted)}
      title={active?muted?'Вернуть звук музыки':'Отключить звук музыки':undefined}>
      {muted?<VolumeX size={15}/>:<Volume2 size={15}/>}
      <span>База <b>{Math.round(gameBaseVolume*100)}%</b></span>
    </button>
    <label htmlFor="gameTrim">Поправка</label>
    <div className="trimTrack">
      <i style={{left:position(0)}}/>
      <input id="gameTrim" type="range" min={minGameTrimDb} max={maxCombinedDb} step={.1} disabled={!active}
        aria-label="Ручная поправка громкости" aria-valuetext={trimText(value)+' дБ'} value={value}
        onChange={e=>set(e.target.valueAsNumber)} onDoubleClick={()=>set(0)} style={{backgroundImage:range}}/>
    </div>
    <div className="trimField">
      <input type="text" inputMode="decimal" autoComplete="off" spellCheck={false} aria-label="Поправка в дБ"
        disabled={!active} maxLength={6} value={draft??trimText(value)} onFocus={e=>e.target.select()}
        onChange={e=>edit(e.target.value)} onBlur={e=>{if(draft!==undefined)commit(e.target.value)}}
        onKeyDown={e=>{
          if(e.key==='Escape'){
            e.stopPropagation();e.preventDefault()
            e.currentTarget.value=trimText(value)
            e.currentTarget.blur()
          }else if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}
        }}/>
      <span>дБ</span>
    </div>
    <button title="Сбросить поправку до 0 дБ" aria-label="Сбросить поправку до 0 дБ"
      disabled={!active||(!value&&draft===undefined)} onClick={()=>{edit(undefined);set(0)}}><RotateCcw size={14}/></button>
  </div>
}

export function GamePanel(){
  const data=useSyncExternalStore(engine.subscribe,engine.get)
  const [pick,show]=useState(false)
  const {options,reading,mix,drive}=data
  const [road,change]=useState(drive.enabled)
  const {enabled,app,balance,speed,lift}=options
  useEffect(()=>{engine.panel(true);return ()=>engine.panel(false)},[])
  if(pick)return <Sources selected={app} back={()=>show(false)}/>
  const live=engine.soundIndicator()
  const checked=road?drive.enabled:enabled
  const applied=mix.music>.0001?toDb(mix.output/mix.music):mix.adjust
  const delta=Math.round(applied*10)/10
  return <div className="gameDesk">
    <div className="gameHeading"><Gamepad2 size={25}/><h2>Игровой баланс</h2></div>
    <div className="gameModes">
      <div className="gameSegments" role="group" aria-label="Режимы игрового баланса">
        <button aria-pressed={!road} onClick={()=>change(false)}><AudioLines size={16}/>По звуку{enabled&&<i/>}</button>
        <button aria-pressed={road} onClick={()=>change(true)}><Speedometer size={16}/>По скорости{drive.enabled&&<i/>}</button>
      </div>
      <span>{road&&data.trial!==undefined?'Демо':checked?'Включено':'Выключено'}</span>
      <button className="gameToggle" role="switch" aria-label={road?'Музыка по скорости':'Автоматический баланс'} aria-checked={checked}
        onClick={()=>road?engine.configureDrive({enabled:!checked}):engine.configure({enabled:!checked})}><span/></button>
    </div>
    <MusicTrim value={data.trimDb} active={engine.requested()}/>
    {road?<SpeedPanel snapshot={data}/>:<>
    <button className={'roadScene '+live} aria-label="Выбрать игру" onClick={()=>show(true)}>
      <span className="roadSource">
        <span className="roadStatus"><i/>{status(data)}</span>
        <span className="roadTitle"><b className="ellipsis">{label(app)}</b><ChevronDown size={18}/></span>
        <small className="ellipsis">{app}</small>
      </span>
    </button>
    <div className="gameLevels">
      <div>
        <Gauge source="game" name="Игра" value={reading?.level??0}/>
        <Gauge source="music" name="Музыка" value={mix.output}/>
      </div>
      <div className="gainCorrection"><span>Общая поправка</span><output title="Изменение громкости музыки" data-db={delta}>{signed(delta).replace('.',',')} <small>дБ</small></output></div>
    </div>
    <div className="balanceAxis">
      <div><span>Больше игры</span><output>{balance?signed(balance)+' дБ':'Баланс'}</output><span>Больше музыки</span></div>
      <input type="range" min={-12} max={12} step={1} value={balance} aria-label="Баланс игры и музыки"
        aria-valuetext={signed(balance)+' дБ'} onChange={e=>engine.configure({balance:e.target.valueAsNumber})}
        onDoubleClick={()=>engine.configure({balance:0})}/>
    </div>
    <Choices title="Скорость реакции" current={speed} items={reactions} text={s=>labels[s]} choose={speed=>engine.configure({speed})}/>
    <Choices title="Предел усиления" current={lift} items={lifts} text={n=>n?'+'+n+' дБ':'0 дБ'} choose={lift=>engine.configure({lift})}/>
    <div className="gameBottom"><p>{engine.requested()?'После выхода громкость останется на 30%.':'Включи баланс, чтобы музыка следовала за игрой.'}</p>
      <button title="Сбросить параметры баланса" onClick={()=>engine.configure({...gameDefaults,enabled,app})}><RotateCcw size={14}/>Сбросить</button>
    </div>
    <p className="gameNote"><ShieldCheck size={15}/>{reading?.status==='active'?
      (reading.weighted===undefined?'Пики микшера Windows':'Громкость по частотам и пикам')+' · Без записи и микрофона.':
      'Анализ на этом ПК. Без записи и доступа к микрофону.'}</p>
    </>}
  </div>
}
