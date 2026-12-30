import type { Picked, Taste, Track, WaveOptions, SoundProfile } from './types'
import { intensity, soundMatch, SoundTaste, tempoOf } from './soundTaste'
import { transitions,type Evidence } from './transitions'

const DAY = 86_400_000
const clamp = (x: number) => Math.max(-1, Math.min(1, x))
const norm = (value = '') => value.normalize('NFKC').toLowerCase().replace(/ё/g, 'е')
  .replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// Use human-readable tags across servers: artistId, albumId and track IDs are server-local.
function identity(track: Track) {
  const artist = norm(track.artist)
  const title = norm(track.title).replace(/ (?:\d{4} )?remaster(?:ed)?(?: \d{4})?$/, '')
  return artist && title ? artist + '\0' + title : '\0' + track.key
}

const families = [
  /synthwave|retrowave|electroni|electro|techno|trance|house|dubstep|edm|garage|drum and bass|dnb|breakbeat|dance|электрон|техно|хаус|транс/,
  /rock|grunge|punk|metal|alternative|hardcore|рок|метал|панк/,
  /hip hop|hiphop|rap|trap|phonk|рэп|хип хоп|фонк/,
  /jazz|blues|soul|funk|r b|джаз|блюз|соул/,
  /ambient|chill|downtempo|lo fi|lofi|lounge|relax|trip ?hop|эмбиент|эмбиэнт|чиллаут/,
  /folk|country|acoustic|фолк|акустик/,
  /classical|orchestral|piano|классик|фортепиано/,
  /pop|поп/,
]
const soft = /ambient|chill|downtempo|ballad|relax|sleep|meditat|acoustic|lo fi|lofi|piano|lounge|trip ?hop|эмбиент|эмбиэнт|чиллаут|акустик|баллад|фортепиано/
const fast = /dance|drum (?:and )?bass|dnb|hardstyle|hardcore|metal|punk|hard rock|techno|trance|edm|dubstep|workout|house|breakbeat|phonk|hyperpop|хард рок|метал|панк|техно|хаус|транс|танцевал|фонк/

function describe(track: Track) {
  const artist = track.artist === 'Неизвестный исполнитель' ? '' : norm(track.artist).replace(/ (?:feat|featuring|ft) .+$/, '')
  const collaborators = artist ? [...new Set(track.artist.split(/,\s+|;\s*|\s+(?:feat\.?|featuring|ft\.?|&|x)\s+/i)
    .map(norm).filter(s=>s && s!==artist))].slice(0,6) : []
  const album = artist && track.album && track.album!=='Без альбома' ? artist + '\0' + norm(track.album) : ''
  const genre = norm(track.genre)
  const tags = [...new Set((track.genres?.length?track.genres:[track.genre||'']).flatMap(g=>[g,...g.split(/[,;|/]/)]).map(norm).filter(Boolean))]
  const family = families.findIndex(pattern => pattern.test(genre))
  const hint = Number(fast.test(genre)) - Number(soft.test(genre))
  const bpm = track.bpm && track.bpm >= 35 && track.bpm <= 250 ? track.bpm : 0
  const tempo = bpm ? clamp((bpm - 112) / 32) : 0
  const energy = bpm && hint ? 0.6 * tempo + 0.4 * hint : tempo || hint
  return { artist, collaborators, album, genre, tags, family, bpm, energy }
}

type Metadata = ReturnType<typeof describe>
// Shelves and radio usually reuse the same Track objects. Cache only the
// expensive text and tempo analysis; feedback and scores are always current.
const metadata = new WeakMap<Track, Pick<Track, 'key' | 'artist' | 'album' | 'title' | 'genre' | 'genres' | 'bpm'>
  & { id: string; meta: Metadata }>()
