import assert from 'node:assert/strict'

// Simulate only the browser input device. The game still polls, renders,
// collides with scenery and advances the real flight model.
export async function testController(page, shot) {
  await page.addInitScript(() => {
    const device = {
      index: 1,
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })),
    }
    const set = (id, on) => {
      device.buttons[id] = { pressed: on, value: Number(on) }
    }
    let flight = -1
    window.pad = {
      device,
      set,
      start() {
        flight = 0
      },
    }
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [null, device.connected ? device : null],
    })
    const next = window.requestAnimationFrame.bind(window)
    let time
    window.requestAnimationFrame = (callback) =>
      next((now) => {
        if (flight < 0) return callback(now)
        time ??= now
        time += 100
        if (flight === 0) set(0, true) // A starts the flight
        if (flight === 1) {
          set(0, false)
          set(7, true)
        }
        if (flight === 61) device.axes[1] = 1
        if (flight === 101) device.axes[1] = 0
        if (flight === 111) set(5, true)
        if (flight === 113) set(5, false)
        if (flight === 501) {
          set(7, false)
          set(6, true)
          set(0, true)
        }
        flight++
        callback(time)
      })
  })
  await page.reload()
  await page.waitForSelector('#loading', { state: 'hidden' })
  const press = async (id) =>
    page.evaluate(async (id) => {
      window.pad.set(id, true)
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      window.pad.set(id, false)
      await new Promise(requestAnimationFrame)
    }, id)
  const selected = async (label) => {
    await page.locator('.pad-selected').filter({ hasText: label }).waitFor({ timeout: 3500 })
  }
  await press(13)
  await selected('Walk around')
  await shot('xbox-menu')
  await press(0)
  await page.locator('#tip').filter({ hasText: 'Y Swap tires' }).waitFor()
  await press(3)
  await page
    .locator('#route')
    .filter({ hasText: /Standard/ })
    .waitFor()
  await press(3)
  // Walk away from the wheel and back, then board.
  await page.evaluate(() => (window.pad.device.axes[1] = 1))
  await page.locator('#tip').filter({ hasText: 'Return to the plane' }).waitFor({ timeout: 5000 })
  await page.evaluate(() => (window.pad.device.axes[1] = -1))
  await page.locator('#tip').filter({ hasText: 'Swap tires' }).waitFor({ timeout: 5000 })
  await page.evaluate(() => (window.pad.device.axes[1] = 0))
  await press(2)
  await page.locator('#tip').filter({ hasText: 'RT Hold' }).waitFor()
  await press(3)
  await page.locator('#hud.pilot').waitFor()
  await press(8)
  await selected('Back')
  await shot('xbox-controls')
  await press(1)
  await page.evaluate(() => (window.pad.device.connected = false))
  await page.getByText('Paused', { exact: true }).waitFor()
  await page.evaluate(() => (window.pad.device.connected = true))
  await press(9)
  await page.locator('#overlay').waitFor({ state: 'hidden' })
  await press(9)
  await selected('Resume')
  await press(12)
  await selected('Main menu')
  await press(0)
  await selected('Start flight')
  await page.evaluate(() => window.pad.start())
  await page.locator('#overlay').waitFor({ timeout: 120000 })
  await shot('xbox-flight')
  assert.equal(await page.locator('#heading').textContent(), 'Welcome in')
  console.log('Xbox gamepad simulation passed:', await page.locator('article').innerText())
}
