#!/usr/bin/env node
// Close-ups the fixed scorecard views never reach: the dog, large animals,
// the hangar interior, the lit cockpit at night and the vehicle workshop.
//   node tools/capture/portraits.mjs --url http://127.0.0.1:5177/ --out artifacts/portraits
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { captureTimeout, waitForScene } from './readiness.mjs'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? fallback : process.argv[i + 1]
}
const url = arg('url', 'http://127.0.0.1:5177/'), out = arg('out', 'artifacts/portraits')
const only = arg('only', 'dog,wildlife,hangar,night,workshop').split(',')
const timeout = captureTimeout(180000)
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
  args: ['--use-gl=angle', `--use-angle=${process.env.ANGLE ?? 'gl-egl'}`, '--enable-gpu', '--ignore-gpu-blocklist'],
})
const open = async (path = '') => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, colorScheme: 'dark' })
  page.on('pageerror', (e) => console.error('pageerror', e.message))
  page.on('console', (m) => m.type() === 'error' && console.error('console', m.text()))
  await page.goto(new URL(path, url).href, { waitUntil: 'domcontentloaded', timeout })
  return page
}
try {
  if (only.some((name) => name !== 'workshop')) {
    const page = await open()
    await page.waitForFunction(() => !!window.__gg?.stage, undefined, { timeout })
    await page.evaluate(() => window.__gg.launch(0, false, 'running'))
    // Orbit a live subject, or hold a fixed eye: [x, height above ground, z, heading, pitch].
    const shoot = async (name, { hour = 14, mode = 'walk', cockpit = false, eye, orbit, lights = false, gaze = [0, 0, 84] }) => {
      await page.evaluate(async ({ hour, mode, cockpit, eye, orbit, gaze }) => {
        const gg = window.__gg, { altitude } = await import('/src/land.ts')
        const hold = { x: gg.plane.x, y: gg.plane.y, z: gg.plane.z }
        const subject = () => orbit.dog ? gg.dog.mesh.getWorldPosition(gg.dog.mesh.position.clone()) : gg.wildlife.nearestDanger(gg.camera.position, 900)
        let found = orbit && subject()?.clone()
        gg.stage.lock({
          mode, cockpit, hour, preset: 'clear', scale: 1, fixedDt: 1 / 60, gaze,
          holdPlane(p) { Object.assign(p, hold, { speed: 0, vy: 0, crash: false }) },
          afterCamera: eye || orbit ? (camera) => {
            camera.fov = orbit ? 32 : 60
            camera.updateProjectionMatrix()
            if (orbit) {
              found = subject() ?? found
              const { distance, height, bearing } = orbit
              const x = found.x + Math.sin(bearing) * distance, z = found.z + Math.cos(bearing) * distance
              camera.position.set(x, Math.max(altitude(x, z) + .4, found.y + height), z)
              camera.lookAt(found.x, found.y + height * .7, found.z)
            } else {
              const [x, y, z, heading, pitch] = eye
              camera.position.set(x, altitude(x, z) + y, z)
              camera.rotation.set(pitch * Math.PI / 180, -heading * Math.PI / 180, 0, 'YXZ')
            }
            camera.updateMatrixWorld()
          } : undefined,
        })
      }, { hour, mode, cockpit, eye, orbit, gaze })
      if (lights) await page.keyboard.press('l')
      await waitForScene(page, { warmup: 90 })
      await page.screenshot({ path: join(out, `${name}.png`) })
      console.log(name)
    }
    if (only.includes('dog')) await shoot('dog', { orbit: { dog: true, distance: 2.6, height: .55, bearing: .7 } })
    if (only.includes('hangar')) {
      await shoot('hangar', { eye: [-24, 1.65, -9, 262, -4] })
      await shoot('hangar-out', { eye: [-38, 1.65, -9, 82, -2] })
    }
    if (only.includes('night')) await shoot('night-cockpit', { mode: 'flight', cockpit: true, hour: 22.5, gaze: [0, -.2, 84] })
    if (only.includes('wildlife')) {
      // Animals stream in around a walking pilot. Give them time to arrive.
      await page.evaluate(() => window.__gg.stage.lock({ mode: 'walk', cockpit: false, hour: 14, preset: 'clear', scale: 1, fixedDt: 1 / 60, holdPlane() {} }))
      await page.waitForFunction(() => window.__gg.wildlife.nearestDanger(window.__gg.camera.position, 900), undefined, { timeout })
      await shoot('wildlife', { orbit: { distance: 9, height: 1.5, bearing: .8 } })
      await shoot('wildlife-side', { orbit: { distance: 7, height: 1.2, bearing: 2.4 } })
    }
    await page.close()
  }
  if (only.includes('workshop')) {
    const page = await open('workshop.html')
    await page.waitForSelector('#list button', { timeout })
    await page.waitForTimeout(6000)
    await page.screenshot({ path: join(out, 'workshop.png') })
    console.log('workshop')
  }
} finally {
  await browser.close()
}