function descriptor(track: Track) {
  const cached = metadata.get(track)
  const { key, artist, album, title, genre, bpm } = track
  if (cached && cached.key === key && cached.artist === artist && cached.album === album
    && cached.title === title && cached.genre === genre && cached.genres === track.genres && cached.bpm === bpm) return cached
  const value = { key, artist, album, title, genre, genres:track.genres, bpm, id: identity(track), meta: describe(track) }
  metadata.set(track, value)
  return value
}

type Song = {
  track: Track; meta: Metadata; copyRank: number; sound?:SoundProfile
  blocked: boolean; disliked: boolean; liked: boolean
  plays: number; rating: number; last: number; listens: number; skips: number; likedAt:number
}

// Merge feedback before filtering. A dislike, a queue exclusion or a radio seed
// must also block that song's other copies, even if they have better metadata.
function collect(tracks: Track[], taste: Taste, options: WaveOptions, now: number) {
  const excluded = new Set(options.exclude)
  const liked = new Set(taste.likes)
  const disliked = new Set(taste.dislikes)
  const songs = new Map<string, Song>()
  const history = new Map<string, Song | undefined>()
  for (const event of taste.history) history.set(event.key, undefined)
  const filter = norm(options.genre)
  const seedId = options.seed && identity(options.seed)
  for (const track of tracks) {
    const { id, meta } = descriptor(track)
    const match = !filter || meta.genre === filter || meta.tags.includes(filter)
    const favorite = liked.has(track.key) || !!track.starred
    const copyRank = match ? Number(favorite) * 4 + Number(!!meta.genre) * 2 + Number(!!meta.bpm) : -1
    let song = songs.get(id)
    if (!song) {
      song = {
        track, meta, copyRank, blocked: id === seedId, disliked: false, liked: false,
        plays: 0, rating: 0, last: 0, listens: 0, skips: 0, likedAt:0,
      }
      songs.set(id, song)
    } else if (copyRank > song.copyRank) {
      Object.assign(song, { track, meta, copyRank })
    }
    const analysis=taste.sound?.[track.key]
    if(analysis&&(!song.sound||song.sound.seconds<analysis.seconds))song.sound=analysis
    song.blocked ||= excluded.has(track.key) || track.key === options.seed?.key
    song.disliked ||= disliked.has(track.key)
    song.liked ||= favorite
    if(favorite) song.likedAt=Math.max(song.likedAt,track.starredAt||taste.likedAt?.[track.key]||0)
    song.plays = Math.max(song.plays, track.playCount || 0, track.played ? 1 : 0)
    song.rating = Math.max(song.rating, track.rating || 0)
    song.last = Math.max(song.last, track.played || 0)
    if (history.has(track.key)) history.set(track.key, song)
  }
  for (const event of taste.history) {
    const song = history.get(event.key)
    if (!song) continue
    const age = Math.max(0, now - event.at) / DAY
    song.last = Math.max(song.last, event.at)
    if (event.skipped && event.progress < 0.65) {
      song.skips += (1 - event.progress) * 2 ** (-age / 4)
    } else if (event.progress > 0.3) {
      song.listens += Math.min(1, (event.progress - 0.3) / 0.6) * 2 ** (-age / 45)
    }
  }
  return { songs, history }
}

// Learn artist pairs even when genre tags are missing. Count a pair at most
// once per listening session so one shuffled playlist isn't lasting evidence.
function listeningPairs(taste: Taste, history: Map<string, Song | undefined>, seed: Metadata | undefined, now: number) {
  const links = new Map<string, number>()
  const hour = DAY / 24
  const recent = taste.history.find(e => now - e.at < hour && !e.skipped && e.progress >= 0.5)
  const anchor = seed?.artist || (recent && history.get(recent.key)?.meta.artist)
  if (!anchor) return links
  const seen = new Set<string>()
  for (let i = 1; i < taste.history.length; i++) {
    const a = taste.history[i - 1], b = taste.history[i]
    const gap = a.at - b.at
    if (gap > 2 * hour) seen.clear()
    if (gap > hour / 2 || a.skipped || b.skipped || a.progress < 0.5 || b.progress < 0.5) continue
    const first = history.get(a.key), second = history.get(b.key)
    if (!first || !second || first.disliked || second.disliked) continue
    const other: string = first.meta.artist === anchor ? second.meta.artist : second.meta.artist === anchor ? first.meta.artist : ''
    if (!other || other === anchor || seen.has(other)) continue
    seen.add(other)
    const age = Math.max(0, now - a.at) / DAY
    links.set(other, (links.get(other) || 0) + 2 ** (-age / 90))
  }
  return links
}

