import { createHash, randomInt, timingSafeEqual, X509Certificate } from 'node:crypto'
import { isIPv4, type Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { connect, createServer, type Server, type TLSSocket } from 'node:tls'
import { generate } from 'selfsigned'
import type { Command, LanStatus, RemoteState } from '../src/types'

export type Adapter = { address: string; netmask: string }
type Session = {
  listeners: Set<Server>
  sockets: Set<Socket>
  peer?: TLSSocket
  timer?: NodeJS.Timeout
}

const pairingWindow = 5 * 60_000
const handshakeTimeout = 8_000
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const maxDuration = 7 * 24 * 3600

// Only bind individual private IPv4 interfaces. Avoid wildcard listeners and DNS.
export function adapters(): Adapter[] {
  return Object.values(networkInterfaces()).flatMap(entries =>
    (entries ?? []).filter(i => i.family === 'IPv4' && !i.internal && local(i.address))
  )
}

function local(ip: string) {
  if (!isIPv4(ip)) return false
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254)
}

export function sameNetwork(ip: string, adapter: Adapter) {
  if (!isIPv4(ip)) return false
  // Loopback can be injected for tests, but isn't advertised on a real machine.
  if (ip === '127.0.0.1') return adapter.address === ip
  if (!local(ip) || !local(adapter.address)) return false
  const bits = (v: string) => v.split('.').reduce((n, octet) => (n << 8) | Number(octet), 0)
  return ((bits(ip) ^ bits(adapter.address)) & bits(adapter.netmask)) === 0
}

// First 80 bits of SHA-256, encoded for manual transcription. The certificate
// is public. A separate, single-use PIN authenticates the controller.
function fingerprint(der: Buffer) {
  const digest = createHash('sha256').update(der).digest('hex')
  let value = BigInt('0x' + digest.slice(0, 20))
  let result = ''
  for (let i = 0; i < 16; ++i) {
    result = alphabet[Number(value & 31n)] + result
    value >>= 5n
  }
  return result
}

export function rateLimit(limit: number, period: number) {
  let count = 0
  let deadline = 0
  return () => {
    const now = performance.now()
    if (now >= deadline) {
      count = 0
      deadline = now + period
    }
    return ++count <= limit
  }
}

export function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

export function bounded(v: unknown, max: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max
}

export function isCommand(v: unknown): v is Command {
  if (!object(v)) return false
  const length = Object.keys(v).length
  switch (v.type) {
    case 'toggle': case 'next': case 'previous': case 'like': case 'wave':
      return length === 1
    case 'choose':
      return length===3 && typeof v.offset==='number' && Number.isInteger(v.offset) && v.offset>=1 && v.offset<=5
        && typeof v.revision==='number' && Number.isSafeInteger(v.revision) && v.revision>=0
    case 'mute':return length===2&&typeof v.value==='boolean'
    case 'seek': case 'volume':
      return length === 2 && bounded(v.value, v.type === 'volume' ? 1 : maxDuration)
    default: return false
  }
}

// Only send display data. Never serialize a whole track
// (it may contain a server id, URL, local path, or cover art).
export function clean(value:string,max:number){
  return value.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,max)
}
export function state(v: unknown): RemoteState | undefined {
  if (!object(v) || typeof v.title !== 'string' || typeof v.artist !== 'string' ||
      typeof v.playing !== 'boolean' || typeof v.liked !== 'boolean' ||
      !bounded(v.position, maxDuration) || !bounded(v.duration, maxDuration) ||
      !bounded(v.volume, 1)) return
  const preview:Partial<RemoteState>={}
  if(typeof v.volumeLocked==='boolean')preview.volumeLocked=v.volumeLocked
  if(v.upcoming!==undefined||v.revision!==undefined){
    if(!Array.isArray(v.upcoming)||v.upcoming.length>5||typeof v.revision!=='number'||
      !Number.isSafeInteger(v.revision)||v.revision<0)return
    preview.revision=v.revision
    preview.upcoming=[]
    for(const entry of v.upcoming){
      if(!object(entry)||typeof entry.title!=='string'||typeof entry.artist!=='string')return
      preview.upcoming.push({title:clean(entry.title,110),artist:clean(entry.artist,85)})
    }
  }
  return {
    ...preview,
    title:clean(v.title,256),artist:clean(v.artist,256),
    playing: v.playing, liked: v.liked, position: v.position,
    duration: v.duration, volume: v.volume,
  }
}

