import type { Bridge } from './api'
import type { Playlist, Server, Track } from './types'
import { message } from './helpers'

export type Catalog = {
  server: Server
  tracks?: Track[]
  lists?: Playlist[]
  loading?: boolean
  error?: string
  retryAt?: number
  retryAllowedAt?: number
}
type Update = (patch: Partial<Omit<Catalog,'server'>>) => void
const backoff = [3000, 8000, 15000, 30000, 60000]
export function retryIn(attempt: number, minimum: number) {
  return Math.max(minimum, backoff[Math.min(attempt,backoff.length-1)])
}

// One lifecycle per enabled server. A new profile or manual full refresh
// retires the old loaders, including late replies from in-flight requests.
export class CatalogLoader {
  private timer?: ReturnType<typeof setTimeout>
  private stopped = false
  private loading = false
  private attempt = 0
  private allowed = 0
  constructor(
    private readonly api: Pick<Bridge,'library'|'playlists'>,
    private readonly id: string,
    private readonly update: Update,
    private readonly notify: (detail:string)=>void,
  ) {}
  cancel() {
    this.stopped = true
    clearTimeout(this.timer)
    this.timer = undefined
  }
  retry() {
    if (this.timer !== undefined && Date.now() >= this.allowed) void this.load()
  }
  async load() {
    if (this.stopped || this.loading) return
    clearTimeout(this.timer)
    const remaining = this.allowed - Date.now()
    if (remaining > 0) {
      this.timer = setTimeout(()=>void this.load(), remaining)
      return
    }
    this.loading = true
    this.timer = undefined
    this.update({ loading:true, error:undefined, retryAt:undefined, retryAllowedAt:undefined })
    try {
      const result = await this.api.library(this.id)
      if (this.stopped) return
      if (!result.ok) {
        if (result.retryAfterMs === undefined) {
          this.update({ loading:false, error:result.error, tracks:undefined, lists:undefined })
          return
        }
        const now = Date.now()
        const delay = retryIn(this.attempt++, result.retryAfterMs)
        this.allowed = now + result.retryAfterMs
        this.timer = setTimeout(()=>void this.load(),delay)
        this.update({ loading:false, error:result.error, retryAt:now+delay, retryAllowedAt:this.allowed })
        return
      }
      this.update({ loading:false, error:undefined, tracks:result.tracks })
      // Don't open a second connection or spam playlist errors while down.
      try {
        const lists = await this.api.playlists(this.id)
        if (!this.stopped) this.update({ lists })
      } catch (e) {
        if (!this.stopped) this.notify(message(e))
      }
    } catch (e) {
      if (!this.stopped) this.update({ loading:false, error:message(e) })
    } finally { this.loading = false }
  }
}