// Use different timescales for long-term affinity, recent stars, and the current
// listening session. Positive and negative evidence saturate independently of library size.
function affinity(score=0,scale=1){return score/(Math.abs(score)+scale)}
class Preferences {
  artists=new Map<string,number>()
  albums=new Map<string,number>()
  genres=new Map<string,number>()
  styles=new Map<number,number>()
  private add<K>(m:Map<K,number>,k:K,w:number){m.set(k,(m.get(k)??0)+w)}
  record(meta:Metadata,w:number){
    if(!w)return
    if(meta.artist)this.add(this.artists,meta.artist,w)
    for(const a of meta.collaborators)this.add(this.artists,a,w*.6)
    if(meta.album)this.add(this.albums,meta.album,w)
    for(const g of meta.tags)this.add(this.genres,g,w/meta.tags.length)
    if(meta.family>=0)this.add(this.styles,meta.family,w)
  }
  artist(meta:Metadata){
    const direct=this.artists.get(meta.artist)??0
    if(!meta.collaborators.length)return direct
    let best=0
    for(const name of meta.collaborators){
      const strength=this.artists.get(name)??0
      if(Math.abs(strength)>Math.abs(best))best=strength
    }
    return direct+.65*best
  }
  genre(meta:Metadata){
    if(meta.tags.length<2)return this.genres.get(meta.tags[0])??0
    return meta.tags.reduce((sum,g)=>sum+(this.genres.get(g)??0),0)/meta.tags.length
  }
  current(meta:Metadata){
    return 2.45*affinity(this.artist(meta),.65)+.63*affinity(this.albums.get(meta.album),.6)
      +2.6*affinity(this.genre(meta),1.25)+.6*affinity(this.styles.get(meta.family),1.6)
  }
}

