import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { structuredLyrics, parseText } from '../src/lyrics'
import { genreTags } from '../src/genres'
import { account, type Account } from './identity'
import { ArtCache } from './art-cache'
import type { CatalogProgress, CatalogResult, Credentials, Playlist, Server, Star, Track } from '../src/types'

// Inject Electron's safeStorage after app.whenReady(). Avoid exposing secrets to the
// renderer or persisting API URLs containing a salt/token.
export type SecretStorage = {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(s: string): Promise<Buffer>
  decryptStringAsync(b: Buffer): Promise<{ result: string }>
} | {
  isEncryptionAvailable(): boolean
  encryptString(s: string): Buffer
  decryptString(b: Buffer): string
}
type Stored = Server & { encrypted: string }
type Session = Server & { password: string }
type Row = Record<string, unknown>
type Params = Record<string, string>
const client = 'Aurum'
const pageSize = 500
const headers = { 'User-Agent': client + '/1.7.1 (Windows)' }
const invalidData = 'Сервер не вернул данные Navidrome. Проверьте адрес и путь к серверу.'
const storageError = 'Не удалось прочитать пароль в хранилище Windows. Введите пароль заново.'
const loginError = 'Проверьте логин и пароль или API-ключ Navidrome.'

// Only a read-only catalog refresh consumes this retry hint. Writes,
// login requests and authentication failures are never replayed.
class TemporaryFailure extends Error {
  constructor(message: string, readonly retryAfterMs = 0) { super(message) }
}
function retryDelay(header: string | null) {
  if (!header) return 0
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) ? Math.min(86_400_000, Math.max(0, ms)) : 0
}

function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}
function rows(value: unknown): Row[] {
  if (value == null) return []
  if (!Array.isArray(value)) throw new Error(invalidData)
  return value.map(row)
}
function name(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}
function identifier(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) {
    throw new Error('Некорректный идентификатор Navidrome.')
  }
  return value
}
function number(value: unknown): number | undefined {
  const n = Number(value)
  return n > 0 && Number.isFinite(n) ? n : undefined
}
function timestamp(value: unknown): number | undefined {
  return typeof value === 'string' ? number(Date.parse(value)) : undefined
}
function track(serverId: string, item: Row): Track {
  const id = identifier(item.id)
  const artist = row(Array.isArray(item.artists) && item.artists[0])
  const genres = genreTags(name(item.genre),Array.isArray(item.genres)?
    item.genres.slice(0,64).map(g=>name(row(g).name)||name(g)).filter(Boolean):[])
  return {
    key: serverId + ':' + id, serverId, id,
    title: name(item.title) || 'Без названия',
    artist: name(item.artist) || name(artist.name) || name(item.albumArtist) || 'Неизвестный исполнитель',
    album: name(item.album) || 'Без альбома',
    duration: number(item.duration) ?? 0,
    genre: genres[0], ...(genres.length>1?{genres}:{}),
    artistId: name(item.artistId) || name(artist.id) || undefined,
    albumId: name(item.albumId) || undefined,
    coverArt: name(item.coverArt) || undefined,
    year: number(item.year), track: number(item.track), discNumber: number(item.discNumber),
    bpm: number(item.bpm), suffix: name(item.suffix).toLowerCase() || undefined,
    bitRate: number(item.bitRate), rating: number(item.userRating),
    played: timestamp(item.played), created: timestamp(item.created),
    playCount: number(item.playCount) ?? 0, starred: Boolean(item.starred), starredAt: timestamp(item.starred),
  }
}

function baseUrl(input: unknown): string {
  const address = name(input)
  const error = new Error('Укажите адрес Navidrome с http:// или https:// без пароля и параметров.')
  if (!/^https?:\/\//i.test(address)) throw error
  let url: URL
  try { url = new URL(address) } catch { throw error }
  if (url.username || url.password || url.search) throw error
  // Allow the address copied from the Navidrome web player, including a reverse proxy prefix.
  url.hash = ''
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/(?:app|rest)$/i, '')
  return url.href.replace(/\/+$/, '')
}
function summary({ id, name, url, username, enabled, temporary }: Server): Server {
  return { id, name, url, username, enabled, ...(temporary?{temporary:true}:{}) }
}

