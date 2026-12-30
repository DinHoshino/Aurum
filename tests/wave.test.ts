import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Taste, Track, WaveOptions } from '../src/types'
import { recommend } from '../src/wave'

const now = Date.UTC(2026, 8, 1)
const day = 86_400_000
const song = (key: string, fields: Partial<Track> = {}): Track => ({
  key, id: key, serverId: 'home', title: 'Трек ' + key, artist: 'Артист ' + key, album: '', duration: 210, ...fields,
})
function pick(tracks: Track[], taste: Partial<Taste> = {}, options: WaveOptions = {}) {
  return recommend(tracks, { likes: [], dislikes: [], history: [], ...taste }, { now, randomSeed: 5, ...options })
}
const keys = (...args: Parameters<typeof pick>) => pick(...args).map(p => p.track.key)

test('cold start: deterministic when seeded, varied with another seed, no mutation or repeats', () => {
  const tracks = Array.from({ length: 60 }, (_, i) => song(String(i), { artist: 'Проект ' + (i % 5) }))
  const snapshot = structuredClone(tracks)
  const result = pick(tracks)
  assert.deepEqual(result, pick(tracks))
  assert.notDeepEqual(result, pick(tracks, {}, { randomSeed: 24 }))
  assert.deepEqual(tracks, snapshot)
  assert.equal(result.length, 30)
  assert.equal(new Set(result.map(item => item.track.key)).size, 30)
  result.forEach(({ track, reason }, index) => {
    assert.ok(reason.length)
    if (index) assert.notEqual(track.artist, result[index - 1].track.artist)
  })
})

test('empty catalogs, nonpositive limits and a small catalog', () => {
  assert.deepEqual(keys([]), [])
  assert.deepEqual(keys([song('a')], {}, { limit: 0 }), [])
  assert.deepEqual(keys([song('a')], {}, { limit: -1 }), [])
  assert.deepEqual(keys([song('a')], {}, { mode: 'familiar' }), ['a'])
})

test('server-local IDs do not collide, but copies across servers share all exclusions and likes', () => {
  const a = song('a', { title: 'Звёзды', artist: 'Тишина' })
  const b = song('b', { title: 'ЗВЕЗДЫ (2015 Remastered)', artist: ' тишина ', serverId: 'nas', starred: true })
  const c = song('c', { id: a.id, serverId: 'nas', title: 'Звёзды (Live)', artist: a.artist })
  const tracks = [a, b, c]
  assert.deepEqual(keys(tracks), ['b', 'c'])
  assert.deepEqual(keys(tracks, { likes: ['b'], dislikes: ['a'] }), ['c'])
  assert.deepEqual(keys(tracks, {}, { exclude: ['a'] }), ['c'])
  assert.deepEqual(keys(tracks, {}, { seed: a }), ['c'])
  assert.deepEqual(keys([b, c], {}, { seed: a }), ['c'])
})

test('genre is a hard filter, including for a less preferred matching copy', () => {
  const a = song('a', { genre: 'Ambient', starred: true })
  const b = { ...a, key: 'b', serverId: 'backup', genre: 'Pop; Хип-хоп', starred: false }
  assert.deepEqual(keys([a, b], {}, { genre: 'ХИП ХОП' }), ['b'])
  assert.deepEqual(keys([a, b], {}, { genre: 'unknown' }), [])
  assert.deepEqual(keys([a, b], {}, { genre: 'Pop; Хип-хоп' }), ['b'])
})

test('familiar and discovery use both server and local history', () => {
  const tracks = [
    song('likes'), song('played', { playCount: 7 }), song('rated', { rating: 5 }),
    song('local'), song('unknown'), song('favorite', { starred: true }),
  ]
  const taste = { likes: ['likes'], history: [{ key: 'local', at: now - 7 * day, progress: 0.96, skipped: false }] }
  const familiar = keys(tracks, taste, { mode: 'familiar', limit: 5 })
  assert.deepEqual(familiar.sort(), ['favorite', 'likes', 'local', 'played', 'rated'])
  assert.deepEqual(keys(tracks, taste, { mode: 'discovery', limit: 1 }), ['unknown'])
  assert.equal(keys(tracks, taste)[2], 'unknown')
})

