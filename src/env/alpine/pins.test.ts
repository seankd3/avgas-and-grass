import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { altitude } from '../../land'
import { drawnRuns } from '../parts'
import { cells, count, edgeNodes, patchIndices, row } from '../patch'
import { stream } from '../tiles'
import { type Beside, pin } from './pins'

type Drawn = { x: number; z: number; size: number; p: Float32Array; field: boolean }
/** Every tile of land on show, by its mesh. */
function drawn(scene: T.Scene) {
  const tiles: Drawn[] = []
  for (const mesh of scene.children as T.Mesh[]) {
    if (!mesh.visible || !mesh.geometry?.getAttribute('biome')) continue
    const all = mesh.geometry.getAttribute('position').array as Float32Array, strip = mesh.geometry.getAttribute('airfield')
    for (const { start, count: n } of drawnRuns(mesh)) for (let at = start; at < start + n; at += patchIndices.length) {
      const slot = at / patchIndices.length, p = all.subarray(slot * count * 3, (slot + 1) * count * 3)
      const size = [16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8, 4].find(s => Math.abs(p[3 * cells] - p[0] - s) < s * 0.2)!
      tiles.push({ x: Math.round(p[0] / size) * size, z: Math.round(p[2] / size) * size, size, p, field: strip.getZ(slot * count) > 0 })
    }
  }
  return tiles
}
/** The widest gap between two edges that meet, as the eye sees it: metres of height for each metre away. */
function gaps(tiles: Drawn[], eye: T.Vector3) {
  const at = (x: number, z: number) => tiles.find(t => x > t.x && x < t.x + t.size && z > t.z && z < t.z + t.size)
  const list: number[] = []
  for (const t of tiles) for (const [ax, az] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const mid = { x: t.x + t.size / 2, z: t.z + t.size / 2 }, o = at(mid.x + ax * (t.size / 2 + 1), mid.z + az * (t.size / 2 + 1))
    if (!o || o.size < t.size || t.field) continue
    for (let k = 1; k < cells; k++) {
      const node = ax ? k * row + (ax > 0 ? cells : 0) : (az > 0 ? cells : 0) * row + k
      const f = ((ax ? t.z - o.z : t.x - o.x) + (k * t.size) / cells) / (o.size / cells), a = Math.min(cells - 1, Math.floor(f))
      const n0 = ax ? a * row + (ax > 0 ? 0 : cells) : (az > 0 ? 0 : cells) * row + a, n1 = n0 + (ax ? row : 1)
      const y = o.p[3 * n0 + 1] + (f - a) * (o.p[3 * n1 + 1] - o.p[3 * n0 + 1])
      const away = Math.hypot(t.p[3 * node] - eye.x, t.p[3 * node + 1] - eye.y, t.p[3 * node + 2] - eye.z)
      list.push(Math.abs(y - t.p[3 * node + 1]) / Math.max(20, away))
    }
  }
  return list.sort((a, b) => a - b)
}

it('leaves no gap between tiles of unlike detail, standing still or flying on', () => {
  vi.stubGlobal('Worker', undefined)
  const scene = new T.Scene()
  const water = { add: () => null, addFromTerrain: () => null, setVisible() {}, remove() {}, flush() {} }
  const update = stream(scene, new T.MeshBasicMaterial(), water as never, new T.MeshBasicMaterial(), () => {})
  const eye = new T.Vector3(0, 4500, -6000)
  for (const [dx, y] of [[0, 4500], [260, 4400], [700, 4000], [1300, 2600]]) {
    eye.set(dx, Math.max(y, altitude(dx, -6000) + 60), -6000)
    for (let k = 0; k < 900 && (k < 2 || update.pendingTiles()); k++) update(eye)
    update(eye.clone().add(new T.Vector3(7, 0, 0)))
    const tiles = drawn(scene), seams = gaps(tiles, eye)
    expect(tiles.length).toBeGreaterThan(300)
    // Two thirds of a pixel in a frame 1000 pixels high.
    expect(seams.at(-1)).toBeLessThan(0.0012)
  }
}, 400000)

it('moves only edges, and hangs the skirt from where they went', () => {
  const make = (tilt: number) => ({
    position: Float32Array.from({ length: 3 * count }, (_, k) => {
      const v = Math.floor(k / 3), node = v < row * row ? v : edgeNodes[v - row * row], i = node % row, j = Math.floor(node / row)
      return k % 3 === 0 ? i : k % 3 === 2 ? j : tilt * j * j - (v < row * row ? 0 : 5)
    }),
    normal: Float32Array.from({ length: 3 * count }, (_, k) => +(k % 3 === 1)),
  })
  const own = make(0.1), out = { position: new Float32Array(3 * count), normal: new Float32Array(3 * count) }
  const other: Beside = { ...make(0), x: cells, z: 0, size: 2 * cells, equal: false }
  // Twice the size, flat at zero, on the east side.
  other.position = Float32Array.from(other.position, (n, k) => k % 3 === 0 ? cells + 2 * n : n)
  pin({ x: 0, z: 0, size: cells }, own, [undefined, other, undefined, undefined], out)
  for (let v = 0; v < row * row; v++) {
    if (v % row === cells) expect(out.position[3 * v + 1]).toBeCloseTo(0, 5)
    else expect(out.position[3 * v + 1]).toBe(own.position[3 * v + 1])
  }
  edgeNodes.forEach((node, k) => expect(out.position[3 * (row * row + k) + 1]).toBeCloseTo(out.position[3 * node + 1] - 5, 5))
})

it('covers a new walking position before the terrain worker answers', () => {
  let requests = 0
  vi.stubGlobal('Worker', class {
    postMessage(m: { id?: number }) { if (m.id !== undefined) requests++ }
    terminate() {}
  })
  const scene = new T.Scene()
  const water = { add: () => null, addFromTerrain: () => null, setVisible() {}, remove() {}, flush() {} }
  const material = new T.MeshBasicMaterial(), brush = new T.MeshBasicMaterial()
  const update = stream(scene, material, water as never, brush, () => {})
  try {
    update(new T.Vector3(0, 600, 0))
    const x = -160, z = -2600
    update(new T.Vector3(x, altitude(x, z) + 1.65, z))
    const tiles = drawn(scene)
    // The eye is right on a tile seam. Check the ground on both sides.
    for (const dx of [-1, 1]) {
      const tile = tiles.find(t => x + dx > t.x && x + dx < t.x + t.size && z >= t.z && z < t.z + t.size)
      expect(tile).toBeDefined()
      console.log('First walking frame, terrain spacing (m)', tile!.size / cells)
      expect(tile!.size / cells).toBeLessThanOrEqual(2)
    }
    expect(requests).toBeGreaterThan(0)
    expect(update.pendingTiles()).toBeGreaterThan(0)
  } finally {
    material.dispose()
    brush.dispose()
    vi.unstubAllGlobals()
  }
}, 120000)
