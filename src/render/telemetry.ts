import * as T from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { getGpuMeta } from './gpu'

export type GpuPass =
  | 'reflection'
  | 'worldShadow'
  | 'worldOpaque'
  | 'foliage'
  | 'water'
  | 'volumetrics'
  | 'worldResolve'
  | 'postAo'
  | 'postBloom'
  | 'postFinish'
  | 'cockpitShadow'
  | 'cockpit'

export type GpuPassTotals = Record<GpuPass, number> & {
  shadow: number
  post: number
  total: number
}

export type GpuFrameSample = {
  totalMs: number
  passes: GpuPassTotals
}

const GPU_PASSES: readonly GpuPass[] = [
  'reflection',
  'worldShadow',
  'worldOpaque',
  'foliage',
  'water',
  'volumetrics',
  'worldResolve',
  'postAo',
  'postBloom',
  'postFinish',
  'cockpitShadow',
  'cockpit',
]

function emptyPassTotals(): GpuPassTotals {
  return {
    reflection: 0,
    worldShadow: 0,
    worldOpaque: 0,
    foliage: 0,
    water: 0,
    volumetrics: 0,
    worldResolve: 0,
    postAo: 0,
    postBloom: 0,
    postFinish: 0,
    cockpitShadow: 0,
    cockpit: 0,
    shadow: 0,
    post: 0,
    total: 0,
  }
}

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

type TimerExt = {
  TIME_ELAPSED_EXT: number
  GPU_DISJOINT_EXT: number
}

export type GpuTimer = {
  readonly supported: boolean
  poll(): GpuFrameSample | null
  beginFrame(): boolean
  phase(name: 'reflection' | 'world' | 'postAo' | 'postBloom' | 'postFinish' | 'cockpit'): void
  endFrame(): void
  dispose(): void
}

