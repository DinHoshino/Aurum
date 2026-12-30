import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Navidrome } from '../electron/navidrome'

// Keep tests independent of Electron and a Windows user profile.
const storage = {
  async isAsyncEncryptionAvailable() { return true },
  async encryptStringAsync(s: string) { return Buffer.from(s).reverse() },
  async decryptStringAsync(b: Buffer) { return { result: b.reverse().toString() } },
}
const sample = {
  id: '00/#&?', artist: 'Сигнал', album: 'Орбита', title: 'Проба', genre: 'Ambient',
  duration: 183, coverArt: 'al_a+/#?', played: '2025-03-01T04:05:06Z',
  starred: '2025-03-01T06:00:00Z', playCount: 6, userRating: 5, discNumber: 1, track: 12,
  bpm: 130, suffix: 'FLAC', bitRate: 992,
}

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'aurum-navidrome-'))
  const requests: { endpoint: string; form: URLSearchParams; range?: string; url: string }[] = []
  let active = 0, concurrent = 0
  const progress: {id:string;count:number}[] = []
  const http = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const form = new URLSearchParams(body)
    const url = req.url!
    const endpoint = url.split('/').pop()!.replace('.view', '')
    requests.push({ endpoint, form, range: req.headers.range, url })
    const json = (data: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ 'subsonic-response': { status: 'ok', ...Object(data) } }))
    }
    if (url.startsWith('/redirect/')) {
      res.writeHead(307, { location: url.replace('/redirect/', '/music/') }).end()
      return
    }
    if (url.startsWith('/outside/')) {
      res.writeHead(307, { location: 'https://other.invalid/rest/ping.view' }).end()
      return
    }
    if (url.startsWith('/login-form/')) { res.end('<html></html>'); return }
    if (form.get('u') === 'denied') {
      json({ status: 'failed', error: { code: 40, message: 'server echoed credentials: ' + body } })
      return
    }
    if (endpoint === 'search3') {
      if (form.get('u') === 'starting') {
        res.writeHead(503, {'retry-after':'9'}).end('maintenance')
        return
      }
      if (form.get('u') === 'expired') {
        json({status:'failed',error:{code:40,message:'unsafe server detail'}})
        return
      }
      if (form.get('u') === 'blocked') { res.writeHead(403).end();return }
      if (form.get('u') === 'scanning' || form.get('u') === 'empty') {
        json({type:'navidrome',searchResult3:{}})
        return
      }
      if (form.get('songOffset') === '0') {
        const song = Array.from({ length: Number(form.get('songCount')) }, (_, i) =>
          i === 0 ? sample : { ...sample, id: String(i) })
        json({ searchResult3: { song } })
      } else {
        json({ searchResult3: { song: [
          sample, { id: 'last', title: 'Последняя', artists: [{ name: 'Волна' }], genres: [{ name: 'Pop' }] },
          { isDir: true }, { isVideo: true },
        ] } })
      }
      return
    }
    if(endpoint==='getScanStatus'){json({scanStatus:{scanning:form.get('u')==='scanning'}});return}
    if (endpoint === 'getLyricsBySongId') {
      if(form.get('id')==='legacy')json({status:'failed',error:{code:70}})
      else json({lyricsList:{structuredLyrics:[{synced:true,lang:'rus',offset:15,line:[{value:'Мост',start:200}]}]}})
      return
    }
    if (endpoint === 'getLyrics') {json({lyrics:{value:'[00:00.35]Проверка'}});return}
    if (endpoint === 'getStarred2') { json({ starred2: { song: [sample,{id:'nodate',starred:true}] } }); return }
    if (endpoint === 'getPlaylists') { json({ playlists: { playlist: [{ id: '009', name: 'Микс', songCount: 2 }] } }); return }
    if (endpoint === 'getPlaylist') {
      json({ playlist: form.get('id') === '009' ? { entry: [sample, sample] } : {} })
      return
    }
    if (endpoint === 'getCoverArt') {
      active++
      concurrent = Math.max(concurrent, active)
      res.setHeader('content-type', 'image/jpeg')
      res.setHeader('Cache-Control', form.get('id')==='cached'?'public, max-age=3600':'no-store')
      res.write('image')
      setTimeout(() => { active--; res.end('data') }, 20)
      return
    }
    if (endpoint === 'stream') {
      if (form.get('id') === 'invalid') {
        res.writeHead(200, { 'content-type': 'text/xml' }).end('private error')
        return
      }
      res.setHeader('content-type', form.get('format') === 'mp3' ? 'audio/mpeg' : 'audio/flac')
      res.setHeader('x-private', 'auth')
      if (form.get('id') === 'long') { res.write('first'); return }
      if (req.headers.range === 'bytes=2-3') {
        res.writeHead(206, { 'accept-ranges': 'bytes', 'content-length': 2, 'content-range': 'bytes 2-3/6' })
        res.end('cd')
      } else res.end('abcdef')
      return
    }
    json({})
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  t.after(() => {
    http.close()
    http.closeAllConnections()
    for (const file of readdirSync(dir)) unlinkSync(join(dir, file))
    rmdirSync(dir)
  })
  const addr = http.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = 'http://127.0.0.1:' + addr.port
  const credentials = { name: 'Дом', username: 'пример', password: ' тест !+& пароль ', url: base + '/music/app/#/home' }
  const nav = new Navidrome(dir, storage,p=>progress.push(p))
  return { nav, credentials, base, dir, requests, progress, maxConcurrent: () => concurrent }
}

