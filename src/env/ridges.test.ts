import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { screen } from '../../tests/screen'
import { altitude, noise, random, strips } from '../land'
import type { fixedTilePool, FixedTileHandle } from './geometryPool'
import { cells, row } from './patch'
import { drowned, ridgeHorizon, ridgesOf, ridgeSpan } from './ridges'
import { rootSize } from './alpine/horizon'
import { horizon } from './tiles'
import { stream } from './tiles'

const pools: ReturnType<typeof fixedTilePool>[] = []
vi.mock('./geometryPool', async original => {
  const real = await original<typeof import('./geometryPool')>()
  return { ...real, fixedTilePool: (...args: Parameters<typeof fixedTilePool>) => {
    pools.push(real.fixedTilePool(...args))
    return pools.at(-1)!
  } }
})

const eyeAt = (x: number, y: number, z: number) => {
  const camera = new T.PerspectiveCamera(60, 1.7, 0.5, 30000)
  camera.position.set(x, y, z)
  camera.updateMatrixWorld()
  return camera
}
type Drawn = { x: number; z: number; size: number; p: Float32Array }
/** The drawn land, never higher than its triangles whichever way each square is split. */
function surface(tiles: Drawn[]) {
  const squares = new Map<number, Drawn[]>(), key = (x: number, z: number) => Math.floor(x / 128) * 4096 + Math.floor(z / 128)
  for (const t of tiles) for (let x = t.x; x < t.x + t.size; x += 128) for (let z = t.z; z < t.z + t.size; z += 128) {
    const k = key(x, z), there = squares.get(k)
    if (there) there.push(t)
    else squares.set(k, [t])
  }
  return (x: number, z: number) => {
    let low = Infinity
    for (const t of squares.get(key(x, z)) ?? []) {
      const { size } = t
      if (x < t.x || z < t.z || x >= t.x + size || z >= t.z + size) continue
      const u = (x - t.x) / size * cells, v = (z - t.z) / size * cells
      const i = Math.min(cells - 1, Math.floor(u)), j = Math.min(cells - 1, Math.floor(v)), a = u - i, b = v - j
      const h = (k: number) => t.p[k * 3 + 1], k = j * row + i
      const nw = h(k), ne = h(k + 1), sw = h(k + row), se = h(k + row + 1)
      // Rock faces lean off the grid, so take the lowest corner of theirs.
      low = Math.min(low, size <= 128 ? Math.min(nw, ne, sw, se) : Math.min(
        a > b ? nw + a * (ne - nw) + b * (se - ne) : nw + b * (sw - nw) + a * (se - sw),
        a + b < 1 ? nw + a * (ne - nw) + b * (sw - nw) : se + (1 - a) * (sw - se) + (1 - b) * (ne - se)))
    }
    return low
  }
}
/** Walk the line of sight and look for ground above it. */
function covered(ground: ReturnType<typeof surface>, eye: T.Vector3, x: number, y: number, z: number, step: number) {
  // Nothing is ever hidden by land closer than this.
  const far = Math.hypot(x - eye.x, z - eye.z), n = Math.ceil(far / step)
  for (let k = Math.floor(n * 300 / far); k < n; k++) {
    const t = k / n, h = ground(eye.x + t * (x - eye.x), eye.z + t * (z - eye.z))
    if (h !== Infinity && h >= eye.y + t * (y - eye.y) - 0.01) return true
  }
  return false
}