// WebGPU native GPU timestamp timer using renderer.resolveTimestampsAsync() when
// trackTimestamp is active, plus a lightweight compatibility fallback for unit tests.
export function createGpuTimer(renderer: T.WebGLRenderer | WebGPURenderer, detailed = false): GpuTimer {
  const wgpu = renderer as WebGPURenderer & {
    resolveTimestampsAsync?: (type?: string) => Promise<number>
    info?: { render?: { timestamp?: number }; compute?: { timestamp?: number } }
  }
  const meta = getGpuMeta(renderer)
  if (typeof wgpu.resolveTimestampsAsync === 'function') {
    const supported = meta ? meta.hasTimestampQuery : true
    if (!supported) {
      return {
        supported: false,
        poll: () => null,
        beginFrame: () => false,
        phase() {},
        endFrame() {},
        dispose() {},
      }
    }
    let inFlight = false
    let latest: GpuFrameSample | null = null
    let disposed = false
    let active = false
    return {
      supported: true,
      poll() {
        const out = latest
        latest = null
        return out
      },
      beginFrame() {
        if (disposed || inFlight) return false
        active = true
        return true
      },
      phase() {},
      endFrame() {
        if (!active) return
        active = false
        inFlight = true
        void Promise.all([
          wgpu.resolveTimestampsAsync!('render').catch(() => 0),
          wgpu.resolveTimestampsAsync!('compute').catch(() => 0),
        ]).then(([renderMs, computeMs]) => {
          inFlight = false
          if (disposed) return
          const r = typeof renderMs === 'number' && Number.isFinite(renderMs) && renderMs > 0 ? renderMs : 0
          const c = typeof computeMs === 'number' && Number.isFinite(computeMs) && computeMs > 0 ? computeMs : 0
          const totalMs = r + c
          if (totalMs <= 0) return
          const passes = emptyPassTotals()
          passes.worldOpaque = r
          passes.water = c
          passes.total = totalMs
          latest = { totalMs, passes }
        })
      },
      dispose() {
        disposed = true
        latest = null
      },
    }
  }

  const gl = (renderer as T.WebGLRenderer).getContext?.() as WebGL2RenderingContext | undefined
  const ext = (gl?.getExtension?.('EXT_disjoint_timer_query_webgl2') ?? null) as TimerExt | null
  if (!gl || !ext) {
    return {
      supported: false,
      poll: () => null,
      beginFrame: () => false,
      phase() {},
      endFrame() {},
      dispose() {},
    }
  }

  let active = false
  let currentPhase: 'reflection' | 'world' | 'postAo' | 'postBloom' | 'postFinish' | 'cockpit' | null = null
  let currentPass: GpuPass | null = null
  let openQuery: WebGLQuery | null = null
  let pending: { pass: GpuPass; query: WebGLQuery }[] | null = null
  let inShadow = false

  function closeQuery() {
    if (!openQuery) return
    gl!.endQuery(ext!.TIME_ELAPSED_EXT)
    openQuery = null
    currentPass = null
  }

  function switchPass(pass: GpuPass) {
    if (!active || currentPass === pass) return
    closeQuery()
    const q = gl!.createQuery()
    if (!q) return
    gl!.beginQuery(ext!.TIME_ELAPSED_EXT, q)
    openQuery = q
    currentPass = pass
    pending!.push({ pass, query: q })
  }

  // Hook Three's shadow pass, per-object world draw submission, and MSAA resolve blit
  // only when detailed per-pass profiling is explicitly requested.
  const shadowMap = renderer.shadowMap as (T.WebGLShadowMap & {
    render?: (lights: T.Light[], scene: T.Scene, camera: T.Camera) => void
  }) | undefined
  const origShadowFn = detailed && typeof shadowMap?.render === 'function' ? shadowMap.render : undefined
  if (shadowMap && origShadowFn) {
    shadowMap.render = function (lights: T.Light[], scene: T.Scene, camera: T.Camera) {
      if (!active || (shadowMap.autoUpdate === false && !shadowMap.needsUpdate)) {
        return origShadowFn.call(this, lights, scene, camera)
      }
      const prevPass = currentPass
      inShadow = true
      switchPass(currentPhase === 'cockpit' ? 'cockpitShadow' : 'worldShadow')
      try {
        return origShadowFn.call(this, lights, scene, camera)
      } finally {
        inShadow = false
        if (prevPass) switchPass(prevPass)
        else closeQuery()
      }
    }
  }

  const glRenderer = renderer as T.WebGLRenderer
  const origDirectFn =
    detailed && typeof glRenderer.renderBufferDirect === 'function' ? glRenderer.renderBufferDirect : undefined
  if (origDirectFn) {
    glRenderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
      if (active && !inShadow && currentPhase === 'world') {
        const order = object.renderOrder
        const bucket: GpuPass =
          order >= 5 ? 'volumetrics' : order === 3 ? 'water' : order === 2 ? 'foliage' : 'worldOpaque'
        switchPass(bucket)
      }
      return origDirectFn.call(this, camera, scene, geometry, material, object, group)
    }
  }

  const origBlitFn = detailed && typeof gl.blitFramebuffer === 'function' ? gl.blitFramebuffer : undefined
  if (origBlitFn) {
    gl.blitFramebuffer = function (...args: Parameters<WebGL2RenderingContext['blitFramebuffer']>) {
      if (active && !inShadow && currentPhase === 'world') switchPass('worldResolve')
      return origBlitFn.apply(this, args)
    }
  }

  function clearPending() {
    if (!pending) return
    for (let i = 0; i < pending.length; i++) gl!.deleteQuery(pending[i].query)
    pending = null
  }

  function poll(): GpuFrameSample | null {
    if (!pending || !pending.length) return null
    for (let i = 0; i < pending.length; i++) {
      if (!gl!.getQueryParameter(pending[i].query, gl!.QUERY_RESULT_AVAILABLE)) return null
    }
    const disjoint = !!gl!.getParameter(ext!.GPU_DISJOINT_EXT)
    const batch = pending
    pending = null
    if (disjoint) {
      for (let i = 0; i < batch.length; i++) gl!.deleteQuery(batch[i].query)
      return null
    }
    const passes = emptyPassTotals()
    let totalMs = 0
    for (let i = 0; i < batch.length; i++) {
      const { pass, query } = batch[i]
      const ms = Number(gl!.getQueryParameter(query, gl!.QUERY_RESULT)) / 1e6
      gl!.deleteQuery(query)
      if (Number.isFinite(ms) && ms >= 0) {
        passes[pass] += ms
        totalMs += ms
      }
    }
    passes.shadow = passes.worldShadow + passes.cockpitShadow
    passes.post = passes.postAo + passes.postBloom + passes.postFinish
    passes.total = totalMs
    return { totalMs, passes }
  }

  function beginFrame() {
    if (pending) return false
    pending = []
    active = true
    currentPhase = null
    currentPass = null
    openQuery = null
    if (!detailed) switchPass('worldOpaque')
    return true
  }

  function phase(name: 'reflection' | 'world' | 'postAo' | 'postBloom' | 'postFinish' | 'cockpit') {
    if (!active || !detailed) return
    currentPhase = name
    if (name === 'world') switchPass('worldOpaque')
    else switchPass(name)
  }

  function endFrame() {
    if (!active) return
    closeQuery()
    active = false
    currentPhase = null
    if (pending && !pending.length) pending = null
  }

  function dispose() {
    endFrame()
    clearPending()
    if (shadowMap && origShadowFn) shadowMap.render = origShadowFn
    if (origDirectFn) glRenderer.renderBufferDirect = origDirectFn
    if (origBlitFn) gl!.blitFramebuffer = origBlitFn
  }

  return { supported: true, poll, beginFrame, phase, endFrame, dispose }
}

