import { nearest } from '../../tests/spots'
import { expect, it } from 'vitest'
import * as T from 'three'
import { crownColor, crownGeometry } from './crowns'
import { altitude, approach, apron, bank, localPoint, strips } from '../land'
import { ecology as survey } from '../worldsim'
import { ecology, exposure, hardwoods, huddle, lastTree, stocking } from './ecology'
import { patch, row } from './patch'
import { plant, size } from './plant'

it('keeps salt water, summits, walls and runways clear of the forest the land grows', () => {
  const woods = nearest((x, z) => ecology(x, z).canopy > 0.6 && altitude(x, z) > 10 && altitude(x, z) < 300)
  const at = (y: number, shore: number, slope = 0) => ecology(woods.x, woods.z, y, shore, slope)
  expect(at(60, 200).canopy).toBeGreaterThan(0.5)
  expect(at(60, 0).canopy).toBe(0)
  const summit = nearest((x, z) => altitude(x, z) > lastTree)
  expect(ecology(summit.x, summit.z).canopy).toBeLessThan(0.02)
  expect(at(60, 200, 0.9).canopy).toBeGreaterThan(0.1)
  expect(at(60, 200, 1.2).canopy).toBe(0)
  const runway = strips[1]
  expect(ecology(runway.x, runway.z).canopy).toBe(0)
})

it('bakes the same stand boundaries into adjoining terrain patches', () => {
  const a = patch(512, -1024, 256)
  const b = patch(768, -1024, 256)
  for (let j = 0; j < row; j++) {
    const z = -1024 + 16 * j
    const i = row * j + row - 1
    const n = a.getAttribute('normal')
    const slope = Math.max(Math.abs(n.getX(i)), Math.abs(n.getZ(i))) / n.getY(i)
    const site = ecology(768, z, altitude(768, z), bank(768, z), slope, n.getZ(i))
    const cover = a.getAttribute('biome').getZ(i)
    // The mesh knows the slope along the edge a little better.
    expect(Math.abs(cover - site.canopy)).toBeLessThan(0.3)
    expect(cover).toBe(b.getAttribute('biome').getZ(row * j))
    expect(a.getAttribute('grove').getX(i)).toBe(b.getAttribute('grove').getX(row * j))
  }
})

it('keeps low cover on the Spruce Creek approach without restoring trees or shrubs', () => {
  const tile = patch(0, 384, 128)
  const grove = tile.getAttribute('grove')
  const biome = tile.getAttribute('biome')
  const station = (z: number) => row * (z - 384) / 8
  for (const z of [384, 400, 424]) {
    expect(approach(0, z)).toBe(true)
    expect(ecology(0, z)).toMatchObject({ canopy: 0, alder: 0, willow: 0 })
    expect(biome.getZ(station(z))).toBe(0)
    expect(grove.getW(station(z))).toBeGreaterThanOrEqual(0)
  }
  expect(approach(0, 504)).toBe(false)
  expect(grove.getW(station(504))).toBe(0)
  expect(ecology(-44, -5).clearing).toBe(0)
  expect(ecology(0, 400, 5, 0).clearing).toBe(0)
  tile.dispose()
})

it('fills the valley with canopy while keeping openings and a bounded stem budget', () => {
  let wooded = 0,
    clear = 0,
    stems = 0
  // The edge of the forest nearest home, where woods and open river plain meet.
  const edge = nearest((x, z) => plant(Math.round(x / size), Math.round(z / size)).length > 120, size)
  const column = Math.round(edge.x / size), line = Math.round(edge.z / size)
  for (let i = column - 4; i <= column + 4; i++) {
    for (let j = line - 4; j <= line + 3; j++) {
      for (const t of plant(i, j)) {
        if (approach(t.x, t.z) || apron(t.x, t.z) < 12 || bank(t.x, t.z) < 8)
          throw new Error('tree on a protected approach, apron or river bank')
        stems++
      }
    }
  }
  for (let x = edge.x - 900; x < edge.x + 1000; x += 20)
    for (let z = edge.z - 1000; z < edge.z + 1000; z += 20) {
      if (approach(x, z) || bank(x, z) < 40) continue
      const site = ecology(x, z)
      if (site.canopy > 0.7) wooded++
      if (site.canopy < 0.1 && altitude(x, z) < 150) clear++
    }
  expect(wooded).toBeGreaterThan(1200)
  expect(clear).toBeGreaterThan(100)
  expect(stems).toBeGreaterThan(6000)
  expect(stems).toBeLessThan(30000)
  for (const strip of strips) expect(ecology(strip.x, strip.z).canopy).toBe(0)
})

