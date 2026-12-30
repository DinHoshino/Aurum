import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Electron's file: fetch may ignore byte ranges inside an asar. The bundled
// samples are tiny and fixed. Give Chromium explicit ranges for reliable seeking.
export async function demoResponse(file:string,req:Request){
  if(!/^(horizon|tide|rush)\.mp3$/.test(file))return new Response(null,{status:404})
  const bytes=await readFile(join(__dirname,'../dist',file))
  const total=bytes.byteLength
  const headers=new Headers({'Content-Type':'audio/mpeg','Accept-Ranges':'bytes'})
  const range=req.headers.get('range')
  let start=0,end=total-1
  if(range){
    const part=/^bytes=(\d*)-(\d*)$/i.exec(range)
    if(part){
      start=part[1]?Number(part[1]):Math.max(0,total-Number(part[2]))
      if(part[1]&&part[2])end=Math.min(end,Number(part[2]))
    }
    if(!part||!part[1]&&!part[2]||start>end)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+total}})
    headers.set('Content-Range','bytes '+start+'-'+end+'/'+total)
  }
  headers.set('Content-Length',String(end-start+1))
  return new Response(req.method==='HEAD'?null:new Uint8Array(bytes.buffer,bytes.byteOffset+start,end-start+1),
    {status:range?206:200,headers})
}
