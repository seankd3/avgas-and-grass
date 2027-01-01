// @ts-ignore Node typings are omitted from the browser project.
import { mkdirSync, writeFileSync } from 'node:fs'
import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { stream } from '../../../tests/spots'
import { collisions } from '../../collision'
import { altitude, localPoint, strips, type Strip } from '../../land'
import type { Flue } from '../buildings'
import { corners, covers, overlap, type Solid } from '../solid'
import { Yard } from '../yard'
import { buildLot, services } from './build'
import { buildFence, buildWalk, buried, layFence, layPoles, layWalk } from './ground'
import { buildVillage, clearing, drawPlan, earth, planVillage, type Land, type Site, type Village } from './index'
import { chooseAdditions, joints } from './joints'
import { Path } from './path'
import { footprint, sliver, type Lot } from './plan'
import { blend, ceiling } from './site'

// The machine that runs these is often busy with many others.
const slow = 600000

// Rolling ground falling to a winding river.
const river = (x: number) => 150 + 24 * Math.sin(x / 90)
const rolling: Land = {
  ground: (x, z) => 3 + 0.025 * (river(x) - z) + 0.8 * Math.sin(x / 37) * Math.cos(z / 45),
  wet: (x, z) => z > river(x),
}
const peoples = [5, 18, 60, 140, 260, 420, 900]
const made = (seed: number, people = peoples[seed % peoples.length]): Site => {
  const heading = Math.PI / 2 + 0.5 * Math.sin(seed * 1.7), z = -90 - (seed % 5) * 14
  return {
    name: `Test ${seed}`, kind: 'village', people, seed, x: 0, z: 0,
    strip: seed % 4 === 3 ? undefined : { x: 20, z, y: rolling.ground(20, z), length: 500, width: 30, heading },
  }
}
const runwayOf = (s: Strip) => ({ x: s.x, z: s.z, y: s.y, length: s.length, width: s.width, heading: s.heading })
const field = (type: string, people: number): Site => {
  const s = strips.find(s => s.type === type)!
  return { name: s.name, kind: 'village', people, x: s.x, z: s.z, strip: runwayOf(s) }
}
const real = () => [field('village', 210), field('beach', 95), { name: 'River camp', kind: 'river town', people: 60, ...stream(6000) }]

const yards = (site: Site) => {
  const { x, z, strip } = site, h = strip?.heading ?? 0
  const s = { x, z, y: strip?.y ?? 0, cos: Math.cos(h), sin: Math.sin(h), type: 'village', width: strip?.width ?? 0, length: strip?.length ?? 0 }
  const shell = new Yard(s, []), smoke: Flue[] = []
  return { shell, near: new Yard(s, shell.obstacles), smoke, solids: shell.obstacles as Solid[] }
}
const clash = (a: Solid, b: Solid) =>
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.01 && overlap(corners(a, -0.01), corners(b, -0.01))
const homes = (v: Village) => v.lots.filter(l => l.building?.kind === 'house' || l.building?.kind === 'log')

/** Walks as the player's body does: a 0.3 m radius, steps of 0.4 m, 1.78 m tall. */
function walker(solids: readonly Solid[], land: Land) {
  const grid = new Map<string, Solid[]>()
  for (const o of solids)
    for (let i = Math.floor((o.x - o.w / 2 - 1) / 8); i <= (o.x + o.w / 2 + 1) / 8; i++)
      for (let j = Math.floor((o.z - o.d / 2 - 1) / 8); j <= (o.z + o.d / 2 + 1) / 8; j++) {
        const k = i + ',' + j
        grid.get(k)?.push(o) ?? grid.set(k, [o])
      }
  /** Height of the feet here after coming from `feet`, or undefined if the way is blocked. */
  return (x: number, z: number, feet: number) => {
    const near = grid.get(Math.floor(x / 8) + ',' + Math.floor(z / 8)) ?? []
    let y = land.ground(x, z)
    for (const o of near) if (o.y + o.h <= feet + 0.4 && covers(o, x, z)) y = Math.max(y, o.y + o.h)
    if (y > feet + 0.4 || near.some(o => o.y + o.h > Math.max(y, feet) + 0.4 && o.y < y + 1.78 && covers(o, x, z, 0.3))) return
    return y
  }
}
/** Can the walker get within a metre of a goal, `distance` away? Always tries the closest footing first. */
function reaches(step: ReturnType<typeof walker>, from: { x: number; z: number }, feet: number, distance: (x: number, z: number) => number) {
  const size = 0.25, seen = new Set(['0,0']), open = [{ a: 0, b: 0, y: feet, far: Infinity }]
  for (let tries = 0; open.length && tries < 8000; tries++) {
    let k = 0
    for (let i = 1; i < open.length; i++) if (open[i].far < open[k].far) k = i
    const [{ a, b, y, far }] = open.splice(k, 1)
    if (far < 1) return true
    for (const [u, v] of [[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]]) {
      if (seen.has(u + ',' + v)) continue
      const x = from.x + u * size, z = from.z + v * size, next = step(x, z, y)
      if (next === undefined) continue
      seen.add(u + ',' + v)
      open.push({ a: u, b: v, y: next, far: distance(x, z) })
    }
  }
  return false
}

