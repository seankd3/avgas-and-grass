import { hud, walkToSeat } from './browser-pilot.mjs'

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
    window.pad = { device, set }
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [null, device.connected ? device : null],
    })
  })
  await page.reload()
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 100000 })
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
  await walkToSeat(page, () => press(0), shot)
  await press(9)
  await selected('Resume')
  await press(12)
  await selected('Main menu')
  await press(0)
  await selected('Start flight')
  await press(0)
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
  await selected('Start flight')
  // Several callbacks can run before the game polls a single display frame.
  // Hold A through a poll and confirm takeoff mode before starting the pilot.
  await press(0)
  await page.waitForFunction(() => window.__gg.state().mode === 'flight')
  await page.evaluate(() => window.autopilot.start({ device: 'pad', runwayHalf: 205, fake: true }))
  // Arriving at Otter Bar turns the job around for the flight back.
  await hud(page, 'route', /Otter Bar → Spruce Creek/, 120000)
  await page.evaluate(() => window.autopilot.stop())
  await shot('xbox-flight')
  console.log('Xbox gamepad simulation passed in', await page.evaluate(() => localStorage.getItem('gg-time-0-false')), 's')
}