function profile(songs:Map<string,Song>,history:Map<string,Song|undefined>,taste:Taste,now:number) {
  const long=new Preferences(), recent=new Preferences(), session=new Preferences(), timeOfDay=new Preferences()
  const liked:Song[]=[]
  const evidence:Evidence[]=[]
  const soundTaste=new SoundTaste()
  const serverSession:Song[]=[]
  const available=new Map<string,number>()
  let allWeight=0, newest=0
  for(const song of songs.values()){
    const {meta,rating,plays,listens,skips}=song
    const local=1.8*Math.log1p(listens)
    const server=Math.min(2.5,.8*Math.log1p(plays))
    // The local listen may have been scrobbled to Navidrome. Count it once.
    const weight=song.disliked?-3:Number(song.liked)*2.35+(rating?rating-3:0)
      +Math.max(local,server)-Math.min(3,1.8*skips)
    for(const g of meta.tags)available.set(g,(available.get(g)??0)+1/meta.tags.length)
    long.record(meta,weight)
    allWeight+=Math.max(0,weight)
    if(song.liked&&song.likedAt&&!song.disliked){
      liked.push(song)
      evidence.push({key:song.track.key,at:song.likedAt,genre:meta.genre,weight:1})
    }
    if(song.track.played&&song.skips<.2&&!song.disliked)
      evidence.push({key:song.track.key,at:song.track.played,genre:meta.genre,weight:.36})
    if(song.track.played&&now-song.track.played<6*3_600_000&&!song.disliked)serverSession.push(song)
    soundTaste.add(song.track.key,song.sound,clamp(weight*.75),Math.max(song.likedAt,song.last))
  }
  liked.sort((a,b)=>b.likedAt-a.likedAt)
  // Rank matters even when several tracks were starred on the same day. Equal
  // timestamps share one rank (a batch import gives no reliable ordering).
  let rank=0
  for(let i=0;i<liked.length&&i<64;i++){
    const song=liked[i]
    if(i>0&&song.likedAt!==liked[i-1].likedAt)rank=i
    const age=Math.max(0,now-song.likedAt)/DAY
    const weight=2**(-age/14-rank/6)
    recent.record(song.meta,weight)
    if(rank===0)newest=song.likedAt
  }
  const clock=new Date(now).getHours(), days=new Set<number>()
  let signals=0
  const seen=new Set<Song>()
  for(const event of taste.history){
    const song=history.get(event.key)
    if(!song||song.disliked)continue
    const hours=Math.max(0,now-event.at)*24/DAY
    const value=event.skipped?-1.35*(1-event.progress):Math.max(0,(event.progress-.35)/.65)
    if(!value)continue
    if(value>0&&event.progress>=.55)
      evidence.push({key:song.track.key,at:event.at,genre:song.meta.genre,weight:value})
    if(hours<=48&&signals<16&&!seen.has(song)){
      session.record(song.meta,value*2**(-signals/4)*(.8*2**(-hours/1.5)+.2*2**(-hours/24)))
      seen.add(song);signals++
    }
    if(hours>6&&hours<24*90){
      const delta=Math.abs(new Date(event.at).getHours()-clock)
      if(Math.min(delta,24-delta)<3){
        days.add(Math.floor(event.at/DAY))
        timeOfDay.record(song.meta,value*2**(-hours/(24*30)))
      }
    }
  }
  // Navidrome's last scrobbles can supply weak evidence from other clients.
  // Never count a listen twice or infer a completed play from an in-progress request.
  for(const song of serverSession.sort((a,b)=>b.track.played!-a.track.played!).slice(0,8)){
    if(seen.has(song)||song.skips>.2||song.listens>0)continue
    const age=Math.max(0,now-song.track.played!)/3_600_000
    session.record(song.meta,.36*2**(-age/2-signals/4))
    signals++
  }
  soundTaste.prepare()
  const follow=transitions(evidence,now)
  const clockEnabled=days.size>=3
  const catalogBias=new Map<string,number>()
  // A large genre naturally collects more plays. Shrink the preference towards
  // its catalog share so a small, well-loved genre can compete.
  for(const [tag,n] of available){
    const score=long.genres.get(tag)??0
    const expected=allWeight*n/songs.size
    const lift=allWeight>=16?clamp(Math.log2((Math.max(0,score)+6)/(expected+6))):0
    catalogBias.set(tag,lift*.75)
  }
  return (song:Song,focus:WaveOptions['focus'])=>{
    const {meta}=song
    const audio=soundTaste.score(song.track.key,song.sound)
    const artist=affinity(long.artist(meta),2)
    const album=affinity(long.albums.get(meta.album),3)
    const genre=affinity(long.genre(meta),4)
    const family=affinity(long.styles.get(meta.family),6)
    const regular=2.3*artist+album+1.35*genre+.46*family+(catalogBias.get(meta.tags[0])??0)
    const like=newest?recent.current(meta):0
    const listening=signals?session.current(meta):0
    const clockWeight=clockEnabled?affinity(timeOfDay.genre(meta),5):0
    const strength=focus==='long'?0:focus==='recent'?1.5:1
    const following=follow.get(meta.genre)??0
    const weight=regular*(focus==='recent'?.64:1)+strength*(like+listening*1.14+clockWeight*.7+following*1.65)+audio*1.6
    const reason=strength&&following>.32?'Часто слушаете следом':strength&&listening>.72?'По недавним прослушиваниям'
      :strength&&like>.8?'По свежим лайкам'
      :strength&&clockWeight>.5?'В это время дня'
      :audio>.39?'Похожее звучание':album>.1?'Со знакомого альбома':artist>.1?'Знакомый исполнитель':genre>.1?'Любимый жанр':''
    return {weight,reason}
  }
}
function similar(meta: Metadata, seed: Metadata, sound?:SoundProfile, source?:SoundProfile) {
  const artist = meta.artist && meta.artist === seed.artist
  const album = meta.album && meta.album === seed.album
  const genre = meta.tags.some(tag => seed.tags.includes(tag))
  const style = meta.family >= 0 && meta.family === seed.family
  const bpm=meta.bpm||tempoOf(sound),start=seed.bpm||tempoOf(source)
  const tempo = bpm && start ? Math.max(0, 1 - Math.abs(bpm - start) / 25) : 0
  const similarity=sound&&source?soundMatch(sound,source):0
  const weight = (artist ? 5 : 0) + (album ? 1 : 0) + (genre ? 4 : style ? 2 : 0) + tempo+similarity*2.9
  const reason = album ? 'С того же альбома' : artist ? 'Тот же исполнитель'
    : similarity>.57?'Похожее звучание': genre ? 'Тот же жанр' : style ? 'Близкий жанр' : tempo > 0.6 ? 'Близкий темп' : ''
  return { weight, reason }
}

