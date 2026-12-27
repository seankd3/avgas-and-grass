import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { Plane, neutral, step } from '../src/flight'
import { createTracks } from '../src/fx/tracks'
import { altitude, apron, localPoint, strips } from '../src/land'
import { camp, markers } from '../src/places/destinations'
import { Yard } from '../src/places/yard'
import { bankHeight, bankMost, bankWide, Drifts, faces, graded, heap, mound, tail, type Blown } from '../src/sim/drifts'
import { baseline } from '../src/wilderness/seasons'
import type { Obstacles } from '../src/world'
import type { Solid } from '../src/places/solid'

const windy: Blown = { fresh: 0.3, blowX: 0.8, blowZ: 0, fill: 1 }
// Out on the beach strip, where nobody ploughs. A few trees about it take the edge off the wind.
const beach = strips.find(s => s.name === 'Cape Seal')!
const box: Solid = { x: beach.x, y: 0, z: beach.z, w: 4, d: 6, h: 2 }
const lived = strips.filter(s => ['base', 'outpost', 'village', 'mine', 'lodge', 'homestead', 'port'].includes(s.type))
const obstacles: Obstacles = []
for (const s of strips) {
  const shell = new Yard(s, obstacles)
  markers(shell)
  camp(shell, new Yard(s, obstacles), [])
}
/** The world after a big storm that blew toward (x, z). */
function storm(x = 12, z = 0) {
  const tracks = createTracks(undefined, () => baseline, undefined, new Drifts(obstacles))
  const eye = new T.Vector3(0, 1000, 0)
  tracks.update(10000, () => ({ rain: 0, snow: 0.6, temp: -8, wx: x, wz: z }), 0, eye)
  return tracks
}

describe('a drift behind a box', () => {
  const m = mound(box, 0, windy)!, at = (x: number, z = 0) => ({ ...heap(m, beach.x + x, beach.z + z) })
  it('runs downwind for 5 to 10 heights and is deepest a little behind', () => {
    const line = Array.from({ length: 400 }, (_, i) => at(2 + i * 0.05).pile), top = Math.max(...line)
    const end = line.filter(v => v > 0.01).length * 0.05, peak = line.indexOf(top) * 0.05
    expect(end / box.h).toBeGreaterThan(5)
    expect(end / box.h).toBeLessThan(10)
    expect(peak).toBeGreaterThan(0.5)
    expect(peak).toBeLessThan(end / 3)
    expect(top).toBeGreaterThan(0.35)
    expect(line[0]).toBeLessThan(0.6 * top)
  })
  it('is scoured at the windward wall with a low lip further out', () => {
    expect(at(-2.1).dug).toBeGreaterThan(0.7)
    expect(at(-2.1).pile).toBe(0)
    expect(at(-4.7).pile).toBeGreaterThan(0.1)
    expect(at(-4.7).pile).toBeLessThan(0.5 * m.deep)
    expect(at(-9)).toEqual({ pile: 0, dug: 0 })
  })
  it('has no steps', () => {
    for (const z of [0, 1.7, 2.9, 3.3]) for (let x = 2.01; x < 18; x += 0.02) expect(Math.abs(at(x + 0.02, z).pile - at(x, z).pile)).toBeLessThan(0.05)
    for (let z = -4; z < 4; z += 0.02) expect(Math.abs(at(4, z + 0.02).pile - at(4, z).pile)).toBeLessThan(0.05)
  })
  it('starts at the wall of a turned building', () => {
    const turned = mound({ ...box, w: 7, d: 7, turned: { w: 4, d: 6, heading: 0.6 } }, 0, windy)!
    for (const v of [-2, 0, 2]) {
      const [front, back] = faces(turned, v, [0, 0])
      for (const [u, inside] of [[front - 0.02, false], [front + 0.02, true], [back - 0.02, true], [back + 0.02, false]] as const) {
        const c = Math.cos(0.6), s = Math.sin(0.6)
        expect(Math.abs(u * c + v * s) < 2 && Math.abs(v * c - u * s) < 3).toBe(inside)
      }
    }
  })
  it('needs both snow and wind', () => {
    expect(mound(box, 0, { ...windy, blowX: 0 })).toBeUndefined()
    expect(mound(box, 0, { ...windy, fresh: 0 })).toBeUndefined()
    expect(mound({ ...box, y: 3 }, 0, windy)).toBeUndefined()
  })
})