function parameters(server: Session, params: Params) {
  const form = new URLSearchParams({ v: '1.16.1', f: 'json', c: client, ...params })
  if (/^nds_[A-Za-z0-9]{22}$/.test(server.password)) {
    const url = new URL(server.url)
    if (url.protocol !== 'https:' && !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) {
      throw new Error('Для API-ключа нужен HTTPS. При подключении по HTTP используйте логин и пароль.')
    }
    form.set('apiKey', server.password)
  } else {
    if (!server.username) throw new Error('Укажите логин Navidrome.')
    const salt = randomBytes(16).toString('hex')
    form.set('u', server.username)
    form.set('s', salt)
    // Subsonic 1.16.1 token authentication.
    form.set('t', createHash('md5').update(server.password + salt).digest('hex'))
  }
  return form
}

async function request(server: Session, endpoint: string, params: Params, signal: AbortSignal, extra: Params = {}) {
  const form = parameters(server, params)
  let url = new URL(server.url + '/rest/' + endpoint + '.view')
  // Navidrome accepts form POSTs on all endpoints. Auth stays out of proxy URL logs.
  for (let redirects = 0; redirects < 4; redirects++) {
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST', body: form, headers: { ...headers, ...extra }, redirect: 'manual', signal,
      })
    } catch (error) {
      if (signal.aborted) throw new TemporaryFailure('Время ожидания Navidrome истекло.')
      const code = String(row(row(error).cause).code)
      if (/CERT|TLS|SSL/.test(code)) throw new Error('Проверьте сертификат HTTPS и адрес сервера.')
      if (code === 'ECONNREFUSED') throw new TemporaryFailure('Navidrome пока не принимает подключения.')
      throw new TemporaryFailure('Не удалось подключиться к Navidrome. Проверьте сеть и адрес сервера.')
    }
    if (response.status < 300 || response.status >= 400) return response
    await response.body?.cancel()
    const location = response.headers.get('location')
    const next = location && URL.canParse(location, url) ? new URL(location, url) : null
    // Never submit credentials to a different host, port, or scheme.
    if (!next || next.origin !== url.origin || next.username || next.password || response.status === 303) break
    url = next
  }
  throw new Error('Укажите конечный адрес Navidrome без перенаправления на другой сервер.')
}

// Audio passes through untouched. The other responses must fit in memory, even
// when a proxy omits Content-Length or sends a compressed response.
async function readBounded(response: Response, maxMiB: number) {
  const limit = maxMiB * 1024 * 1024
  const reader = response.body?.getReader()
  if (!reader) throw new Error(invalidData)
  const parts: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(parts, length)
    length += value.length
    if (length > limit) {
      await reader.cancel()
      throw new Error(invalidData)
    }
    parts.push(value)
  }
}

async function api(server: Session, endpoint: string, params: Params = {}): Promise<Row> {
  const signal = AbortSignal.timeout(endpoint === 'getScanStatus' ? 5000 :
    endpoint === 'ping' || endpoint.startsWith('getLyrics') ? 10000 : 45000)
  const response = await request(server, endpoint, params, signal)
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403) throw new Error(loginError)
    if ([408, 425, 429, 500, 502, 503, 504].includes(response.status)) {
      throw new TemporaryFailure('Navidrome временно недоступен (HTTP ' + response.status + ').',
        retryDelay(response.headers.get('retry-after')))
    }
    throw new Error('Navidrome вернул HTTP ' + response.status + '. Проверьте адрес сервера.')
  }
  let data: Row
  try {
    const bytes = await readBounded(response, endpoint.startsWith('getLyrics') ? 2 : endpoint === 'getPlaylist' || endpoint === 'getStarred2' ? 192 : 32)
    data = row(row(JSON.parse(bytes.toString('utf8')))['subsonic-response'])
  } catch (error) {
    if (signal.aborted) throw new TemporaryFailure('Время ожидания Navidrome истекло.')
    if (error instanceof TypeError && row(error).cause) throw new TemporaryFailure('Соединение с Navidrome прервалось.')
    throw new Error(invalidData)
  }
  if (data.status === 'ok') return data
  // Do not surface arbitrary server error messages, which could contain credentials.
  const code = number(row(data.error).code)
  if (!code) throw new Error(invalidData)
  if ([40, 41, 43, 44].includes(code)) throw new Error(loginError)
  if (code === 50) throw new Error('Нет прав на это действие в Navidrome.')
  if (code === 70) throw new Error('Запись не найдена в Navidrome.')
  throw new Error('Ошибка Navidrome ' + code)
}

export class Navidrome {
  private readonly path: string
  private readonly storage: SecretStorage
  private servers: Stored[] = []
  private verified = new Set<Stored>()
  private derived = new WeakMap<Stored,Promise<Account>>()
  private syncing = new Map<string, Promise<Track[]>>()
  private readonly artCache=new ArtCache()
  private readonly mainCovers:Array<()=>void>=[]
  private covers: Array<() => void> = []
  private activeCovers = 0

