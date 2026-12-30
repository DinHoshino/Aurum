export type Server = { id: string; name: string; url: string; username: string; enabled: boolean; temporary?: boolean }
export type Credentials = { id?: string; name: string; url: string; username: string; password: string; temporary?: boolean }
export type Track = {
  key: string; serverId: string; id: string; title: string; artist: string; album: string;
  duration: number; coverArt?: string; genre?: string; genres?: string[]; year?: number; starred?: boolean; starredAt?: number;
  playCount?: number; played?: number; created?: number; rating?: number;
  artistId?: string; albumId?: string; track?: number; discNumber?: number; bpm?: number;
  suffix?: string; bitRate?: number;
}
export type LyricLine = { start?: number; end?: number; text: string }
export type Lyrics = { lang: string; synced: boolean; lines: LyricLine[] }
export type Playlist = { id: string; serverId: string; name: string; songCount: number; coverArt?: string }
export type CatalogProgress = { id: string; count: number }
export type CatalogResult = { ok: true; tracks: Track[] } | { ok: false; error: string; retryAfterMs?: number }
export type HistoryEntry = { key: string; at: number; progress: number; skipped: boolean }
export type Star = { key: string; at?: number }
export type SoundProfile = { seconds:number; bass:number; treble:number; activity:number; bpm?:number; confidence?:number }
export type Taste = {
  history: HistoryEntry[]; likes: string[]; dislikes: string[]; likedAt?: Record<string,number>
  sound?:Record<string,SoundProfile>
}
export type WaveOptions = {
  mode?: 'balanced' | 'discovery' | 'familiar' | 'calm' | 'energy'; genre?: string; seed?: Track;
  exclude?: string[]; limit?: number; randomSeed?: number; now?: number;
  previous?: Track[]; focus?: 'balanced' | 'recent' | 'long'
}
export type Picked = { track: Track; reason: string }
export type RemoteState = {
  title: string; artist: string; playing: boolean; position: number; duration: number;
  volume: number; volumeLocked?:boolean; liked: boolean
  revision?: number; upcoming?: {title:string;artist:string}[]
  song?: SongRef
}
export type Command = { type: 'toggle' | 'next' | 'previous' | 'like' | 'wave' } | { type: 'seek' | 'volume'; value: number }
  | { type:'mute'; value:boolean }
  | { type: 'choose'; offset:number; revision:number }
export type LanStatus = { mode: 'off' | 'hosting' | 'connected'; addresses?: string[]; code?: string;
  peer?: string; error?: string; remote?: RemoteState; automatic?: string; shared?: string[]; moving?: boolean }
export type SongRef={serverId:string;id:string}
export type TransferData={
  song:SongRef; queue:SongRef[]; index:number; position:number; heard:number; submitted:boolean;
  wave?:{mode?:WaveOptions['mode'];genre?:string;focus?:WaveOptions['focus'];seed?:SongRef}
}
export type TransferEvent=
  | {kind:'capture'}
  | {kind:'check'|'arrive';data:TransferData}
  | {kind:'pause';expected?:SongRef}
  | {kind:'park'}
  | {kind:'restore';song:SongRef}
export type MoveRequest={kind:'take'|'give'}|{kind:'play';selected?:SongRef}
export type MoveResult='started'|'local'
export type NearbyDevice={id:string;name:string;known:boolean;online:boolean;favorite:boolean;last?:number}
export type NearbyStatus={
  enabled:boolean;ready:boolean;name:string;devices:NearbyDevice[];temporary?:boolean
  pending?:{id:string;request:string;name:string;until:number};waiting?:string;error?:string
}
export type NearAction=
  | {kind:'invite'|'forget';id:string}
  | {kind:'answer';request:string;allow:boolean;favorite?:boolean}
  | {kind:'favorite';id:string;value:boolean}
  | {kind:'cancel'|'scan'}
  | {kind:'enabled';value:boolean}
  | {kind:'rename';name:string}
