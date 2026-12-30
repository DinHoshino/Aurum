// Windows, after npm run build: node scripts/e2e.mjs [--screenshots]
// Drives the built UI against two fresh loopback Navidrome instances. No IPC
// shortcuts or edits to the user's profile, libraries or system volume.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { _electron } from 'playwright-core'
import { startNavidrome } from './navidrome-local.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const snapshots = process.argv.includes('--screenshots')
const artifacts = join(root, '.test-data', 'e2e')
const browserErrors = []
let app, page, legacyEq=false

async function launch(profile,target=process.env.AURUM_TEST_EXE) {
  app = await _electron.launch({
    executablePath: target || electron, cwd: root,
    args: ['--mute-audio', '--disable-renderer-backgrounding', '--user-data-dir=' + profile, ...(target ? [] : ['.'])],
    timeout: 30000,
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => browserErrors.push(e.message))
}
async function shutdown() {
  if (!app) return
  await app.close()
  app = page = undefined
}
async function snap(name) {
  if (!snapshots || !page || page.isClosed()) return
  mkdirSync(artifacts, { recursive: true })
  await page.screenshot({ path: join(artifacts, name + '.png') })
}
const ui = selector => page.locator(selector)
const btn = (label, scope = page) => scope.getByRole('button', { name: label, exact: true })
const title = (name, scope = page) => scope.getByTitle(name, { exact: true })
const nav = name => btn(name, ui('nav')).click()
const dialog = () => page.getByRole('dialog')
const visible = locator => locator.waitFor({ state: 'visible' })
const dismiss = () => title('Закрыть окно', dialog()).click()

async function eventually(label, check, timeout = 10000) {
  const end = Date.now() + timeout
  do {
    if (await check()) return
    await delay(80)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + label)
}
async function synced(count) {
  await eventually(count + ' synced sources', async () => {
    const sizes = await ui('.sources button small').allTextContents()
    return sizes.length === count && sizes.every(x => Number(x) > 0)
  })
  assert.equal(await ui('main .warning').count(), 0)
}
async function rows(count) {
  await eventually(count + ' tracks', async () => await ui('main .song').count() === count)
}

async function login({ credentials }, first) {
  const { url, username, password } = credentials
  const { hostname, port } = new URL(url)
  const form = ui('form.login')
  await visible(form)
  if (first) {
    assert.equal(await ui('#port').inputValue(), '4533')
    await snap('01-login')
    await ui('#host').fill(hostname)
    await ui('#port').fill('65536')
    await btn('Подключиться', form).click()
    await visible(form.getByRole('alert'))
    assert.match(await form.getByRole('alert').innerText(), /65535/)
    await ui('#port').fill(port)
  } else {
    await form.getByPlaceholder('Например, Дом').fill('Вторая библиотека')
    await ui('#host').fill(url)
  }
  assert.equal(await ui('#host').inputValue(), hostname)
  assert.equal(await ui('#port').inputValue(), port)
  assert.equal(await form.getByLabel('Протокол').inputValue(), 'http')
  await ui('#user').fill(username)
  assert.equal(await ui('#pass').getAttribute('type'), 'password')
  await ui('#pass').fill(password)
  await btn('Подключиться', form).click()
  await form.waitFor({ state: 'hidden' })
  await synced(first ? 1 : 2)
}

async function testLibrary(first, second) {
  const count = first.tracks.length + second.tracks.length
  await login(first, true)
  await title('Добавить сервер', ui('aside')).click()
  await btn('Добавить сервер', dialog()).click()
  await login(second, false)
  await visible(ui('.hero .visual canvas'))
  await snap('02-home')
  await nav('Подборки')
  await ui('.mixes button').first().click()
  await rows(first.tracks.length)
  await visible(ui('.pageTitle h2').filter({ hasText: 'Открытия' }))
  await nav('Медиатека')
  await rows(count)
  const serverRows = ui('main .song').filter({ has: ui('.tag').filter({ hasText: 'Вторая библиотека' }) })
  assert.equal(await serverRows.count(), second.tracks.length)
  const chosen = serverRows.first()
  const song = await chosen.locator('.trackText b').innerText()
  await title('Нравится', chosen).click()
  await visible(title('Убрать из избранного', chosen))
  await nav('Избранное')
  await rows(1)
  assert.equal(await ui('main .song .tag').innerText(), 'Вторая библиотека')
  await title('Синхронизировать').click()
  await synced(2)
  await rows(1)
  await page.keyboard.press('Control+k')
  const search = page.getByRole('textbox', { name: 'Поиск' })
  assert.equal(await search.evaluate(el => document.activeElement === el), true)
  await search.fill(song)
  await visible(ui('main h2').filter({ hasText: 'Результаты поиска' }))
  await rows(2)
  await search.fill('no-such-title-aurum-8723649701')
  await visible(page.getByText('Здесь пока нет треков', { exact: true }))
  await title('Очистить').click()
  await rows(1)
  await ui('.sources button').filter({ hasText: 'Вторая библиотека' }).click()
  await nav('Медиатека')
  await rows(second.tracks.length)
  await btn('Альбомы').click()
  await visible(ui('main .tile').first())
  await btn('Исполнители').click()
  await ui('main .tile').first().click()
  await visible(ui('main .song').first())
  await ui('main .filter').click()
  await nav('Плейлисты')
  await eventually('two playlists', async () => await ui('main .tile').count() === 2)
  await ui('main .tile').filter({ hasText: 'Вторая библиотека' }).click()
  await rows(second.tracks.length)
  assert.ok((await ui('main .song .tag').allTextContents()).every(x => x === 'Вторая библиотека'))
  await snap('03-playlist')
  console.log('UI OK: two logins, port validation, merged library, isolated likes, sync, search, filters, artists and playlists')
}

async function testPlayback(second) {
  const footer = ui('footer')
  const position = footer.getByRole('slider', { name: 'Позиция' })
  const artistTitle = footer.locator('.now b')
  const firstTitle = await ui('main .song .trackText b').first().innerText()
  await ui('main .songStart').first().click()
  await visible(title('Пауза', footer))
  assert.equal(await artistTitle.innerText(), firstTitle)
  await eventually('audio playback', async () => Number(await position.inputValue()) > 0.3)
  await eventually('real server cover', () => footer.locator('.now img').evaluate(img =>
    img.src.startsWith('navmedia://cover/') && img.complete && img.naturalWidth > 0))
  const maximum = Number(await position.getAttribute('max'))
  assert.ok(maximum > 1)
  const box = await position.boundingBox()
  await position.click({ position: { x: box.width * .4, y: box.height / 2 } })
  await eventually('seek', async () => Number(await position.inputValue()) > maximum * .3)
  await title('Пауза', footer).click()
  await visible(title('Играть', footer))
  await title('Следующий трек', footer).click()
  await visible(title('Пауза', footer))
  assert.notEqual(await artistTitle.innerText(), firstTitle)
  await title('Очередь', footer).click()
  assert.equal(await dialog().locator('.mini').count(), second.tracks.length)
  await title('Убрать', dialog()).first().click()
  assert.equal(await dialog().locator('.mini').count(), second.tracks.length - 1)
  await dismiss()
  await title('Эквалайзер', footer).click()
  const before=!!process.env.AURUM_UPGRADE_FROM
  legacyEq=before&&await app.evaluate(({app})=>/^1\.[01]\./.test(app.getVersion()))
  assert.equal(await dialog().locator('.bands input').count(),legacyEq?5:8)
  const bass = dialog().getByRole('slider', { name: legacyEq?'60 Гц':'40 Гц',exact:true })
  await bass.press('ArrowUp')
  assert.notEqual(await bass.inputValue(), '0')
  await btn('Сбросить', dialog()).click()
  assert.equal(await bass.inputValue(), '0')
  if(before){
    for(let i=0;i<(legacyEq?2:4);i++)await bass.press('ArrowUp')
    assert.equal(await bass.inputValue(),'2')
  }
  if(!legacyEq){
    assert.equal(await btn('Орбита',dialog()).getAttribute('aria-pressed'),'true')
    await btn('Микро',dialog()).click()
  }
  await btn('Яркое', dialog()).click()
  await snap('04-equalizer')
  await dismiss()
  await title('Визуализатор', footer).click()
  const canvas = ui('.theater .visual canvas')
  await visible(canvas)
  await eventually('visualizer size', () => canvas.evaluate(c => c.width > 200 && c.height > 100))
  const frame = await canvas.screenshot()
  await delay(300)
  assert.notDeepEqual(await canvas.screenshot(), frame, 'Visualizer should update during playback')
  await snap('05-visualizer')
  await title('К медиатеке', footer).click()
  await nav('История')
  await rows(2)
  await nav('Главная')
  await title('Настроить волну').click()
  await btn('Открытия', dialog()).click()
  if(!legacyEq)await btn('Сейчас',dialog()).click()
  await btn('Запустить волну', dialog()).click()
  await visible(btn('Пауза', ui('.hero')))
  assert.match(await ui('.hero .mode').innerText(), /Открытия/)
  await title('Пауза', footer).click()
  await visible(btn('Продолжить', ui('.hero')))
  await position.click({ position: { x: box.width * .35, y: box.height / 2 } })
  await eventually('paused cursor', async () => Number(await position.inputValue()) > maximum * .2)
  console.log('UI OK: media, cover, seek, pause, skip, queue, EQ, changing visualization, history and personalized radio')
}

async function testPersistence(profile, first) {
  await shutdown()
  await launch(profile)
  await synced(2)
  await visible(ui('footer .now img'))
  await visible(ui('.hero .visual.ascii canvas'))
  if(process.env.AURUM_UPGRADE_FROM){
    await title('Эквалайзер',ui('footer')).click()
    assert.equal(await dialog().locator('.bands input').count(),8)
    assert.equal(await dialog().locator('.bands input').first().inputValue(),'2')
    await dismiss()
  }
  assert.equal(await ui('.hero .visual').getAttribute('data-density'),legacyEq?'fine':'micro')
  await title('Настроить волну').click()
  assert.equal(await dialog().locator('.waveStats b').first().innerText(),'1')
  const focus=legacyEq?'Баланс':'Сейчас'
  assert.equal(await btn(focus,dialog()).evaluate(b=>b.classList.contains('selected')),true)
  await dismiss()
  await visible(title('Играть', ui('footer')))
  assert.ok(Number(await ui('footer').getByRole('slider',{ name:'Позиция' }).inputValue()) > 1)
  await title('Играть', ui('footer')).click()
  await visible(title('Пауза', ui('footer')))
  await eventually('resumed audio', async () => Number(await ui('footer').getByRole('slider',{ name:'Позиция' }).inputValue()) > 5)
  await title('Пауза', ui('footer')).click()
  await title('Текст трека',ui('footer')).click()
  await visible(ui('.verseLines.timed .singing'))
  await page.keyboard.press('F11')
  await visible(ui('.fullLyrics .lyricSleeve .voxel canvas'))
  assert.equal(await ui('footer,header,.neonRail,.timeline').count(),0)
  await ui('.verseLines button').nth(1).click()
  await visible(ui('.verseLines .singing').filter({hasText:'Ещё одна строка'}))
  await page.keyboard.press('Escape')
  await visible(ui('.songWords header'))
  await eventually('remote LRC seek',async()=>Math.abs(Number(await ui('footer .timeline input').inputValue())-3.5)<.2)
  await page.keyboard.press('Escape')
  console.log('Navidrome LRC, fullscreen cover, timed line jump and return OK')
  await nav('Избранное')
  await rows(1)
  assert.equal(await ui('main .song .tag').innerText(), 'Вторая библиотека')
  const source = () => dialog().locator('.sourceRow').filter({ hasText: 'Вторая библиотека' })
  await ui('.serverSelect').click()
  await title('Отключить', source()).click()
  await dialog().waitFor({ state: 'hidden' })
  await synced(1)
  await nav('Медиатека')
  await rows(first.tracks.length)
  await ui('.serverSelect').click()
  await title('Включить', source()).click()
  await dialog().waitFor({ state: 'hidden' })
  await synced(2)
  await nav('Избранное')
  await rows(1)
  await title('Убрать из избранного', ui('main')).click()
  await rows(0)
  console.log('UI OK: encrypted profile reopened, server off/on and unlike')
}

const first = await startNavidrome()
try {
  const second = await startNavidrome()
  try {
    const profile = join(first.dir, 'ui-profile')
    await launch(profile,process.env.AURUM_UPGRADE_FROM||process.env.AURUM_TEST_EXE)
    await testLibrary(first, second)
    await testPlayback(second)
    await testPersistence(profile, first)
    assert.deepEqual(browserErrors, [])
    console.log('Aurum E2E passed')
  } catch (error) {
    await snap('failure').catch(() => {})
    if (page && !page.isClosed()) {
      console.error('UI feedback:', await ui('[role=alert],.warning,.toast').allTextContents())
    }
    if (browserErrors.length) console.error('Renderer errors:', browserErrors)
    throw error
  } finally {
    try { await shutdown() } finally { await second.close() }
  }
} finally { await first.close() }