export type FrameTimingInput = {
  rafMs: number
  callbackDelayMs: number
  cpuMs: number
  simMs: number
  worldMs: number
  renderMs: number
  liveMs: number
  frozen: boolean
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
  const gpuPassBuckets: Record<GpuPass | 'shadow' | 'post', number[]> = {
    reflection: [],
    worldShadow: [],
    worldOpaque: [],
    foliage: [],
    water: [],
    volumetrics: [],
    worldResolve: [],
    postAo: [],
    postBloom: [],
    postFinish: [],
    cockpitShadow: [],
    cockpit: [],
    shadow: [],
    post: [],
  }

  let prevRafMs = 0
  let lastGpuMs = 0
  let framesTotal = 0
  let framesFrozen = 0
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
    if (input.frozen) framesFrozen++
    if (input.rafMs > 0) {
      pushBounded(rafMs, input.rafMs)
      if (prevRafMs > 0) pushBounded(rafJitterMs, Math.abs(input.rafMs - prevRafMs))
      prevRafMs = input.rafMs
      if (input.rafMs > 20) framesOver20++
      if (input.rafMs > 35) framesOver35++
    }
    pushBounded(callbackDelayMs, Math.max(0, input.callbackDelayMs))
    pushBounded(cpuMs, input.cpuMs)
    if (!input.frozen) {
      pushBounded(simMs, input.simMs)
      pushBounded(worldMs, input.worldMs)
      pushBounded(renderMs, input.renderMs)
      pushBounded(liveMs, input.liveMs)
      if (input.rafMs > 0) {
        pushBounded(outsideMs, Math.max(0, input.rafMs - input.cpuMs))
        pushBounded(presentGapMs, Math.max(0, input.rafMs - Math.max(input.cpuMs, lastGpuMs)))
      }
    }
  }

  function flush() {
    const gpuPasses: Record<string, number> = {}
    for (const key of ['shadow', 'worldShadow', 'cockpitShadow', 'reflection', 'worldOpaque', 'foliage', 'water', 'volumetrics', 'worldResolve', 'post', 'postAo', 'postBloom', 'postFinish', 'cockpit'] as const) {
      gpuPasses[key] = summary(gpuPassBuckets[key], 2).p50
      gpuPassBuckets[key].length = 0
    }
    const report = {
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
    framesTotal = framesFrozen = framesOver20 = framesOver35 = 0
    longTaskCount = longTaskTotalMs = longTaskMaxMs = 0
    return report
  }

  function dispose() {
    observer?.disconnect()
    observer = undefined
  }

  return { recordGpu, recordFrame, flush, dispose }
}
