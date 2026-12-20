import { testController } from './controller.mjs'
import { hud, pilotScript, walkToSeat } from './browser-pilot.mjs'
// Run against a local Vite server with a WebGPU capable browser.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
const root = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5177/')
if (!root.searchParams.has('perf')) root.searchParams.set('perf', 'frames')
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/lib/chromium/chromium',
  args: [
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan,WebGPU',
    '--use-gl=angle',
    '--use-angle=vulkan',
    '--disable-vulkan-surface',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
  ],
})
try {
  await mkdir('artifacts', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: 'dark' })
  // A test pilot that flies from the HUD through the keyboard or the virtual gamepad.
  await page.addInitScript({ content: pilotScript })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(root.href)
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 100000 })
  await page.evaluate(() => document.fonts.ready)
  const shot = async (name) => page.screenshot({ path: 'artifacts/' + name + '.png' })
  if (process.env.GAMEPAD) await testController(page, shot)
  else await testKeyboard(page, shot)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

async function testKeyboard(page, shot) {
  const key = async (k) => page.keyboard.press(k)
  await shot('menu')
  const desktop = page.viewportSize()
  for (const [width, height] of [
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height })
    const menu = await page.locator('.actions').boundingBox()
    const title = await page.locator('#hero h1').boundingBox()
    assert.ok(title.y >= 0 && title.y + title.height <= menu.y)
    assert.ok(menu.x >= 0 && menu.x + menu.width <= width && menu.y + menu.height <= height)
    await shot('menu-' + width)
  }
  await page.setViewportSize(desktop)
  await page.click('#home .help')
  const manual = page.locator('#overlay article')
  await manual.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  const bounds = await manual.boundingBox()
  const labels = await manual.locator('#detail p:first-child').boundingBox()
  const back = manual.getByRole('button', { name: 'Back', exact: true })
  const button = await back.boundingBox()
  assert.ok(Math.abs(labels.y - bounds.y) <= 2 && labels.y + labels.height < button.y)
  assert.ok(button.y + button.height <= bounds.y + bounds.height)
  await back.click()
  await page.click('#home .help')
  assert.equal(await manual.evaluate((el) => el.scrollTop), 0)
  await key('Escape')
  await page.click('#walk')
  await walkToSeat(page, () => key('e'), shot)
  // Walking up leaves the plane cold. Start the powered takeoff scenario.
  await key('Escape')
  await page.getByText('Main menu').click()
  await page.click('#start')
  await hud(page, 'tip', /Hold to throttle/)
  await key('h')
  await page.getByText('Throttle up / down').waitFor()
  await key('Escape')
  await page.keyboard.down('w')
  await hud(page, 'tip', /pull up to take off/i)
  await page.keyboard.up('w')
  // In the cockpit E also works the control under the aim dot, so fly the keyboard rudder from
  // the chase view.
  await key('c')
  // The stick moves the elevator, so lift off the way a pilot does: hold the runway heading with
  // rudder and ease back near 40 kt.
  await page.evaluate(() => window.autopilot.start({ device: 'keys', runwayHalf: 205 }))
  await hud(page, 'tip', /nose up/i)
  await page.waitForTimeout(1500)
  await page.evaluate(() => window.autopilot.stop())
  await shot('departure')
  await key('Escape')
  await page.locator('#options').getByText('Controls').click()
  await page.getByText('Back', { exact: true }).click()
  await page.getByText('Paused', { exact: true }).waitFor()
  await page.getByText('Main menu').click()
  await page.click('#practice')
  await shot('approach')
  await key('c')
  await page.evaluate(() => window.autopilot.start({ device: 'keys', runwayHalf: 205 }))
  await shot('chase')
  const metrics = await page.evaluate(async () => {
    const game = window.__gg
    const { domElement: canvas, info, backend } = game.renderer
    const device = backend.device.adapterInfo
    const renderer = device.description || [device.vendor, device.architecture, device.device].filter(Boolean).join(' ')
    const times = []
    // Animation callbacks keep running when the GPU is busy or the menu
    // is frozen. Only count frames in which the renderer submitted work.
    await new Promise(requestAnimationFrame)
    const start = performance.now()
    let last = start, calls = info.render.calls
    game.stage.record(true)
    while (performance.now() - start < 4000) {
      await new Promise(requestAnimationFrame)
      const { mode, modal } = game.state()
      if (mode !== 'flight' || modal) throw new Error('Flight stopped during the frame test')
      if (calls === info.render.calls) continue
      calls = info.render.calls
      const now = performance.now()
      times.push(now - last)
      last = now
    }
    const drawn = game.stage.record(false).cpuMs.length
    return { renderer: `WebGPU (${renderer})`, width: canvas.width, height: canvas.height, times, drawn }
  })
  assert.ok(metrics.drawn > 0)
  assert.equal(metrics.times.length, metrics.drawn)
  await writeFile('artifacts/frames.json', JSON.stringify(metrics))
  console.log(
    metrics.renderer,
    metrics.times.length,
    'frames in',
    metrics.times.reduce((a, b) => a + b, 0),
    'ms',
  )
  // Arriving at Otter Bar turns the job around for the flight back.
  await hud(page, 'route', /Otter Bar → Spruce Creek/, 80000)
  await page.evaluate(() => window.autopilot.stop())
  await shot('arrived')
  await page.keyboard.down('w')
  await page.waitForFunction(() => document.querySelector('#instruments div').textContent.match(/[1-9]/))
  await page.keyboard.up('w')
  await key('r')
  await page.waitForFunction(
    () =>
      document.querySelector('#instruments div').textContent.endsWith('0 kt') &&
      !document.querySelector('#instruments div').textContent.match(/[1-9]/),
  )
  // Fly the whole route on a repeatable timeline: every frame advances the game by 100 ms while
  // keeping every render and collision lookup, independent of host scheduling and GPU load.
  await page.reload()
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 100000 })
  await page.click('#start')
  await key('c')
  await page.evaluate(() => window.autopilot.start({ device: 'keys', runwayHalf: 205, fake: true }))
  await hud(page, 'route', /Otter Bar → Spruce Creek/, 120000)
  await page.evaluate(() => window.autopilot.stop())
  await shot('full-route')
  console.log('Full flight passed in', await page.evaluate(() => localStorage.getItem('gg-time-0-false')), 's')
  console.log('Walk, swap, board, takeoff, practice, landing, return and reset passed.')
}