  constructor(dir: string, storage: SecretStorage, private readonly progress?: (p: CatalogProgress) => void) {
    mkdirSync(dir, { recursive: true })
    this.storage = storage
    this.path = join(dir, 'servers.json')
    if (!existsSync(this.path)) return
    const raw = readFileSync(this.path, 'utf8')
    try {
      const records = rows(JSON.parse(raw))
      this.servers = records.map(s => ({
        id: identifier(s.id), name: name(s.name), url: baseUrl(s.url), username: name(s.username),
        enabled: s.enabled === true, encrypted: name(s.encrypted),
      }))
    } catch {
      // Preserve the damaged file for recovery without blocking startup.
      renameSync(this.path, this.path + '.invalid-' + randomUUID())
    }
  }

  private commit(servers: Stored[]) {
    const saved=servers.filter(s=>!s.temporary)
    const previous=this.servers.filter(s=>!s.temporary)
    if(saved.length!==previous.length||saved.some((s,i)=>s!==previous[i])){
      const tmp = this.path + '.tmp'
      writeFileSync(tmp, JSON.stringify(saved), { mode: 0o600, flush: true })
      renameSync(tmp, this.path)
    }
    this.artCache.clear()
    this.servers = servers
    this.verified=new Set(servers.filter(s=>this.verified.has(s)))
  }

  private async encrypt(server: Session) {
    const { id, url, username, password } = server
    const input = JSON.stringify({ id, url, username, password })
    const storage = this.storage
    if ('isAsyncEncryptionAvailable' in storage) {
      if (await storage.isAsyncEncryptionAvailable()) return (await storage.encryptStringAsync(input)).toString('base64')
    } else if (storage.isEncryptionAvailable()) {
      return storage.encryptString(input).toString('base64')
    }
    throw new Error('Хранилище паролей Windows недоступно. Данные не сохранены.')
  }

  private async decrypt(server: Stored): Promise<string> {
    try {
      const storage = this.storage
      const buf = Buffer.from(server.encrypted, 'base64')
      const plain = 'decryptStringAsync' in storage ? (await storage.decryptStringAsync(buf)).result : storage.decryptString(buf)
      const data = row(JSON.parse(plain))
      // Bind the password to the saved endpoint and user, including after a manual config edit.
      if (data.id === server.id && data.url === server.url && data.username === server.username
        && typeof data.password === 'string' && data.password) return data.password
    } catch { /* No fallback to plaintext */ }
    throw new Error(storageError)
  }

  private find(id: string) {
    const server = this.servers.find(s => s.id === id)
    if (!server) throw new Error('Сервер не найден.')
    return server
  }

  private async session(id: string): Promise<Session> {
    const server = this.find(id)
    if (!server.enabled) throw new Error('Сервер выключен.')
    const password = await this.decrypt(server)
    if (this.find(id) !== server) throw new Error('Настройки сервера изменились.')
    return { ...summary(server), password }
  }

  list(): Server[] {
    return this.servers.map(summary)
  }

  async save(c: Credentials): Promise<Server> {
    const prev = c.id ? this.find(c.id) : undefined
    const url = baseUrl(c.url)
    const username = name(c.username)
    let password = typeof c.password === 'string' ? c.password : ''
    if (!password && prev && prev.url === url && prev.username === username) password = await this.decrypt(prev)
    if (!password) throw new Error('Введите пароль или API-ключ Navidrome.')
    const server = {
      id: prev?.id ?? randomUUID(), url, username, name: name(c.name) || new URL(url).host, enabled: true,
      ...(c.temporary===true?{temporary:true}:{})
    }
    const session = { ...server, password }
    await api(session, 'ping')
    const stored = { ...server, encrypted: await this.encrypt(session) }
    if (prev && this.find(prev.id) !== prev) throw new Error('Настройки сервера изменились.')
    this.commit(prev ? this.servers.map(s => s === prev ? stored : s) : [...this.servers, stored])
    this.syncing.delete(server.id)
    this.verified.add(stored)
    return server
  }

  remove(id: string): void {
    this.commit(this.servers.filter(s => s.id !== id))
    this.syncing.delete(id)
  }

  enable(id: string, enabled: boolean): void {
    const server = this.find(id)
    if (typeof enabled !== 'boolean') throw new Error('Некорректное состояние сервера.')
    if (server.enabled === enabled) return
    this.commit(this.servers.map(s => s === server ? { ...s, enabled } : s))
    this.syncing.delete(id)
  }

