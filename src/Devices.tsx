import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  Check, ChevronDown, Copy, Heart, Laptop, MonitorSpeaker, Pause, Play, Radio, ShieldCheck,
  SkipBack, SkipForward, Unplug, Volume2, VolumeX, Wifi, LockKeyhole,
} from 'lucide-react'
import type { Command, LanStatus, RemoteState, NearbyStatus } from './types'
import './devices.css'
import { NearbyList, Linked } from './Nearby'

function message(e: unknown) {
  return e instanceof Error
    ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : 'Не удалось связаться с устройством'
}

function time(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

function DeviceArt({ linked = false }: { linked?: boolean }) {
  return <div className={'devices-art' + (linked ? ' linked' : '')} aria-hidden="true">
    <svg viewBox="0 0 280 88" shapeRendering="crispEdges">
      <path d="M22 72h78v2H22zm158 0h78v2h-78z" fill="#22473a" />
      <path d="M54 55h14v11h10v4H44v-4h10z" fill="#5b8173" />
      <path d="M28 16h66v3h3v38h-3v3H28v-3h-3V19h3z" fill="#93b9a7" />
      <path d="M29 20h64v35H29z" fill="#10231d" />
      <g fill="currentColor">
        {[8, 15, 23, 12, 18, 8, 13, 20, 7].map((h, i) =>
          <rect key={i} x={35 + i * 6} y={49 - h} width="4" height={h} />)}
      </g>
      <path d="M29 26h64m-64 6h64m-64 6h64m-64 6h64" stroke="#10231d" strokeWidth="2" />
      <path d="M183 20h65v3h3v37h-71V23h3z" fill="#729a8a" />
      <path d="M184 24h63v33h-63z" fill="#132720" />
      <path d="M180 61h71v3h6v4h-3v2h-77v-2h-3v-4h6z" fill="#a0c1b2" />
      <path d="M207 61h17v4h-17z" fill="#476759" />
      <path d="M211 31v18l13-9zm-12 5h4v9h-4zm33 0h-4v9h4z" fill="currentColor" />
      <path className="devices-packets" d="M106 39h65" stroke="currentColor" strokeDasharray="4 5" strokeWidth="3" />
      <path d="M119 28h3v-3h4v-3h5v-2h15v2h5v3h4v3h3m-31 4h3v-3h5v-2h7v2h5v3h3"
        fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  </div>
}

function CopyField({ value }: { value: string }) {
  const [feedback, setFeedback] = useState('')
  const field = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(''), 1800)
    return () => clearTimeout(timer)
  }, [feedback])
  async function copy() {
    try { await navigator.clipboard.writeText(value); setFeedback('Скопировано') }
    catch {
      if (!field.current) return
      const range = document.createRange()
      range.selectNodeContents(field.current)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      setFeedback('Нажмите Ctrl+C')
    }
  }
  return <div className="devices-copy">
    <code ref={field}>{value}</code>
    <button type="button" onClick={copy} aria-label="Скопировать" title="Скопировать">
      {feedback === 'Скопировано' ? <Check size={16} /> : <Copy size={16} />}
    </button>
    {feedback && <span role="status">{feedback}</span>}
  </div>
}

// Keep the thumb under the pointer while fresh status packets arrive. Coalesce
// rapid slider input so seeking on the other machine doesn't repeatedly rebuffer.
function RemoteSlider({ value, max, label, volume = false, apply }: {
  value: number; max: number; label: string; volume?: boolean; apply: (next: number) => void
}) {
  const [draft, setDraft] = useState<number>()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const shown = Math.min(draft ?? value, max)
  function change(next: number) {
    clearTimeout(timer.current)
    setDraft(next)
    timer.current = setTimeout(() => {
      apply(next)
      timer.current = setTimeout(() => setDraft(undefined), 650)
    }, 100)
  }
  const percent = max ? shown / max * 100 : 0
  const display = volume ? Math.round(percent) + '%' : time(shown)
  return <input className="devices-slider" type="range" min={0} max={max || 1}
    step={volume ? 0.01 : 0.1} value={shown} disabled={!max}
    aria-label={label} aria-valuetext={display} title={display}
    onChange={event => change(event.currentTarget.valueAsNumber)}
    style={{ backgroundImage: 'linear-gradient(90deg, var(--gold) ' + percent + '%, var(--line) ' + percent + '%)' }} />
}