type Ranked = { song: Song; score: number; fresh: boolean; reason: string }

// Re-rank just the promising prefix. All penalties are non-negative, so after
// falling below the current best score no later candidate can improve on it.
function sequence(ranked: Ranked[], limit: number, explore: boolean, previous:Track[]=[],focus:WaveOptions['focus']='balanced'): Picked[] {
  ranked.sort((a, b) => b.score - a.score)
  const discovery = explore ? ranked.filter(item => item.fresh) : []
  const nonStars = explore ? ranked.filter(item => !item.song.liked) : []
  const lastArtist = new Map<string, number>(), lastAlbum = new Map<string, number>()
  const lastGenre:string[]=[]
  const variety=explore&&ranked.length>=30&&new Set(ranked.map(r=>r.song.meta.genre).filter(Boolean)).size>=4
    ?(focus==='recent'?.55:1):0
  const trail=previous.slice(-6)
  const recentStars:boolean[]=[]
  function remember(meta:Metadata,i:number){
    if(meta.artist)lastArtist.set(meta.artist,i)
    if(meta.album)lastAlbum.set(meta.album,i)
    lastGenre.push(meta.genre)
    if(lastGenre.length>3)lastGenre.shift()
  }
  trail.forEach((t,i)=>{
    remember(descriptor(t).meta,i-trail.length)
    recentStars.push(!!t.starred)
  })
  const taken = new Set<Ranked>()
  const picks: Picked[] = []
  function choose(pool: Ranked[], i: number) {
    let best = -Infinity, choice: Ranked | undefined
    for (const item of pool) {
      if (item.score <= best) break
      if (taken.has(item)) continue
      const { artist, album, genre } = item.song.meta
      const artistGap = i - (lastArtist.get(artist) ?? -100)
      const albumGap = i - (lastAlbum.get(album) ?? -100)
      const genreRun = genre && genre===lastGenre.at(-1) ? (genre===lastGenre.at(-2)?(genre===lastGenre.at(-3)?5:2):.5) : 0
      // Avoid packing a five-track preview with one genre after a burst of
      // similar likes. This is a soft cost, so scarce catalogs keep playing.
      const streak=genre&&variety?Number(genre===lastGenre[0])+Number(genre===lastGenre[1])+Number(genre===lastGenre[2]):0
      const spread=variety*(streak===3?4:streak===2?2.45:streak===1?1.26:0)
      const score = item.score - spread - (artistGap === 1 ? 8 : artistGap === 2 ? 3 : artistGap === 3 ? 1.3 : 0)
        - (albumGap < 5 ? 1.2 : 0) - genreRun
      if (score > best) {
        best = score
        choice = item
      }
    }
    return choice
  }
  for (let i = 0; i < Math.min(ranked.length, limit); i++) {
    const position=i+previous.length
    const recent=recentStars.slice(-4)
    // Keep room for discoveries even when the strongest scores are all favorites.
    const item = (explore && (position%4===2||(position%4===1&&discovery.length>=4)) && choose(discovery,i))
      || (explore && ranked.length>=12 && recent.filter(Boolean).length>=Math.ceil((recent.length+1)*.4) && choose(nonStars,i))
      || choose(ranked, i)
    if (!item) break
    taken.add(item)
    remember(item.song.meta,i)
    recentStars.push(item.song.liked)
    picks.push({ track: item.song.track, reason: item.reason })
  }
  return picks
}

