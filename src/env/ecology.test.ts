import { expect, it } from 'vitest'
import * as T from 'three'
import { crownColor, crownGeometry } from './crowns'
import { altitude, approach, apron, bank, strips } from '../land'
import { ecology, hardwoods } from './ecology'
import { patch, row } from './patch'
import { plant } from './plant'

it('keeps the terraces wooded, with a willow fringe and alder farther inland', () => {
  const near = ecology(470, -1200, 5, 16)
  const inland = ecology(470, -1200, 8, 36)
  expect(near.willow).toBeGreaterThan(near.alder)
  expect(inland.alder).toBeGreaterThan(inland.willow)
  expect(inland.canopy).toBeGreaterThan(0.7)
  expect(inland.balsamPoplar).toBeGreaterThan(inland.aspen)
  expect(ecology(470, -1200, 5, 0).canopy).toBe(0)
})

it('favours aspen on sunny slopes, black spruce on cold ones and leaves summits bare', () => {
  const sunny = ecology(690, -970, 95, 210, 0.32, 0.32)
  const cold = ecology(690, -970, 95, 210, 0.32, -0.32)
  expect(sunny.aspen).toBeGreaterThan(cold.aspen)
  expect(cold.blackSpruce).toBeGreaterThan(sunny.blackSpruce)
  expect(ecology(690, -970, 425, 210).canopy).toBe(0)
  expect(ecology(690, -970, 190, 210, 0.9).canopy).toBe(0)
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
    expect(cover).toBeCloseTo(site.canopy, 5)
    expect(cover).toBe(b.getAttribute('biome').getZ(row * j))
    expect(a.getAttribute('grove').getX(i)).toBeCloseTo(hardwoods(site), 5)
  }
})

it('keeps low cover on the Spruce Creek approach without restoring trees or shrubs', () => {
  const tile = patch(0, 384, 128)
  const grove = tile.getAttribute('grove')
  const biome = tile.getAttribute('biome')
  const station = (z: number) => row * (z - 384) / 8
  for (const z of [400, 440, 496]) {
    expect(approach(0, z)).toBe(true)
    expect(ecology(0, z)).toMatchObject({ canopy: 0, alder: 0, willow: 0 })
    expect(biome.getZ(station(z))).toBe(0)
    expect(grove.getW(station(z))).toBeGreaterThan(0)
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
    burned = 0,
    stems = 0
  for (let i = -4; i <= 4; i++) {
    for (let j = -9; j <= -2; j++) {
      for (const t of plant(i, j)) {
        if (approach(t.x, t.z) || apron(t.x, t.z) < 12 || bank(t.x, t.z) < 15)
          throw new Error('tree on a protected approach, apron or river bank')
        stems++
      }
    }
  }
  for (let x = -900; x < 1000; x += 20)
    for (let z = -2000; z < 0; z += 20) {
      if (approach(x, z) || bank(x, z) < 40) continue
      const site = ecology(x, z)
      if (site.canopy > 0.7) wooded++
      if (site.burn > 0.7) burned++
      else if (site.canopy < 0.1 && altitude(x, z) < 150) clear++
    }
  expect(wooded).toBeGreaterThan(5000)
  expect(clear).toBeGreaterThan(100)
  expect(burned).toBeGreaterThan(30)
  expect(stems).toBeGreaterThan(7000)
  expect(stems).toBeLessThan(15000)
  for (const strip of strips) expect(ecology(strip.x, strip.z).canopy).toBe(0)
})

it('keeps the same species and branch orientation through the impostor transition', () => {
  const cards = crownGeometry()
  const trees = plant(2, -6)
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
