import * as T from 'three'
import { InspectorBase, type WebGPURenderer } from 'three/webgpu'
import { expect, it, vi } from 'vitest'
import { createGpuTimer, createPerfTelemetry } from './telemetry'

function mockGpu() {
  const times = new Map<string, number>()
  const renderer = {
    inspector: new InspectorBase(),
    resolveTimestampsAsync: vi.fn(async () => 900),
    backend: {
      getTimestamp: (uid: string) => times.get(uid),
      hasTimestampQuery: (uid: string) => times.has(uid),
    },
  } as unknown as WebGPURenderer
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const shadow = new T.OrthographicCamera()
  const draw = (uid: string, ms: number, depth = false) => {
    renderer.inspector.beginRender(uid, scene, depth ? shadow : camera, new T.RenderTarget())
    times.set(uid, ms)
  }
  function compute(uid: string, ms: number) {
    renderer.inspector.beginCompute(uid, {} as Parameters<InspectorBase['beginCompute']>[1])
    times.set(uid, ms)
  }
  return { renderer, draw, compute, times }
}

it('times a single WebGPU frame including nested shadow passes and ignores later commands in the batch', async () => {
  const { renderer, draw, compute } = mockGpu()
  const original = renderer.inspector
  const timer = createGpuTimer(renderer, true)
  expect(timer.beginFrame()).toBe(true)
  compute('c:1', 0.12)
  timer.phase('reflection')
  compute('c:2', 0.3)
  draw('r:1', 0.4)
  timer.phase('cabinMask')
  draw('r:2', 0.2)
  timer.phase('world')
  draw('r:3', 3)
  draw('r:4', 0.9, true)
  timer.phase('cockpit')
  draw('r:5', 1.2)
  draw('r:6', 0.6, true)
  timer.phase('postBloom')
  draw('r:7', 0.2)
  draw('r:8', 0.3)
  timer.phase('postFinish')
  draw('r:9', 2)
  timer.endFrame()
  expect(timer.beginFrame()).toBe(false)
  draw('r:later', 50)
  expect(timer.poll()).toBeNull()
  await vi.waitFor(() => expect(timer.beginFrame()).toBe(true))
  const sample = timer.poll()!
  expect(sample.passes).toMatchObject({
    cloudShadow: 0.12, waterCompute: 0.3, reflection: 0.4, cabinMask: 0.2, world: 3,
    cockpit: 1.2, cockpitShadow: 0.6, worldShadow: 0.9, postBloom: 0.5, shadow: 1.5, post: 2.5,
  })
  expect(sample.totalMs).toBeCloseTo(9.22, 5)
  expect(timer.poll()).toBeNull()
  timer.dispose()
  expect(renderer.inspector).toBe(original)
})

it('disables readbacks in ordinary play and drops incomplete frames instead of reusing stale GPU times', async () => {
  const { renderer, draw, times } = mockGpu()
  const original = renderer.inspector
  const off = createGpuTimer(renderer)
  expect(off.beginFrame()).toBe(false)
  off.endFrame()
  expect(renderer.resolveTimestampsAsync).not.toHaveBeenCalled()
  expect(renderer.inspector).toBe(original)
  const timer = createGpuTimer(renderer, true)
  timer.beginFrame()
  draw('r:1', 1.1)
  draw('r:2', 2.2)
  times.delete('r:1')
  timer.endFrame()
  await vi.waitFor(() => expect(timer.beginFrame()).toBe(true))
  expect(timer.poll()).toBeNull()
  timer.dispose()
})

it('computes rAF cadence, jitter, outside-frame gap and resets cleanly on flush', () => {
  const perf = createPerfTelemetry()
  perf.recordFrame({ rafMs: 33.3, callbackDelayMs: 8.2, cpuMs: 10.1, simMs: 1.2, worldMs: 2.3, renderMs: 6.4, liveMs: 0.2, state: 'drawn' })
  perf.recordFrame({ rafMs: 16.7, callbackDelayMs: 2.1, cpuMs: 9.0, simMs: 1.0, worldMs: 2.0, renderMs: 5.8, liveMs: 0.2, state: 'drawn' })
  perf.recordFrame({ rafMs: 33.4, callbackDelayMs: 9.4, cpuMs: 11.2, simMs: 1.3, worldMs: 2.4, renderMs: 7.3, liveMs: 0.2, state: 'drawn' })
  const out = perf.flush()
  expect(out.frames).toBe(3)
  expect(out.framesOver20ms).toBe(2)
  expect(out.rafMs.p50).toBe(33.3)
  expect(out.rafJitterMs.p50).toBe(16.6)
  expect(out.outsideMs.p50).toBe(22.2)
  expect(out.presentGapMs.p50).toBe(22.2)
  expect(out.cpuBreakdownMs.render).toBe(6.4)
  const next = perf.flush()
  expect(next.frames).toBe(0)
  perf.dispose()
})

it('counts rendered intervals separately from frozen title callbacks and bounds retained samples', () => {
  const perf = createPerfTelemetry()
  const frame = (rafMs: number, frozen = false) => perf.recordFrame({
    rafMs, callbackDelayMs: 1, cpuMs: 5, simMs: 1, worldMs: 1, renderMs: 2, liveMs: 0.1, state: frozen ? 'frozen' : 'drawn',
  })
  for (let i = 0; i < 120; i++) frame(16.7, true)
  expect(perf.flush()).toMatchObject({ drawnFrames: 0, renderedFps: 0, frozenFrames: 120 })
  frame(16.7)
  frame(20)
  frame(80)
  frame(16.7, true)
  frame(16.7)
  frame(50)
  expect(perf.flush()).toMatchObject({ frames: 6, drawnFrames: 5, renderedFps: 20, frozenFrames: 1 })
  for (let i = 0; i < 1500; i++) frame(16.7)
  expect(perf.flush().drawnFrames).toBe(1500)
  perf.dispose()
})

it('includes time blocked by the GPU without counting skipped callbacks as draws', () => {
  const perf = createPerfTelemetry()
  const tick = (state: 'backpressure' | 'drawn') => perf.recordFrame({
    state, rafMs: 10, callbackDelayMs: 1, cpuMs: 4, simMs: 1, worldMs: 2, renderMs: 1, liveMs: 0,
  })
  tick('drawn')
  tick('backpressure')
  tick('drawn')
  expect(perf.flush()).toMatchObject({ frames: 3, drawnFrames: 2, skippedFrames: 1, renderedFps: 50 })
  tick('backpressure')
  tick('backpressure')
  expect(perf.flush()).toMatchObject({ drawnFrames: 0, skippedFrames: 2, renderedFps: 0 })
  tick('drawn')
  expect(perf.flush()).toMatchObject({ drawnFrames: 1, skippedFrames: 0, renderedFps: 100 })
  perf.dispose()
})
