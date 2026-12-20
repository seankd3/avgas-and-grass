import { InspectorBase, type Camera, type Scene, type WebGPURenderer } from 'three/webgpu'
import { getGpuMeta } from './gpu'

// One timestamp per WebGPU render or compute pass. The opaque landscape,
// water and foliage share a render pass and cannot be timed separately.
const GPU_PASSES = [
  'cloudShadow', 'reflection', 'waterCompute', 'volumetrics', 'cabinMask',
  'worldShadow', 'world', 'cockpitShadow', 'cockpit', 'postAo', 'postBloom', 'postFinish',
] as const
export type GpuPass = typeof GPU_PASSES[number]
export type GpuPassTotals = Record<GpuPass, number> & { shadow: number; post: number; total: number }
export type GpuFrameSample = { totalMs: number; passes: GpuPassTotals }

function round1(n: number) {
  return Math.round(n * 10) / 10
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function summary(samples: number[], digits: 1 | 2 = 1) {
  if (!samples.length) return { p50: 0, p95: 0, max: 0 }
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))]
  const r = digits === 2 ? round2 : round1
  return { p50: r(at(0.5)), p95: r(at(0.95)), max: r(sorted[sorted.length - 1]) }
}

export type GpuTimer = {
  readonly supported: boolean
  poll(): GpuFrameSample | null
  beginFrame(): boolean
  phase(name: GpuPass): void
  endFrame(): void
  dispose(): void
}

// These are public Three backend methods missing from the current type declarations.
type TimestampReader = {
  hasTimestampQuery(uid: string): boolean
  getTimestamp(uid: string): number
}

class PassInspector extends InspectorBase {
  active = false
  pass: GpuPass = 'cloudShadow'
  readonly passes = new Map<string, GpuPass>()

  override beginCompute(uid: string) {
    if (this.active) this.passes.set(uid, this.pass === 'reflection' ? 'waterCompute' : this.pass)
  }

  override beginRender(uid: string, scene: Scene, camera: Camera) {
    if (!this.active) return
    // The directional shadow map uses an orthographic camera nested
    // inside the world, mirror or cabin draw. Fullscreen quads do too.
    const shadow = scene.isScene && 'isOrthographicCamera' in camera
    const pass = shadow ? this.pass === 'cockpit' ? 'cockpitShadow' : 'worldShadow' : this.pass
    this.passes.set(uid, pass)
  }
}

export function createGpuTimer(renderer: WebGPURenderer, detailed = false): GpuTimer {
  const backend = renderer.backend as unknown as TimestampReader
  if (!detailed || getGpuMeta(renderer)?.hasTimestampQuery === false ||
      !backend?.getTimestamp || !backend.hasTimestampQuery || !renderer.resolveTimestampsAsync) {
    return {
      supported: false,
      poll: () => null,
      beginFrame: () => false,
      phase() {},
      endFrame() {},
      dispose() {},
    }
  }

  const previous = renderer.inspector
  const inspector = new PassInspector()
  renderer.inspector = inspector
  let inFlight = false
  let disposed = false
  let latest: GpuFrameSample | null = null

  async function resolve() {
    try {
      // Three can return an entire batch. Keep only the UIDs captured
      // during this frame, excluding intervening frames and stale results.
      await Promise.all([renderer.resolveTimestampsAsync('render'), renderer.resolveTimestampsAsync('compute')])
      if (disposed) return
      const passes = {} as GpuPassTotals
      for (const key of GPU_PASSES) passes[key] = 0
      let total = 0
      for (const [uid, pass] of inspector.passes) {
        if (!backend.hasTimestampQuery(uid)) return
        const ms = backend.getTimestamp(uid)
        if (!Number.isFinite(ms) || ms < 0) return
        passes[pass] += ms
        total += ms
      }
      if (total <= 0) return
      passes.shadow = passes.worldShadow + passes.cockpitShadow
      passes.post = passes.postAo + passes.postBloom + passes.postFinish
      passes.total = total
      latest = { totalMs: total, passes }
    } catch {
      // A lost device or unavailable readback invalidates the sample.
    } finally {
      inFlight = false
    }
  }

  return {
    supported: true,
    poll() {
      const result = latest
      latest = null
      return result
    },
    beginFrame() {
      if (disposed || inFlight || inspector.active) return false
      inspector.passes.clear()
      inspector.pass = 'cloudShadow'
      inspector.active = true
      return true
    },
    phase(name) { inspector.pass = name },
    endFrame() {
      if (!inspector.active) return
      inspector.active = false
      inFlight = true
      void resolve()
    },
    dispose() {
      disposed = true
      latest = null
      inspector.active = false
      if (renderer.inspector === inspector) renderer.inspector = previous
    },
  }
}

export type FrameTimingInput = {
  rafMs: number
  callbackDelayMs: number
  cpuMs: number
  simMs: number
  worldMs: number
  renderMs: number
  liveMs: number
  state: 'drawn' | 'frozen' | 'backpressure'
}

