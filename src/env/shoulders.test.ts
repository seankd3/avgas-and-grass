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