test('Catalog distinguishes downtime and initial indexing from rejected logins and a valid empty library', async t=>{
  const {nav,credentials,requests}=await fixture(t)
  async function check(username:string){
    const saved=await nav.save({...credentials,username,temporary:true})
    return nav.catalog(saved.id)
  }
  const starting=await check('starting')
  assert.ok(!starting.ok&&starting.retryAfterMs===9000)
  const scanning=await check('scanning')
  assert.ok(!scanning.ok&&scanning.retryAfterMs===5000)
  assert.deepEqual(await check('empty'),{ok:true,tracks:[]})
  for(const name of ['blocked','expired']){
    const rejected=await check(name)
    assert.ok(!rejected.ok&&rejected.retryAfterMs===undefined)
    assert.match(rejected.error,/логин/)
    assert.ok(!rejected.error.includes('unsafe'))
  }
  assert.equal(requests.filter(r=>r.endpoint==='search3').length,5)
})

test('modern timed lyrics take precedence, legacy requests carry artist and title only to the same server',async t=>{
  const {nav,credentials,requests}=await fixture(t)
  const {id}=await nav.save(credentials)
  const first=await nav.lyrics(id,'321','Аурум','Демо')
  assert.equal(first[0].lines[0].start,185)
  assert.equal(requests.at(-1)?.endpoint,'getLyricsBySongId')
  const legacy=await nav.lyrics(id,'legacy','Аурум','Демо')
  assert.equal(legacy[0].lines[0].start,350)
  assert.equal(requests.at(-1)?.form.get('artist'),'Аурум')
  assert.equal(requests.at(-1)?.form.get('title'),'Демо')
  assert.equal(requests.at(-1)?.url,'/music/rest/getLyrics.view')
  assert.equal((await nav.accounts()).length,1)
  nav.enable(id,false)
  assert.equal((await nav.accounts()).length,0)
  await assert.rejects(nav.lyrics(id,'321','Аурум','Демо'))
})
test('temporary login stays in memory even when other servers are saved or edited',async t=>{
  const {nav,credentials,dir}=await fixture(t)
  const temp=await nav.save({...credentials,temporary:true})
  assert.deepEqual(readdirSync(dir),[])
  const saved=await nav.save({...credentials,username:'persistent'})
  assert.equal(nav.list().length,2)
  assert.deepEqual(new Navidrome(dir,storage).list(),[saved])
  assert.ok((await nav.library(temp.id)).length)
  nav.enable(temp.id,false)
  assert.ok(!readFileSync(join(dir,'servers.json'),'utf8').includes(temp.id))
  const changed=await nav.save({...saved,password:'',temporary:true})
  assert.ok(changed.temporary)
  assert.deepEqual(new Navidrome(dir,storage).list(),[])
})

