import { afterEach, expect, it, vi } from 'vitest'
import { watchGpuDevice } from './gpu'

function mockDevice() {
  let lose!: (reason: GPUDeviceLostReason) => void
  const lost = new Promise(resolve => { lose = reason => resolve({ reason }) })
  const device = Object.assign(new EventTarget(), { lost }) as unknown as GPUDevice
  const report = (error: Error) => device.dispatchEvent(Object.assign(new Event('uncapturederror'), { error }))
  return { device, report, lose }
}

afterEach(() => vi.unstubAllGlobals())

it('stops once on typed memory exhaustion, preserving other GPU diagnostics', async () => {
  class MemoryFault extends Error {}
  vi.stubGlobal('GPUOutOfMemoryError', MemoryFault)
  const { device, report, lose } = mockDevice()
  const failed = vi.fn(), diagnostic = vi.fn()
  device.addEventListener('uncapturederror', diagnostic)
  watchGpuDevice(device, failed)
  report(new Error('GPUOutOfMemoryError'))
  expect(failed).not.toHaveBeenCalled()
  report(new MemoryFault())
  report(new MemoryFault())
  lose('unknown')
  await device.lost
  expect(failed.mock.calls).toEqual([['out-of-memory']])
  expect(diagnostic).toHaveBeenCalledTimes(3)
})

it('does not treat a deliberate shutdown as a graphics failure', async () => {
  const { device, lose } = mockDevice()
  const failed = vi.fn()
  watchGpuDevice(device, failed)
  lose('destroyed')
  await device.lost
  expect(failed).not.toHaveBeenCalled()
})

it('reports loss only to the current game and remembers it across a live code swap', async () => {
  const { device, lose } = mockDevice()
  const prior = vi.fn(), current = vi.fn(), next = vi.fn()
  const dispose = watchGpuDevice(device, prior)
  const stop = watchGpuDevice(device, current)
  dispose()
  lose('unknown')
  await device.lost
  expect(prior).not.toHaveBeenCalled()
  expect(current.mock.calls).toEqual([['lost']])
  stop()
  watchGpuDevice(device, next)
  expect(next.mock.calls).toEqual([['lost']])
})
