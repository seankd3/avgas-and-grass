import type { PerspectiveCamera, RenderTarget } from 'three'
import type { Node, NodeBuilder, WebGPURenderer } from 'three/webgpu'
import { float, Fn, perspectiveDepthToViewZ, step } from 'three/tsl'

// A single float depth attachment serves two lenses. Reversed Z keeps
// distant ridges close to zero where the float spacing is finest. Scaling
// that interval by a power of two preserves every bit of its significand.
export const worldDepthMax = 0.5

export function setDepthRange(target: RenderTarget, minDepth = 0, maxDepth = 1) {
  const viewport = target.viewport as typeof target.viewport & { minDepth: number; maxDepth: number }
  viewport.minDepth = minDepth
  viewport.maxDepth = maxDepth
}

// In r187 the renderer copies both depth limits, but only compares XYWH
// when deciding whether the WebGPU pass needs setViewport.
export function enableDepthRanges(backend: WebGPURenderer['backend']) {
  type Context = { viewport: boolean; viewportValue: { minDepth: number; maxDepth: number } }
  const gpu = backend as typeof backend & { isWebGPUBackend?: boolean; beginRender(context: Context): void }
  if (!gpu.isWebGPUBackend || !gpu.beginRender) return
  const begin = gpu.beginRender.bind(gpu)
  gpu.beginRender = context => {
    const { minDepth, maxDepth } = context.viewportValue
    if (minDepth > 0 || maxDepth < 1) context.viewport = true
    begin(context)
  }
}

// Three normally sets these on the first draw. Culling and the river's
// oblique clip plane both need the final projection before that draw.
export function configureCamera(
  camera: PerspectiveCamera,
  renderer: Pick<WebGPURenderer, 'coordinateSystem' | 'reversedDepthBuffer'>,
) {
  const system = renderer.coordinateSystem ?? camera.coordinateSystem
  const reversed = renderer.reversedDepthBuffer ?? camera.reversedDepth
  if (system === camera.coordinateSystem && reversed === camera.reversedDepth) return
  camera.coordinateSystem = system
  const lens = camera as PerspectiveCamera & { _reversedDepth: boolean }
  lens._reversedDepth = reversed
  camera.updateProjectionMatrix()
}

type Scalar = Node<'float'>

// Restore the projection's native [0,1] before converting to metres.
// The near lens has no world distance for contacts or cloud clipping.
export const worldDistance = Fn(([stored, near, far]: [Scalar, Scalar, Scalar], builder: NodeBuilder) => {
  const reverse = builder.renderer.reversedDepthBuffer
  const depth = reverse ? stored.mul(1 / worldDepthMax) : stored
  const valid = reverse ? step(stored, float(worldDepthMax)) : step(float(0.0003), stored)
  return perspectiveDepthToViewZ(depth, near, far).negate().mul(valid)
})
