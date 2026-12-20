import * as T from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import * as land from '../../land'
import * as habitat from '../ecology'
import { canopyLift } from '../patch'
import { stream } from '../tiles'
import { weather } from '../weather'
import {
  bindGroveViewport,
  distantRoots,
  groveLimit,
  grovePrefetchRange,
  groveViewportMetrics,
  tileGroves,
  treelineMaterial,
} from '../treeline'
import { groveAtlas, groveSpan } from './groves'

afterEach(() => vi.restoreAllMocks())

it('bakes overlapping crowns, distinct elevated silhouettes and normalized relief in every cell', () => {
  const { map, relief } = groveAtlas()
  const rgba = map.image.data!, shape = relief.image.data!
  expect(map.generateMipmaps && relief.generateMipmaps).toBe(true)
  const spruceLeaders: number[] = []
  for (let id = 0; id < 16; id++) {
    let changed = 0
    for (let face = 0; face < 2; face++) {
      let area = 0, maxNormal = 0, low = 255, high = 0
      const tops = new Array<number>(128).fill(0)
      for (let b = 0; b < 128; b++) for (let a = 0; a < 128; a++) {
        const p = 4 * (((face * 2 + (id >> 3)) * 128 + b) * 1024 + id % 8 * 128 + a)
        if (face && rgba[p + 3] !== rgba[p + 3 - 1024 * 256 * 4]) changed++
        if (!rgba[p + 3]) continue
        area++
        tops[a] = b
        maxNormal = Math.max(maxNormal, Math.hypot(shape[p] / 127.5 - 1, shape[p + 1] / 127.5 - 1))
        low = Math.min(low, shape[p + 3])
        high = Math.max(high, shape[p + 3])
      }
      expect(area).toBeGreaterThan(1000)
      expect(maxNormal).toBeLessThan(1.012)
      expect(low).toBeGreaterThan(0)
      expect(high - low).toBeGreaterThan(70)
      if (!face) {
        if (id < 4) spruceLeaders.push(tops.indexOf(Math.max(...tops)))
        const peaks = tops.filter((h, i) => h > tops[i - 1] && h >= tops[i + 1])
        expect(new Set(peaks).size).toBeGreaterThanOrEqual(3)
      }
    }
    expect(changed).toBeGreaterThan(400)
  }
  // Repeated central spires made distant groups read as identical rows.
  expect(Math.max(...spruceLeaders) - Math.min(...spruceLeaders)).toBeGreaterThan(24)
  map.dispose()
  relief.dispose()
})

it('favours forest edges, burn margins, crests and banks over uniform interior', () => {
  const site = { ...habitat.ecology(0, 0), canopy: 1, burn: 0, alder: 0, willow: 0 }
  const height = vi.spyOn(land, 'altitude').mockReturnValue(50)
  const bank = vi.spyOn(land, 'bank').mockReturnValue(200)
  const ecology = vi.spyOn(habitat, 'ecology').mockReturnValue(site)
  const count = () => distantRoots(0, 0).roots.filter((u, i) => i % 3 === 0 && u >= 448 && u < 512).length
  const flat = count()
  expect(flat).toBeGreaterThan(0)
  ecology.mockImplementation(x => x >= 512 ? { ...site, canopy: 0 } : site)
  expect(count()).toBeGreaterThan(flat * 1.5)
  ecology.mockImplementation(x => x >= 512 ? { ...site, burn: 1 } : site)
  expect(count()).toBeGreaterThan(flat * 1.5)
  ecology.mockReturnValue(site)
  height.mockImplementation(x => x >= 448 && x < 512 ? 65 : 50)
  expect(count()).toBeGreaterThan(flat * 1.5)
  height.mockReturnValue(50)
  bank.mockReturnValue(22)
  expect(count()).toBeGreaterThan(flat * 1.5)
  expect(distantRoots(0, 0).trees).toHaveLength(2 * groveLimit)
  bank.mockReturnValue(-1)
  expect(distantRoots(0, 0).trees).toHaveLength(0)
  bank.mockReturnValue(200)
  height.mockReturnValue(500)
  expect(distantRoots(0, 0).trees).toHaveLength(0)
})

