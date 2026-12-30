// Optional Windows integration test. Run with node --import tsx scripts/navidrome-local.mjs [--pair].
// The only cached file is a pinned official ZIP. Every server and client profile is temporary.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const archive = 'navidrome_0.66.0_windows_amd64.zip'
const release = 'https://github.com/navidrome/navidrome/releases/download/v0.66.0/'
// Published in https://github.com/navidrome/navidrome/releases/download/v0.66.0/navidrome_checksums.txt
const checksum = '22da7e2d9592b0e3133110b481f9906ee0d6284c739cd896e9d70e3d8784d088'

async function prepare(cache, dir) {
  const zip = join(cache, archive)
  let bytes
  if (existsSync(zip)) bytes = readFileSync(zip)
  else {
    const result = await fetch(release + archive, { signal: AbortSignal.timeout(120000) })
    assert.ok(result.ok, 'Cannot fetch Navidrome ZIP, HTTP ' + result.status)
    bytes = new Uint8Array(await result.arrayBuffer())
  }
  assert.equal(createHash('sha256').update(bytes).digest('hex'), checksum, 'Navidrome ZIP checksum mismatch')
  if (!existsSync(zip)) writeFileSync(zip, bytes)
  execFileSync('tar.exe', ['-xf', zip, '-C', dir, 'navidrome.exe'], { windowsHide: true })
  const music = join(dir, 'music')
  mkdirSync(music)
  const assets = join(root, 'public')
  const tracks = readdirSync(assets).filter(s => /\.mp3$/i.test(s))
  assert.ok(tracks.length, 'Expected bundled sample tracks under public/')
  for (const track of tracks) copyFileSync(join(assets, track), join(music, track))
  for(const name of tracks)writeFileSync(join(music,name.replace(/\.mp3$/i,'.lrc')),'[00:00.00]Тестовая строка\n[00:03.50]Ещё одна строка\n[00:07.00]Третий маркер\n')
  copyFileSync(join(assets, 'city.png'), join(music, 'cover.png'))
  writeFileSync(join(music, 'Demo.m3u'), tracks.join('\n') + '\n')
  return { music, tracks }
}

async function unusedPort() {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  socket.close()
  await once(socket, 'close')
  return port
}

export async function startNavidrome() {
  assert.equal(process.platform, 'win32')
  const cache = join(root, '.test-data', 'nd')
  mkdirSync(cache, { recursive: true })
  assert.equal(realpathSync(cache), join(realpathSync(root), '.test-data', 'nd'))
  const dir = mkdtempSync(join(cache, 'run-'))
  let child
  const kill = () => {
    if (child?.pid && child.exitCode == null && !child.signalCode) child.kill()
  }
  let closed = false
  async function close() {
    if (closed) return
    closed = true
    if (child?.pid && child.exitCode == null && !child.signalCode) {
      const done = once(child, 'close')
      kill()
      await done
    }
    process.off('exit', kill)
    // Remove only the new profile below this workspace. Keep the verified ZIP for future runs.
    assert.equal(dirname(realpathSync(dir)), realpathSync(cache))
    assert.match(basename(dir), /^run-[a-zA-Z0-9]{6}$/)
    rmSync(dir, { recursive: true, maxRetries: 5, retryDelay: 200 })
  }
  try {
    const { music, tracks } = await prepare(cache, dir)
    const port = await unusedPort()
    const url = 'http://127.0.0.1:' + port
    const credentials = { name: 'Aurum Test', url, username: 'aurum', password: randomBytes(20).toString('hex') }
    const config = join(dir, 'navidrome.toml')
    writeFileSync(config, [
      "Address = '127.0.0.1'", 'Port = ' + port,
      'DataFolder = ' + JSON.stringify(join(dir, 'data')), 'MusicFolder = ' + JSON.stringify(music),
      'EnableInsightsCollector = false', "Agents = ''", "Scanner.Schedule = '0'", 'Scanner.WatcherWait = "0s"',
      'Scanner.ScanOnStartup = true', 'AutoImportPlaylists = true', 'PlaylistsPath = "."',
    ].join('\n'))
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^ND_/i.test(k)))
    child = spawn(join(dir, 'navidrome.exe'), ['--configfile', config], {
      cwd: dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    process.once('exit', kill)
    let log = '', error
    child.on('error', e => { error = e })
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', b => { log = (log + b).slice(-2500) })
    }
    // Creating the schema in a fresh profile can be slower while packaging
    // Windows binaries. Stop immediately on failure or a successful ping.
    const deadline = Date.now() + 75000
    while (Date.now() < deadline) {
      if (error) throw error
      if (child.exitCode != null) throw new Error('Navidrome startup failed. ' + log)
      const ready = await fetch(url + '/ping', { signal: AbortSignal.timeout(1000), redirect: 'error' }).catch(() => null)
      if (ready?.ok) {
        await ready.text()
        const { username, password } = credentials
        const auth = await fetch(url + '/auth/createAdmin', {
          method: 'POST', redirect: 'error', body: JSON.stringify({ username, password }),
          headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
        })
        assert.ok(auth.ok, 'Cannot initialize temporary profile, HTTP ' + auth.status)
        await auth.text()
        // /ping can respond several seconds before the initial scanner transaction is committed.
        // Return a usable library to UI tests even when starting two instances simultaneously.
        for (let i = 0; i < 80; i++) {
          const s = randomBytes(16).toString('hex')
          const t = createHash('md5').update(password + s).digest('hex')
          const response = await fetch(url + '/rest/search3.view', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
            body: new URLSearchParams({ u: username, t, s, c: 'AurumTest', v: '1.16.1', f: 'json',
              query: '', artistCount: '0', albumCount: '0', songCount: String(tracks.length) }),
          })
          const result = (await response.json())['subsonic-response']
          assert.equal(result.status, 'ok')
          if (result.searchResult3.song?.length === tracks.length) break
          if (i === 79) throw new Error('Temporary library did not finish its initial scan.')
          await delay(200)
        }
        return { credentials, close, dir, tracks }
      }
      await delay(150)
    }
    throw new Error('No response from test instance. ' + log)
  } catch (error) {
    await close()
    throw error
  }
}

