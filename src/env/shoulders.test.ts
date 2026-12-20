import * as T from 'three'
import { expect, it } from 'vitest'
import { seasonModifiers } from '../wilderness/seasons'
import { shoulders } from './shoulders'

it('roots each tuft together and packs only the exposed height for propwash', () => {
  const scene = new T.Scene()
  const update = shoulders(scene)
  const eye = new T.Vector3(18, 9.64, 5)
  update(eye)
  const mesh = scene.children.find(o => o.visible && o.userData.shoulderGrass) as T.Mesh
  const { attributes: { position, color }, index, drawRange } = mesh.geometry
  expect(position.count).toBeLessThanOrEqual(13000 * 12)
  expect(color.normalized).toBe(true)
  expect(drawRange.count).toBeGreaterThan(0)
  expect(drawRange.count % 24).toBe(0)

  let diameter = 0, heightError = 0, grounded = 0
  for (let start = 0; start < drawRange.count; start += 24) {
    const tuft = new Set(index!.array.slice(start, start + 24))
    const roots = [...tuft].filter(i => color.getW(i) === 0)
    expect(roots.length).toBe(4)
    const first = roots[0]
    for (const i of roots) {
      const dx = position.getX(i) - position.getX(first), dz = position.getZ(i) - position.getZ(first)
      diameter = Math.max(diameter, Math.hypot(dx, dz))
    }
    // Spruce Creek's flat east shoulder is graded to exactly 8 m.
    const x = position.getX(first), z = position.getZ(first)
    if (x < 17 || x > 24 || z < -440 || z > 60) continue
    expect(position.getY(first)).toBeLessThan(8)
    for (const i of tuft) {
      const exposed = Math.max(0, position.getY(i) - 8)
      heightError = Math.max(heightError, Math.abs(exposed - color.getW(i)))
    }
    grounded++
  }
  expect(grounded).toBeGreaterThan(0)
  expect(diameter).toBeLessThan(0.035)
  expect(heightError).toBeLessThan(0.002)
  update.season(seasonModifiers('winter'))
  update(eye)
  expect(mesh.visible).toBe(false)
  update.season(seasonModifiers('summer'))
  update(eye)
  expect(mesh.visible).toBe(true)
})

it('reuses the near layer within its guard band, switches airstrips and hides in snow', () => {
  const scene = new T.Scene()
  const update = shoulders(scene)
  const close = scene.children.filter(
    (o): o is T.Mesh<T.InstancedBufferGeometry> => o instanceof T.Mesh && o.geometry.isInstancedBufferGeometry,
  )
  expect(close).toHaveLength(2)
  const layer = close[0].geometry
  const roots = layer.getAttribute('tuft') as T.InstancedBufferAttribute
  expect(close[1].geometry.getAttribute('tuft')).toBe(roots)
  // DynamicDrawUsage forces full uploads even when the list did not change.
  expect(roots.usage).not.toBe(T.DynamicDrawUsage)
  const visit = (p: T.Vector3) => {
    for (let i = 0; i < 38; i++) update(p)
    expect(close.every(o => o.visible)).toBe(true)
    expect(layer.instanceCount).toBeGreaterThan(0)
    for (let i = 0; i < layer.instanceCount; i++) {
      expect(Math.abs(roots.getZ(i) - p.z)).toBeLessThanOrEqual(16)
    }
    return roots.array.slice(0, layer.instanceCount * roots.itemSize)
  }
  const home = new T.Vector3(19, 9.42, 5)
  const initial = visit(home)
  const version = roots.version
  update(new T.Vector3(19, 9.42, 4.5))
  expect(roots.version).toBe(version)
  update(new T.Vector3(19, 90, 5))
  expect(close.some(o => o.visible)).toBe(false)
  update(new T.Vector3(3500, 20, 1200))
  expect(close.some(o => o.visible)).toBe(false)
  visit(new T.Vector3(130, 5, -2470))
  update.season(seasonModifiers('winter'))
  expect(close.some(o => o.visible)).toBe(false)
  update(home)
  expect(close.some(o => o.visible)).toBe(false)
  update.season(seasonModifiers('summer'))
  expect(visit(home)).toEqual(initial)
})

it('prepares runway grass off screen and reveals exactly one batch per live frame', () => {
  const eye = new T.Vector3(19, 9.42, 5)
  function runway() {
    const scene = new T.Scene()
    const update = shoulders(scene)
    update(eye)
    const mesh = scene.children.find(o => o.userData.shoulderGrass && o.visible) as T.Mesh
    const { drawRange, attributes } = mesh.geometry
    const position = attributes.position as T.BufferAttribute
    const color = attributes.color as T.BufferAttribute
    const state = () => [drawRange.count, position.version, color.version, ...position.updateRanges, ...color.updateRanges]
    return { update, position, color, drawRange, state }
  }
  const live = runway(), idle = runway()
  const initial = live.state()
  for (let i = 0; i < 9; i++) idle.update.prepare() // two batches plus a partial one
  expect(idle.state()).toEqual(initial)
  const tail = live.drawRange.count / 24 * 12
  expect(idle.position.getY(tail)).toBeGreaterThan(0)
  expect(live.position.getY(tail)).toBe(0)
  for (let i = 0; i < 5; i++) {
    expect(idle.state()).toEqual(live.state())
    const count = live.drawRange.count / 24 * 12
    for (const key of ['position', 'color'] as const) {
      const data = idle[key].array.subarray(0, count * idle[key].itemSize)
      expect(data.every((v, j) => v === live[key].array[j])).toBe(true)
      live[key].clearUpdateRanges()
      idle[key].clearUpdateRanges()
    }
    live.update(eye)
    idle.update(eye)
  }
})
