import * as T from 'three'
import { expect, it } from 'vitest'
import { createFrameClock, createGpuTimer, createPerfTelemetry } from './telemetry'

function mockGl(durationsNs: number[]) {
  let nextId = 1
  let open: number | null = null
  let ready = false
  let disjoint = false
  const results = new Map<number, number>()
  const deleted: number[] = []
  const ext = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb }
  const gl = {
    QUERY_RESULT_AVAILABLE: 0x8867,
    QUERY_RESULT: 0x8866,
    getExtension: (name: string) => (name === 'EXT_disjoint_timer_query_webgl2' ? ext : null),
    getParameter: (pname: number) => (pname === ext.GPU_DISJOINT_EXT ? disjoint : 0),
    createQuery: () => ({ id: nextId++ }),
    beginQuery: (_target: number, q: { id: number }) => {
      if (open !== null) throw new Error('nested TIME_ELAPSED query')
      open = q.id
      results.set(q.id, durationsNs[q.id - 1] ?? 1_000_000)
    },
    endQuery: () => {
      if (open === null) throw new Error('endQuery without beginQuery')
      open = null
    },
    getQueryParameter: (q: { id: number }, pname: number) =>
      pname === 0x8867 ? ready : results.get(q.id) ?? 0,
    deleteQuery: (q: { id: number }) => {
      deleted.push(q.id)
    },
    blitFramebuffer: () => {},
  }
  return {
    gl,
    deleted,
    setReady: (v: boolean) => (ready = v),
    setDisjoint: (v: boolean) => (disjoint = v),
  }
}

it('splits one frame into non-overlapping per-pass GPU queries and restores renderer hooks', () => {
  const { gl, deleted, setReady } = mockGl([
    500_000,   // reflection (0.5 ms)
    1_200_000, // worldOpaque initial
    800_000,   // worldShadow
    2_000_000, // worldOpaque draw
    1_500_000, // foliage
    600_000,   // water
    1_100_000, // volumetrics
    400_000,   // worldResolve
    300_000,   // postAo
    200_000,   // postBloom
    400_000,   // postFinish
    700_000,   // cockpit
    300_000,   // cockpitShadow
    1_000_000, // cockpit draw
  ])
  const origShadow = () => {}
  const origDirect = () => {}
  const renderer = {
    getContext: () => gl,
    shadowMap: { render: origShadow },
    renderBufferDirect: origDirect,
  } as unknown as T.WebGLRenderer
  const timer = createGpuTimer(renderer, true)
  expect(timer.supported).toBe(true)
  expect(timer.beginFrame()).toBe(true)
  timer.phase('reflection')
  timer.phase('world')
  ;(renderer.shadowMap as unknown as { render: () => void }).render()
  const drawOrder = (order: number) =>
    renderer.renderBufferDirect(
      new T.PerspectiveCamera(),
      new T.Scene(),
      new T.BufferGeometry(),
      new T.MeshBasicMaterial(),
      Object.assign(new T.Mesh(), { renderOrder: order }),
      null as unknown as T.GeometryGroup,
    )
  drawOrder(1) // worldOpaque
  drawOrder(2) // foliage
  drawOrder(3) // water
  drawOrder(5) // volumetrics
  ;(gl.blitFramebuffer as unknown as () => void)() // worldResolve
  timer.phase('postAo')
  timer.phase('postBloom')
  timer.phase('postFinish')
  timer.phase('cockpit')
  ;(renderer.shadowMap as unknown as { render: () => void }).render()
  drawOrder(0)
  timer.endFrame()
  // Second frame skipped while first batch is pending.
  expect(timer.beginFrame()).toBe(false)
  expect(timer.poll()).toBeNull()
  setReady(true)
  const sample = timer.poll()!
  expect(sample.passes.reflection).toBeCloseTo(0.5, 5)
  expect(sample.passes.worldShadow).toBeCloseTo(0.8, 5)
  expect(sample.passes.cockpitShadow).toBeCloseTo(0.3, 5)
  expect(sample.passes.shadow).toBeCloseTo(1.1, 5)
  expect(sample.passes.worldOpaque).toBeCloseTo(3.2, 5)
  expect(sample.passes.foliage).toBeCloseTo(1.5, 5)
  expect(sample.passes.water).toBeCloseTo(0.6, 5)
  expect(sample.passes.volumetrics).toBeCloseTo(1.1, 5)
  expect(sample.passes.worldResolve).toBeCloseTo(0.4, 5)
  expect(sample.passes.post).toBeCloseTo(0.9, 5)
  expect(sample.passes.cockpit).toBeCloseTo(1.7, 5)
  expect(sample.totalMs).toBeCloseTo(11.0, 5)
  expect(deleted.length).toBeGreaterThan(10)
  timer.dispose()
  expect((renderer.shadowMap as unknown as { render: unknown }).render).toBe(origShadow)
  expect(renderer.renderBufferDirect).toBe(origDirect)
})

