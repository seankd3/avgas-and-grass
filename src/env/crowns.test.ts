import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { crownGeometry, crownRanges, sprayRange } from './crowns'
import * as plant from './plant'
import { streamStands } from './stands'

// Capture the geometry Three sees between the two draw hooks. The renderer
// can retain its drawRange reference until after other stands have drawn.
function draw(mesh: T.InstancedMesh, scene: T.Scene, camera: T.Camera) {
  const args: Parameters<typeof mesh.onBeforeRender> =
    [null!, scene, camera, mesh.geometry, mesh.material as T.Material, null!]
  mesh.onBeforeRender(...args)
  const selected = mesh.geometry
  mesh.onAfterRender(...args)
  return selected
}

it('shares only the center card at distance, keeping the full stand for the near eye', () => {
  const cards = crownGeometry(), bind = crownRanges(cards)
  const material = new T.MeshBasicMaterial(), scene = new T.Scene()
  const stand = (x: number) => {
    const mesh = new T.InstancedMesh(cards, material, 2)
    mesh.setMatrixAt(0, new T.Matrix4().makeTranslation(x, 100, 0))
    mesh.setMatrixAt(1, new T.Matrix4().makeTranslation(x + 200, 100, 0))
    mesh.computeBoundingSphere()
    bind(mesh)
    return mesh
  }
  const a = stand(0), b = stand(1000)
  const eye = new T.PerspectiveCamera(), mirror = new T.PerspectiveCamera()
  const rig = new T.Group()
  rig.add(eye)
  rig.position.set(-sprayRange + .01, 100, 0)
  rig.updateMatrixWorld()
  mirror.position.set(rig.position.x, -100, 0)
  mirror.updateMatrixWorld()
  const single = draw(a, scene, mirror)
  expect(single).toBe(draw(b, scene, eye))
  expect(draw(a, scene, eye)).toBe(cards)
  expect(a.geometry).toBe(cards)
  expect(b.geometry).toBe(cards)
  expect(cards.index!.count).toBe(24)
  expect(cards.drawRange.count).toBe(Infinity)
  expect(single.drawRange).toEqual({ start: 0, count: 6 })
  expect(single.index).toBe(cards.index)
  for (const name in cards.attributes) expect(single.attributes[name]).toBe(cards.attributes[name])
  for (const vertex of single.index!.array.slice(0, 6)) expect(single.attributes.normal.getY(vertex)).toBe(1)
  const dispose = vi.fn()
  single.addEventListener('dispose', dispose)
  a.dispose()
  b.dispose()
  expect(dispose).not.toHaveBeenCalled()
  cards.dispose()
  cards.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
  material.dispose()
})

it('keeps every streamed root and restores sprays on recycled stands after flying back', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const cards = crownGeometry(), material = new T.MeshBasicMaterial()
  vi.spyOn(performance, 'now').mockReturnValue(0)
  vi.spyOn(plant, 'plantPacked').mockImplementation((i, j) => new Float32Array([
    (i + .5) * plant.size, 10, (j + .5) * plant.size, 12, 4, 2, 1, 1, 1, 1, 1,
  ]))
  try {
    const stands = streamStands(scene, [], cards, material, [])
    const matrix = new T.Matrix4(), root = new T.Vector3()
    const flight = (x: number) => {
      camera.position.set(x, 64, 96)
      camera.updateMatrixWorld()
      stands.update(camera.position)
      let trees = 0, triangles = 0, nearby = 0
      for (const mesh of scene.children as T.InstancedMesh[]) {
        if (!mesh.visible) continue
        const count = mesh.count
        const geometry = draw(mesh, scene, camera)
        expect(mesh.count).toBe(count)
        expect(mesh.geometry).toBe(cards)
        trees += count
        triangles += count * Math.min(geometry.index!.count, geometry.drawRange.count) / 3
        for (let i = 0; i < count; i++) {
          mesh.getMatrixAt(i, matrix)
          if (root.setFromMatrixPosition(matrix).distanceTo(camera.position) >= sprayRange) continue
          nearby++
          expect(geometry).toBe(cards)
        }
      }
      expect(nearby).toBeGreaterThan(0)
      expect(triangles).toBeLessThan(trees * 4)
      return { trees, triangles, nearby }
    }
    const first = flight(96)
    const previous = new Set(scene.children)
    flight(9600)
    expect(scene.children.some(mesh => previous.has(mesh))).toBe(true)
    expect(flight(96)).toEqual(first)
  } finally {
    cards.dispose()
    material.dispose()
    vi.restoreAllMocks()
  }
  expect(scene.children).toHaveLength(0)
})
