import { testController } from './controller.mjs'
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
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(root)
  await page.waitForSelector('#loading', { state: 'hidden' })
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
  await page.click('#walk')
  await key('t')
  await page
    .locator('#route')
    .filter({ hasText: /Standard/ })
    .waitFor()
  await shot('inspect')
  await key('t')
  await key('f')
  await page.locator('#instruments').waitFor()
  await key('h')
  await page.getByText('Throttle up / down').waitFor()
  await key('Escape')
  await page.keyboard.down('w')
  await page.getByText(/pull up to take off/i).waitFor()
  await page.keyboard.up('w')
  await page.keyboard.down('ArrowDown')
  await page
    .locator('#tip')
    .filter({ hasText: /nose up/i })
    .waitFor()
  await page.waitForTimeout(1500)
  await page.keyboard.up('ArrowDown')
  await shot('departure')
  await key('Escape')
  await page.locator('#options').getByText('Controls').click()
  await page.getByText('Back', { exact: true }).click()
  await page.getByText('Paused', { exact: true }).waitFor()
  await page.getByText('Main menu').click()
  await page.click('#practice')
  await page.keyboard.down('s')
  await page.keyboard.down('Space')
  await shot('approach')
  await key('c')
  await shot('panel')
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
  await key('c')
  await page.getByText('Welcome in').waitFor({ timeout: 80000 })
  await page.keyboard.up('s')
  await page.keyboard.up('Space')
  await shot('arrived')
  await page.getByText('Fly back').click()
  await page.getByText(/Otter Bar → Spruce Creek/).waitFor()
  await page.keyboard.down('w')
  await page.waitForFunction(() => document.querySelector('#instruments div').textContent.match(/[1-9]/))
  await page.keyboard.up('w')
  await key('r')
  await page.waitForFunction(
    () =>
      document.querySelector('#instruments div').textContent.endsWith('0 kt') &&
      !document.querySelector('#instruments div').textContent.match(/[1-9]/),
  )
  // Feed the real browser loop a repeatable timeline. Keep every render and
  // collision lookup while removing dependence on host scheduling and GPU load.
  await page.addInitScript(() => {
    const next = window.requestAnimationFrame.bind(window)
    let time
    let frame = 0
    let flying = false
    function input(code, down) {
      window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }))
    }
    window.requestAnimationFrame = (callback) =>
      next((now) => {
        time ??= now
        time += 100
        if (flying) {
          if (frame === 0) input('KeyW', true)
          if (frame === 60) input('ArrowDown', true)
          if (frame === 100) input('ArrowDown', false)
          if (frame === 110) input('KeyE', true)
          if (frame === 112) input('KeyE', false)
          if (frame === 500) {
            input('KeyW', false)
            input('KeyS', true)
            input('Space', true)
          }
          frame++
        }
        callback(time)
      })
    document.addEventListener('click', (event) => {
      if (event.target.closest('#start')) flying = true
    })
  })
  await page.reload()
  await page.click('#start')
  await page.locator('#overlay').waitFor({ timeout: 120000 })
  await shot('full-route')
  assert.equal(await page.locator('#heading').textContent(), 'Welcome in')
  console.log('Full flight passed:', await page.locator('article').innerText())
  console.log('Walk, swap, board, takeoff, practice, landing, return and reset passed.')
}
