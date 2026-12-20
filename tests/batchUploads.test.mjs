import { expect, it, vi } from 'vitest'
import * as T from 'three'
import Attributes from 'three/src/renderers/common/Attributes.js'
import Geometries from 'three/src/renderers/common/Geometries.js'
import Info from 'three/src/renderers/common/Info.js'
import { limitTextureUploads, runwayUpload } from '../src/render/gpu'
import { shadeField } from '../src/env/shade'
import { plotSize } from '../src/env/stands'

it('prepares forward terrain once and lets Three own later changes and eviction', () => {
  const backend = {
    getBufferAttribute: a => a,
    createAttribute: vi.fn(), createIndexAttribute: vi.fn(),
    updateAttribute: vi.fn(), destroyAttribute: vi.fn(),
  }
  const info = new Info()
  const attributes = new Attributes(backend, info)
  const manager = new Geometries(backend, attributes, info)
  const plane = new T.Group()
  plane.position.x = 100
  plane.rotation.y = -Math.PI / 2
  const upload = runwayUpload({ _geometries: manager }, plane)
  const geometry = new T.PlaneGeometry(2, 2)
  geometry.boundingSphere = new T.Sphere(new T.Vector3(98, 0, 0), 1)
  expect(upload(geometry)).toBe(false)
  expect(info.memory.geometries).toBe(0)
  geometry.boundingSphere.radius = 3
  expect(upload(geometry)).toBe(true)
  expect(upload(geometry)).toBe(false)
  const position = geometry.attributes.position
  const draw = { geometry, material: {}, getAttributes: () => Object.values(geometry.attributes) }
  position.needsUpdate = true
  info.render.calls++
  manager.updateForRender(draw)
  expect(backend.createAttribute).toHaveBeenCalledTimes(3)
  expect(backend.createIndexAttribute).toHaveBeenCalledTimes(1)
  expect(backend.updateAttribute.mock.calls).toEqual([[position]])
  expect(info.memory.geometries).toBe(1)
  geometry.dispose()
  expect(info.memory.geometries).toBe(0)
  expect(backend.destroyAttribute).toHaveBeenCalledTimes(4)
  expect(manager.has(geometry)).toBe(false)
  expect(runwayUpload({}, plane)).toBeUndefined()
})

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
  limitTextureUploads(backend)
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
  limitTextureUploads(gpu)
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

it('keeps the full shadow map across deferred draws, wrapping, clear plots and reallocation', () => {
  let forest = true
  const field = shadeField((x, z, _radius, visit) => {
    if (forest) visit({ x, z, h: 12, width: 4 })
  }, () => [])
  const t = field.texture
  const { width, height, data } = t.image
  let target = { width, height, format: 'rg8unorm' }
  const copy = new Uint8Array(data.length)
  let bytes = 0, writes = 0
  const gpu = {
    isWebGPUBackend: true,
    get: () => ({ texture: target }),
    updateTexture() {
      bytes += data.length
      copy.set(data)
    },
    device: { queue: {
      writeTexture({ texture, origin }, rows, { bytesPerRow }, size) {
        writes++
        expect(texture).toBe(target)
        expect(origin[0]).toBe(0)
        expect(bytesPerRow).toBe(2 * width)
        expect(size).toEqual([width, rows.length / bytesPerRow])
        bytes += rows.length
        copy.set(rows, origin[1] * bytesPerRow)
      },
    } },
  }
  limitTextureUploads(gpu)
  function draw() {
    bytes = writes = 0
    gpu.updateTexture(t)
    t.clearUpdateRanges()
    expect(Buffer.compare(copy, data)).toBe(0)
    return bytes
  }
  try {
    const eye = new T.Vector3()
    field.update(eye)
    expect(draw()).toBe(data.length)
    eye.z = -plotSize
    field.update(eye)
    expect(draw()).toBe(data.length / 8)
    for (const row of [2, 3, 10, 11, 18]) {
      eye.z = row * plotSize
      field.update(eye)
    }
    expect(draw()).toBe(2 * data.length / 8)
    expect(writes).toBe(1)
    // Join rows 5 and 7 through 6. Row 0 must start a separate write.
    for (const row of [13, 15, 14, 8]) {
      eye.z = row * plotSize
      field.update(eye)
    }
    expect(draw()).toBe(4 * data.length / 8)
    expect(writes).toBe(2)
    forest = false
    eye.z = 7 * plotSize
    field.update(eye)
    expect(draw()).toBe(data.length / 8)
    copy.fill(0)
    target = { ...target }
    eye.z = 16 * plotSize
    field.update(eye)
    expect(draw()).toBe(data.length)
    t.addUpdateRange(3, 10)
    expect(draw()).toBe(data.length)
  } finally {
    t.dispose()
  }
})