test('recently skipped and just played tracks cool down even if starred, then recover', () => {
  const tracks = [song('miss', { starred: true }), song('again', { starred: true }), song('new')]
  const taste = { history: [
    { key: 'again', at: now - 6000, progress: 1, skipped: false },
    { key: 'miss', at: now - 2 * day, progress: 0.08, skipped: true },
  ] }
  assert.equal(keys(tracks, taste)[0], 'new')
  assert.equal(keys(tracks, taste, { now: now + 90 * day })[2], 'new')
})

test('excluded favorites and completed tracks still personalize artist, album and genre', () => {
  const first = song('source', { artist: 'Лес', album: 'Небо', genre: 'Jazz' })
  const tracks = [first, song('other'), song('artist', { artist: first.artist, album: first.album, genre: 'Jazz' })]
  assert.equal(keys(tracks, { likes: ['source'] }, { exclude: ['source'] })[0], 'artist')
  const taste = { history: [{ key: 'source', at: now, progress: 0.95, skipped: false }] }
  assert.equal(keys(tracks, taste, { exclude: ['source'] })[0], 'artist')
  const jazz = song('jazz', { genre: 'Jazz' })
  const result = pick([first, jazz, song('other')], { likes: ['source'] }, { exclude: ['source'] })
  assert.equal(result[0].reason, 'Любимый жанр')
})

test('radio prefers content similarity; filters and dislikes remain strict', () => {
  const seed = song('seed', { genre: 'Synthwave', artist: 'Vox', album: 'Echo' })
  const same = song('same', { genre: seed.genre, artist: seed.artist, album: seed.album })
  const related = song('related', { genre: seed.genre })
  const tracks = [seed, same, related, song('other', { genre: 'Folk', starred: true })]
  assert.equal(pick(tracks, {}, { seed })[0].reason, 'С того же альбома')
  assert.deepEqual(keys(tracks, { dislikes: ['same'] }, { seed }), ['related', 'other'])
})

test('tempo and genre hints distinguish moods; missing tags still yield usable fallback', () => {
  const tracks = [
    song('slow', { bpm: 74 }), song('fast', { bpm: 162 }), song('ambient', { genre: 'Эмбиент' }),
    song('metal', { genre: 'Heavy Metal' }), song('unknown'),
  ]
  assert.deepEqual(keys(tracks, {}, { mode: 'calm', limit: 2 }).sort(), ['ambient', 'slow'])
  assert.deepEqual(keys(tracks, {}, { mode: 'energy', limit: 2 }).sort(), ['fast', 'metal'])
  assert.deepEqual(keys([song('x')], {}, { mode: 'calm' }), ['x'])
})

test('artist pairs need two sessions of engaged listening, not one repeated playlist', () => {
  const seed = song('a')
  const tracks = [seed, song('b'), song('c', { artist: 'Артист b' }), song('d')]
  const options = { seed, exclude: ['b'] }
  const pair = (at: number) => [
    { key: 'b', at, progress: 0.97, skipped: false },
    { key: 'a', at: at - 240_000, progress: 0.91, skipped: false },
  ]
  const history = [...pair(now - day), ...pair(now - 2 * day)]
  const [first] = pick(tracks, { history }, options)
  assert.equal(first.track.key, 'c')
  assert.equal(first.reason, 'Часто слушаете вместе')
  const session = [...pair(now), ...pair(now - 600_000)]
  assert.ok(pick(tracks, { history: session }, options).every(p => p.reason !== first.reason))
  history[1].skipped = true
  assert.ok(pick(tracks, { history }, options).every(p => p.reason !== first.reason))
})

test('metadata and stars can be refreshed on an existing track object', () => {
  const track = song('edited', { genre: 'Ambient' })
  assert.deepEqual(keys([track], {}, { genre: 'Techno' }), [])
  track.genre = 'Techno'
  track.starred = true
  assert.equal(pick([track], {}, { genre: 'Techno' })[0].reason, 'В избранном')
  track.starred = false
  assert.equal(pick([track], {}, { genre: 'Techno' })[0].reason, 'Новое для вас')
})
