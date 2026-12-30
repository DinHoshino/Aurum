import type { CatalogProgress, CatalogResult, Command, Lyrics, Credentials, NearAction, NearbyStatus, MoveRequest, MoveResult, TransferEvent, TransferData, LanStatus, Playlist, RemoteState, Server, Star, Track } from './types'

import type { GameApps,GameLevel } from './gameBalance'
import type { DriveFrame } from './drive'
import type { SpeedSummary } from './speedLog'
export interface Bridge {
  watchDrive(port:number|null):Promise<void>
  speedSummary(clear?:boolean):Promise<SpeedSummary[]>
  saveSpeedSummary():Promise<'saved'|'cancel'|'empty'>
  onDrive(fn:(frame:DriveFrame)=>void):()=>void
  gameApps():Promise<GameApps>
  watchGame(app:string|null):Promise<void>
  onGameLevel(fn:(reading:GameLevel)=>void):()=>void
  servers(): Promise<Server[]>
  save(c: Credentials): Promise<Server>
  enable(id: string, value: boolean): Promise<void>
  remove(id: string): Promise<void>
  library(id: string): Promise<CatalogResult>
  onCatalogProgress(fn: (progress: CatalogProgress) => void): () => void
  lyrics(id: string, song: string, artist: string, title: string): Promise<Lyrics[]>
  playlists(id: string): Promise<Playlist[]>
  playlist(id: string, playlistId: string): Promise<Track[]>
  star(id: string, trackId: string, value: boolean): Promise<void>
  stars(id: string): Promise<Star[]>
  scrobble(id: string, trackId: string, submission: boolean): Promise<void>
  nearby():Promise<NearbyStatus>
  device(action:NearAction):Promise<void>
  transfer(request:MoveRequest):Promise<MoveResult>
  transferred(id:string,result:TransferData|boolean):Promise<void>
  onTransfer(fn:(value:{id:string;event:TransferEvent})=>void):()=>void
  onNearby(fn:(s:NearbyStatus)=>void):()=>void
  host(): Promise<LanStatus>
  connect(address: string, code: string): Promise<LanStatus>
  stop(): Promise<void>
  status(): Promise<LanStatus>
  publish(state: RemoteState): Promise<void>
  send(c: Command): Promise<void>
  onStatus(fn: (s: LanStatus) => void): () => void
  onCommand(fn: (c: Command) => void): () => void
  window(action: 'close' | 'minimize' | 'maximize' | 'fullscreen' | 'windowed'): Promise<void>
}
declare global { interface Window { aurum: Bridge } }
