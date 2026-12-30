import { useState } from 'react'
import { Search, Shuffle, X } from 'lucide-react'
import { player } from './player'
import { Art } from './Controls'
import type { GenreGroup } from './genres'
import type { Track } from './types'

function covers(tracks:Track[]){
  const seen=new Set<string>(),samples:Track[]=[]
  for(const t of tracks){
    const pic=t.serverId+':'+(t.coverArt||t.album)
    if(seen.has(pic))continue
    seen.add(pic);samples.push(t)
    if(samples.length===3)break
  }
  return samples
}
export function Genres({groups,open}:{groups:GenreGroup[];open:(x:GenreGroup)=>void}){
  const [find,search]=useState(''),[alphabetical,sort]=useState(false)
  const selected=groups.filter(g=>g.name.toLowerCase().includes(find.trim().toLowerCase()))
  if(alphabetical)selected.sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true}))
  return <>
    <div className="row genreTools">
      <div className="search"><Search size={16}/><input aria-label="Найти жанр" placeholder="Найти жанр" value={find} onChange={e=>search(e.target.value)}/>
        {find&&<button title="Сбросить поиск жанров" onClick={()=>search('')}><X size={15}/></button>}</div>
      <div className="spacer"/>
      <div className="chips"><button className={!alphabetical?'selected':''} onClick={()=>sort(false)}>По числу треков</button>
        <button className={alphabetical?'selected':''} onClick={()=>sort(true)}>По алфавиту</button></div>
    </div>
    {!selected.length?<div className="empty">Такого жанра нет в медиатеке</div>:<div className="genreTiles">{selected.map(g=>{
      const pictures=covers(g.tracks)
      const title='Слушать вперемешку • '+g.name
      return <div key={g.name+Number(!!g.unmarked)} className="genreTile">
        <button className="genreOpen" onClick={()=>open(g)} title={g.name}>
          <div className="recordStack">
            <i/>{pictures.reverse().map(t=><Art key={t.key} track={t} size={240}/>)}
          </div>
          <div className="genreCardName"><b>{g.name}</b><small>Треков • {g.tracks.length.toLocaleString('ru')}</small></div>
        </button>
        <button className="playCategory" title={title} aria-label={title} onClick={()=>player.genre(g.tracks)}><Shuffle size={17}/></button>
      </div>
    })}</div>}
  </>
}
