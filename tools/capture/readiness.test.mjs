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

it('holds a benchmark approach outside sampling, releases it and propagates timeouts', async () => {
  const lock = vi.fn()
  const page = mockPage({ ready: () => ({ settled: false, frames: 0 }), stage: { lock } })
  page.waitForFunction.mockImplementation(() => {
    expect(lock).toHaveBeenCalledWith({ holdPlane: expect.any(Function) })
    throw Error('timeout')
  })
  await expect(prepareScenario(page, '#practice', 1200)).rejects.toThrow('timeout')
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
