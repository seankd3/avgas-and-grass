import * as T from 'three'
import { expect, it } from 'vitest'
import { screen } from '../../tests/screen'
import { random } from '../land'
import { fixedTilePool, mergedGeometryPool, type MergedChunk } from './geometryPool'
import { offsetAllocator } from './offsetAllocator'

it('never hands out the same place twice and joins every free neighbour', () => {
  const rng = random(7), size = 4096, heap = offsetAllocator(size)
  const used = new Uint8Array(size), live: [number, number][] = []
  for (let k = 0; k < 8000; k++) {
    if (rng() < 0.52) {
      const want = 1 + Math.floor(rng() * 90), at = heap.take(want)
      if (at < 0) {
        // Refused, so no gap may be long enough.
        let run = 0, longest = 0
        for (const u of used) longest = Math.max(longest, run = u ? 0 : run + 1)
        expect(longest).toBeLessThan(want)
        continue
      }
      for (let i = at; i < at + want; i++) if (used[i]++) throw Error(`${i} handed out twice`)
      live.push([at, want])
    } else if (live.length) {
      const [at, n] = live.splice(Math.floor(rng() * live.length), 1)[0]
      used.fill(0, at, at + n)
      heap.give(at, n)
    }
  }
  expect(heap.free).toBe(used.reduce((n, u) => n + 1 - u, 0))
  for (const [at, n] of live) heap.give(at, n)
  expect(() => heap.give(5, 1)).toThrow()
  expect(heap.take(size)).toBe(0)
}, 60000)

const specs = [['position', 3], ['tag', 1]] as const
/** Triangles near x, all carrying one tag. */
function chunk(tag: number, triangles: number, x: number, z = 0) {
  const position = new Float32Array(triangles * 9)
  for (let k = 0; k < position.length; k += 3) {
    position[k] = x + (k % 7)
    position[k + 1] = k % 5
    position[k + 2] = z + (k % 11)
  }
  return { position, tag: new Float32Array(triangles * 3).fill(tag) }
}
const from = (x: number, y: number, z: number, toX: number, toY: number, toZ: number) => {
  const camera = new T.PerspectiveCamera(60, 1.6, 0.5, 30000)
  camera.position.set(x, y, z)
  camera.lookAt(toX, toY, toZ)
  camera.updateMatrixWorld()
  return camera
}

for (const indexed of [true, false]) it(`draws exactly the live chunks from what the card holds (indexed: ${indexed})`, () => {
  const rng = random(11), card = screen(), scene = new T.Scene()
  const pool = mergedGeometryPool(specs, indexed, 600, 600)
  const mesh = new T.Mesh(pool.geometry)
  mesh.frustumCulled = false
  scene.add(mesh)
  const all = from(0, 9000, 0.1, 0, 0, 0)
  const live = new Map<number, { chunk: MergedChunk; triangles: number }>()
  let tag = 0
  for (let step = 0; step < 400; step++) {
    for (let edits = rng() * 4; edits > 0; edits--) {
      const keys = [...live.keys()], pick = keys[Math.floor(rng() * keys.length)], roll = rng()
      if (roll < 0.42) {
        const triangles = 1 + Math.floor(rng() * 40), split = indexed && rng() < 0.5 ? 3 * Math.floor(rng() * triangles) : 0
        const index = indexed ? Uint16Array.from({ length: triangles * 3 }, (_, i) => i) : undefined
        live.set(++tag, { chunk: pool.add(chunk(tag, triangles, rng() * 900 - 450), index, rng() < 0.7, split), triangles })
      } else if (pick === undefined) continue
      else if (roll < 0.8) {
        pool.remove(live.get(pick)!.chunk)
        live.delete(pick)
      } else pool.setVisible(live.get(pick)!.chunk, rng() < 0.5)
    }
    pool.flush(mesh)
    const { draws } = card.render(scene, all)
    const drawn = new Map<number, number>()
    if (draws.length) {
      const tags = card.held(mesh.geometry.getAttribute('tag') as T.BufferAttribute)
      const index = indexed ? card.held(mesh.geometry.index!) : undefined
      let remainder = false
      const firsts = new Map([...live].map(([k, v]) => [k, v.chunk.first]))
      for (const { start, count } of draws) for (let k = start; k < start + count; k++) {
        const t = tags[index ? index[k] : k]
        const n = (drawn.get(t) ?? 0) + 1
        drawn.set(t, n)
        // Gravel of every chunk comes before the water of any.
        if (n > firsts.get(t)!) remainder = true
        else if (remainder) throw Error(`Chunk ${t} drew its first part after another's remainder`)
      }
    }
    const expected = new Map([...live].filter(([, v]) => v.chunk.visible).map(([k, v]) => [k, v.triangles * 3]))
    expect(new Map([...drawn].sort())).toEqual(new Map([...expected].sort()))
  }
}, 60000)