  // No credentials cross the renderer boundary. Re-derive after authentication
  // if account settings changed. Disabled or failed accounts leave discovery.
  async accounts():Promise<Account[]>{
    const result=await Promise.all([...this.verified].filter(s=>s.enabled).map(async s=>{
      let task=this.derived.get(s)
      if(!task){
        task=this.session(s.id).then(account)
        this.derived.set(s,task)
      }
      try{const item=await task;if(this.verified.has(s))return item}
      catch{this.derived.delete(s)}
    }))
    return result.filter((v):v is Account=>!!v)
  }

  async catalog(id: string): Promise<CatalogResult> {
    try { return { ok: true, tracks: await this.library(id) } }
    catch (error) {
      if (error instanceof TemporaryFailure) return { ok: false, error: error.message, retryAfterMs: error.retryAfterMs }
      return { ok: false, error: error instanceof Error ? error.message : invalidData }
    }
  }

  async library(id: string): Promise<Track[]> {
    const pending = this.syncing.get(id)
    if (pending) return pending
    this.artCache.clear()
    const saved=this.find(id)
    const task = this.sync(saved).then(list=>{
      if(this.servers.includes(saved))this.verified.add(saved)
      return list
    },e=>{this.verified.delete(saved);throw e})
    this.syncing.set(id, task)
    try { return await task } finally {
      if (this.syncing.get(id) === task) this.syncing.delete(id)
    }
  }

  private async sync(saved: Stored): Promise<Track[]> {
    const session = await this.session(saved.id)
    const tracks = new Map<string, Track>()
    for (let offset = 0; ; ) {
      const data = await api(session, 'search3', {
        query: '', artistCount: '0', albumCount: '0', songOffset: String(offset), songCount: String(pageSize),
      })
      if (this.find(saved.id) !== saved) throw new Error('Настройки сервера изменились.')
      const page = rows(row(data.searchResult3).song)
      const size = tracks.size
      for (const item of page) {
        if (item.isDir || item.isVideo || item.missing) continue
        const t = track(saved.id, item)
        tracks.set(t.id, t)
      }
      if (page.length < pageSize || tracks.size === size) {
        // A newly started Navidrome can answer before its first scan
        // has published any tracks. Respect genuinely empty libraries.
        if (!offset && !page.length && data.type === 'navidrome') {
          const scan = await api(session, 'getScanStatus').catch(() => undefined)
          if (this.find(saved.id) !== saved) throw new Error('Настройки сервера изменились.')
          if (row(scan?.scanStatus).scanning === true) {
            throw new TemporaryFailure('Navidrome сканирует медиатеку.', 5000)
          }
        }
        return [...tracks.values()]
      }
      this.progress?.({id: saved.id, count: tracks.size})
      offset += page.length
    }
  }

  async lyrics(id:string,song:string,artist:string,title:string){
    const session=await this.session(id)
    const trackId=identifier(song)
    let failure:unknown
    try{
      const data=await api(session,'getLyricsBySongId',{id:trackId})
      const found=structuredLyrics(row(data.lyricsList).structuredLyrics)
      if(found.length)return found
    }catch(e){failure=e}
    try{
      const data=await api(session,'getLyrics',{artist:name(artist).slice(0,512),title:name(title).slice(0,512)})
      const result=parseText(name(row(data.lyrics).value))
      return result?[result]:[]
    }catch{
      if(failure)throw failure
      return []
    }
  }

  async playlists(id: string): Promise<Playlist[]> {
    const data = await api(await this.session(id), 'getPlaylists')
    return rows(row(data.playlists).playlist).map(p => ({
      id: identifier(p.id), serverId: id, name: name(p.name) || 'Без названия',
      songCount: number(p.songCount) ?? 0, coverArt: name(p.coverArt) || undefined,
    }))
  }

  async playlist(id: string, playlistId: string): Promise<Track[]> {
    const data = await api(await this.session(id), 'getPlaylist', { id: identifier(playlistId) })
    return rows(row(data.playlist).entry).filter(v => !v.isDir && !v.isVideo && !v.missing).map(v => track(id, v))
  }

  async star(id: string, trackId: string, value: boolean): Promise<void> {
    if (typeof value !== 'boolean') throw new Error('Некорректная отметка.')
    await api(await this.session(id), value ? 'star' : 'unstar', { id: identifier(trackId) })
  }

  async stars(id: string): Promise<Star[]> {
    const saved=this.find(id)
    const data=await api(await this.session(id),'getStarred2')
    if(this.find(id)!==saved || !data.starred2) throw new Error(invalidData)
    return rows(row(data.starred2).song).map(item=>({
      key:id+':'+identifier(item.id),at:timestamp(item.starred)
    }))
  }