it('never hides anything a brute-force line of sight can reach, over invented mountains', () => {
  const rng = random(41)
  let hidden = 0, exposed = 0
  for (let world = 0; world < 5; world++) {
    const shift = rng() * 1e4, tall = 200 + rng() * 1500, rough = 500 + rng() * 1800
    const height = (x: number, z: number) => tall * (1 - Math.abs(2 * noise(x / rough + shift, z / rough) - 1)) ** 2 + 60 * noise(x / 190, z / 170 + shift)
    const ridges = ridgeHorizon(), tiles: Drawn[] = []
    ridges.clear = () => true
    const lay = (x: number, z: number, size: number) => {
      if (size > 128 && (size > 2048 || rng() < 0.5)) {
        for (const u of [0, size / 2]) for (const v of [0, size / 2]) lay(x + u, z + v, size / 2)
        return
      }
      const p = new Float32Array(row * row * 3)
      for (let j = 0; j < row; j++) for (let i = 0; i < row; i++) {
        const u = x + i * size / cells, v = z + j * size / cells
        p.set([u, height(u, v), v], (j * row + i) * 3)
      }
      tiles.push({ x, z, size, p })
      ridges.show(x, z, size, p)
    }
    for (const x of [-8192, -4096, 0, 4096]) for (const z of [-8192, -4096, 0, 4096]) lay(x, z, 4096)
    const ground = surface(tiles)
    for (let look = 0; look < 6; look++) {
      const x = rng() * 5000 - 2500, z = rng() * 5000 - 2500
      const camera = eyeAt(x, ground(x, z) + 60 + rng() ** 3 * 900, z)
      expect(ridges.look(camera)).toBe(true)
      for (let k = 0; k < 100; k++) {
        // Drift about, now and then further than one march reaches.
        camera.position.add(new T.Vector3().randomDirection().multiplyScalar(k % 20 ? 1.5 : 9))
        camera.position.y = Math.max(camera.position.y, ground(camera.position.x, camera.position.z) + 40)
        camera.updateMatrixWorld()
        ridges.look(camera)
        const x0 = rng() * 15000 - 7800, z0 = rng() * 15000 - 7800, wide = 20 + rng() * 500, y1 = height(x0, z0) + rng() * 120
        const box = { x0, z0, x1: x0 + wide, z1: z0 + wide, y0: 0, y1 }
        if (!ridges.hides(box)) { exposed++; continue }
        hidden++
        for (let s = 0; s < 7; s++) {
          const u = s & 1 ? box.x1 : x0, v = s & 2 ? box.z1 : z0
          const [px, pz] = s < 4 ? [u, v] : [x0 + rng() * wide, z0 + rng() * wide]
          if (!covered(ground, camera.position, px, y1, pz, 8)) throw Error(`Hid ${px},${y1},${pz} from ${camera.position.toArray()}`)
        }
      }
    }
  }
  expect(hidden).toBeGreaterThan(300)
  expect(exposed).toBeGreaterThan(300)
}, 120000)

it('draws everything whenever it cannot be sure', () => {
  const ridges = ridgeHorizon(), flat = (y: number) => {
    const p = new Float32Array(row * row * 3)
    for (let k = 0; k < row * row; k++) p[k * 3 + 1] = y
    return p
  }
  const far = { x0: 3000, x1: 3100, y0: 0, y1: 20, z0: 100, z1: 200 }
  const hides = (camera: T.Camera = eyeAt(64, 50, 64)) => ridges.look(camera) && ridges.hides(far)
  for (let x = -4096; x < 8192; x += 128) for (let z = -4096; z < 4096; z += 128) ridges.show(x, z, 128, flat(x === 1024 || x === 1152 ? 700 : 0))
  // Nobody vouched that the eye is above ground.
  expect(hides()).toBe(false)
  ridges.clear = (_x, y) => y > 1
  expect(hides()).toBe(true)
  expect(hides(eyeAt(64, 0, 64))).toBe(false)
  expect(hides(eyeAt(64, 5000, 64))).toBe(false)
  expect(hides(new T.OrthographicCamera())).toBe(false)
  // Anything close is drawn, even behind the wall.
  expect(ridges.look(eyeAt(950, 50, 64)) && ridges.hides({ x0: 1300, x1: 1310, y0: 0, y1: 1, z0: 60, z1: 70 })).toBe(false)
  // A hole on this side of the wall could be seen through.
  for (let z = -1024; z < 1024; z += 128) ridges.hide(512, z, 128)
  expect(hides()).toBe(false)
  for (let z = -1024; z < 1024; z += 128) ridges.show(512, z, 128, null)
  expect(hides()).toBe(true)
  // The wall blends into a lower parent mesh.
  for (let z = -1024; z < 1024; z += 128) for (const x of [1024, 1152])
    ridges.show(x, z, 128, flat(700), { x: 0, z: -4096, size: 8192, positions: flat(0) })
  expect(hides()).toBe(false)
  expect(drowned).toBeLessThan(-1e5)
})