it('keeps the same species and branch orientation through the impostor transition', () => {
  const cards = crownGeometry()
  const wood = nearest((x, z) => plant(Math.round(x / size), Math.round(z / size)).length > 120, size)
  const trees = plant(Math.round(wood.x / size), Math.round(wood.z / size))
  expect(trees.length).toBeGreaterThan(0)
  const mesh = new T.InstancedMesh(cards, new T.MeshBasicMaterial(), trees.length)
  const color = new T.Color()
  trees.forEach((tree, index) => {
    mesh.setColorAt(index, crownColor(color, tree))
    mesh.getColorAt(index, color)
    const id = Math.floor(color.r)
    expect(id).toBe(tree.id)
    expect((color.r - id) * 8).toBeCloseTo(tree.angle, 4)
  })
  cards.computeBoundingSphere()
  expect(cards.boundingSphere!.radius).toBeCloseTo(Math.SQRT1_2)
  expect(cards.groups).toHaveLength(0)
})

it('cuts a ragged clearing around a homestead and steps the wood up to its full height behind it', () => {
  const s = strips.find(s => s.type === 'homestead')!, edges: number[] = [], far: number[] = []
  const rises: number[] = []
  for (let along = -s.length / 2 - 420; along <= s.length / 2 + 420; along += 10) {
    let across = 0
    for (let at = localPoint(s, 0, along); approach(at.x, at.z); at = localPoint(s, across, along)) across += 0.5
    ;(Math.abs(along) < s.length / 2 ? edges : far).push(across)
    const at = localPoint(s, across, along), deep = localPoint(s, across + 90, along)
    rises.push(ecology(at.x, at.z).grown)
    expect(ecology(deep.x, deep.z).grown).toBe(1)
  }
  expect(Math.max(...rises)).toBeLessThan(0.5)
  // Room for a wing on either side of the strip, and never a straight line.
  expect(Math.min(...edges)).toBeGreaterThan(s.width / 2 + 13)
  expect(Math.max(...edges) - Math.min(...edges)).toBeGreaterThan(8)
  const mean = (a: number[]) => a.reduce((x, y) => x + y) / a.length
  expect(mean(far)).toBeLessThan(mean(edges))
})

it('sorts the hardwoods into stands and thin woods into clumps, without changing how much there is of either', () => {
  let n = 0, surveyed = 0, share = 0, mixed = 0, cover = 0, stocked = 0, between = 0
  for (let x = -20000; x < 20000; x += 210) for (let z = -20000; z < 20000; z += 210) {
    const y = altitude(x, z), sim = survey(x, z)
    if (!sim || y < 2.4) continue
    const south = (y - altitude(x, z + 6)) / 6, slope = Math.max(Math.abs(south), Math.abs(y - altitude(x + 6, z)) / 6)
    const site = ecology(x, z, y, bank(x, z), slope, south)
    if (site.canopy < 0.05) continue
    const leaf = sim.birch + sim.aspen + sim.balsamPoplar, gold = hardwoods(site), trees = stocking(x, z, y, slope, site.canopy)
    n++
    surveyed += leaf / (leaf + sim.blackSpruce + sim.whiteSpruce)
    share += gold
    if (gold > 0.1 && gold < 0.8) mixed++
    cover += site.canopy
    stocked += trees
    if (sim.scree > 0.4) expect(trees).toBeLessThan(0.01)
    if (trees > 0.2 && trees < 0.8) between++
  }
  expect(share / surveyed).toBeGreaterThan(0.9)
  expect(share / surveyed).toBeLessThan(1.1)
  expect(mixed / n).toBeLessThan(0.12)
  expect(stocked / cover).toBeGreaterThan(0.9)
  expect(between / n).toBeLessThan(0.2)
})

it('draws the last trees below the summits together, and never across a plot', () => {
  const y = (z: number) => { let h = 0; while (exposure(h, z) < 1) h += 10; return h }
  for (let k = 0; k < 400; k++) {
    const x = 37.7 * k - 6000, z = 21.3 * k - 9000, [u, v] = huddle(x, z, y(z))
    expect(huddle(x, z, 50)).toEqual([x, z])
    expect(Math.hypot(u - x, v - z)).toBeLessThan(24)
    expect(Math.floor(u / size)).toBe(Math.floor(x / size))
    expect(Math.floor(v / size)).toBe(Math.floor(z / size))
  }
})