it('keeps stable, bounded quadrants clear of water, strips and barren land', () => {
  const group = tileGroves(0, -2048)
  expect(group).toEqual(tileGroves(0, -2048))
  expect(group.roots.length).toBeGreaterThan(30)
  expect(group.roots.length).toBeLessThanOrEqual(4 * 3 * groveLimit)
  for (let i = 0; i < group.roots.length; i += 3) {
    const [x, y, z] = group.roots.subarray(i, i + 3)
    expect(y > 2.4 && y < 425 && land.bank(x, z) > 5).toBe(true)
    expect(land.approach(x, z) || land.apron(x, z) < 12 || land.barren(x, z)).toBe(false)
  }
})

function program() {
  const scene = new T.Scene()
  weather(scene, new T.Texture()).system.update(new T.PerspectiveCamera())
  const material = treelineMaterial()
  const mesh = new T.Mesh(new T.BufferGeometry(), material)
  scene.add(mesh)
  mesh.geometry.dispose()
  return { material }
}

it('releases both owned textures exactly once on material disposal', () => {
  const { material } = program()
  const map = vi.spyOn(material.userData.textures.groveColor, 'dispose')
  const relief = vi.spyOn(material.userData.textures.groveRelief, 'dispose')
  material.dispose()
  material.dispose()
  expect(map).toHaveBeenCalledTimes(1)
  expect(relief).toHaveBeenCalledTimes(1)
})

it('builds native TSL NodeMaterial for distant grove billboards', () => {
  const { material } = program()
  expect((material as unknown as { isNodeMaterial?: boolean }).isNodeMaterial).toBe(true)
  material.dispose()
})

it('scales grove point size proportionally to active viewport height and clamps to hardware limits', () => {
  const projY = 1.732, treeH = 18, depth = 1200
  const cases = [
    { vp: 1080, hwMax: 2048 }, // 1080p DPR 1 scale 1.0
    { vp: 2160, hwMax: 2048 }, // 4K DPR 2 native
    { vp: 1080, hwMax: 2048 }, // 4K @ 0.5 render scale
    { vp: 432, hwMax: 2048 },  // river reflection target
  ]
  const fractions = cases.map(({ vp, hwMax }) => {
    const { halfHeight, maxPx } = groveViewportMetrics(vp, hwMax)
    const px = Math.min(maxPx, (treeH * groveSpan * projY * halfHeight) / depth)
    return px / vp
  })
  for (const frac of fractions) expect(frac).toBeCloseTo(fractions[0], 5)
  // Low hardware point size ceiling must clamp maxPx.
  expect(groveViewportMetrics(2160, 32).maxPx).toBe(32)
  const material = treelineMaterial()
  const mesh = new T.Mesh(new T.BufferGeometry(), material)
  bindGroveViewport(mesh, material)
  mesh.geometry.dispose()
  material.dispose()
})

it('skips surveying groves on distant 2048 m tiles outside the visibility prefetch range', () => {
  const tileDist = (x: number, z: number, size: number) => {
    const dx = Math.max(0, x, -x - size)
    const dz = Math.max(0, z, -z - size)
    return Math.hypot(dx, dz)
  }
  // At world origin, 2048 m tiles within 4096*1.28 span [-6144..4096], 48+ tiles,
  // but only the 16 tiles within grovePrefetchRange should be surveyed.
  const surveyed: [number, number][] = []
  for (let x = -8192; x < 8192; x += 2048) {
    for (let z = -8192; z < 8192; z += 2048) {
      if (tileDist(x, z, 2048) < grovePrefetchRange) surveyed.push([x, z])
    }
  }
  expect(surveyed.length).toBe(16)
  // Verify total altitude() calls across those 16 tiles stay well under baseline's 28k.
  const altSpy = vi.spyOn(land, 'altitude')
  let totalRoots = 0
  for (const [x, z] of surveyed) totalRoots += tileGroves(x, z).roots.length / 3
  expect(altSpy.mock.calls.length).toBeLessThan(26000)
  expect(totalRoots).toBeGreaterThan(2000)
  expect(totalRoots).toBeLessThan(7000)
})