// Rolling window telemetry collector for .live/tracks/perf.jsonl. Separates
// main-thread JS stages, rAF cadence & jitter, outside-frame / compositor
// present gaps, long tasks, and per-pass GPU milliseconds.
export function createPerfTelemetry() {
  const rafMs: number[] = []
  const rafJitterMs: number[] = []
  const callbackDelayMs: number[] = []
  const cpuMs: number[] = []
  const simMs: number[] = []
  const worldMs: number[] = []
  const renderMs: number[] = []
  const liveMs: number[] = []
  const outsideMs: number[] = []
  const presentGapMs: number[] = []
  const gpuTotalMs: number[] = []
  const passNames = [...GPU_PASSES, 'shadow', 'post'] as const
  const gpuPassBuckets = Object.fromEntries(passNames.map(key => [key, [] as number[]])) as Record<typeof passNames[number], number[]>
  let drawnMs = 0
  let drawnIntervals = 0
  let prevRafMs = 0
  let lastGpuMs = 0
  let framesTotal = 0
  let framesFrozen = 0
  let framesSkipped = 0
  let hasDrawn = false
  let framesOver20 = 0
  let framesOver35 = 0
  let longTaskCount = 0
  let longTaskTotalMs = 0
  let longTaskMaxMs = 0

  let observer: PerformanceObserver | undefined
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          longTaskCount++
          longTaskTotalMs += entry.duration
          if (entry.duration > longTaskMaxMs) longTaskMaxMs = entry.duration
        }
      })
      observer.observe({ type: 'longtask', buffered: false })
    } catch {
      observer = undefined
    }
  }

  const MAX_SAMPLES = 600
  const pushBounded = (arr: number[], value: number) => {
    if (arr.length >= MAX_SAMPLES) arr.shift()
    arr.push(value)
  }

  function recordGpu(sample: GpuFrameSample) {
    lastGpuMs = sample.totalMs
    pushBounded(gpuTotalMs, sample.totalMs)
    for (const pass of GPU_PASSES) pushBounded(gpuPassBuckets[pass], sample.passes[pass])
    pushBounded(gpuPassBuckets.shadow, sample.passes.shadow)
    pushBounded(gpuPassBuckets.post, sample.passes.post)
  }

  function recordFrame(input: FrameTimingInput) {
    framesTotal++
    if (input.state === 'frozen') {
      framesFrozen++
      prevRafMs = 0
      hasDrawn = false
      return
    }
    if (hasDrawn && input.rafMs > 0) {
      drawnMs += input.rafMs
      if (input.state === 'drawn') drawnIntervals++
    }
    if (input.state === 'backpressure') framesSkipped++
    else hasDrawn = true
    if (input.rafMs > 0) {
      pushBounded(rafMs, input.rafMs)
      if (prevRafMs > 0) pushBounded(rafJitterMs, Math.abs(input.rafMs - prevRafMs))
      prevRafMs = input.rafMs
      if (input.rafMs > 20) framesOver20++
      if (input.rafMs > 35) framesOver35++
    }
    pushBounded(callbackDelayMs, Math.max(0, input.callbackDelayMs))
    pushBounded(cpuMs, input.cpuMs)
    pushBounded(simMs, input.simMs)
    pushBounded(worldMs, input.worldMs)
    pushBounded(renderMs, input.renderMs)
    pushBounded(liveMs, input.liveMs)
    if (input.rafMs > 0) {
      pushBounded(outsideMs, Math.max(0, input.rafMs - input.cpuMs))
      pushBounded(presentGapMs, Math.max(0, input.rafMs - Math.max(input.cpuMs, lastGpuMs)))
    }
  }

  function flush() {
    const gpuPasses: Record<string, number> = {}
    for (const key of passNames) {
      gpuPasses[key] = summary(gpuPassBuckets[key], 2).p50
      gpuPassBuckets[key].length = 0
    }
    const report = {
      drawnFrames: framesTotal - framesFrozen - framesSkipped,
      skippedFrames: framesSkipped,
      renderedFps: drawnMs > 0 ? round1((1000 * drawnIntervals) / drawnMs) : 0,
      frames: framesTotal,
      frozenFrames: framesFrozen,
      framesOver20ms: framesOver20,
      framesOver35ms: framesOver35,
      rafMs: summary(rafMs, 1),
      rafJitterMs: summary(rafJitterMs, 1),
      callbackDelay: summary(callbackDelayMs, 1),
      cpu: summary(cpuMs, 1),
      cpuBreakdownMs: {
        sim: summary(simMs, 1).p50,
        world: summary(worldMs, 1).p50,
        render: summary(renderMs, 1).p50,
        live: summary(liveMs, 1).p50,
        liveMax: summary(liveMs, 1).max,
      },
      outsideMs: summary(outsideMs, 1),
      presentGapMs: summary(presentGapMs, 1),
      longTasks: {
        count: longTaskCount,
        totalMs: round1(longTaskTotalMs),
        maxMs: round1(longTaskMaxMs),
      },
      gpu: summary(gpuTotalMs, 2),
      gpuSamples: gpuTotalMs.length,
      gpuPasses,
    }
    rafMs.length = 0
    rafJitterMs.length = 0
    callbackDelayMs.length = 0
    cpuMs.length = 0
    simMs.length = 0
    worldMs.length = 0
    renderMs.length = 0
    liveMs.length = 0
    outsideMs.length = 0
    presentGapMs.length = 0
    gpuTotalMs.length = 0
    framesTotal = framesFrozen = framesSkipped = framesOver20 = framesOver35 = 0
    drawnIntervals = drawnMs = 0
    longTaskCount = longTaskTotalMs = longTaskMaxMs = 0
    return report
  }

  function dispose() {
    observer?.disconnect()
    observer = undefined
  }

  return { recordGpu, recordFrame, flush, dispose }
}