  async scrobble(id: string, trackId: string, submission: boolean): Promise<void> {
    if (typeof submission !== 'boolean') throw new Error('Некорректная отметка.')
    await api(await this.session(id), 'scrobble', { id: identifier(trackId), submission: String(submission) })
  }

  async media(req: Request): Promise<Response> {
    const cors = { 'Access-Control-Allow-Origin': 'aurum://app', 'Access-Control-Allow-Headers': 'Range',
      'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length',
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    const failed = (status: number) => new Response(null, { status, headers: cors })
    const origin = req.headers.get('origin')
    if (origin && origin !== cors['Access-Control-Allow-Origin']) return failed(403)
    if (req.method === 'OPTIONS') return failed(204)
    if (req.method !== 'GET' && req.method !== 'HEAD') return failed(405)
    let acquired = false
    try {
      const url = new URL(req.url)
      const parts = url.pathname.split('/')
      const cover = url.host === 'cover'
      if (url.protocol !== 'navmedia:' || (!cover && url.host !== 'stream') || parts.length !== 3) return failed(404)
      const serverId = decodeURIComponent(parts[1])
      const params: Params = { id: identifier(decodeURIComponent(parts[2])) }
      const saved=this.find(serverId)
      if(!saved.enabled||req.signal.aborted)return failed(403)
      let cacheKey=''
      const extra: Params = { 'Accept-Encoding': 'identity' }
      if (cover) {
        params.size = String(Math.round(Math.min(1600, number(url.searchParams.get('size')) ?? 500)))
        cacheKey=JSON.stringify([serverId,params.id,params.size])
        const cached=req.method==='GET'?this.artCache.response(cacheKey):undefined
        if(cached)return cached
        // New track art goes ahead of potentially dozens of album thumbnails.
        const waiting=Number(params.size)>=500||params.size==='320'?this.mainCovers:this.covers
        if (this.activeCovers >= 4) await new Promise<void>(resolve => waiting.push(resolve))
        else this.activeCovers++
        acquired = true
        if(req.signal.aborted||this.find(serverId)!==saved)return failed(499)
        const ready=req.method==='GET'?this.artCache.response(cacheKey):undefined
        if(ready)return ready
      } else {
        if (url.searchParams.get('format') === 'mp3') {
          params.format = 'mp3'
          params.maxBitRate = '320'
          const offset = number(url.searchParams.get('timeOffset'))
          if (offset) params.timeOffset = String(Math.floor(offset))
        }
        const range = req.headers.get('range')
        if (range) {
          if (!/^bytes=(?:\d+-\d*|-\d+)$/i.test(range)) return failed(416)
          extra.Range = range
        }
      }
      if (req.signal.aborted) return failed(499)
      const session = await this.session(serverId)
      // Only time out startup of an audio stream. Seeking or closing the player aborts the upstream fetch.
      const timeout = new AbortController()
      const timer = setTimeout(() => timeout.abort(), 30000)
      try {
        const signal = AbortSignal.any([req.signal, timeout.signal])
        const response = await request(session, cover ? 'getCoverArt' : 'stream', params, signal, extra)
        const headers = new Headers(cors)
        const type = response.headers.get('content-type')?.split(';')[0].toLowerCase().trim() ?? ''
        const valid = cover ? /^image\/(?:jpe?g|png|gif|webp|avif|bmp)$/.test(type)
          : /^(?:audio\/[\w.+-]+|application\/(?:ogg|octet-stream)|video\/(?:mp4|webm))$/.test(type)
        if (!valid || ![200, 206].includes(response.status)) {
          await response.body?.cancel()
          return failed(response.ok ? 502 : response.status)
        }
        headers.set('Content-Type', type)
        for (const field of ['content-length', 'content-range', 'accept-ranges', 'x-content-duration']) {
          const value = response.headers.get(field)
          if (value) headers.set(field, value)
        }
        const options = { status: response.status, headers }
        if (req.method === 'HEAD') {
          await response.body?.cancel()
          return new Response(null, options)
        }
        if (!cover) return new Response(response.body, options)
        const bytes = await readBounded(response, 24)
        headers.set('Content-Length', String(bytes.length))
        const policy=response.headers.get('Cache-Control')??''
        if(this.find(serverId)!==saved)return failed(499)
        if(response.status===200)this.artCache.store(cacheKey,bytes,headers,policy)
        return new Response(bytes, options)
      } finally { clearTimeout(timer) }
    } catch { return failed(req.signal.aborted ? 499 : 502) }
    finally {
      if (acquired) {
        const next = this.mainCovers.shift()??this.covers.shift()
        if (next) next()
        else this.activeCovers--
      }
    }
  }
}