// Check the actual active indices, including the hanging edge skirts and both
// extremes of the canopy shader, before and after the camera changes LOD.
function checkTerrainBounds(scene: T.Scene, material: T.Material) {
  const vertex = new T.Vector3()
  let closestRadius = Infinity
  for (const mesh of scene.children) {
    if (!(mesh instanceof T.Mesh) || !mesh.visible || mesh.material !== material) continue
    const g = mesh.geometry as T.BufferGeometry
    const sphere = g.boundingSphere!
    const pos = g.getAttribute('position')
    const indices = g.getIndex()!
    closestRadius = Math.min(closestRadius, sphere.radius)
    for (let i = 0; i < g.drawRange.count; i++) {
      vertex.fromBufferAttribute(pos, indices.getX(i))
      // The endpoint farther from the centre bounds the whole vertical segment.
      if (vertex.y + canopyLift / 2 >= sphere.center.y) vertex.y += canopyLift
      if (!sphere.containsPoint(vertex)) throw new Error('Terrain escapes its culling sphere at ' + vertex.toArray())
    }
  }
  expect(closestRadius).toBeLessThan(1000)
}

it('streams groves forward even when synchronous updates exceed the frame budget', () => {
  const scene = new T.Scene()
  const mat = new T.MeshLambertMaterial()
  const brushMat = new T.MeshBasicMaterial()
  const waterPool = {
    add: vi.fn(() => null),
    addFromTerrain: vi.fn(() => null),
    setVisible: vi.fn(),
    remove: vi.fn(),
    flush: vi.fn(),
  }
  const update = stream(scene, mat, waterPool as never, brushMat, () => {})
  let now = 0, stepMs = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (now += stepMs))
  // Let the origin traversal finish building distant 2048 m tiles with points === undefined
  // (e.g. z in [-6144..-4096], at d = 4096 >= grovePrefetchRange from origin).
  for (let i = 0; i < 6; i++) update(new T.Vector3(0, 120, 0))
  const groves = scene.children.find((o): o is T.Mesh => o instanceof T.Mesh && !!o.geometry.getAttribute('tree'))!
  expect(groves).toBeDefined()
  const countBefore = () => {
    const pos = groves.geometry.getAttribute('position') as T.BufferAttribute
    const idx = groves.geometry.getIndex()
    const n = idx ? Math.min(groves.geometry.drawRange.count, idx.count) : Math.min(groves.geometry.drawRange.count, pos.count)
    let found = 0
    for (let i = 0; i < n; i += 6) {
      const vi = idx ? idx.getX(i) : i
      if (pos.getZ(vi) <= -4096 && pos.getZ(vi) > -6144) found++
    }
    return found
  }
  checkTerrainBounds(scene, mat)
  expect(countBefore()).toBe(0)
  expect(update.pendingTiles()).toBe(0)
  expect(update.pendingGroves()).toBe(0)
  // Now exhaust the 1.6 ms synchronous budget on every frame and fly north so those
  // already-built 2048 m tiles enter grovePrefetchRange and must use the fallback path.
  stepMs = 10
  const target = new T.Vector3(0, 120, -2500)
  update(target)
  expect(update.pendingTiles()).toBeGreaterThan(0)
  expect(update.pendingGroves()).toBeGreaterThan(0)
  for (let i = 1; i < 16; i++) update(target)
  expect(countBefore()).toBeGreaterThan(0)
  stepMs = 0
  update(target)
  checkTerrainBounds(scene, mat)
  expect(update.pendingTiles()).toBe(0)
  expect(update.pendingGroves()).toBe(0)
  mat.dispose()
  brushMat.dispose()
})