export function write(socket: TLSSocket, data: unknown) {
  if (socket.destroyed) return
  if (socket.writableLength > 32_768) socket.destroy()
  else socket.write(JSON.stringify(data) + '\n')
}

// Partial frames should not keep unauthenticated connections alive indefinitely.
function authenticationDeadline(socket: TLSSocket) {
  const timer = setTimeout(() => socket.destroy(), handshakeTimeout)
  const cancel = () => clearTimeout(timer)
  socket.once('close', cancel)
  return cancel
}

// Length-bounded newline-delimited JSON over a single TLS session.
export function read(socket: TLSSocket, receive: (value: unknown) => boolean, maxBytes=4096) {
  const allowed = rateLimit(240, 1_000)
  let pending = ''
  socket.setEncoding('utf8')
  socket.on('data', chunk => {
    pending += chunk
    let end: number
    while ((end = pending.indexOf('\n')) >= 0) {
      if (end > maxBytes || !allowed()) return socket.destroy()
      let value: unknown
      try { value = JSON.parse(pending.slice(0, end)) }
      catch { return socket.destroy() }
      pending = pending.slice(end + 1)
      if (socket.destroyed || !receive(value)) return socket.destroy()
    }
    if (pending.length > maxBytes) socket.destroy()
  })
}

export class Lan {
  private current?: Session
  private snapshot: LanStatus = { mode: 'off' }
  private playback?: RemoteState

  constructor(
    private readonly onStatus: (s: LanStatus) => void,
    private readonly onCommand: (c: Command) => void,
    private readonly interfaces: () => Adapter[] = adapters,
  ) {}

  status(): LanStatus { return this.snapshot }

  private update(s: LanStatus) {
    this.snapshot = s
    this.onStatus(s)
  }

  private start() {
    this.stop()
    const session: Session = { listeners: new Set(), sockets: new Set() }
    this.current = session
    return session
  }

  private end(session: Session, error?: string) {
    if (this.current !== session) return
    this.current = undefined
    clearTimeout(session.timer)
    for (const listener of session.listeners) listener.close()
    for (const socket of session.sockets) socket.destroy()
    session.peer?.destroy()
    this.update(error ? { mode: 'off', error } : { mode: 'off' })
  }

  stop(): void {
    if (this.current) this.end(this.current)
    else if (this.snapshot.error) this.update({ mode: 'off' })
  }

  private paired(session: Session, socket: TLSSocket, mode: 'hosting' | 'connected', remote?: RemoteState) {
    session.peer = socket
    clearTimeout(session.timer)
    let lastRead = performance.now()
    socket.on('data', () => { lastRead = performance.now() })
    session.timer = setInterval(() => {
      if (performance.now() - lastRead > 35_000) socket.destroy()
      else write(socket, null)
    }, 10_000)
    socket.once('close', () => this.end(session, 'Связь с устройством прервана'))
    this.update({ mode, peer: socket.remoteAddress, ...(remote && { remote }) })
  }