function checkPlan(v: Village, land: Land) {
  const { site, lots, road } = v
  lots.forEach((a, i) => {
    expect(sliver(a.outline)).toBe(false)
    for (const b of lots.slice(i + 1)) expect(overlap(a.outline, b.outline), `${site.name}: lots overlap`).toBe(false)
    for (const p of a.outline) {
      expect(ceiling(site.strip, p.x, p.z), `${site.name}: lot in the approach`).toBeGreaterThan(0)
      expect(land.wet(p.x, p.z), `${site.name}: lot in the water`).toBe(false)
    }
    const b = a.building
    if (!b) return
    for (const part of footprint(b)) for (const p of part) {
      expect(land.wet(p.x, p.z)).toBe(false)
      expect(b.y).toBeGreaterThan(land.ground(p.x, p.z))
      expect(b.y - land.ground(p.x, p.z)).toBeLessThan(4)
    }
    const p = road.point(road.nearest(b.door.x, b.door.z).s), far = Math.hypot(p.x - b.door.x, p.z - b.door.z)
    // The front never turns its back on the road.
    expect(((p.x - b.door.x) * Math.cos(b.heading) + (p.z - b.door.z) * Math.sin(b.heading)) / far, `${site.name}: ${b.kind} faces away`).toBeGreaterThan(0.5)
  })
}

function checkPosts(v: Village, land: Land) {
  for (const p of [...v.walks.flatMap(w => w.posts), ...v.fences.flatMap(f => f.posts), ...v.poles]) {
    expect(p.foot).toBeLessThanOrEqual(land.ground(p.x, p.z) - buried + 1e-6)
    expect(p.top).toBeGreaterThan(land.ground(p.x, p.z))
  }
}

it('plans a hundred different villages with clear lots, faces and approaches', () => {
  let empty = 0, most = 0
  const sizes: number[] = []
  for (let seed = 0; seed < 100; seed++) {
    const v = planVillage(made(seed), rolling)
    if (!v) {
      empty++
      continue
    }
    checkPlan(v, rolling)
    checkPosts(v, rolling)
    expect(homes(v).length).toBeGreaterThan(0)
    most = Math.max(most, homes(v).length)
    if (v.site.people >= 140) sizes.push(homes(v).length)
  }
  expect(empty).toBeLessThan(5)
  expect(most).toBeLessThanOrEqual(42)
  expect(sizes.reduce((a, b) => a + b, 0) / sizes.length).toBeGreaterThan(12)
}, slow)

it('grows the same village from the same seed, and another from another', () => {
  const plan = (seed: number) => JSON.stringify({ ...planVillage({ ...made(4), seed }, rolling)!, site: 0 })
  expect(plan(4)).toBe(plan(4))
  expect(plan(4)).not.toBe(plan(5))
}, slow)

