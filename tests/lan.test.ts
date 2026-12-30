import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { connect } from 'node:tls'
import { Lan } from '../electron/lan'
import type { Command, RemoteState } from '../src/types'

// All network tests run over real TLS on loopback. Nothing is advertised to the LAN.
const loopback = () => [{ address: '127.0.0.1', netmask: '255.0.0.0' }]
const playback: RemoteState = {
  title: 'Проба 🎧', artist: 'Тест', playing: true, position: 11,
  duration: 123, volume: 0.6, liked: false,
}

function pair(t: TestContext) {
  const commands: Command[] = []
  const host = new Lan(() => {}, c => commands.push(c), loopback)
  const client = new Lan(() => {}, () => {}, loopback)
  t.after(() => { host.stop(); client.stop() })
  return { host, client, commands }
}

async function until(predicate: () => boolean) {
  for (let i = 0; i < 100; ++i) {
    if (predicate()) return
    await delay(20)
  }
  assert.fail('Timed out waiting for LAN update')
}

test('LAN is off by default, blocks public, cross-subnet and malformed destinations', async t => {
  const { host, client } = pair(t)
  assert.deepEqual(host.status(), { mode: 'off' })
  const code = '0000-0000-0000-0000-000000'
  for (const address of ['example.com:1234', '192.168.1.1:1234', '127.0.0.1:443',
    'https://127.0.0.1:7777', '1.1.1.1:8080', '127.0.0.1:99999', '127.1:1234']) {
    await assert.rejects(client.connect(address, code), /IPv4/)
  }
  const lan = new Lan(() => {}, () => {}, () => [{ address: '192.168.0.1', netmask: '255.255.255.0' }])
  await assert.rejects(lan.connect('192.168.1.1:9876', code), /IPv4/)
  await assert.rejects(client.connect('127.0.0.1:8090', '123456'), /код/)
  const offline = new Lan(() => {}, () => {}, () => [])
  await assert.rejects(offline.host(), /IPv4/)
  assert.deepEqual(offline.status(), { mode: 'off' })
})

test('single-use TLS invitation, sanitized state, validated controls, revocation', async t => {
  const { host, client, commands } = pair(t)
  host.publish({ ...playback, serverId: 'private' } as RemoteState)
  const waiting = await host.host()
  assert.equal(waiting.mode, 'hosting')
  assert.match(waiting.code!, /^([A-Z0-9]{4}-){4}\d{6}$/)
  const address = waiting.addresses![0]
  const invited = await client.connect(address, waiting.code!.toLowerCase().replaceAll('-', ' '))
  assert.equal(invited.mode, 'connected')
  assert.deepEqual(invited.remote, playback)
  assert.equal(host.status().peer, '127.0.0.1')
  assert.ok(!host.status().code)
  const second = new Lan(() => {}, () => {}, loopback)
  t.after(() => second.stop())
  await assert.rejects(second.connect(address, waiting.code!))
  const controls: Command[] = [
    { type: 'toggle' }, { type: 'next' }, { type: 'previous' }, { type: 'wave' },
    { type: 'like' }, { type: 'seek', value: 55.8 }, { type: 'volume', value: 0 },
    { type:'mute',value:true }, { type:'mute',value:false },
  ]
  client.send({ type: 'volume', value: 2 })
  client.send({type:'mute',value:'true'} as unknown as Command)
  client.send({ type: 'seek', value: NaN })
  client.send({ type: 'next', extra: 1 } as Command)
  for (const command of controls) client.send(command)
  await until(() => commands.length >= controls.length)
  assert.deepEqual(commands, controls)
  host.publish({ ...playback, position: 56, volumeLocked:true,volume:.3 })
  await until(() => client.status().remote?.position === 56)
  assert.equal(client.status().remote?.volumeLocked,true)
  assert.equal(client.status().remote?.volume,.3)
  host.stop()
  await until(() => client.status().mode === 'off')
  assert.deepEqual(host.status(), { mode: 'off' })
  assert.equal(client.status().remote, undefined)
})

test('remote queue exposes only five display pairs, and selection refers to a particular revision',async t=>{
  const {host,client,commands}=pair(t)
  const invite=await host.host()
  await client.connect(invite.addresses![0],invite.code!)
  const row={title:'Песня',artist:'Группа',id:'never-share',coverArt:'local'}
  const upcoming=Array.from({length:5},()=>row)
  host.publish({...playback,revision:12,upcoming})
  await until(()=>client.status().remote?.revision===12)
  const remote=client.status().remote!
  assert.equal(remote.upcoming?.length,5)
  assert.deepEqual(remote.upcoming![0],{title:row.title,artist:row.artist})
  client.send({type:'choose',revision:12,offset:6})
  client.send({type:'choose',revision:12,offset:0})
  client.send({type:'choose',revision:NaN,offset:2})
  client.send({type:'choose',revision:12,offset:2})
  await until(()=>commands.length===1)
  assert.deepEqual(commands,[{type:'choose',revision:12,offset:2}])
})

test('wrong fingerprint fails before PIN, five wrong PINs close the listener', async t => {
  const { host, client, commands } = pair(t)
  const waiting = await host.host()
  const code = waiting.code!
  const address = waiting.addresses![0]
  const mismatch = (code.startsWith('0') ? '1' : '0') + code.slice(1)
  await assert.rejects(client.connect(address, mismatch), /Сертификат/)
  const wrong = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0')
  for (let i = 0; i < 5; ++i) {
    assert.equal(host.status().mode, 'hosting')
    await assert.rejects(client.connect(address, wrong))
  }
  assert.equal(host.status().mode, 'off')
  assert.match(host.status().error!, /попыток/)
  assert.deepEqual(commands, [])
})

test('receiver rejects malformed controls, including when pipelined with the PIN', async t => {
  const { host, commands } = pair(t)
  const waiting = await host.host()
  const [ip, port] = waiting.addresses![0].split(':')
  const socket = connect({ host: ip, port: Number(port), rejectUnauthorized: false })
  t.after(() => { socket.destroy() })
  await once(socket, 'secureConnect')
  socket.write(JSON.stringify(waiting.code!.slice(-6)) + '\n{"type":"seek","value":-1}\n{"type":"toggle"}\n')
  await until(() => host.status().mode === 'off')
  assert.deepEqual(commands, [])
})

test('stop while generating a certificate does not reopen hosting', async t => {
  const { host } = pair(t)
  const starting = host.host()
  host.stop()
  await starting
  assert.deepEqual(host.status(), { mode: 'off' })
})

test('controller disconnect ends the session and a new invitation invalidates old codes', async t => {
  const { host, client } = pair(t)
  const first = await host.host()
  await client.connect(first.addresses![0], first.code!)
  host.publish(playback)
  await until(() => !!client.status().remote)
  client.stop()
  await until(() => host.status().mode === 'off')
  const next = await host.host()
  await assert.rejects(client.connect(next.addresses![0], first.code!), /Сертификат/)
  await client.connect(next.addresses![0], next.code!)
  assert.equal(host.status().peer, '127.0.0.1')
})