test('Navidrome: verifies salted password before saving, persists only encrypted secrets and guards host changes', async t => {
  const { nav, credentials, dir, requests, base } = await fixture(t)
  const saved = await nav.save(credentials)
  assert.equal(saved.url, base + '/music')
  assert.ok(!('password' in saved))
  const path = join(dir, 'servers.json')
  assert.ok(!readFileSync(path, 'utf8').includes(credentials.password))
  const reopened = new Navidrome(dir, storage)
  assert.deepEqual(reopened.list(), [saved])
  await reopened.save({ ...saved, name: 'Архив', password: '' })
  assert.equal(reopened.list()[0].name, 'Архив')
  for (const { url, form } of requests) {
    assert.equal(url, '/music/rest/ping.view')
    assert.equal(form.get('u'), credentials.username)
    assert.equal(form.has('p'), false)
    assert.equal(form.get('t'), createHash('md5').update(credentials.password + form.get('s')).digest('hex'))
  }
  assert.notEqual(requests[0].form.get('s'), requests[1].form.get('s'))
  await assert.rejects(reopened.save({ ...saved, url: base + '/other', password: '' }), /пароль/)
  writeFileSync(path, readFileSync(path, 'utf8').replace('/music', '/other'))
  await assert.rejects(new Navidrome(dir, storage).library(saved.id), /пароль/)
  assert.equal(requests.length, 2)
})

test('Navidrome: rejects invalid logins, impossible addresses, external redirects and unavailable secure storage', async t => {
  const { nav, credentials, base, requests, dir } = await fixture(t)
  await assert.rejects(nav.save({ ...credentials, username: 'denied' }), e =>
    e instanceof Error && /логин/.test(e.message) && !e.message.includes('server echoed'))
  await assert.rejects(nav.save({ ...credentials, url: base + '/login-form' }), /адрес/)
  for (const url of ['file:///C:/test', 'https://user:pass@example.com/', base + '/?u=name']) {
    await assert.rejects(nav.save({ ...credentials, url }), /адрес/)
  }
  await assert.rejects(nav.save({ ...credentials, url: base + '/outside' }), /перенаправления/)
  const locked = new Navidrome(dir, { ...storage, isAsyncEncryptionAvailable: async () => false })
  await assert.rejects(locked.save(credentials), /Хранилище/)
  assert.deepEqual(nav.list(), [])
  assert.deepEqual(readdirSync(dir), [])
  assert.equal(requests.length, 4)
  const key = 'nds_' + 'M'.repeat(22)
  await nav.save({ ...credentials, username: '', password: key, url: base + '/redirect' })
  const { form } = requests.at(-1)!
  assert.equal(form.get('apiKey'), key)
  assert.ok(['u', 't', 's', 'p'].every(field => !form.has(field)))
})

test('Navidrome: pages through tracks, isolates servers, preserves playlist order, and writes annotations', async t => {
  const { nav, credentials, requests, progress } = await fixture(t)
  const a = await nav.save(credentials)
  const b = await nav.save({ ...credentials, name: 'Дача', username: 'second' })
  const [first, second, firstAgain] = await Promise.all([nav.library(a.id), nav.library(b.id), nav.library(a.id)])
  assert.equal(first.length, 501)
  assert.equal(first, firstAgain)
  assert.deepEqual(progress.map(p=>p.id).sort(),[a.id,b.id].sort())
  assert.ok(progress.every(p=>p.count===500))
  assert.equal(requests.filter(r => r.endpoint === 'search3').length, 4)
  assert.equal(first[0].key, a.id + ':' + sample.id)
  assert.notEqual(first[0].key, second[0].key)
  assert.equal(first[0].starred, true)
  assert.equal(first[0].starredAt, Date.parse(sample.starred))
  assert.deepEqual(await nav.stars(a.id),[{key:first[0].key,at:Date.parse(sample.starred)},{key:a.id+':nodate',at:undefined}])
  assert.equal(first[0].playCount, 6)
  assert.equal(first[0].played, Date.parse(sample.played))
  assert.equal(first[0].rating, 5)
  assert.equal(first[0].suffix, 'flac')
  assert.equal(first.at(-1)!.artist, 'Волна')
  assert.equal(first.at(-1)!.genre, 'Pop')
  const [mix] = await nav.playlists(a.id)
  assert.equal(mix.songCount, 2)
  assert.deepEqual(await nav.playlist(a.id, mix.id), [first[0], first[0]])
  assert.deepEqual(await nav.playlist(a.id, 'empty'), [])
  await nav.star(a.id, sample.id, true)
  await nav.star(a.id, sample.id, false)
  await nav.scrobble(a.id, sample.id, false)
  await nav.scrobble(a.id, sample.id, true)
  assert.deepEqual(requests.slice(-4).map(r => [r.endpoint, r.form.get('id'), r.form.get('submission')]), [
    ['star', sample.id, null], ['unstar', sample.id, null],
    ['scrobble', sample.id, 'false'], ['scrobble', sample.id, 'true'],
  ])
  nav.enable(a.id, false)
  await assert.rejects(nav.library(a.id), /выключен/)
  nav.enable(a.id, true)
  nav.remove(a.id)
  assert.deepEqual(nav.list(), [b])
})

