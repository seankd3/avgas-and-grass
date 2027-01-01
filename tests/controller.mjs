import { hud } from './browser-pilot.mjs'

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
    // A starts the flight from the menu; then the HUD test pilot flies it with the sticks,
    // triggers and bumpers on a repeatable 100 ms-per-frame timeline.
    const next = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) =>
      next((now) => {
        if (flight === 0) set(0, true)
        if (flight === 1) {
          set(0, false)
          window.autopilot.start({ device: 'pad', runwayHalf: 205, fake: true })
        }
        if (flight >= 0 && flight < 2) flight++
        callback(now)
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
  await selected('Cold and dark')
  await press(13)
  await selected('Walk around')
  await shot('xbox-menu')
  await press(0)
  await hud(page, 'tip', /Y Swap tires/)
  await press(3)
  await hud(page, 'route', /Standard/)
  await press(3)
  // Walk away from the wheel and back, then board.
  await page.evaluate(() => (window.pad.device.axes[1] = 1))
  await hud(page, 'tip', /Return to the plane/, 5000)
  await page.evaluate(() => (window.pad.device.axes[1] = -1))
  await hud(page, 'tip', /Swap tires/, 5000)
  await page.evaluate(() => (window.pad.device.axes[1] = 0))
  await press(2)
  await hud(page, 'tip', /RT Hold/)
  // Flights are flown from the cockpit, where Y works the GPS rather than the view.
  await press(3)
  await page.locator('#hud.pilot').waitFor({ state: 'attached' })
  await press(8)
  await selected('Back')
  await shot('xbox-controls')
  await press(1)
  await page.evaluate(() => (window.pad.device.connected = false))
  await page.getByText('Paused', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.pad.device.connected = true
    window.dispatchEvent(new Event('gamepadconnected'))
  })
  await press(9)
  await page.locator('#overlay').waitFor({ state: 'hidden' })
  await press(9)
  await selected('Resume')
  await press(12)
  await selected('Main menu')
  await press(0)
  await selected('Carry on')
  // The walk left a cold aircraft. Use a fresh test career for the powered departure.
  await page.addInitScript(() => { localStorage.removeItem('gg-career') })
  await page.reload()
  await page.waitForSelector('#loading', { state: 'hidden' })
  await page.locator('#start').waitFor()
  await page.evaluate(() => window.pad.start())
  // Arriving at Otter Bar turns the job around for the flight back.
  await hud(page, 'route', /Otter Bar → Spruce Creek/, 120000)
  await page.evaluate(() => window.autopilot.stop())
  await shot('xbox-flight')
  console.log('Xbox gamepad simulation passed.')
}