function Remote({ player, send }: { player?: RemoteState; send: (c: Command) => void }) {
  const [unmuted, setUnmuted] = useState(0.7)
  const volume = player?.volume ?? 0
  function mute() {
    if(player?.volumeLocked!==undefined){send({type:'mute',value:volume>0});return}
    if (volume) setUnmuted(volume)
    send({ type: 'volume', value: volume ? 0 : unmuted })
  }
  return <div className="devices-remote">
    <div className="devices-track">
      <div>
        <strong title={player?.title}>{player?.title || 'Музыка не выбрана'}</strong>
        <p title={player?.artist}>{player?.artist || (player?.title ? 'Неизвестный артист' : 'Запустите «Мою волну» на плеере')}</p>
      </div>
      <button aria-label="Нравится" title="Нравится" aria-pressed={!!player?.liked} disabled={!player?.title}
        onClick={() => send({ type: 'like' })}>
        <Heart size={20} fill={player?.liked ? 'currentColor' : 'none'} />
      </button>
    </div>
    <RemoteSlider value={player?.position ?? 0} max={player?.duration ?? 0} label="Позиция в треке"
      apply={value => send({ type: 'seek', value })} />
    <div className="devices-time"><span>{time(player?.position ?? 0)}</span>{time(player?.duration ?? 0)}</div>
    <div className="devices-transport">
      <button title="Предыдущий трек" aria-label="Предыдущий трек" onClick={() => send({ type: 'previous' })}>
        <SkipBack size={20} fill="currentColor" />
      </button>
      <button className="devices-play" aria-label={player?.playing ? 'Пауза' : 'Воспроизвести'}
        onClick={() => send({ type: 'toggle' })}>
        {player?.playing ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}
      </button>
      <button title="Следующий трек" aria-label="Следующий трек" onClick={() => send({ type: 'next' })}>
        <SkipForward size={20} fill="currentColor" />
      </button>
    </div>
    <div className="devices-volume">
      <button aria-label={volume ? 'Выключить звук' : 'Включить звук'} onClick={mute}>
        {volume ? <Volume2 size={19} /> : <VolumeX size={19} />}
      </button>
      {player?.volumeLocked?<div className="remoteGameLock"><LockKeyhole size={13}/>Игровой баланс</div>:
        <RemoteSlider volume label="Громкость" max={1} value={volume} apply={value => send({ type: 'volume', value })} />}
      <span>{Math.round(volume * 100)}%</span>
    </div>
    <button className="devices-wave" onClick={() => send({ type: 'wave' })}><Radio size={17} />Моя волна</button>
    {!!player?.upcoming?.length&&player.revision!==undefined&&<section className="remote-queue">
      <h3>Далее на плеере</h3>
      <div>{player.upcoming.map((entry,i)=><button key={i} title={entry.artist+' • '+entry.title}
        onClick={()=>send({type:'choose',offset:i+1,revision:player.revision!})}>
        <span>{i+1}</span><b>{entry.title}</b><small>{entry.artist}</small><Play size={13}/>
      </button>)}</div>
    </section>}
  </div>
}

