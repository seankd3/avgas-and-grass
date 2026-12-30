import { PerspectiveCamera, Vector3 } from 'three'
import { stageView, VIEWS } from './scorecard.mjs'
import { afterEach, expect, it, vi } from 'vitest'
import { captureTimeout, prepareScenario, waitForScene } from './readiness.mjs'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function mockPage(gg) {
  vi.stubGlobal('window', { __gg: gg })
  return {
    evaluate: (fn, arg) => fn(arg),
    click: vi.fn(),
    waitForTimeout: vi.fn(),
    waitForFunction: vi.fn(),
  }
}

it('requires both a settled scene and the requested eye warmup, with a deadline', async () => {
  vi.stubEnv('GG_CAPTURE_TIMEOUT_MS', undefined)
  let state = { frames: 35, settled: false }
  const page = mockPage({ ready: () => state })
  await waitForScene(page, { warmup: 28 })
  const [poll, minimum, options] = page.waitForFunction.mock.calls[0]
  expect(options.timeout).toBeGreaterThan(0)
  expect(options.timeout).toBeLessThanOrEqual(120000)
  expect(poll(minimum)).toBe(false)
  state = { frames: 27, settled: true }
  expect(poll(minimum)).toBe(false)
  state.frames++
  expect(poll(minimum)).toBe(true)
})

it('lets slow hosts extend the deadline without disabling it or skipping readiness', async () => {
  const page = mockPage({ ready: () => ({ frames: 10, settled: false }) })
  vi.stubEnv('GG_CAPTURE_TIMEOUT_MS', '480000')
  await waitForScene(page)
  const [poll, minimum, options] = page.waitForFunction.mock.calls[0]
  expect(options.timeout).toBe(480000)
  expect(poll(minimum)).toBe(false)
  for (const invalid of ['-1', '0', 'Infinity', '3000000000', 'NaN']) {
    vi.stubEnv('GG_CAPTURE_TIMEOUT_MS', invalid)
    expect(captureTimeout(120000)).toBe(120000)
  }
})

it('rejects immediately when scene readiness reports a texture failure', async () => {
  const state = { frames: 0, settled: false, error: 'Terrain PBR textures failed to load' }
  const page = mockPage({ ready: () => state })
  page.waitForFunction.mockImplementation(poll => {
    expect(poll(0)).toBe(true)
  })
  await expect(waitForScene(page)).rejects.toThrow(/Terrain PBR textures failed/)
})

it('holds a benchmark approach BEFORE clicking, releases it and propagates timeouts', async () => {
  const order = []
  const lock = vi.fn(spec => order.push(spec ? 'lock' : 'unlock'))
  const page = mockPage({ ready: () => ({ settled: false, frames: 0, error: null }), stage: { lock } })
  page.click.mockImplementation(() => order.push('click'))
  page.waitForFunction.mockImplementation(() => {
    expect(lock).toHaveBeenCalledWith({ holdPlane: expect.any(Function) })
    throw Error('timeout')
  })
  await expect(prepareScenario(page, '#practice', 1200)).rejects.toThrow('timeout')
  expect(order).toEqual(['lock', 'click', 'unlock'])
  expect(lock).toHaveBeenLastCalledWith(null)
  expect(page.waitForTimeout).not.toHaveBeenCalled()
})

it('preserves warmups on comparison builds that predate ready()', async () => {
  const waitFrames = vi.fn()
  const page = mockPage({ stage: { waitFrames } })
  await waitForScene(page, { warmup: 24 })
  expect(waitFrames).toHaveBeenCalledWith(24)
  await prepareScenario(page, '#walk', 1200)
  expect(page.waitForTimeout).toHaveBeenCalledWith(1200)
  expect(page.waitForFunction).not.toHaveBeenCalled()
})

it('uses the on-foot shadow focus for ground views and the flight camera for lookouts', () => {
  expect(VIEWS['G-grove'].mode).toBe('walk')
  expect(VIEWS['G-canopy'].mode).toBe('flight')
  expect(VIEWS['A-cockpit'].mode).toBe('flight')
})

it('holds the aircraft at the ramp and resets the lookout when returning to flight', async () => {
  const lock = vi.fn(), launch = vi.fn(), aov = vi.fn()
  const plane = { x: 3, y: 9, z: 12, ground: true, heading: 0, pitch: .17, bank: 0 }
  const page = mockPage({ ready: () => ({ settled: true, frames: 24 }), plane, launch, aov, stage: { lock } })
  await stageView(page, VIEWS['G-falls'], 12, 'normal', .75)
  const view = lock.mock.calls[0][0]
  expect(launch).toHaveBeenCalledWith(0, false, 'running')
  expect(aov).toHaveBeenCalledWith('normal')
  expect(view.scale).toBe(.75)
  const held = {}
  view.holdPlane(held)
  expect(held).toMatchObject({ ...plane, speed: 0 })
  const camera = new PerspectiveCamera()
  view.afterCamera(camera)
  expect(camera.fov).toBe(56)
  expect(camera.position.toArray()).toEqual([9070, 95, -8510])
  const ray = camera.getWorldDirection(new Vector3())
  expect(ray.y).toBeCloseTo(-.117)
  expect(ray.z).toBeLessThan(-.99)
  expect(page.waitForFunction.mock.calls[0][1]).toBe(12)
  await stageView(page, VIEWS['A-cockpit'], 24)
  expect(lock.mock.calls[1][0].afterCamera).toBeUndefined()
})
