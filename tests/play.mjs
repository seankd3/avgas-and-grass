import { testController } from './controller.mjs'
import { hud, pilotScript } from './browser-pilot.mjs'
// Run against a local Vite server with a WebGL 2 capable browser.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
const root = process.env.BASE_URL ?? 'http://127.0.0.1:5177/'
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args:
    process.env.ANGLE === 'vulkan'
      ? [
          '--use-angle=vulkan',
          '--enable-features=Vulkan',
          '--disable-vulkan-surface',
          '--enable-gpu',
          '--ignore-gpu-blocklist',
        ]
      : process.env.DISPLAY
        ? ['--use-angle=gl', '--ozone-platform=x11', '--enable-gpu', '--ignore-gpu-blocklist']
        : ['--enable-unsafe-swiftshader'],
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
  page.setDefaultNavigationTimeout(180000)
  await page.goto(root)
  await waitForAirfield(page)
  await page.evaluate(() => document.fonts.ready)
  const shot = async (name) => page.screenshot({ path: 'artifacts/' + name + '.png' })
  if (process.env.PRACTICE) await testPractice(page, shot)
  else if (process.env.GAMEPAD) await testController(page, shot)
  else await testKeyboard(page, shot)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

// Cold shader compilation can outlast the default browser deadline.
// Loading stays a separate check from the timed takeoff and landing.
async function waitForAirfield(page) {
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 180000 })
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
  // Set up a repeatable walkaround angle at the right main wheel.
  // The normal focus picker, key handler and contact solver perform both swaps.
  await page.evaluate(async () => {
    const { anchors } = await import('/src/player/anchors.ts')
    const { body } = await import('/src/player/body.ts')
    const { altitude } = await import('/src/land.ts')
    const { aircraftModel, camera, onFoot } = window.__gg
    const wheel = aircraftModel.root.localToWorld(camera.position.clone().set(...anchors.wheels[1]))
    const state = onFoot.snapshot()
    const x = wheel.x + 1.25, z = wheel.z + .45
    const y = altitude(x, z)
    state.feet = [x, y, z]
    state.yaw = Math.atan2(wheel.x - x, z - wheel.z)
    state.pitch = Math.atan2(wheel.y - (y + body.standing - body.eye), Math.hypot(x - wheel.x, z - wheel.z))
    onFoot.restore(state)
  })
  await hud(page, 'tip', /E Swap tires/)
  await shot('tundra')
  await key('e')
  await hud(page, 'route', /Standard/)
  await shot('inspect')
  await key('e')
  await hud(page, 'route', /Tundra/)
  // Walk around starts cold and dark. Use the running start for takeoff.
  await key('Escape')
  await page.getByText('Main menu', { exact: true }).click()
  await page.click('#start')
  await hud(page, 'instruments', /kt/)
  await key('h')
  await page.getByText('Throttle up / down').waitFor()
  await key('Escape')
  await page.keyboard.down('w')
  await hud(page, 'tip', /pull up to take off/i, 90000)
  await page.keyboard.up('w')
  // In the cockpit E also works the control under the aim dot, so fly the keyboard rudder from
  // the chase view.
  await key('c')
  // The stick moves the elevator, so lift off the way a pilot does: hold the runway heading with
  // rudder and ease back near 40 kt.
  await page.evaluate(() => window.autopilot.start({ device: 'keys', runwayHalf: 205 }))
  await hud(page, 'tip', /nose up/i, 90000)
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
    const gl = document.querySelector('canvas').getContext('webgl2')
    const renderer = gl.getParameter(
      gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL,
    )
    const times = []
    const start = await new Promise(requestAnimationFrame)
    let last = start
    while (last - start < 4000) {
      const now = await new Promise(requestAnimationFrame)
      times.push(now - last)
      last = now
    }
    return { renderer, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, times }
  })
  await writeFile('artifacts/frames.json', JSON.stringify(metrics))
  console.log(
    metrics.renderer,
    metrics.times.length,
    'frames in',
    metrics.times.reduce((a, b) => a + b, 0),
    'ms',
  )
  // Arriving at Otter Bar turns the job around for the flight back.
  await hud(page, 'route', /Otter Bar → Spruce Creek/, 180000)
  await page.evaluate(() => window.autopilot.stop())
  await shot('arrived')
  await page.keyboard.down('w')
  await page.waitForFunction(() => document.querySelector('#instruments div').textContent.match(/[1-9]/))
  await page.keyboard.up('w')
  await key('r')
  // Restart stays within practice, even after turning the route around.
  await page.waitForFunction(() => window.__gg.state().practice && !window.__gg.plane.ground)
  await key('Escape')
  await page.getByText('Practice log', { exact: true }).click()
  assert.match(await page.locator('#detail').textContent(), /Otter Bar.*threshold/)
  await key('Escape')
  await page.getByText('Main menu', { exact: true }).click()
  // Fly the whole route on a repeatable timeline: every frame advances the game by 100 ms while
  // keeping every render and collision lookup, independent of host scheduling and GPU load.
  await page.reload()
  await waitForAirfield(page)
  await page.click('#start')
  await key('c')
  await page.evaluate(() => window.autopilot.start({ device: 'keys', runwayHalf: 205, fake: true }))
  await hud(page, 'route', /Otter Bar → Spruce Creek/, 360000)
  await page.evaluate(() => window.autopilot.stop())
  await shot('full-route')
  console.log('Full flight passed in', await page.evaluate(() => localStorage.getItem('gg-time-0-false')), 's')
  console.log('Walk, both tire swaps, takeoff, practice, landing, return and reset passed.')
}

