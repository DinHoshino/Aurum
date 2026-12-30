import { useEffect, useState } from 'react'
import { ArrowRightLeft, Check, Clock3, Headphones, LoaderCircle, Monitor, Pencil, Radio, RefreshCw, ShieldCheck, Star, Trash2, Wifi, X } from 'lucide-react'
import type { NearbyDevice, NearbyStatus, NearAction, LanStatus } from './types'
import { Icon, usePlayer } from './Controls'
import { message, notice } from './helpers'
import './nearby.css'

const api=window.aurum
const action=(a:NearAction)=>api.device(a).catch(e=>notice(message(e)))
export function useNearby(){
  const [info,setInfo]=useState<NearbyStatus>({devices:[],enabled:true,name:'',ready:false})
  useEffect(()=>{
    const off=api.onNearby(setInfo)
    void api.nearby().then(setInfo)
    return off
  },[])
  return info
}
export function PairPrompt({pending}:{pending:NonNullable<NearbyStatus['pending']>}){
  const [favorite,trust]=useState(false)
  const [left,time]=useState(45)
  useEffect(()=>{
    const refresh=()=>time(Math.max(0,Math.ceil((pending.until-Date.now())/1000)))
    refresh()
    const id=setInterval(refresh,500)
    return ()=>clearInterval(id)
  },[pending.until])
  const answer=(allow:boolean)=>void action({kind:'answer',allow,request:pending.request,favorite})
  return <section className="pairPrompt" role="alertdialog" aria-label="Запрос на подключение">
    <div className="promptTitle"><span><Wifi size={21}/></span>
      <div><small>ПОДКЛЮЧЕНИЕ • {left} С</small><h3 className="ellipsis" title={pending.name}>{pending.name}</h3></div>
      <Icon title="Отклонить запрос" click={()=>answer(false)}><X/></Icon>
    </div>
    <p>Хочет управлять музыкой и переключать воспроизведение между ПК.</p>
    <label className="trustChoice"><input type="checkbox" checked={favorite} onChange={e=>trust(e.target.checked)}/>
      <Star size={15} fill={favorite?'currentColor':'none'}/>В избранное · Впредь разрешать без запроса</label>
    <div className="row"><button className="secondary" onClick={()=>answer(false)}>Отклонить</button>
    <button className="primary" onClick={()=>answer(true)}><Check size={17}/>Разрешить</button></div>
    <i style={{transform:'scaleX('+left/45+')'}}/>
  </section>
}

