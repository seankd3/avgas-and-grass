import {
  RedIntegerFormat, RGFormat, Vector3,
  type BufferAttribute, type BufferGeometry, type DataTexture, type InterleavedBufferAttribute, type Object3D, type PixelFormatGPU,
} from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { AttributeType } from 'three/src/renderers/common/Constants.js'
import { enableDepthRanges } from './depth'

export type GameRenderer = WebGPURenderer

// The title camera looks across the strip. Terrain arriving behind that
// camera can still be directly ahead of the pilot. Use Three's own geometry
// manager so a pool that grows or retires before takeoff frees its buffers
// in exactly the same way as a pool that has already been drawn.
export function runwayUpload(renderer: GameRenderer, plane: Object3D) {
  type Geometries = {
    has(g: BufferGeometry): boolean
    initGeometry(g: BufferGeometry): void
    updateAttribute(a: BufferAttribute | InterleavedBufferAttribute, type: AttributeType): void
  }
  // r187 doesn't expose a public equivalent of initTexture for geometry.
  const buffers = (renderer as unknown as { _geometries?: Geometries })._geometries
  if (!buffers?.has || !buffers.initGeometry || !buffers.updateAttribute) return
  const nose = new Vector3(), offset = new Vector3()
  return (geometry: BufferGeometry) => {
    if (buffers.has(geometry)) return false
    const bounds = geometry.boundingSphere
    if (bounds) {
      nose.set(0, 0, -1).applyQuaternion(plane.quaternion)
      if (offset.subVectors(bounds.center, plane.position).dot(nose) < -bounds.radius) return false
    }
    buffers.initGeometry(geometry)
    for (const attribute of Object.values(geometry.attributes)) buffers.updateAttribute(attribute, AttributeType.VERTEX)
    if (geometry.index) buffers.updateAttribute(geometry.index, AttributeType.INDEX)
    return true
  }
}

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

// main.ts retains the renderer on a live edit, including edits here.
// Retain its lookups without holding any replaced renderer or device alive.
const carried = import.meta.hot?.data ?? {}
const rendererMeta: WeakMap<object, GpuAdapterMeta> = carried.meta ??= new WeakMap()
const rendererDevice: WeakMap<object, GPUDevice> = carried.devices ??= new WeakMap()
const monitors: WeakMap<GPUDevice, ReturnType<typeof monitor>> = carried.monitors ??= new WeakMap()

export type GpuFailure = 'out-of-memory' | 'lost'
type FailureHandler = (reason: GpuFailure) => void

// A live code swap reuses the device. Subscribe to its promise just once
// and replace the game callback without retaining the old world. Keep
// Three's own onuncapturederror and onDeviceLost handlers intact.
function monitor(device: GPUDevice) {
  const state: { failure?: GpuFailure; notify?: FailureHandler } = {}
  function fail(reason: GpuFailure) {
    if (state.failure) return
    state.failure = reason
    state.notify?.(reason)
  }
  function onError(event: GPUUncapturedErrorEvent) {
    if (typeof GPUOutOfMemoryError !== 'undefined' && event.error instanceof GPUOutOfMemoryError) fail('out-of-memory')
  }
  device.addEventListener('uncapturederror', onError)
  void device.lost.then(({ reason }) => {
    device.removeEventListener('uncapturederror', onError)
    if (reason !== 'destroyed') fail('lost')
  })
  return state
}

export function watchGpuDevice(device: GPUDevice, notify: FailureHandler) {
  const state = monitors.get(device) ?? monitor(device)
  monitors.set(device, state)
  state.notify = notify
  if (state.failure) notify(state.failure)
  return () => { if (state.notify === notify) state.notify = undefined }
}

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
  reversedDepthBuffer?: boolean
  timestamps?: boolean
  allowSoftware?: boolean
  onDevice?: (device: GPUDevice) => void
}