it('gives larger places a store, school, church and clinic, and small ones none', () => {
  const kinds = (people: number) => new Set(planVillage(made(5, people), rolling)!.lots.map(l => l.tanks ? 'tanks' : l.building?.kind))
  for (const kind of ['store', 'school', 'church', 'clinic', 'tanks', 'shed']) expect(kinds(420), kind).toContain(kind)
  for (const kind of ['store', 'school', 'church', 'clinic', 'tanks']) expect(kinds(12), kind).not.toContain(kind)
  const things = new Set(planVillage(made(5, 420), rolling)!.lots.flatMap(l => l.props.map(p => p.kind)))
  for (const kind of ['rack', 'cache', 'steam', 'tank', 'shed', 'skiff']) expect(things, kind).toContain(kind)
}, slow)

it('averages directions that point opposite ways without cancelling or flipping', () => {
  const close = (a: number, b: number) => expect(Math.cos(a - b)).toBeCloseTo(1, 6)
  close(blend(0.2, [{ angle: 0.2, weight: 1 }, { angle: 0.2 + Math.PI, weight: 1 }]), 0.2)
  close(blend(0, [{ angle: 0, weight: 1 }, { angle: Math.PI - 0.4, weight: 1 }]), -0.2)
  for (let a = 0; a < 7; a += 0.3)
    for (let b = 0; b < 7; b += 0.3)
      expect(Math.cos(blend(a, [{ angle: a, weight: 1 }, { angle: b, weight: 0.5 }, { angle: b + 1, weight: 0.35 }]) - a)).toBeGreaterThan(0)
})

describe('on a slope of one in five', () => {
  const steep: Land = { ground: (x, z) => 20 + 0.2 * x + 0.35 * Math.sin(z / 3), wet: () => false }
  const path = new Path([{ x: 0, z: 0 }, { x: 24, z: 6 }, { x: 40, z: 30 }])

  it('sets every post in the ground and carries the deck over every hump', () => {
    const walk = layWalk(path, 2, steep), { shell, solids } = yards({ name: '', kind: '', people: 0, x: 0, z: 0 })
    for (const p of walk.posts) {
      expect(p.foot).toBeCloseTo(steep.ground(p.x, p.z) - buried, 9)
      expect(p.top).toBeGreaterThan(steep.ground(p.x, p.z))
    }
    buildWalk(shell, walk)
    for (let s = 0.2; s < path.length; s += 0.35)
      for (const off of [-0.9, 0, 0.9]) {
        const p = path.beside(s, off), over = solids.filter(o => covers(o, p.x, p.z))
        if (over.length) expect(Math.max(...over.map(o => o.y + o.h))).toBeGreaterThan(steep.ground(p.x, p.z) - 0.02)
      }
    // Each tread is a step a person can take.
    const step = walker(solids, steep)
    let feet = walk.nodes[0].top
    for (let s = 0; s < path.length; s += 0.1) {
      const p = path.point(s), next = step(p.x, p.z, feet)
      expect(next, `blocked at ${s.toFixed(1)}`).toBeDefined()
      feet = next!
    }
  })

  it('cuts each picket to the ground under it and leaves the gate open', () => {
    const square = [{ x: 0, z: 0 }, { x: 9, z: 0 }, { x: 9, z: 9 }, { x: 0, z: 9 }]
    const fence = layFence(square, { x: 4.5, z: 0 }, 1.1, 'picket', steep)
    const { shell, solids } = yards({ name: '', kind: '', people: 0, x: 0, z: 0 })
    buildFence(shell, fence, steep)
    const root = new T.Group(), m = new T.MeshBasicMaterial()
    shell.bake(root, m, m, false)
    const boxes = root.children[0] as T.InstancedMesh, at = new T.Matrix4(), low = new T.Vector3(), scale = new T.Vector3(), q = new T.Quaternion()
    let pickets = 0
    for (let i = 0; i < boxes.count; i++) {
      boxes.getMatrixAt(i, at)
      at.decompose(low, q, scale)
      if (Math.abs(scale.x - 0.022) > 1e-5) continue
      pickets++
      const gap = low.y - scale.y / 2 - steep.ground(low.x, low.z)
      expect(gap).toBeGreaterThan(-0.05)
      expect(gap).toBeLessThan(0.12)
    }
    expect(pickets).toBeGreaterThan(100)
    expect(solids.some(o => covers(o, 4.5, 0, 0.8))).toBe(false)
    expect(solids.some(o => covers(o, 4.5, 9))).toBe(true)
    boxes.geometry.dispose()
    m.dispose()
  })

  it('hangs its wires at least 5.5 m over a rise', () => {
    const hill: Land = { ground: x => 9 * Math.exp(-((x - 30) ** 2) / 90), wet: () => false }
    const [a, b] = layPoles([{ x: 0, z: 0 }, { x: 60, z: 0 }], hill)
    for (let t = 0.1; t < 0.95; t += 0.1)
      expect(a.top + (b.top - a.top) * t - 4 * 0.022 * 60 * t * (1 - t) - hill.ground(60 * t, 0)).toBeGreaterThan(5.4)
    expect(a.foot).toBeLessThan(hill.ground(0, 0) - 1)
  })
})

