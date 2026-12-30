import type { LyricLine, Lyrics } from './types'

export const lyricBytes=512*1024
const maxLines=4000
const clean=(s:unknown)=>typeof s==='string'?s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').trim().slice(0,1500):''
const ms=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<86400000?n:undefined
const timeTag=/\[(\d{1,4}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g
function finish(lines:LyricLine[],lang:string,offset:number):Lyrics|undefined {
  if(!lines.some(l=>l.text))return
  const synced=lines.some(l=>l.start!=null&&l.text)
  if(!synced)return {lang,lines:lines.map(({text})=>({text})),synced:false}
  // A positive LRC / OpenSubsonic offset advances the displayed line.
  const sorted=lines.filter(l=>l.start!=null).sort((a,b)=>a.start!-b.start!)
  const result:LyricLine[]=[]
  for(const l of sorted){
    const start=l.start!-offset
    const end=l.end!=null&&l.end>l.start!?l.end-offset:undefined
    const last=result.at(-1)
    if(last&&last.start===start) {
      if(l.text&&last.text!==l.text)last.text=clean(last.text+'\n'+l.text)
    }else result.push({start,end,text:l.text})
  }
  return {lang,lines:result,synced:true}
}
export function parseText(input:string,lang='und',bias=0):Lyrics|undefined{
  const raw=input.slice(0,lyricBytes).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
  let offset=bias
  const plain:LyricLine[]=[],timed:LyricLine[]=[]
  for(const line of raw.split('\n',maxLines)){
    if(timed.length>=maxLines)break
    const shift=/^\s*\[offset:\s*([+-]?\d{1,7})\s*\]\s*$/i.exec(line)
    if(shift){offset=bias+Number(shift[1]);continue}
    if(/^\s*\[(?:ar|al|ti|au|by|length|re|ve|la|tool|id):.*?\]\s*$/i.test(line))continue
    const tokens=[...line.slice(0,4000).matchAll(timeTag)].slice(0,32)
    if(!tokens.length){
      const text=clean(line)
      if(text||plain.at(-1)?.text)plain.push({text})
      continue
    }
    const text=clean(line.replace(timeTag,'').replace(/<\d{1,4}:\d{1,2}(?:[.:]\d{1,3})?>/g,''))
    for(const [,m,s,f] of tokens){
      const start=(Number(m)*60+Number(s))*1000+Number((f||'').padEnd(3,'0'))
      if(ms(start)!=null&&timed.length<maxLines)timed.push({start,text})
    }
  }
  return finish(timed.length?timed:plain,lang,offset)
}
export function structuredLyrics(input:unknown):Lyrics[]{
  if(!Array.isArray(input))return []
  const results:Lyrics[]=[]
  for(const item of input.slice(0,16)){
    if(!item||!Array.isArray(item.line))continue
    const lang=clean(item.lang).slice(0,24)||'und',offset=ms(item.offset)??0
    const lines:LyricLine[]=item.line.slice(0,maxLines).map((l:any)=>({
      text:clean(l?.value),start:ms(l?.start),end:ms(l?.end)
    }))
    const out=lines.some(l=>l.start!=null)&&item.synced!==false ?
      finish(lines,lang,offset) : parseText(item.line.slice(0,maxLines).map((l:any)=>typeof l?.value==='string'?l.value:'').join('\n'),lang,offset)
    if(out)results.push(out)
  }
  return results.sort((a,b)=>Number(b.synced)-Number(a.synced))
}
export function activeLine(lines:LyricLine[],position:number){
  let low=0,high=lines.length
  while(low<high){
    const mid=(low+high)>>>1
    if((lines[mid].start??Infinity)<=position)low=mid+1
    else high=mid
  }
  return low-1
}
export function demoLyrics(id:string):Lyrics{
  const lines= id==='horizon'?
    ['Город гасит окна','И зажигает мосты','Солнце катится по рельсам','В переулки темноты','Я поймаю этот свет','На ладони до утра','Пока в стеклах небоскрёбов','Не растает позолота']:
    id==='tide'?['Медленно дышит залив','Горы стоят у воды','Мимо плывут огоньки','Им по течению с нами','Сворачивай к берегу','Там, где темнее нефрит','Слышишь, как тихо','Город в долине спит']:
    ['По краю эстакады','Под вывесками звёзд','Дорога красной нитью','Прошила старый мост','Уходим на второй виток','Срезаем поворот','И первый солнечный луч','Уже летит вперёд']
  return {lang:'rus',synced:true,lines:lines.map((text,i)=>({text,start:i*3000}))}
}