// Three r187 tracks every changed field in a uniform group. Each gap
// (often just alignment padding) means another WebGPU queue.writeBuffer.
// The CPU owns the complete group, so send small fragmented groups once.
// Keep this local to our renderer. Storage buffers and large arrays need
// their partial writes and can also be updated on the GPU.
export function coalesceUniformUploads(backend: WebGPURenderer['backend']) {
  type Binding = {
    isUniformsGroup?: boolean
    buffer: Float32Array
    updateRanges: readonly { start: number; count: number }[]
    addUniformUpdateRange?(field: { offset: number; itemSize: number }): void
    clearUpdateRanges(): void
  }
  const gpu = backend as typeof backend & {
    isWebGPUBackend?: boolean
    updateBinding(binding: Binding): void
  }
  if (!gpu.isWebGPUBackend || !gpu.updateBinding) return
  const limit = 2048
  const upload = gpu.updateBinding.bind(gpu)
  gpu.updateBinding = binding => {
    if (binding.isUniformsGroup && binding.updateRanges.length > 1 && binding.buffer.byteLength <= limit) {
      // After the first fragmented upload, widen Three's first range in
      // place. Each group (including a clone) owns its own range cache.
      // Keep Three's comparisons, layout and single-field writes intact.
      const add = binding.addUniformUpdateRange
      if (add && !Object.hasOwn(binding, 'addUniformUpdateRange')) {
        binding.addUniformUpdateRange = function (field) {
          const range = this.updateRanges[0]
          if (!range || !this.isUniformsGroup || this.buffer.byteLength > limit) return add.call(this, field)
          const start = Math.min(range.start, field.offset)
          range.count = Math.max(range.start + range.count, field.offset + field.itemSize) - start
          range.start = start
        }
      }
      // Empty ranges request a full upload. Use Three's method to reset
      // its per-field bookkeeping as well as the list of dirty ranges.
      binding.clearUpdateRanges()
    }
    upload(binding)
  }
}

// Three r187 sends the entire base level for any change to a DataTexture.
// Keep Three's allocation, version tracking, range reset and mip generation.
export function limitTextureUploads(backend: WebGPURenderer['backend']) {
  const gpu = backend as typeof backend & {
    isWebGPUBackend?: boolean
    device: GPUDevice
    updateTexture(texture: DataTexture, options: unknown): void
    get(texture: DataTexture): { texture?: GPUTexture }
  }
  if (!gpu.isWebGPUBackend || !gpu.updateTexture || !gpu.get) return
  const sent = new WeakMap<GPUTexture, Uint32Array>()
  const baseLevel = new WeakMap<GPUTexture, Uint8Array>()
  const upload = gpu.updateTexture.bind(gpu)
  gpu.updateTexture = (texture, options) => {
    if (!texture.isDataTexture || (texture.format !== RedIntegerFormat && texture.format !== RGFormat)) return upload(texture, options)
    const target = gpu.get(texture).texture
    if (!target) return upload(texture, options)
    if (texture.format === RGFormat) {
      // The rolling forest shadow map marks whole bands of RG8 rows.
      // A replacement allocation or array always needs its clear sky too.
      const { data, width, height } = texture.image
      const stride = width * 2
      if (target.format !== 'rg8unorm' || target.width !== width || target.height !== height ||
          !(data instanceof Uint8Array) || data.length !== stride * height || texture.flipY || texture.mipmaps.length) {
        baseLevel.delete(target)
        return upload(texture, options)
      }
      const ranges = texture.updateRanges
      if (baseLevel.get(target) !== data || !ranges.length ||
          !ranges.every(({ start, count }) => start >= 0 && count > 0 && start + count <= data.length && start % stride === 0 && count % stride === 0)) {
        upload(texture, options)
        baseLevel.set(target, data)
        return
      }
      for (const { start, count } of ranges) {
        gpu.device.queue.writeTexture(
          { texture: target, origin: [0, start / stride] }, data.subarray(start, start + count),
          { bytesPerRow: stride }, [width, count / stride],
        )
      }
      return
    }
    // Three marks each BatchedMesh draw-ID table dirty on every frustum
    // check. Compare against the last actual order for this GPU allocation
    // so the cabin, reflection and shadow views can still differ.
    const ids = texture.image.data
    if (!(ids instanceof Uint32Array) || ids.length > 256 || texture.updateRanges.length || texture.mipmaps.length) {
      sent.delete(target)
      return upload(texture, options)
    }
    const last = sent.get(target)
    if (last?.length === ids.length) {
      let i = 0
      while (i < ids.length && last[i] === ids[i]) i++
      if (i === ids.length) return
    }
    upload(texture, options)
    if (last?.length === ids.length) last.set(ids)
    else sent.set(target, ids.slice())
  }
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

  // Catch failures during renderer initialization as well as in flight.
  opts.onDevice?.(device)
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
    reversedDepthBuffer: opts.reversedDepthBuffer,
    antialias: opts.antialias ?? true,
    alpha: opts.alpha ?? false,
    powerPreference: 'high-performance',
    trackTimestamp: !!opts.timestamps && meta.hasTimestampQuery,
    forceWebGL: false,
  })
  await renderer.init()
  if (renderer.reversedDepthBuffer) enableDepthRanges(renderer.backend)
  coalesceUniformUploads(renderer.backend)
  limitTextureUploads(renderer.backend)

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