it('adds at most two porches, lean-tos or sheds, each at its own joint', () => {
  const seen = new Map<string, number>()
  for (let seed = 0; seed < 400; seed++) {
    const body = { kind: 'house', depth: 6.4, width: 9, seed: seed * 7919 }, chosen = chooseAdditions(body)
    expect(chosen.length).toBeLessThanOrEqual(2)
    expect(chooseAdditions(body)).toEqual(chosen)
    for (const a of chosen) {
      expect(joints(body).some(j => j.x === a.x && j.z === a.z && j.heading === a.heading)).toBe(true)
      seen.set(a.kind, (seen.get(a.kind) ?? 0) + 1)
    }
    seen.set(String(chosen.length), (seen.get(String(chosen.length)) ?? 0) + 1)
  }
  for (const k of ['porch', 'lean-to', 'shed', '0', '1', '2']) expect(seen.get(k) ?? 0, k).toBeGreaterThan(20)
}, slow)

/** Build every thing alone and make sure none stands in another, then walk to every door. */
function checkSolids(v: Village, land: Land) {
  const groups: { name: string; solids: Solid[] }[] = []
  const alone = (name: string, lot: Lot) => {
    const y = yards(v.site)
    buildLot(y.shell, y.near, y.smoke, v, lot, land)
    if (y.solids.length) groups.push({ name, solids: y.solids })
  }
  for (const lot of v.lots) {
    if (lot.building || lot.tanks) alone(lot.building?.kind ?? 'tanks', { ...lot, props: [] })
    for (const p of lot.props) alone(p.kind, { outline: lot.outline, props: [p] })
  }
  const lines = yards(v.site)
  buildVillage(lines.shell, lines.near, lines.smoke, { ...v, lots: [], walks: [] }, land)
  groups.push({ name: 'fences and poles', solids: lines.solids })
  const walks = yards(v.site)
  for (const w of v.walks) buildWalk(walks.near, w)
  groups.forEach((a, i) => {
    for (const b of [...groups.slice(i + 1), { name: 'walk', solids: walks.solids }])
      for (const p of a.solids) for (const q of b.solids)
        if (Math.abs(p.x - q.x) < 30 && Math.abs(p.z - q.z) < 30 && clash(p, q)) throw Error(`${v.site.name}: ${a.name} stands in ${b.name} at ${p.x.toFixed(1)}, ${p.z.toFixed(1)}`)
  })
  const all = [...groups.flatMap(g => g.solids), ...walks.solids]
  const strip = v.site.strip
  if (strip) for (const o of all) for (const p of corners(o))
    expect(o.y + o.h - strip.y, `${v.site.name}: too tall by the runway`).toBeLessThan(ceiling(strip, p.x, p.z) + (o.h < 0.5 ? 0.9 : 0))
  const step = walker(all, land)
  // The main walk is open from end to end.
  let feet = v.walks[0].nodes[0].top
  for (let s = 0; s < v.road.length; s += 0.2) {
    const p = v.road.point(s), next = step(p.x, p.z, feet)
    if (next === undefined) throw Error(`${v.site.name}: main walk blocked at ${s.toFixed(1)}`)
    feet = next
  }
  for (const { building: b } of v.lots) if (b)
    expect(reaches(step, b.door, b.y + 0.1, (x, z) => v.road.nearest(x, z).distance), `${v.site.name}: no way to the ${b.kind} at ${b.x.toFixed(1)}, ${b.z.toFixed(1)}`).toBe(true)
  return all
}

