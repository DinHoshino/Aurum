import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { Handoff,translateQueue } from '../electron/handoff'
import type { Channel } from '../electron/discovery'
import type { TransferData,TransferEvent } from '../src/types'
const mapKey=randomBytes(32).toString('hex')
const peer=(id:string):Channel=>({
  id:'test-device',name:'Test',
  scopes:new Map([[mapKey,{id,scope:'public-library',key:randomBytes(32),temporary:true}]]),
  close:()=>{},send:()=>{}
})
const song={serverId:'home',id:'song-id'}
const sample:TransferData={song,index:1,queue:[{serverId:'work',id:'hidden-song'},song,{...song,id:'next'}],
  heard:27,submitted:true,position:72.4,wave:{mode:'energy',seed:{serverId:'work',id:'hidden-seed'}}}

test('queue transfer remaps server UUIDs, drops unmatched tracks and seeds and rejects unknown references',()=>{
  const wire=translateQueue(peer('home'),sample,'send')!
  assert.ok(wire)
  assert.ok(!JSON.stringify(wire).match(/hidden|home|work/))
  const other=translateQueue(peer('laptop'),wire,'receive')!
  assert.equal(other.queue.length,2)
  assert.equal(other.index,0)
  assert.equal(other.song.serverId,'laptop')
  assert.equal(other.heard,sample.heard)
  assert.ok(other.submitted)
  assert.equal(other.wave?.mode,'energy')
  assert.equal(other.wave?.seed,undefined)
  assert.equal(translateQueue(peer('unrelated'),sample,'send'),undefined)
  for(const patch of [{index:999},{index:1},{heard:-1},{queue:[]},{queue:Array(300).fill(wire.song)},
    {position:Infinity},{song},{song:{serverId:mapKey,id:'x'.repeat(1000)}}]){
    assert.equal(translateQueue(peer('home'),{...wire,...patch},'receive'),undefined)
  }
})
function link(block?:'check'|'arrive'|'pause'){
  const source=peer('home'),dest=peer('other')
  const history:string[]=[]
  let owns=true,received=false
  const render=async(event:TransferEvent)=>{
    history.push(event.kind)
    if(event.kind===block)return false
    if(event.kind==='capture')return sample
    if(event.kind==='pause')return {...sample,position:78.5}
    if(event.kind==='arrive'){
      assert.equal(event.data.position,78.5)
      assert.equal(event.data.song.serverId,'other')
      assert.equal(event.data.queue.length,2)
    }
    return true
  }
  const a=new Handoff(source,render,()=>owns,flip=>{if(flip)owns=!owns})
  const b=new Handoff(dest,render,()=>received,flip=>{if(flip)received=!received})
  source.send=m=>queueMicrotask(()=>b.packet(m as Record<string,unknown>))
  dest.send=m=>queueMicrotask(()=>a.packet(m as Record<string,unknown>))
  return {a,b,history,role:()=>[owns,received]}
}
test('handoff freezes only after preparation, transfers the final position and flips playback ownership',async()=>{
  const {a,history,role}=link()
  assert.equal(await a.move({kind:'give'}),'started')
  assert.deepEqual(history,['capture','check','pause','arrive'])
  assert.deepEqual(role(),[false,true])
})
test('unavailable song never interrupts playback, failed loading restarts the previous owner',async()=>{
  for(const stage of ['check','arrive','pause'] as const){
    const {b,history,role}=link(stage)
    await assert.rejects(b.move({kind:'take'}))
    assert.deepEqual(role(),[true,false])
    assert.equal(history.includes('pause'),stage!=='check')
    assert.equal(history.includes('restore'),stage==='arrive')
  }
})
test('picking a different track moves control without substituting the old song',async()=>{
  const {b,history,role}=link()
  assert.equal(await b.move({kind:'play',selected:{serverId:'other',id:'new'}}),'local')
  assert.deepEqual(role(),[false,true])
  assert.deepEqual(history,['pause'])
})