/** Pure batch recommendation for fixed now/randomSeed. All timestamps are epoch milliseconds. */
export function recommend(tracks: Track[], taste: Taste, options: WaveOptions = {}): Picked[] {
  const { mode = 'balanced', now = Date.now(), limit = 30 } = options
  if (!tracks.length || !(limit >= 1)) return []
  const seed = options.seed && describe(options.seed)
  const { songs, history } = collect(tracks, taste, options, now)
  const seedSound=options.seed?songs.get(identity(options.seed))?.sound??taste.sound?.[options.seed.key]:undefined
  const pairs = listeningPairs(taste, history, seed, now)
  const preferences = profile(songs,history,taste,now)
  const ranked: Ranked[] = []
  let state = options.randomSeed ?? Math.floor(Math.random() * 2 ** 32)
  for (const song of songs.values()) {
    // Each song keeps its own draw during re-ranking, even as the previous
    // tracks and any user additions leave the candidate pool.
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    if (song.disliked || song.blocked || song.copyRank < 0) continue
    const { track, meta, liked, listens, plays, rating, last, skips } = song
    const affinity = preferences(song,options.focus)
    const match = seed && similar(meta,seed,song.sound,seedSound)
    const known = liked || rating >= 4 || listens > 0 || plays > 0
    const fresh = !known && !last && rating !== 1 && rating !== 2
    const together = pairs.get(meta.artist) || 0
    const context = together > 1 ? Math.min(2.2, together * 0.9) : 0
    const newArrival = !!track.created && now - track.created < 30 * DAY
    const energy=intensity(meta.energy,meta.bpm,song.sound)
    const mood = mode === 'calm' ? -energy : mode === 'energy' ? energy : 0
    const preference = affinity.weight + Number(liked) * .54 + (rating ? (rating - 3) * 0.7 : 0)
      + Math.min(.95, 0.38 * Math.log1p(Math.max(plays, listens)))
    const focus = mode === 'discovery' ? Number(fresh) * 22 + Number(newArrival) * 0.8
      : mode === 'familiar' ? Number(known) * 22 : mood * 7
    const recent = last ? Math.max(0, now - last) / DAY : Infinity
    const fatigue = 8 * Math.min(1.5, skips) + 7 * 2 ** (-recent * 10) + 1.5 * 2 ** (-recent)
    // A tempered random draw widens the pool without letting arbitrary noise
    // replace strong direct matches. A fixed seed is reproducible for daily mixes.
    const u=(state+.5)/2**32
    const jitter=songs.size>=40?Math.min(5,-Math.log(-Math.log(u))*.79):.72*u
    const score = (seed ? 0.38 : 1) * preference + (match?.weight || 0) + context + focus + jitter - fatigue
    const reason = match?.reason || (context ? 'Часто слушаете вместе'
      : mood > 0.3 ? mode === 'calm' ? 'Спокойное звучание' : 'Энергичный ритм'
      : liked ? 'В избранном' : rating >= 4 ? 'Ваша высокая оценка'
      : affinity.reason || (known ? 'Из прослушанного'
      : newArrival ? 'Недавно добавлено' : fresh ? 'Новое для вас' : 'Из медиатеки'))
    ranked.push({ song, score, fresh, reason })
  }
  return sequence(ranked, Math.floor(limit), mode === 'balanced' && !seed,options.previous,options.focus)
}
