import type { Data3DTexture, WebGPURenderer } from 'three/webgpu'

type Level = { data: Uint8Array<ArrayBuffer>; width: number; height: number; depth: number }
const uploaded = new WeakMap<GPUTexture, number>()

// Three r187 allocates the whole Data3DTexture mip chain, but only copies
// slices of level zero. Render-pass mip generation cannot target 3D slices.
// The R8 cloud pyramid is immutable between texture version changes.
export function uploadCloudMips(renderer: WebGPURenderer, map: Data3DTexture) {
  const levels = map.mipmaps as unknown as Level[]
  if (levels.length < 2 || !renderer.initTexture) return
  const backend = renderer.backend as unknown as {
    device: GPUDevice
    get(texture: Data3DTexture): { texture?: GPUTexture }
  }
  const resident = backend.get(map).texture
  if (resident && uploaded.get(resident) === map.version) return
  renderer.initTexture(map)
  const texture = backend.get(map).texture
  if (!texture || texture.format !== 'r8unorm' || texture.mipLevelCount !== levels.length) {
    throw new Error('Cloud volume requires an R8 3D texture with a complete mip chain')
  }
  for (let mipLevel = 1; mipLevel < levels.length; mipLevel++) {
    const { data, width, height, depth } = levels[mipLevel]
    backend.device.queue.writeTexture(
      { texture, mipLevel }, data,
      { bytesPerRow: width, rowsPerImage: height },
      { width, height, depthOrArrayLayers: depth },
    )
  }
  uploaded.set(texture, map.version)
}
