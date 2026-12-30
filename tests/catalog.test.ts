import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CatalogLoader, retryIn, type Catalog } from '../src/catalog'
import type { CatalogResult } from '../src/types'

const flush=()=>new Promise<void>(resolve=>setImmediate(resolve))
const unavailable:CatalogResult={ok:false,error:'offline',retryAfterMs:0}
const up:CatalogResult={ok:true,tracks:[]}

test('A disconnected server retries independently with a bound on frequency, then fetches playlists once',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000})
  assert.deepEqual([0,1,2,3,4,50].map(n=>retryIn(n,0)),[3000,8000,15000,30000,60000,60000])
  const calls:string[]=[]
  let failures=2
  const api={
    library:async(id:string)=>{calls.push('library-'+id);return id==='a'&&failures-->0?unavailable:up},
    playlists:async(id:string)=>{calls.push('lists-'+id);return []}
  }
  const state:Partial<Catalog>={}
  const a=new CatalogLoader(api,'a',patch=>Object.assign(state,patch),assert.fail)
  const b=new CatalogLoader(api,'b',()=>{},assert.fail)
  await Promise.all([a.load(),b.load()])
  assert.equal(state.retryAt,4000)
  t.mock.timers.tick(2999)
  assert.deepEqual(calls,['library-a','library-b','lists-b'])
  t.mock.timers.tick(1)
  await flush()
  assert.equal(state.retryAt,12000)
  t.mock.timers.tick(8000)
  await flush()
  assert.equal(state.loading,false)
  assert.equal(state.error,undefined)
  assert.equal(state.retryAt,undefined)
  t.mock.timers.tick(90000)
  a.retry();b.retry()
  assert.deepEqual(calls,['library-a','library-b','lists-b','library-a','library-a','lists-a'])
})

test('Retry now and online events respect Retry-After, deduplicate active requests and stop after login rejection',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000})
  let calls=0
  const results:CatalogResult[]=[{...unavailable,retryAfterMs:9300},unavailable,{ok:false,error:'bad login'}]
  const state:Partial<Catalog>={}
  const a=new CatalogLoader({library:async()=>results[calls++],playlists:async()=>assert.fail()},'a',
    patch=>Object.assign(state,patch),assert.fail)
  await a.load()
  t.mock.timers.tick(9000);a.retry();await flush()
  assert.equal(calls,1)
  t.mock.timers.tick(300);await flush()
  assert.equal(calls,2)
  a.retry();a.retry();await flush()
  assert.equal(state.error,'bad login')
  assert.equal(state.retryAt,undefined)
  a.retry()
  t.mock.timers.tick(3600000)
  assert.equal(calls,3)
})

test('Retiring a source cancels timers and ignores responses from the previous account',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000})
  let calls=0,updates=0
  const notify=()=>{updates++}
  const a=new CatalogLoader({library:async()=>{calls++;return unavailable},playlists:async()=>[]},'old',notify,assert.fail)
  await a.load()
  a.cancel()
  t.mock.timers.tick(60000)
  assert.equal(calls,1)
  let release!:(r:CatalogResult)=>void
  const b=new CatalogLoader({library:()=>new Promise<CatalogResult>(resolve=>{release=resolve}),playlists:async()=>assert.fail()},'changing',notify,assert.fail)
  const pending=b.load()
  b.cancel()
  const before=updates
  release(up)
  await pending
  assert.equal(updates,before)
})