it('sends only the new chunk when a nearly full pool swaps one', () => {
  const card = screen(), scene = new T.Scene(), view = from(0, 9000, 0.1, 0, 0, 0)
  const pool = mergedGeometryPool(specs, true, 30000, 30000)
  const mesh = new T.Mesh(pool.geometry)
  mesh.frustumCulled = false
  scene.add(mesh)
  const index = Uint16Array.from({ length: 900 }, (_, i) => i)
  const add = (k: number) => pool.add(chunk(k, 300, k % 400), index)
  const live = Array.from({ length: 32 }, (_, k) => add(k))
  pool.flush(mesh)
  card.render(scene, view)
  const own = 900 * (3 + 1 + 1) * 4
  for (let k = 0; k < 200; k++) {
    pool.remove(live.splice((k * 7) % live.length, 1)[0])
    live.push(add(k))
    pool.flush(mesh)
    expect(card.render(scene, view).bytes).toBe(own)
  }
  // Hiding and showing sends nothing at all.
  for (const c of live) pool.setVisible(c, false)
  pool.flush(mesh)
  expect(card.render(scene, view)).toMatchObject({ bytes: 0, draws: [] })
  for (const c of live) pool.setVisible(c, true)
  pool.flush(mesh)
  expect(card.render(scene, view).bytes).toBe(0)
})

for (const multiDraw of [true, false]) it(`skips parts outside the view and none inside it (multi-draw: ${multiDraw})`, () => {
  const card = screen(multiDraw), scene = new T.Scene(), rng = random(3)
  const pool = mergedGeometryPool(specs, true, 64, 64)
  const mesh = new T.Mesh(pool.geometry)
  mesh.frustumCulled = false
  mesh.castShadow = true
  scene.add(mesh)
  const index = Uint16Array.from({ length: 12 }, (_, i) => i)
  for (let k = 0; k < 300; k++) pool.add(chunk(k, 4, rng() * 4000 - 2000, rng() * 4000 - 2000), index)
  pool.flush(mesh)
  let skipped = 0
  for (let shot = 0; shot < 60; shot++) {
    const persp = from(rng() * 900, 2 + rng() * 300, rng() * 900, rng() * 900, 0, rng() * 900)
    const sun = new T.OrthographicCamera(-300, 300, 300, -300, 1, 2000)
    sun.position.set(200, 900, 100)
    sun.lookAt(rng() * 900, 0, rng() * 900)
    for (const [camera, shadow] of [[persp, false], [sun, true]] as const) {
      const { draws } = card.render(scene, camera, shadow)
      const tags = card.held(mesh.geometry.getAttribute('tag') as T.BufferAttribute), held = card.held(mesh.geometry.index!)
      const drawn = new Set<number>()
      for (const { start, count } of draws) for (let k = start; k < start + count; k++) drawn.add(tags[held[k]])
      const p = new T.Vector3()
      let tag = 0
      for (const c of pool.chunks) {
        const { position } = c.arrays
        let inside = false
        for (let k = 0; k < position.length; k += 3) {
          p.fromArray(position, k).project(camera)
          if (Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && Math.abs(p.z) < 1) inside = true
        }
        if (inside && !drawn.has(tag)) throw Error(`Skipped chunk ${tag} in plain view`)
        tag++
      }
      skipped += 300 - drawn.size
    }
  }
  expect(skipped / 120).toBeGreaterThan(150)
}, 60000)