it.each([3, 4, 5, 6, 11])('keeps everything in made village %i apart and every door reachable', seed => {
  checkSolids(planVillage(made(seed), rolling)!, rolling)
}, slow)

it('grows on the real land, open to the body that walks and the airplane that lands', async () => {
  for (const site of real()) {
    const v = planVillage(site)!
    expect(v, site.name).toBeDefined()
    checkPlan(v, earth)
    checkPosts(v, earth)
    checkSolids(v, earth)
    const y = yards(site)
    buildVillage(y.shell, y.near, y.smoke, v)
    const world = await collisions(y.solids)
    try {
      const at = new T.Vector3(), level = new T.Quaternion()
      for (const w of v.walks) for (const n of w.nodes.slice(1, -1)) expect(world.blocked(at.set(n.x, n.top + 1.2, n.z)), `${site.name} walk`).toBe(false)
      const s = site.strip
      if (s) for (let along = -s.length / 2 - 440; along <= s.length / 2 + 440; along += 4)
        for (const across of [-8, 0, 8]) {
          const p = localPoint({ x: s.x, z: s.z, cos: Math.cos(s.heading), sin: Math.sin(s.heading) }, across, along)
          expect(world.hits(at.set(p.x, Math.max(s.y, altitude(p.x, p.z)) + 1.2, p.z), level)).toBe(false)
        }
      const house = homes(v)[0].building!
      expect(world.blocked(at.set(house.x, house.y + 1.5, house.z))).toBe(true)
      const mine = clearing(v)
      expect(mine(house.x, house.z)).toBe(true)
      expect(mine(v.center.x + v.radius + 5, v.center.z)).toBe(false)
    } finally {
      world.dispose()
    }
  }
}, slow)

it('stays within its draws and triangles', () => {
  const material = new T.MeshStandardMaterial()
  const count = (root: T.Group) => root.children.reduce((sum, o) => {
    const m = o as T.InstancedMesh
    return sum + (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3 * (m.isInstancedMesh ? m.count : 1)
  }, 0)
  const report: string[] = []
  for (const site of [...real(), { ...made(6, 900), name: 'Largest' }]) {
    const land = site.name === 'Largest' ? rolling : earth
    const t0 = performance.now(), v = planVillage(site, land)!, t1 = performance.now()
    const y = yards(site), far = new T.Group(), close = new T.Group()
    buildVillage(y.shell, y.near, y.smoke, v, land)
    y.shell.shade(close, { ground: material, pools: material }, y.near)
    y.shell.bake(far, material, material, true)
    y.near.bake(close, material, material, false)
    const t2 = performance.now(), n = homes(v).length
    report.push(`${site.name}: ${n} homes, ${v.lots.length} lots, road ${v.road.length.toFixed(0)} m, far ${far.children.length} draws ${Math.round(count(far))} tris, near ${close.children.length} draws ${Math.round(count(close))} tris, ${y.solids.length} solids, ${y.smoke.length} smoke, ${services(v).length} drops, plan ${(t1 - t0).toFixed(0)} ms, build ${(t2 - t1).toFixed(0)} ms`)
    expect(far.children.length).toBeLessThanOrEqual(2)
    // The last is lamplight, drawn only after dark.
    expect(close.children.length).toBeLessThanOrEqual(4)
    expect(count(far)).toBeLessThan(9000 + 3500 * v.lots.length)
    expect(count(close)).toBeLessThan(60000 + 16000 * v.lots.length)
    for (const g of [far, close]) for (const m of g.children as T.Mesh[]) {
      for (const a of Object.values(m.geometry.attributes)) expect(a.array.every(Number.isFinite)).toBe(true)
      m.geometry.dispose()
    }
  }
  // @ts-ignore Node typings are omitted from the browser project.
  const out: string | undefined = process.env.VILLAGE_MAPS
  if (out) {
    mkdirSync(out, { recursive: true })
    writeFileSync(`${out}/budget.txt`, report.join('\n') + '\n')
    for (const site of real()) writeFileSync(`${out}/${site.name.toLowerCase().replace(/ /g, '-')}.svg`, drawPlan(planVillage(site)!))
  }
  material.dispose()
}, slow)