it('lies in the way of wheels and boots, and leaves summer ground alone', () => {
  // The cabin at Cape Seal, where nobody clears the snow.
  const s = strips.find(s => s.name === 'Cape Seal')!, spot = localPoint(s, -36, -19), tracks = storm()
  const lee = { ...tracks.at(spot.x + 6, spot.z) }, open = { ...tracks.at(spot.x + 45, spot.z - 60) }
  expect(lee.rise).toBeGreaterThan(0.3)
  expect(lee.fresh).toBeGreaterThan(open.fresh + 0.2)
  expect(open.rise).toBe(0)
  expect(tracks.walk(spot.x + 6, spot.z, 0).depth).toBeLessThan(0)
  const summer = createTracks(undefined, () => baseline, undefined, new Drifts(obstacles)), bare = createTracks(undefined, () => baseline)
  for (const t of [summer, bare]) t.update(10000, () => ({ rain: 0, snow: 0, temp: 12, wx: 12, wz: 0 }), 0, new T.Vector3())
  expect(summer.at(spot.x + 6, spot.z)).toEqual(bare.at(spot.x + 6, spot.z))
  expect(summer.at(spot.x + 6, spot.z).fresh).toBe(0)
})

it('gathers behind a parked airplane while it stands, and stays when it leaves', () => {
  const s = strips.find(s => s.name === 'Cape Seal')!, drifts = new Drifts(), { x, z } = localPoint(s, 0, 100)
  const snow = { ...windy, fill: 1 }
  drifts.weather(snow)
  drifts.park(x + 50, z, 0)
  drifts.park(x, z, 0) // it has just landed
  expect(drifts.at(x + 2, z + 1.5).pile).toBe(0)
  drifts.weather({ ...snow, fill: 1.2 })
  const grown = drifts.at(x + 2, z + 1.5).pile
  expect(grown).toBeGreaterThan(0.1)
  drifts.park(x, z - 80, 0)
  expect(drifts.at(x + 2, z + 1.5).pile).toBeCloseTo(grown, 6)
  expect(drifts.at(x + 2, z - 78.5).pile).toBe(0)
})

describe('ploughed banks', () => {
  it.each(lived.map(s => [s.name, s] as const))('line %s, clear of the runway, its ends, the yard and every building', (_, s) => {
    const tracks = storm(0, 0), height = bankHeight(tracks.exposure.fresh)
    expect(height).toBeGreaterThan(0.3)
    expect(height).toBeLessThanOrEqual(bankMost)
    let stands = 0, seen = 0
    for (let along = -s.length / 2 - 20; along < s.length / 2 + 20; along += 2) {
      for (const across of [-s.width / 2 + 0.1, -5, 0, 5, s.width / 2 - 0.1]) {
        const p = localPoint(s, across, along)
        if (Math.abs(along) < s.length / 2) expect(tracks.at(p.x, p.z).fresh).toBeLessThanOrEqual(graded)
        expect(tracks.at(p.x, p.z).rise).toBe(0)
      }
      for (const side of [-1, 1]) {
        const p = localPoint(s, side * (s.width / 2 + 1.1), along), { rise } = tracks.at(p.x, p.z)
        seen++
        if (rise > 0.55 * height) stands++
        if (Math.abs(along) > s.length / 2 - 12 || apron(p.x, p.z) < 3 || (side < 0 && Math.abs(along) < 10)) expect(rise).toBe(0)
        if (rise) expect(obstacles.some(o => Math.abs(o.x - p.x) < o.w / 2 && Math.abs(o.z - p.z) < o.d / 2 && o.y < s.y + 1 && o.h > 1)).toBe(false)
      }
    }
    console.log(s.name, 'banked share', (stands / seen).toFixed(2), 'height', height.toFixed(2))
    expect(stands / seen).toBeGreaterThan(0.2)
  })

  /** Taxi from one point to another at a walking pace and say how it went. */
  function taxi(tracks: ReturnType<typeof storm>, from: { x: number; z: number }, to: { x: number; z: number }) {
    const p = new Plane(), root = new T.Object3D(), ahead = Math.atan2(to.x - from.x, from.z - to.z)
    p.place(from.x, from.z, ahead)
    let rise = 0, t = 0
    for (; t < 60 && Math.hypot(p.x - to.x, p.z - to.z) > 4; t += step) {
      const want = Math.atan2(to.x - p.x, p.z - to.z), off = Math.atan2(Math.sin(want - p.heading), Math.cos(want - p.heading))
      p.tick({ ...neutral, power: Math.max(-1, Math.min(1, ((p.groundSpeed < 5 ? 0.55 : 0) - p.throttle) * 8)), pitch: 0.6, rudder: Math.max(-1, Math.min(1, 3 * off - p.yawRate)) })
      root.position.set(p.x, p.y, p.z)
      root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
      tracks.wheels(p, root)
      for (const g of p.going) rise = Math.max(rise, g.rise)
    }
    return { left: Math.hypot(p.x - to.x, p.z - to.z), t, rise, crash: p.crash, broken: Object.values(p.damage.parts).some(v => v > 0), parts: Object.entries(p.damage.parts).filter(e => e[1] > 0) }
  }
  it.each(lived.map(s => [s.name, s] as const))('let an airplane taxi between the yard and the runway at %s', (_, s) => {
    const tracks = storm(9, 6), home = s === strips[0]
    // At home the way is from the hangar's front to the middle of the runway. Elsewhere it is the way into the yard.
    const yard = home ? { x: -20, z: -4 } : localPoint(s, -s.width / 2 - 3, 0), field = home ? { x: 0, z: -34 } : localPoint(s, 4, -14)
    for (const [a, b] of [[yard, field], [field, yard]]) {
      const run = taxi(tracks, a, b)
      console.log(s.name, JSON.stringify(run))
      expect(run.left).toBeLessThan(4.1)
      expect(run.crash).toBeFalsy()
      expect(run.broken).toBe(false)
    }
  })
  it('hold back a wheel that is driven into one, and lift it', () => {
    const tracks = storm(0, 0), s = strips[0], from = localPoint(s, 5, -100), to = localPoint(s, s.width / 2 + 9, -100)
    const run = taxi(tracks, from, to)
    console.log('into the bank', JSON.stringify(run))
    expect(run.rise).toBeGreaterThan(0.15)
    expect(run.crash).toBeFalsy()
  })
})

