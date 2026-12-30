// Reuse only artwork authorized for caching, inside this process. Never buffer
// a stream or persist these responses to a separate on-disk database.
type Entry={expires:number;data:Uint8Array<ArrayBuffer>;headers:Headers}
const budget=24*1024*1024
export class ArtCache {
  private entries=new Map<string,Entry>()
  private size=0
  clear(){
    this.entries.clear()
    this.size=0
  }
  private remove(key:string){
    const row=this.entries.get(key)
    if(!row)return
    this.size-=row.data.byteLength
    this.entries.delete(key)
  }
  response(key:string){
    const hit=this.entries.get(key)
    if(!hit)return
    if(hit.expires<=Date.now()){this.remove(key);return}
    this.entries.delete(key)
    this.entries.set(key,hit)
    return new Response(hit.data,{headers:hit.headers})
  }
  store(key:string,data:Uint8Array<ArrayBuffer>,headers:Headers,policy:string){
    if(!data.length||data.byteLength>4*1024*1024||/no-store|no-cache/i.test(policy))return
    const age=policy.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)/i)
    if(!age||!Number(age[1]))return
    this.remove(key)
    while(this.size+data.byteLength>budget||this.entries.size>=512)this.remove(this.entries.keys().next().value!)
    const expires=Date.now()+Math.min(600,Number(age[1]))*1000
    this.entries.set(key,{data,expires,headers:new Headers(headers)})
    this.size+=data.byteLength
  }
}