test('Navidrome: streams bytes without buffering, supports ranges, transcode fallback and abort', async t => {
  const { nav, credentials, requests } = await fixture(t)
  const { id } = await nav.save(credentials)
  const base = 'navmedia://stream/' + id + '/'
  const url = base + encodeURIComponent(sample.id)
  const audio = await nav.media(new Request(url, { headers: { Range: 'bytes=2-3' } }))
  assert.equal(audio.status, 206)
  assert.equal(audio.headers.get('content-range'), 'bytes 2-3/6')
  assert.equal(audio.headers.get('accept-ranges'), 'bytes')
  assert.equal(audio.headers.get('access-control-allow-origin'), 'aurum://app')
  assert.equal((await nav.media(new Request(url, { headers: { Origin: 'https://other.invalid' } }))).status, 403)
  assert.equal(audio.headers.get('x-private'), null)
  assert.equal(requests.at(-1)!.form.get('id'), sample.id)
  assert.equal(await audio.text(), 'cd')
  const mp3 = await nav.media(new Request(url + '?format=mp3&timeOffset=22.3'))
  assert.equal(mp3.headers.get('content-type'), 'audio/mpeg')
  assert.equal(await mp3.text(), 'abcdef')
  assert.equal(requests.at(-1)!.form.get('timeOffset'), '22')
  const invalid = await nav.media(new Request(base + 'invalid'))
  assert.equal(invalid.status, 502)
  assert.equal(await invalid.text(), '')
  const controller = new AbortController()
  const stream = await nav.media(new Request(base + 'long', { signal: controller.signal }))
  const reader = stream.body!.getReader()
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'first')
  controller.abort()
  await assert.rejects(reader.read())
  assert.equal((await nav.media(new Request('navmedia://other/' + id + '/track'))).status, 404)
})

test('prioritizes the currently playing cover, respects HTTP caching and invalidates on account changes',async t=>{
  const {nav,credentials,requests}=await fixture(t)
  const {id}=await nav.save(credentials)
  const url=(key:string,size=120)=>new Request('navmedia://cover/'+id+'/'+key+'?size='+size)
  const many=Array.from({length:14},(_,i)=>nav.media(url('row'+i)))
  const main=nav.media(url('hero',800))
  await Promise.all([...many,main])
  const calls=requests.filter(r=>r.endpoint==='getCoverArt')
  assert.ok(calls.findIndex(r=>r.form.get('id')==='hero')<9)
  const count=()=>requests.filter(r=>r.form.get('id')==='cached').length
  for(let i=0;i<3;i++)assert.equal(await (await nav.media(url('cached'))).text(),'imagedata')
  assert.equal(count(),1)
  await nav.media(url('cached',320))
  assert.equal(count(),2)
  nav.enable(id,false)
  assert.equal((await nav.media(url('cached'))).status,403)
  nav.enable(id,true)
  await nav.media(url('cached'))
  assert.equal(count(),3)
  for(let i=0;i<2;i++)await nav.media(url('private'))
  assert.equal(requests.filter(r=>r.form.get('id')==='private').length,2)
})

test('Navidrome: limits parallel cover requests, honors size and forwards opaque IDs', async t => {
  const { nav, credentials, requests, maxConcurrent } = await fixture(t)
  const { id } = await nav.save(credentials)
  const url = 'navmedia://cover/' + id + '/' + encodeURIComponent(sample.coverArt) + '?size=512'
  const covers = await Promise.all(Array.from({ length: 10 }, () => nav.media(new Request(url))))
  for (const cover of covers) {
    assert.equal(await cover.text(), 'imagedata')
    assert.equal(cover.headers.get('Cache-Control'), 'no-store')
    assert.equal(cover.headers.get('Content-Type'), 'image/jpeg')
  }
  assert.equal(requests.at(-1)!.form.get('size'), '512')
  assert.equal(requests.at(-1)!.form.get('id'), sample.coverArt)
  assert.ok(maxConcurrent() > 0 && maxConcurrent() <= 4)
})
