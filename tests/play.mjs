import { testController } from './controller.mjs'
import { hud, pilotScript } from './browser-pilot.mjs'
// Run against a local Vite server with a WebGL 2 capable browser.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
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
  if (process.env.GAMEPAD) await testController(page, shot)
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
  assert.equal(await page.locator('#practice').count(), 0)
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
  await page.locator('#resume').waitFor()
  assert.equal(await page.locator('#start:visible, #cold:visible, #walk:visible').count(), 0)
  // Start an independent flight in the test's private browser.
  await page.addInitScript(() => { localStorage.removeItem('gg-career') })
  await page.reload()
  await waitForAirfield(page)
  await page.click('#start')
  await key('Escape')
  const options = page.locator('#options')
  assert.doesNotMatch(await options.innerText(), /restart|practice|refly|review|analysis/i)
  await options.getByText('Flight service').click()
  assert.doesNotMatch(await options.innerText(), /search|beacon/i)
  await options.getByText('Nearest strips').click()
  await options.getByText('Back').click()
  await options.getByText('Back').click()
  await key('Escape')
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
  const flight = () => page.evaluate(() => {
    const { plane, systems } = window.__gg
    return [plane.x, plane.y, plane.z, systems.fuel.left, systems.fuel.right]
  })
  const before = await flight()
  await key('r')
  assert.deepEqual(await flight(), before)
  await page.getByText('Main menu').click()
  await page.click('#resume')
  await page.getByText('Paused', { exact: true }).waitFor()
  assert.deepEqual(await flight(), before)
  await key('Escape')
  await key('r')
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
  console.log('Walk, tire swaps, takeoff, resume and landing passed.')
}
