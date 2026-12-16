import { afterEach, expect, it, vi } from 'vitest'
import { prepareScenario, waitForScene } from './readiness.mjs'

afterEach(() => vi.unstubAllGlobals())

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