// Bounds used to assume 800 m plus or minus 2,600 m, so this peak fell outside them.
it('reuses a tile slot, follows moved tiles, and keeps its bounds around the highest', () => {
  const card = screen(), scene = new T.Scene()
  const pool = fixedTilePool(new T.MeshBasicMaterial(), 3, 3, specs, 2, { up: 0, down: 0, out: 0 })
  scene.add(pool.mesh)
  const index = new Uint16Array([0, 1, 2])
  const tile = (tag: number, y: number) => {
    const c = chunk(tag, 1, 0)
    for (let k = 1; k < 9; k += 3) c.position[k] += y
    return c
  }
  const low = pool.add(tile(1, 0), index), peak = pool.add(tile(2, 5200), index), third = pool.add(tile(3, 40), index)
  pool.flush()
  const up = from(0, 5000, 400, 0, 5300, 0)
  const tags = () => {
    const { draws } = card.render(scene, up)
    return draws.flatMap(({ start, count }) => Array.from({ length: count }, (_, k) =>
      card.held(pool.mesh.geometry.getAttribute('tag') as T.BufferAttribute)[card.held(pool.mesh.geometry.index!)[start + k]]))
  }
  expect(tags()).toEqual([2, 2, 2])
  pool.remove(peak)
  const next = pool.add(tile(4, 5200), index)
  expect(next.slot).toBe(peak.slot)
  pool.flush()
  expect(tags()).toEqual([4, 4, 4])
  pool.writeAttr(low, 'position', tile(1, 5200).position)
  pool.setVisible(next, false)
  pool.flush()
  expect(tags()).toEqual([1, 1, 1])
  pool.setVisible(low, false)
  pool.setVisible(third, false)
  pool.flush()
  expect(pool.mesh.visible).toBe(false)
})

it('draws solid tiles nearest first, from wherever the camera stands', () => {
  const card = screen(), scene = new T.Scene()
  const pool = fixedTilePool(new T.MeshBasicMaterial(), 3, 3, specs, 2, { up: 0, down: 0, out: 0 })
  scene.add(pool.mesh)
  const z = [-300, -900, -100, -700, -500]
  z.forEach((at, tag) => pool.add(chunk(tag, 1, 0, at), new Uint16Array([0, 1, 2])))
  pool.flush()
  const order = (camera: T.Camera) => card.render(scene, camera).draws.flatMap(({ start, count }) =>
    Array.from({ length: count / 3 }, (_, k) => card.held(pool.mesh.geometry.getAttribute('tag') as T.BufferAttribute)[card.held(pool.mesh.geometry.index!)[start + 3 * k]]))
  expect(order(from(0, 60, 200, 0, 0, -2000))).toEqual([2, 0, 4, 3, 1])
  expect(order(from(0, 60, -1200, 0, 0, 2000))).toEqual([1, 3, 4, 0, 2])
})

it('sends its empty buffers with the first picture, and hides again until a chunk comes near', () => {
  const card = screen(), scene = new T.Scene()
  const pool = mergedGeometryPool(specs, true, 64, 64)
  const mesh = new T.Mesh(pool.geometry)
  mesh.frustumCulled = false
  scene.add(mesh)
  pool.flush(mesh)
  expect(mesh.visible).toBe(true)
  const first = card.render(scene, from(0, 60, 200, 0, 0, 0))
  expect(first.bytes).toBeGreaterThan(0)
  expect(first.draws.reduce((n, d) => n + d.count, 0)).toBe(0)
  pool.flush(mesh)
  expect(mesh.visible).toBe(false)
  pool.add(chunk(1, 4, 0, 0), Uint16Array.from({ length: 12 }, (_, i) => i))
  pool.flush(mesh)
  expect(card.render(scene, from(0, 60, 200, 0, 0, 0)).bytes).toBeLessThan(first.bytes)
})
