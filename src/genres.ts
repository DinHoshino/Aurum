import type { Track } from './types'

export type GenreGroup={name:string;tracks:Track[];unmarked?:boolean}
export function genreTags(genre?:string,more?:string[]):string[]{
  const unique=new Map<string,string>()
  // A structured multi-value field takes precedence over a flattened tag.
  const values=more?.length?[...more,...(genre&&!/[,;|]/.test(genre)?[genre]:[])]:[genre||'']
  for(const value of values){
    for(const raw of value.split(/[,;|]|\s+\/\s+/)){
      const name=raw.trim().replace(/\s+/g,' ')
      const key=name.toLowerCase().normalize('NFC')
      if(key&&!unique.has(key))unique.set(key,name)
    }
  }
  return [...unique.values()]
}
export function byGenre(tracks:Track[]):GenreGroup[]{
  const groups=new Map<string,GenreGroup>()
  for(const t of tracks){
    const tags=genreTags(t.genre,t.genres)
    for(const name of tags.length?tags:['']){
      const key=name.toLowerCase().normalize('NFC')
      const g=groups.get(key)??{name:name||'Без жанра',tracks:[],unmarked:!name}
      g.tracks.push(t)
      groups.set(key,g)
    }
  }
  return [...groups.values()].sort((a,b)=>Number(!!a.unmarked)-Number(!!b.unmarked)
    ||b.tracks.length-a.tracks.length||a.name.localeCompare(b.name,'ru'))
}
