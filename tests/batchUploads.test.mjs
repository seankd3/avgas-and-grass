import { expect, it, vi } from 'vitest'
import * as T from 'three'
import { cacheBatchIndices } from '../src/render/gpu'

// Draw the same pieces through different camera frusta with Three's
// WebGPU draw list. Substitute only the final upload to a GPU texture.
it('only resends changed batch IDs and restores them when returning from the shadow view', () => {
  const mesh = new T.BatchedMesh(4, 36, 36, new T.MeshBasicMaterial())
  const id = mesh.addGeometry(new T.BoxGeometry())
  mesh.sortObjects = false
  for (const x of [-7, 0, 7]) mesh.setMatrixAt(mesh.addInstance(id), new T.Matrix4().makeTranslation(x, 0, -8))
  const camera = new T.OrthographicCamera(-2, 2, 2, -2, 0.1, 40)
  let target = {}
  const writes = []
  const backend = {
    isWebGPUBackend: true,
    get: () => ({ texture: target }),
    updateTexture(texture, options) {
      expect(options).toBe(camera)
      writes.push([...texture.image.data])
    },
  }
  cacheBatchIndices(backend)
  function draw(x) {
    camera.position.x = x
    camera.updateMatrixWorld()
    mesh.onBeforeRender({ isWebGPURenderer: true }, null, camera, mesh.geometry, mesh.material)
    mesh._updateDrawParameters(camera, mesh.geometry, mesh.material, 'merged')
    backend.updateTexture(mesh._indirectTexture, camera)
    expect(writes.at(-1)).toEqual([...mesh._indirectTexture.image.data])
    return writes.at(-1)[0]
  }
  expect([draw(0), draw(0.25), draw(7), draw(7), draw(0)]).toEqual([1, 1, 2, 2, 1])
  expect(writes).toHaveLength(3)
  // A new underlying texture must get its first upload even at the same pose.
  target = {}
  draw(0)
  expect(writes).toHaveLength(4)
  mesh.dispose()
})

it('does not suppress partial writes, large data or updates to the actual moving matrices', () => {
  const target = {}
  const send = vi.fn()
  const gpu = { isWebGPUBackend: true, get: () => ({ texture: target }), updateTexture: send }
  cacheBatchIndices(gpu)
  for (const tex of [
    new T.DataTexture(new Float32Array(16), 2, 2, T.RGBAFormat, T.FloatType),
    new T.DataTexture(new Uint32Array(1024), 32, 32, T.RedIntegerFormat, T.UnsignedIntType),
  ]) {
    gpu.updateTexture(tex)
    gpu.updateTexture(tex)
  }
  const ids = new T.DataTexture(new Uint32Array(16), 4, 4, T.RedIntegerFormat, T.UnsignedIntType)
  gpu.updateTexture(ids)
  gpu.updateTexture(ids)
  ids.addUpdateRange(1, 2)
  gpu.updateTexture(ids)
  ids.clearUpdateRanges()
  gpu.updateTexture(ids)
  expect(send).toHaveBeenCalledTimes(7)
})