async function check(instance) {
  const { Navidrome } = await import('../electron/navidrome.ts')
  // The actual Electron safeStorage is exercised separately by app-level tests.
  const vault = new Map()
  const nav = new Navidrome(join(instance.dir, 'client'), {
    isEncryptionAvailable: () => true,
    encryptString(value) {
      const id = randomBytes(32)
      vault.set(id.toString('hex'), value)
      return id
    },
    decryptString(id) { return vault.get(id.toString('hex')) },
  })
  const { id } = await nav.save(instance.credentials)
  const tracks = await nav.library(id)
  assert.equal(tracks.length, instance.tracks.length)
  const [track] = tracks
  const sheets=await nav.lyrics(id,track.id,track.artist,track.title)
  assert.ok(sheets[0]?.synced,'expected a synchronized LRC from Navidrome')
  assert.deepEqual(sheets[0].lines.map(l=>l.start).slice(0,3),[0,3500,7000])
  const url = 'navmedia://stream/' + id + '/' + encodeURIComponent(track.id)
  const audio = await nav.media(new Request(url, { headers: { Range: 'bytes=100-199' } }))
  assert.equal(audio.status, 206)
  assert.match(audio.headers.get('content-range'), /^bytes 100-199\//)
  assert.equal((await audio.arrayBuffer()).byteLength, 100)
  assert.ok(track.coverArt)
  const cover = await nav.media(new Request('navmedia://cover/' + id + '/' + encodeURIComponent(track.coverArt) + '?size=256'))
  assert.equal(cover.status, 200)
  assert.ok((await cover.arrayBuffer()).byteLength > 100)
  await nav.star(id, track.id, true)
  const liked=(await nav.library(id)).find(v => v.id === track.id)
  assert.equal(liked?.starred, true)
  assert.ok(liked.starredAt>0)
  assert.deepEqual(await nav.stars(id), [{key:liked.key,at:liked.starredAt}])
  await nav.star(id, track.id, false)
  assert.deepEqual(await nav.stars(id), [])
  await nav.scrobble(id, track.id, false)
  await nav.scrobble(id, track.id, true)
  const updated = (await nav.library(id)).find(v => v.id === track.id)
  assert.equal(updated.starred, false)
  assert.equal(updated.playCount, 1)
  const playlists = await nav.playlists(id)
  assert.equal(playlists.length, 1)
  const list = await nav.playlist(id, playlists[0].id)
  assert.equal(list.length, tracks.length)
  console.log('Navidrome 0.66.0 OK', { tracks: tracks.length, playlists: playlists.length, range: audio.status, cover: cover.status, plays: updated.playCount })
  if (process.argv.includes('--pair')) {
    const second = await startNavidrome()
    try {
      const other = await nav.save(second.credentials)
      const [a, b] = await Promise.all([nav.library(id), nav.library(other.id)])
      assert.equal(a.length, b.length)
      assert.equal(new Set([...a, ...b].map(t => t.key)).size, a.length + b.length)
      await nav.star(id, a[0].id, true)
      assert.equal((await nav.library(id)).filter(t => t.starred).length, 1)
      assert.equal((await nav.library(other.id)).filter(t => t.starred).length, 0)
      nav.enable(id, false)
      const media = await nav.media(new Request('navmedia://stream/' + other.id + '/' + encodeURIComponent(b[0].id)))
      assert.ok(media.ok)
      assert.ok((await media.arrayBuffer()).byteLength > 100)
      console.log('Dual-server OK', { distinctKeys: a.length + b.length, isolatedStars: true, stream: media.status })
    } finally { await second.close() }
  }
}

if (resolve(process.argv[1] || '.') === fileURLToPath(import.meta.url)) {
  const instance = await startNavidrome()
  try { await check(instance) } finally { await instance.close() }
}