it('computes rAF cadence, jitter, outside-frame gap and resets cleanly on flush', () => {
  const perf = createPerfTelemetry()
  perf.recordFrame({ rafMs: 33.3, callbackDelayMs: 8.2, cpuMs: 10.1, simMs: 1.2, worldMs: 2.3, renderMs: 6.4, liveMs: 0.2, frozen: false })
  perf.recordFrame({ rafMs: 16.7, callbackDelayMs: 2.1, cpuMs: 9.0, simMs: 1.0, worldMs: 2.0, renderMs: 5.8, liveMs: 0.2, frozen: false })
  perf.recordFrame({ rafMs: 33.4, callbackDelayMs: 9.4, cpuMs: 11.2, simMs: 1.3, worldMs: 2.4, renderMs: 7.3, liveMs: 0.2, frozen: false })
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

it('uses a single aggregate query without renderer hooks by default and bounds unflushed telemetry', () => {
  const { gl, deleted, setReady } = mockGl([4_200_000])
  const origShadow = () => {}
  const origDirect = () => {}
  const origBlit = gl.blitFramebuffer
  const renderer = {
    getContext: () => gl,
    shadowMap: { render: origShadow },
    renderBufferDirect: origDirect,
  } as unknown as T.WebGLRenderer
  const timer = createGpuTimer(renderer)
  expect((renderer.shadowMap as unknown as { render: unknown }).render).toBe(origShadow)
  expect(renderer.renderBufferDirect).toBe(origDirect)
  expect(gl.blitFramebuffer).toBe(origBlit)
  expect(timer.beginFrame()).toBe(true)
  timer.phase('world')
  timer.phase('cockpit')
  timer.endFrame()
  setReady(true)
  const sample = timer.poll()!
  expect(sample.totalMs).toBeCloseTo(4.2, 5)
  expect(deleted).toHaveLength(1)
  timer.dispose()

  const perf = createPerfTelemetry()
  for (let i = 0; i < 1500; i++) {
    perf.recordGpu(sample)
    perf.recordFrame({ rafMs: 16.7, callbackDelayMs: 1, cpuMs: 5, simMs: 1, worldMs: 1, renderMs: 2, liveMs: 0.1, frozen: false })
  }
  const out = perf.flush()
  expect(out.gpuSamples).toBeLessThanOrEqual(600)
  perf.dispose()
})

it('does not count the time a hidden tab was away as a hitch', () => {
  const page = Object.assign(new EventTarget(), { hidden: false })
  const clock = createFrameClock(page as unknown as Document)
  const perf = createPerfTelemetry()
  const draw = (now: number) => perf.recordFrame({
    rafMs: clock.tick(now), callbackDelayMs: 0, cpuMs: 5, simMs: 1, worldMs: 1, renderMs: 1, liveMs: 0, frozen: false,
  })
  const hide = (hidden: boolean) => ((page.hidden = hidden), page.dispatchEvent(new Event('visibilitychange')))
  draw(1000)
  for (let i = 1; i <= 10; i++) draw(1000 + i * 16)
  perf.flush()
  hide(true)
  hide(false)
  draw(61000)
  draw(61016)
  draw(61066) // a real hitch still counts
  expect(perf.flush()).toMatchObject({ framesOver35ms: 1, rafMs: { max: 50 } })
  clock.dispose()
})