it('draws the same snow that the wheels feel, and nothing in summer', () => {
  const s = strips.find(s => s.name === 'Cape Seal')!, spot = localPoint(s, -36, -19), scene = new T.Scene()
  const tracks = createTracks(undefined, () => baseline, undefined, new Drifts(obstacles), { scene, soil: new T.MeshLambertMaterial() })
  const eye = new T.Vector3(spot.x + 9, altitude(spot.x, spot.z) + 2, spot.z), meshes = () => scene.children.filter(m => m.visible) as T.Mesh[]
  tracks.update(10000, () => ({ rain: 0, snow: 0, temp: 10, wx: 9, wz: 0 }), 0, eye)
  expect(meshes()).toHaveLength(0)
  let now = 10000
  const snowing = () => ({ rain: 0, snow: 0.6, temp: -8, wx: 12, wz: 0 })
  now += 1440
  for (let i = 0; i < 80; i++) tracks.update(now, snowing, 0, eye)
  const mesh = meshes().find(m => m.geometry.index!.count > 50000)!, p = mesh.geometry.getAttribute('position'), n = mesh.geometry.getAttribute('normal')
  let high = 0, checked = 0
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), up = p.getY(i) - altitude(x, z)
    if (!x || up < 0.02) continue
    high = Math.max(high, up)
    expect(n.getY(i)).toBeGreaterThan(0)
    if (i % 7) continue
    checked++
    // Where two drifts meet the higher one is on top.
    expect(up).toBeLessThanOrEqual(tracks.at(x, z).rise + 1e-3)
  }
  expect(high).toBeGreaterThan(0.4)
  expect(checked).toBeGreaterThan(20)
  // Every triangle faces the sky.
  const index = mesh.geometry.index!, a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3()
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(p, index.getX(i)); b.fromBufferAttribute(p, index.getX(i + 1)).sub(a); c.fromBufferAttribute(p, index.getX(i + 2)).sub(a)
    if (b.cross(c).length() > 0.2) expect(b.y).toBeGreaterThan(0)
  }
  const home = new T.Vector3(0, 60, -40)
  for (let i = 0; i < 80; i++) tracks.update(now, snowing, 0, home)
  expect(meshes()).toHaveLength(2)
  // The banks show from above too, and run out to nothing at both edges.
  const bank = meshes().find(m => m !== mesh)!, q = bank.geometry.getAttribute('position'), order = bank.geometry.index!
  let crest = 0, drawnUp = 0
  for (let i = 0; i < q.count; i++) crest = Math.max(crest, q.getY(i) - altitude(q.getX(i), q.getZ(i)))
  expect(crest).toBeGreaterThan(0.3)
  for (let i = 0; i < order.count; i += 3) {
    a.fromBufferAttribute(q, order.getX(i)); b.fromBufferAttribute(q, order.getX(i + 1)).sub(a); c.fromBufferAttribute(q, order.getX(i + 2)).sub(a)
    expect(b.cross(c).y).toBeGreaterThan(0)
    drawnUp++
  }
  expect(drawnUp).toBeGreaterThan(1000)
  tracks.dispose()
  expect(scene.children).toHaveLength(0)
})