// Use the development inspection handle only to observe state and force a
// repeatable accident. Navigate the interface with the same buttons as a pilot.
async function testPractice(page, shot) {
  const choose = name => page.locator('#options').getByText(name, { exact: true }).click()
  const detail = () => page.locator('#detail').textContent()
  const fuel = () => page.evaluate(() => window.__gg.systems.fuel.left)
  const airborne = () => page.waitForFunction(() => !window.__gg.plane.crash && window.__gg.plane.time > 0.1)
  await page.click('#settings')
  await choose('Flight hardware')
  await shot('hardware')
  await choose('Back')
  await choose('Back')
  const original = await fuel()
  await page.click('#practice')
  await airborne()
  await page.keyboard.press('Escape')
  await choose('Flight review')
  assert.match(await detail(), /Otter Bar/)
  await shot('flight-review')
  await choose('Back')
  await choose('Flight service')
  await choose('Weather report')
  assert.match(await detail(), /Otter Bar/)
  await choose('Back')
  await choose('Nearest strips')
  await shot('nearest')
  await page.locator('#options button').nth(1).click()
  assert.match(await detail(), /Spruce Creek/)
  await choose('Back')
  await choose('Set up a final')
  await choose('Next strip')
  await choose('Change weather')
  await choose('Cut ignition')
  await shot('final')
  await choose('Begin approach')
  await airborne()
  assert.equal(await page.evaluate(() => window.__gg.cockpitControls.state.mags), 'OFF')
  await page.evaluate(() => {
    window.__gg.plane.crash = 'Practice test'
    window.__gg.systems.fuel.left = 2
  })
  await page.getByRole('heading', { name: 'Practice test' }).waitFor()
  await choose('Practice log')
  assert.match(await detail(), /Tamarack.*Practice test/)
  await choose('Back')
  await choose('Refly approach')
  await choose('From the start')
  await airborne()
  assert.ok(await fuel() > 2)
  await page.keyboard.press('Escape')
  const download = page.waitForEvent('download')
  await choose('Export flight data')
  const data = JSON.parse(await readFile(await (await download).path(), 'utf8'))
  assert.equal(data.field.name, 'Tamarack')
  assert.equal(data.switches.mags, 'OFF')
  assert.ok(data.samples.length)
  await choose('Main menu')
  assert.equal(await fuel(), original)
  await page.click('#start')
  await page.keyboard.press('Escape')
  await choose('Flight service')
  await choose('Beacon search')
  await choose('Forest')
  assert.match(await detail(), /Search square/)
  await shot('beacon')
  await choose('End exercise')
  await choose('Back')
  await choose('Main menu')
}
