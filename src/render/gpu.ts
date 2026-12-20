import type { PixelFormatGPU } from 'three'
import { WebGPURenderer } from 'three/webgpu'

export type GameRenderer = WebGPURenderer

export type GpuAdapterMeta = {
  readonly vendor: string
  readonly architecture: string
  readonly device: string
  readonly description: string
  readonly isFallbackAdapter: boolean
  readonly hasTimestampQuery: boolean
  readonly hasFloat32Filterable: boolean
  readonly label: string
}

const rendererMeta = new WeakMap<object, GpuAdapterMeta>()
const rendererDevice = new WeakMap<object, GPUDevice>()

// Features Three.js WebGPUBackend can use when supported by the hardware adapter.
const DESIRED_FEATURES: readonly string[] = [
  'core-features-and-limits',
  'depth-clip-control',
  'depth32float-stencil8',
  'texture-compression-bc',
  'texture-compression-bc-sliced-3d',
  'texture-compression-etc2',
  'texture-compression-astc',
  'timestamp-query',
  'indirect-first-instance',
  'shader-f16',
  'rg11b10ufloat-renderable',
  'bgra8unorm-storage',
  'float32-filterable',
  'float32-blendable',
  'clip-distances',
  'dual-source-blending',
  'subgroups',
]

function formatLabel(info: Partial<GPUAdapterInfo>): string {
  const desc = info.description?.trim()
  if (desc) return `WebGPU (${desc})`
  const parts = [info.vendor, info.architecture, info.device].filter((v) => v && v.trim())
  return parts.length ? `WebGPU (${parts.join(' ')})` : 'WebGPU'
}

export type CreateRendererOptions = {
  alpha?: boolean
  antialias?: boolean
  timestamps?: boolean
  allowSoftware?: boolean
}

/**
 * Creates and initializes a hardware Three.js WebGPURenderer bound to the
 * discrete/high-performance GPU adapter. Never falls back to WebGL2 or software
 * rendering unless explicitly permitted via allowSoftware / ?allowSoftware=1.
 */
export async function createWebGPURenderer(
  canvas: HTMLCanvasElement,
  opts: CreateRendererOptions = {},
): Promise<WebGPURenderer> {
  if (typeof navigator === 'undefined' || !navigator.gpu) {
    throw new Error(
      'WebGPU unavailable. Launch Gravel & Gasoline with the native launcher or a WebGPU-enabled browser.',
    )
  }

  // Request high-performance (discrete NVIDIA) adapter first; retry briefly if Chromium's
  // GPU process is still finishing Vulkan init or restarts mid-handshake
  // ("external Instance reference no longer exists").
  const acquireAdapter = async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const a =
        (await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })) ??
        (await navigator.gpu.requestAdapter())
      if (a) return a
      if (attempt < 3) await new Promise((r) => setTimeout(r, 150))
    }
    return null
  }

  let adapter = await acquireAdapter()
  if (!adapter) {
    throw new Error('Unable to acquire a WebGPU adapter. Ensure Vulkan drivers are available.')
  }

  let device: GPUDevice
  let info: Partial<GPUAdapterInfo>
  const tryRequestDevice = async (a: GPUAdapter) => {
    const aInfo = a.info ?? ({} as GPUAdapterInfo)
    const allowSoftware =
      opts.allowSoftware ||
      (typeof location !== 'undefined' && new URLSearchParams(location.search).get('allowSoftware') === '1')
    if (aInfo.isFallbackAdapter && !allowSoftware) {
      throw new Error(
        `Refusing software WebGPU fallback adapter (${formatLabel(aInfo)}). Launch with discrete NVIDIA GPU enabled.`,
      )
    }
    const requiredFeatures: GPUFeatureName[] = []
    for (const feature of DESIRED_FEATURES) {
      if (a.features.has(feature)) {
        requiredFeatures.push(feature as GPUFeatureName)
      }
    }
    return { dev: await a.requestDevice({ requiredFeatures }), aInfo }
  }

  try {
    const res = await tryRequestDevice(adapter)
    device = res.dev
    info = res.aInfo
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Refusing software')) throw err
    await new Promise((r) => setTimeout(r, 150))
    adapter = await acquireAdapter()
    if (!adapter) throw err
    const res = await tryRequestDevice(adapter)
    device = res.dev
    info = res.aInfo
  }

  const meta: GpuAdapterMeta = {
    vendor: info.vendor ?? '',
    architecture: info.architecture ?? '',
    device: info.device ?? '',
    description: info.description ?? '',
    isFallbackAdapter: !!info.isFallbackAdapter,
    hasTimestampQuery: !!opts.timestamps && device.features.has('timestamp-query'),
    hasFloat32Filterable: device.features.has('float32-filterable'),
    label: formatLabel(info),
  }

  const renderer = new WebGPURenderer({
    canvas,
    device,
    antialias: opts.antialias ?? true,
    alpha: opts.alpha ?? false,
    powerPreference: 'high-performance',
    trackTimestamp: !!opts.timestamps && meta.hasTimestampQuery,
    forceWebGL: false,
  })
  await renderer.init()

  rendererMeta.set(renderer, meta)
  rendererDevice.set(renderer, device)
  return renderer
}

/**
 * Locks the renderer to exact 1:1 native display resolution and DPR.
 * Never caps DPR and never downscales the render target or swapchain.
 */
export function setNativeResolution(
  renderer: Pick<WebGPURenderer, 'setPixelRatio' | 'setSize'>,
  cssWidth: number,
  cssHeight: number,
  dpr = globalThis.devicePixelRatio || 1,
) {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
  const safeW = Math.max(1, cssWidth)
  const safeH = Math.max(1, cssHeight)
  renderer.setPixelRatio(safeDpr)
  renderer.setSize(safeW, safeH, false)
  return {
    width: Math.max(1, Math.round(safeW * safeDpr)),
    height: Math.max(1, Math.round(safeH * safeDpr)),
    dpr: safeDpr,
  }
}

export function getGpuMeta(renderer: object | null | undefined): GpuAdapterMeta | undefined {
  return renderer ? rendererMeta.get(renderer) : undefined
}

export function getGpuLabel(renderer: object | null | undefined): string {
  return (renderer ? rendererMeta.get(renderer)?.label : undefined) ?? 'WebGPU'
}

export function getGpuDevice(renderer: object | null | undefined): GPUDevice | undefined {
  return renderer ? rendererDevice.get(renderer) : undefined
}

// The valley and its reflection are both opaque HDR surfaces. Identical
// formats allow the reflected view to reuse the main render pipelines.
export function sceneColorFormat(renderer?: GameRenderer): PixelFormatGPU | null {
  return getGpuDevice(renderer)?.features.has('rg11b10ufloat-renderable') ? 'rg11b10ufloat' as PixelFormatGPU : null
}

// A browser can keep issuing rAF callbacks long after the GPU has fallen
// behind. Allow overlap between two frames, but never enqueue a third stale
// camera pose. Input, physics and audio still advance on every callback.
export function createFrameQueue(queue: Pick<GPUQueue, 'onSubmittedWorkDone'>) {
  let pending = 0
  const release = () => { pending-- }
  return function tryRender(draw: () => void) {
    if (pending >= 2) return false
    draw()
    pending++
    // A rejected fence must not permanently occupy a slot.
    void queue.onSubmittedWorkDone().then(release, release)
    return true
  }
}
