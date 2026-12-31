import * as T from 'three'
import { expect, it } from 'vitest'
import { apron, stripDistance, outposts, strips } from '../land'
import { baseline, seasons } from '../wilderness/seasons'
import { shoulders } from './shoulders'

it('keeps rooted grass clear of the gravel and leaves each third vertex free for prop wash', () => {
  const scene = new T.Scene()
  const update = shoulders(scene)
  const plots = scene.children.filter(o => o.userData.shoulderGrass) as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>[]
  const grown = (s: (typeof strips)[number]) => !s.staked && (s.surface === 'grass' || s.surface === 'gravel')
  const sites = strips.filter(grown)
  expect(plots).toHaveLength(sites.length + outposts.filter(grown).length)
  for (const [i, strip] of sites.entries()) {
    const eye = new T.Vector3(strip.x, strip.y, strip.z)
    for (let n = 0; n < 37; n++) update(eye)
    const mesh = plots[i], g = mesh.geometry
    const pos = g.getAttribute('position'), count = g.drawRange.count
    expect(mesh.visible && mesh.receiveShadow && mesh.userData.shoulderGrass).toBe(true)
    expect(g.index).toBeNull()
    expect(count).toBeGreaterThan(0)
    expect(count % 3).toBe(0)
    expect(count).toBeLessThanOrEqual(39000 * 3)
    let clearance = Infinity, apronGap = Infinity, low = Infinity, high = 0, widths = Infinity
    for (let j = 0; j < count; j++) {
      const x = pos.getX(j), z = pos.getZ(j)
      clearance = Math.min(clearance, stripDistance(strip, x, z))
      apronGap = Math.min(apronGap, apron(x, z))
      if (j % 3 !== 2) continue
      const h = pos.getY(j) - Math.max(pos.getY(j - 1), pos.getY(j - 2))
      low = Math.min(h, low)
      high = Math.max(h, high)
      widths = Math.min(widths, Math.hypot(pos.getX(j - 1) - pos.getX(j - 2), pos.getZ(j - 1) - pos.getZ(j - 2)))
    }
    expect(widths).toBeGreaterThan(.009)
    expect(clearance).toBeGreaterThan(strip.surface === 'gravel' ? 1 : 0)
    expect(apronGap).toBeGreaterThan(1)
    expect(low).toBeGreaterThan(0)
    expect(high).toBeGreaterThan(.3)
    expect(high).toBeLessThan(.7)
    g.dispose()
  }
  update.season({ ...seasons.winter, name: 'winter' })
  expect(plots.every(m => !m.visible)).toBe(true)
  update.season(baseline)
  plots[0].material.dispose()
})