function StarDevice({device}:{device:NearbyDevice}){
  const title=device.favorite?'Убрать из избранных устройств':'В избранное · Разрешать без запроса'
  return <button className={'icon '+(device.favorite?'on':'')} aria-pressed={device.favorite} title={title} aria-label={title}
    onClick={()=>void action({kind:'favorite',id:device.id,value:!device.favorite})}>
    <Star size={17} fill={device.favorite?'currentColor':'none'}/></button>
}
function DeviceRow({device,info}:{device:NearbyDevice;info:NearbyStatus}){
  const [ask,confirm]=useState(false)
  const waiting=info.waiting===device.id
  const label=waiting?'Ожидает подтверждения':device.online?(device.favorite?'В сети • Доступ без запроса':'В сети'):
    'Не в сети'+(device.last?' • '+new Date(device.last).toLocaleDateString('ru'):'')
  return <div className={'deviceRow '+(device.online?'online':'')}>
    <span className="rowIcon"><Monitor size={20}/><i/></span>
    <div className="trackText"><b title={device.name}>{device.name}</b><span>{label}</span></div>
    {ask?<><button className="dangerDevice" onClick={()=>void action({kind:'forget',id:device.id})}>Забыть</button>
      <Icon title="Отмена" click={()=>confirm(false)}><X/></Icon></>:<>
      {device.known&&<StarDevice device={device}/>}
      {device.known&&<Icon title="Забыть устройство" click={()=>confirm(true)}><Trash2/></Icon>}
      {device.online&&(waiting?<button className="joinDevice" onClick={()=>void action({kind:'cancel'})}><LoaderCircle size={14} className="spin"/>Отмена</button>:
        <button className="joinDevice" disabled={!!info.waiting||!!info.pending} onClick={()=>void action({kind:'invite',id:device.id})}>Подключиться</button>)}
    </>}
  </div>
}
export function NearbyList({info}:{info:NearbyStatus}){
  const [name,rename]=useState<string>()
  const [spinning,spin]=useState(false)
  const fresh=info.devices.filter(d=>!d.known),known=info.devices.filter(d=>d.known)
  const refresh=()=>{void action({kind:'scan'});spin(true);window.setTimeout(()=>spin(false),1200)}
  return <section className="nearbyList">
    <div className="thisDevice"><span className="rowIcon"><Headphones size={22}/></span>
      {name===undefined?<><div className="trackText"><b>{info.name}</b><span>Этот компьютер</span></div>
        <Icon title="Переименовать этот ПК в Aurum" click={()=>rename(info.name)}><Pencil/></Icon></>:
        <form className="renameDevice" onSubmit={e=>{e.preventDefault();if(name.trim()){void action({kind:'rename',name});rename(undefined)}}}>
          <input value={name} onChange={e=>rename(e.target.value)} aria-label="Имя этого ПК" autoFocus maxLength={48}/>
          <button type="submit" className="icon" title="Сохранить имя" disabled={!name.trim()}><Check/></button>
          <Icon title="Отменить переименование" click={()=>rename(undefined)}><X/></Icon>
        </form>}
    </div>
    <div className="nearTitle"><h3>Автообнаружение</h3><div className="spacer"/>
      {info.enabled&&<Icon title="Обновить список устройств" click={refresh}><RefreshCw className={spinning?'spin':''}/></Icon>}
      <button role="switch" aria-label="Автообнаружение" aria-checked={info.enabled} className="discoverySwitch"
        onClick={()=>void action({kind:'enabled',value:!info.enabled})}><i/></button>
    </div>
    {info.enabled?<>{fresh.length>0&&<div className="nearHeading">РЯДОМ</div>}
      {fresh.map(d=><DeviceRow key={d.id} device={d} info={info}/>)}
      {!info.devices.some(d=>d.online)&&!info.error&&<div className="looking">
        <span><Radio size={24}/></span><div><b>{info.ready?'Ищем устройства в сети':'Подготовка поиска…'}</b>
          <p>На другом ПК войдите в Aurum с тем же адресом сервера и логином. При входе по API используйте один ключ.</p></div>
      </div>}</>:<p>Поиск выключен. Другие устройства не увидят этот ПК.</p>}
    {known.length>0&&<><div className="nearHeading"><Clock3 size={13}/>ПРЕЖНИЕ ПОДКЛЮЧЕНИЯ</div>
      {known.map(d=><DeviceRow key={d.id} device={d} info={info}/>)}
      <p className="starNote"><Star size={14}/>Избранным разрешён вход без запроса. Взаимная звезда соединит пару при следующем запуске.</p>
    </>}
    {info.temporary&&<p className="starNote">Для временного входа история действует до выхода.</p>}
    {info.error&&<div className="devices-error" role="alert">{info.error}</div>}
  </section>
}
export function RemoteBadge({status,open}:{status:LanStatus;open:()=>void}){
  if(status.mode!=='connected'||!status.automatic)return null
  const t=status.remote
  return <div className="remoteBadge">
    <button className="remoteOpen" title="Открыть управление другим ПК" onClick={open}>
      <Wifi size={16}/><div className="trackText">
        <b>{status.peer}</b><span>{t?.playing?'Играет':'Пауза'}{t?.title?' • '+t.title:''}</span>
      </div>
    </button>
    {!!t?.song&&<button className="remoteTake" title="Продолжить воспроизведение здесь" disabled={status.moving}
      onClick={()=>void api.transfer({kind:'take'}).catch(e=>notice(message(e)))}>
      {status.moving?<LoaderCircle className="spin" size={15}/>:<ArrowRightLeft size={15}/>}<span>Слушать здесь</span>
    </button>}
  </div>
}
export function Linked({status,info}:{status:LanStatus;info:NearbyStatus}){
  const peer=info.devices.find(d=>d.id===status.automatic)
  const {current}=usePlayer()
  const take=status.mode==='connected'
  const allowed=take?!!status.remote?.song:!!current&&status.shared?.includes(current.serverId)
  const active=take?!!status.remote?.title:!!current
  return <div className="transferRow">
    <button className="moveTrack" disabled={!allowed||status.moving}
      title={allowed?'Продолжить с текущей позиции':'Выберите трек из общей медиатеки'}
      onClick={()=>void api.transfer({kind:take?'take':'give'}).catch(e=>notice(message(e)))}>
      {status.moving?<LoaderCircle size={16} className="spin"/>:<ArrowRightLeft size={17}/>}
      {status.moving?'Переносим…':take?'Продолжить на этом ПК':'Перенести на другой ПК'}
    </button>
    {peer?.known&&<StarDevice device={peer}/>}
    <p className="starNote"><ShieldCheck size={14}/>{!allowed&&active?'Трек должен быть доступен на обоих ПК.':peer?.favorite?
      'В избранном. Для этого устройства разрешён вход без запроса.':'Звезда разрешит этому устройству впредь входить без запроса.'}</p>
  </div>
}