it('skips only land that the drawn land covers, on the real map from low in the valleys', () => {
  const scene = new T.Scene(), material = new T.MeshBasicMaterial(), brush = new T.MeshBasicMaterial(), card = screen()
  const nothing = () => null
  const water = { add: nothing, addFromTerrain: nothing, setVisible() {}, remove() {}, flush() {}, dispose() {} }
  const update = stream(scene, material, water as never, brush, () => {})
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const ridges = ridgesOf(scene), rng = random(5)
  let drawn = 0, skipped = 0
  try {
    // Settle the land once, then look at it from several low places.
    const home = strips[0], shown: (Drawn & { tile: FixedTileHandle })[] = []
    update(new T.Vector3(home.x, altitude(home.x, home.z) + 45, home.z))
    for (const pool of pools) for (const tile of pool.slots) if (tile?.visible) {
      const p = pool.readAttr(tile, 'position'), size = 2 ** Math.round(Math.log2(p[cells * 3] - p[0]))
      shown.push({ tile, p, size, x: Math.round(p[0] / size) * size, z: Math.round(p[2] / size) * size })
    }
    const ground = surface(shown)
    for (const strip of strips.slice(1, 7)) {
      const away = Math.hypot(strip.x - home.x, strip.z - home.z)
      const x = home.x + (strip.x - home.x) / away * 1500, z = home.z + (strip.z - home.z) / away * 1500
      const camera = eyeAt(x, Math.max(altitude(x, z), 2) + 60, z)
      expect(ridges.look(camera)).toBe(true)
      let hiddenHere = 0
      for (const { tile: { box } } of shown) {
        if (!ridges.hides(box, 14, 1)) continue
        hiddenHere++
        for (let s = 0; s < 6; s++) {
          const u = s < 4 ? box[s & 1 ? 'x1' : 'x0'] : box.x0 + rng() * (box.x1 - box.x0)
          const v = s < 4 ? box[s & 2 ? 'z1' : 'z0'] : box.z0 + rng() * (box.z1 - box.z0)
          if (!covered(ground, camera.position, u, box.y1 + 14, v, 10)) throw Error(`Hid land at ${u},${v} from ${camera.position.toArray()}`)
        }
      }
      // What is drawn is what is in view, less exactly those.
      const count = () => card.render(scene, camera).draws.reduce((n, d) => n + d.count, 0)
      const with_ = count(), test = vi.spyOn(ridges, 'look').mockReturnValue(false), without = count()
      test.mockRestore()
      expect(with_).toBeLessThanOrEqual(without)
      drawn += shown.length
      skipped += hiddenHere
    }
    // No drawn vertex may leave the bounds that decide whether its group is drawn at all.
    const v = new T.Vector3()
    for (const pool of pools) for (const tile of pool.slots) if (tile?.visible) {
      const p = pool.readAttr(tile, 'position'), sphere = pool.mesh.geometry.boundingSphere!
      for (let k = 0; k < p.length; k += 48)
        if (sphere.distanceToPoint(v.fromArray(p, k)) > 0.01) throw Error(`Bounds miss ${v.toArray()}`)
    }
  } finally {
    clock.mockRestore()
    material.dispose()
    brush.dispose()
  }
  expect(skipped).toBeGreaterThan(drawn * 0.05)
}, 300000)

it('spans all the land that can be drawn at once, so far tiles never stand in for near ones', () => {
  expect(ridgeSpan).toBeGreaterThan(2 * (horizon + 500 + rootSize))
})