  async host(): Promise<LanStatus> {
    const session = this.start()
    try {
      const networks = this.interfaces()
      if (!networks.length) throw new Error('Нет подключения к локальной сети IPv4')
      const keys = await generate([{ name: 'commonName', value: 'localhost' }], {
        keyType: 'ec', algorithm: 'sha256',
      })
      if (session !== this.current) return this.status()
      const id = fingerprint(new X509Certificate(keys.cert).raw)
      const pin = randomInt(1_000_000).toString().padStart(6, '0')
      const code = id.match(/.{4}/g)!.join('-') + '-' + pin
      const accept = rateLimit(24, 60_000)
      let attempts = 0
      const expiresAt = Date.now() + pairingWindow
      const expire = () => this.end(session, 'Время подключения истекло')
      const listen = (adapter: Adapter) => new Promise<string | undefined>(resolve => {
        const server = createServer({
          cert: keys.cert, key: keys.private, minVersion: 'TLSv1.3',
          handshakeTimeout,
        }, socket => {
          socket.on('error', () => socket.destroy())
          if (this.current !== session || session.peer ||
              !sameNetwork(socket.remoteAddress ?? '', adapter)) return socket.destroy()
          const cancelDeadline = authenticationDeadline(socket)
          read(socket, data => {
            if (session !== this.current) return false
            if (session.peer) {
              if (session.peer !== socket) return false
              if (data === null) return true
              if (!isCommand(data)) return false
              this.onCommand(data)
              return true
            }
            if (Date.now() >= expiresAt) {
              expire()
              return false
            }
            if (typeof data !== 'string' || !/^\d{6}$/.test(data) ||
                !timingSafeEqual(Buffer.from(pin), Buffer.from(data))) {
              if (++attempts >= 5) this.end(session, 'Слишком много попыток. Включите доступ заново')
              return false
            }
            // Consume this invitation. Stop accepting connections, including those
            // still negotiating TLS on another interface.
            for (const listener of session.listeners) listener.close()
            session.listeners.clear()
            for (const other of session.sockets) {
              if (other.localAddress !== socket.localAddress || other.remoteAddress !== socket.remoteAddress ||
                  other.remotePort !== socket.remotePort) other.destroy()
            }
            cancelDeadline()
            this.paired(session, socket, 'hosting')
            write(socket, this.playback ?? true)
            return true
          })
        })
        session.listeners.add(server)
        server.on('connection', socket => {
          if (session !== this.current || session.peer || session.sockets.size >= 6 ||
              !sameNetwork(socket.remoteAddress ?? '', adapter) || !accept()) return socket.destroy()
          session.sockets.add(socket)
          socket.once('close', () => session.sockets.delete(socket))
        })
        server.on('error', () => resolve(undefined))
        server.once('close', () => resolve(undefined))
        server.listen({ host: adapter.address, port: 0, exclusive: true }, () => {
          if (session !== this.current) return server.close()
          const addr = server.address()
          resolve(addr && typeof addr !== 'string' ? addr.address + ':' + addr.port : undefined)
        })
      })
      const addresses = (await Promise.all(networks.map(listen))).filter((a): a is string => !!a)
      if (session !== this.current || session.peer) return this.status()
      if (!addresses.length) throw new Error('Не удалось открыть порт в локальной сети')
      session.timer = setTimeout(expire, Math.max(0, expiresAt - Date.now()))
      this.update({ mode: 'hosting', addresses, code })
      return this.status()
    } catch (e) {
      this.end(session)
      throw e
    }
  }

  async connect(address: string, code: string): Promise<LanStatus> {
    const parts = typeof address === 'string' && /^([\d.]{7,15}):(\d{1,5})$/.exec(address.trim())
    const token = typeof code === 'string' ? code.toUpperCase().replace(/[-\s]/g, '') : ''
    if (!parts || Number(parts[2]) < 1024 || Number(parts[2]) > 65535 ||
        !this.interfaces().some(i => sameNetwork(parts[1], i))) {
      throw new Error('Укажите локальный IPv4-адрес и порт в той же подсети')
    }
    if (!/^[0-9A-HJKMNP-TV-Z]{16}\d{6}$/.test(token)) throw new Error('Проверьте код сопряжения')

    const session = this.start()
    return new Promise<LanStatus>((resolve, reject) => {
      // The endpoint has an ephemeral self-signed certificate. Verify its
      // out-of-band pin before sending *any* application bytes, including the PIN.
      const socket = connect({
        host: parts[1], port: Number(parts[2]), minVersion: 'TLSv1.3', rejectUnauthorized: false,
      })
      session.sockets.add(socket)
      let failure = 'Не удалось подключиться. Проверьте адрес, код и доступ в локальной сети'
      const cancelDeadline = authenticationDeadline(socket)
      socket.on('error', () => socket.destroy())
      socket.once('close', () => {
        if (session.peer) return
        this.end(session)
        reject(new Error(failure))
      })
      socket.once('secureConnect', () => {
        if (session !== this.current) return socket.destroy()
        const raw = socket.getPeerCertificate()?.raw
        if (!raw || fingerprint(raw) !== token.slice(0, 16)) {
          failure = 'Сертификат устройства не совпал с кодом сопряжения'
          return socket.destroy()
        }
        read(socket, data => {
          if (session !== this.current) return false
          if (!session.peer) {
            const initial = state(data)
            if (data !== true && !initial) return false
            cancelDeadline()
            this.paired(session, socket, 'connected', initial)
            resolve(this.status())
            return true
          }
          if (data === null) return true
          const remote = state(data)
          if (!remote) return false
          this.update({ ...this.snapshot, remote })
          return true
        })
        write(socket, token.slice(-6))
      })
    })
  }

  publish(s: RemoteState): void {
    this.playback = state(s)
    if (this.snapshot.mode === 'hosting' && this.playback && this.current?.peer) {
      write(this.current.peer, this.playback)
    }
  }

  send(c: Command): void {
    if (this.snapshot.mode === 'connected' && this.current?.peer && isCommand(c)) {
      write(this.current.peer, c)
    }
  }
}
