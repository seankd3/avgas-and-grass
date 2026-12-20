import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { instrumentedUrl } from '../capture/webgpu.mjs'
import { instrumentScript } from './instrument.mjs'
import { fpsStats } from './stats.mjs'

it('reports throughput over elapsed time, including skipped frames and stalls at the boundaries', () => {
  const raw = { frameIntervals: [16, 16, 64], cpuMs: [3, 4, 5, 4], durationMs: 160 }
  expect(fpsStats(raw)).toMatchObject({ mean: 25, p50: 62.5 })
  expect(fpsStats({ frameIntervals: [], cpuMs: [], durationMs: 1000 }).mean).toBe(0)
})

it('enables timing on a production URL and respects explicit frame-only measurements', () => {
  expect(instrumentedUrl('http://localhost/?post=high#flight')).toBe('http://localhost/?post=high&perf=gpu#flight')
  expect(instrumentedUrl('http://localhost/?perf=frames')).toBe('http://localhost/?perf=frames')
})

it('collects each resolved query once, skips callbacks without draws, and never duplicates the HUD average', async () => {
  let now = 10
  const record = vi.fn().mockReturnValue({ gpuMs: [8, 13] })
  const window = {
    __gg: { stage: { record }, perf: vi.fn().mockReturnValue({ gpuMs: 97 }) },
    requestAnimationFrame: fn => fn(now),
  }
  class HTMLCanvasElement {
    id = 'view'
    width = 3456
    height = 2160
    getContext() { return {} }
  }
  class GPUAdapter {
    async requestDevice() {
      return {
        queue: { writeBuffer() {}, writeTexture() {} },
        createCommandEncoder: () => ({
          beginRenderPass: () => ({ setPipeline() {}, draw() {}, drawIndexed() {} }),
        }),
      }
    }
  }
  runInNewContext(instrumentScript, { window, performance: { now: () => now }, HTMLCanvasElement, GPUAdapter })
  new HTMLCanvasElement().getContext('webgpu')
  const device = await new GPUAdapter().requestDevice()
  const draw = () => device.createCommandEncoder().beginRenderPass().draw(12)
  window.__perf.start('flight')
  for (now of [26, 42, 58, 74]) window.requestAnimationFrame(now === 42 ? () => {} : draw)
  expect(window.__perf.stop()).toMatchObject({
    durationMs: 64, totalGpuMs: [8, 13], frameIntervals: [32, 16], calls: [1, 1, 1], tris: [4, 4, 4],
    drawingBuffer: { width: 3456, height: 2160 },
  })
  expect(record.mock.calls).toEqual([[true], [false]])
  expect(window.__gg.perf).not.toHaveBeenCalled()
  record.mockReturnValue({ gpuMs: [] })
  window.__perf.start('look')
  window.requestAnimationFrame(draw)
  expect(window.__perf.stop().totalGpuMs).toEqual([])
})