export function Devices({ status, close, remoteFirst, info }: { info?:NearbyStatus;status: LanStatus; close: () => void; remoteFirst?: boolean }) {
  const [manual, showManual] = useState(!info)
  const [controller, setController] = useState(remoteFirst || status.mode === 'connected')
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connected = status.mode === 'connected'
  async function action(run: () => Promise<unknown>) {
    setError('')
    setBusy(true)
    try { await run(); setCode('') }
    catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  function begin(event: FormEvent) {
    event.preventDefault()
    if (!busy) void action(() => controller ? window.aurum.connect(address, code) : window.aurum.host())
  }
  function send(command: Command) {
    window.aurum.send(command).catch(e => setError(message(e)))
  }
  return <section className={'devices '+(info?'devices-auto':'')}>
    <h2>Устройства</h2>
    {status.mode === 'off' ? <>
    {info&&<>
      <NearbyList info={info}/>
      <button className="manualPair" aria-expanded={manual} onClick={()=>showManual(!manual)}>Подключить по коду<ChevronDown size={16}/></button>
    </>}
    {manual&&<form onSubmit={begin}>
      <div className="devices-tabs" role="group" aria-label="Роль этого компьютера">
        <button type="button" disabled={busy} aria-pressed={!controller}
          onClick={() => { setController(false); setError('') }}>
          <MonitorSpeaker size={17} />Плеер
        </button>
        <button type="button" disabled={busy} aria-pressed={controller}
          onClick={() => { setController(true); setError('') }}>
          <Laptop size={17} />Пульт
        </button>
      </div>
      {controller ? <>
        <p>На другом ПК откройте «Устройства» → «Плеер» и разрешите управление. Введите его данные здесь.</p>
        <label>Адрес плеера
          <input required autoComplete="off" spellCheck={false} value={address} maxLength={32}
            placeholder="192.168.1.25:51400" onChange={e => setAddress(e.target.value)} />
        </label>
        <label>Код сопряжения
          <input required autoComplete="off" spellCheck={false} value={code} maxLength={40}
            placeholder="XXXX-XXXX-XXXX-XXXX-000000" onChange={e => setCode(e.target.value.toUpperCase())} />
        </label>
      </> : <>
        <DeviceArt />
        <strong>Музыка играет на этом ПК</strong>
        <p>На другом ПК откройте «Устройства» → «Пульт». Пульту видны название и исполнитель текущего трека и пяти следующих.</p>
      </>}
      <button className="primary" type="submit" disabled={busy}>
        <Wifi size={18} />
        {busy ? 'Подключение…' : controller ? 'Подключиться' : 'Разрешить управление'}
      </button>
      <div className="devices-note"><ShieldCheck size={15} />Шифрование TLS · Без передачи аудио</div>
    </form>}</> : <>
      {status.peer ? <>
        <div className="devices-peer"><Wifi size={17} />{connected ? 'Плеер' : 'Пульт подключён'}<code>{status.peer}</code></div>
        {status.automatic&&info&&<Linked info={info} status={status}/>}
        {connected
          ? <Remote player={status.remote} send={send} />
          : <><DeviceArt linked /><strong>Музыка играет здесь</strong>
              <p>{status.automatic?'Нажмите Play на другом ПК, чтобы продолжить с этого места. Пульт доступен, пока оба приложения открыты.':'Пульт управляет воспроизведением, громкостью и отметками «Нравится». Можно закрыть это окно.'}</p></>}
      </> : <>
        <div className="devices-peer"><Wifi size={17} />Ожидание пульта</div>
        <p>На другом ПК выберите «Устройства» → «Пульт». Введите адрес плеера и одноразовый код.</p>
        <div className="devices-label">{status.addresses?.length === 1 ? 'Адрес плеера' : 'Выберите адрес своей сети'}</div>
        <div className="devices-addresses">
          {status.addresses?.map(a => <CopyField key={a} value={a} />)}
        </div>
        <div className="devices-label">Код сопряжения · 5 минут</div>
        <div className="devices-code"><CopyField value={status.code ?? ''} /></div>
      </>}
      <div className="devices-actions">
        <button className="secondary" disabled={busy} onClick={() => void action(() => window.aurum.stop())}>
          <Unplug size={16} />{connected ? 'Отключиться' : 'Закрыть доступ'}
        </button>
        {status.peer && <button className="primary" onClick={close}>Готово</button>}
      </div>
    </>}
    {(error || status.error) && !busy && <p className="devices-error" role="alert">{error || status.error}</p>}
  </section>
}
