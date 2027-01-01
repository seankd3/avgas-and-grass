import * as T from 'three'
import { expect, it } from 'vitest'
import { glsl } from '../../../tests/glsl'
import { altitude, apron, bank, runway, stakedStrip, stripDistance, strips, stripsBy } from '../../land'
import { baseline, seasonModifiers } from '../../wilderness/seasons'
import { weather } from '../weather'
import { bluejoint } from './groundGroups'
import { bladeRelief, clump, sward } from './sward'
import { PlantWind } from './wind'

it('layers arched blades over dispersed low shoots within the original opaque fan budget', () => {
  const scene = new T.Scene(), shade = new T.Texture()
  sward(scene, shade, new PlantWind())
  // The grass, and the shrubs that carry on past it.
  expect(scene.children).toHaveLength(2)
  const mesh = scene.children[0] as T.Mesh<T.InstancedBufferGeometry, T.MeshLambertMaterial>
  expect(mesh.material.transparent).toBe(false)
  const g = mesh.geometry, p = g.getAttribute('position'), index = g.getIndex()!
  expect(p.count).toBeLessThanOrEqual(55)
  expect(index.count / 3).toBeLessThanOrEqual(33)
  const tri = new T.Triangle(), normal = new T.Vector3()
  let area = 0, top = 0, arched = 0, shoots = 0
  for (let i = 0; i < index.count; i += 3) {
    const { a, b, c } = tri
    a.fromBufferAttribute(p, index.getX(i))
    b.fromBufferAttribute(p, index.getX(i + 1))
    c.fromBufferAttribute(p, index.getX(i + 2))
    const size = tri.getArea()
    expect(size).toBeGreaterThan(0)
    area += size
    top += Math.abs(tri.getNormal(normal).y) * size
    if (c.y < Math.min(a.y, b.y)) arched++
    if (a.y < 0 && b.y < 0 && c.y > 0 && Math.hypot(a.x, a.z) > .6) shoots++
  }
  // Rest area and overhead projection of the previous eleven-blade fan.
  expect(area).toBeLessThan(.787)
  expect(top).toBeLessThan(.315)
  expect(arched).toBeGreaterThan(0)
  expect(shoots).toBeGreaterThanOrEqual(4)
  // Keep the same twelve blades and enough leaf area to cover the
  // openings in the larger sedges at eye level.
  expect(area).toBeGreaterThan(.375)
  const section = g.getAttribute('section')
  const path: T.Vector3[] = []
  let tips = 0, curves = 0
  for (let i = 0; i < p.count; i++) {
    const t = section.getW(i)
    // Recover a single centreline point from each pair of blade edges.
    if (i && t === section.getW(i - 1)) continue
    const center = new T.Vector3().fromBufferAttribute(p, i)
    const side = new T.Vector3(section.getX(i), 0, section.getY(i))
    path.push(center.addScaledVector(side, -section.getZ(i)))
    if (t !== 1) continue
    tips++
    if (path.length >= 4) curves++
    for (let j = 2; j < path.length; j++) {
      const a = path[j - 1].clone().sub(path[j - 2])
      const b = path[j].clone().sub(path[j - 1])
      expect(a.angleTo(b)).toBeLessThan(Math.PI / 7)
    }
    path.length = 0
  }
  expect(tips).toBe(12)
  expect(curves).toBeGreaterThanOrEqual(3)
  g.dispose()
  mesh.material.dispose()
  shade.dispose()
})

it('lights opposite sides of a grass fold and averages it away before the blade is one pixel wide', () => {
  const { bladeRelief: profile } = glsl(bladeRelief)
  expect(profile(.5, .03)[0]).toBeGreaterThan(.2)
  expect(profile(-.5, .03)[0]).toBeLessThan(-.2)
  expect(profile(0, .03)[1]).toBeGreaterThan(profile(.5, .03)[1])
  for (const width of [48, 16, 8, 4, 2, 1, .75]) {
    let tilt = 0, light = 0
    for (let i = 0; i < 200; i++) {
      const [slope, tint] = profile((i + .5) / 100 - 1, 2 / width)
      tilt += slope
      light += tint
      if (width <= 2) expect([slope, tint]).toEqual([0, .97])
    }
    expect(tilt / 200).toBeCloseTo(0, 8)
    expect(light / 200).toBeCloseTo(.97, 2)
  }
})

it('uses the weather-attenuated direct beam for grass transmission', () => {
  const scene = new T.Scene(), shade = new T.Texture()
  const { system } = weather(scene, shade)
  system.update(new T.PerspectiveCamera())
  sward(scene, shade, new PlantWind(system))
  const mesh = scene.children.at(-2) as T.Mesh<T.InstancedBufferGeometry, T.MeshLambertMaterial>
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  mesh.material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  expect(shader.fragmentShader).toContain('fwidth(leafWidth.x)')
  expect(shader.fragmentShader).toContain('float through = leafTransmission')
  expect(shader.fragmentShader).toMatch(/dotNL \+ through .*\* directLight\.color/)
  expect(shader.fragmentShader).toContain('directLight.color *= wxDirect(')
  expect(shader.vertexShader.match(/textureLod\(treeShade,.*\)\.g/g)).toHaveLength(1)
  expect(mesh.receiveShadow).toBe(true)
  mesh.geometry.dispose()
  mesh.material.dispose()
  shade.dispose()
})

it('keeps a bounded wind-blown meadow planted across plot eviction, altitude and season changes', () => {
  const scene = new T.Scene(), shade = new T.Texture()
  const update = sward(scene, shade, new PlantWind())
  const mesh = scene.children[0] as T.Mesh<T.InstancedBufferGeometry, T.MeshLambertMaterial>
  const g = mesh.geometry
  const root = g.getAttribute('root') as T.InterleavedBufferAttribute
  const grade = g.getAttribute('grade')
  const start = new T.Vector3(22, altitude(22, -180) + 1.65, -180)
  update(start, baseline)
  expect(mesh.visible).toBe(true)
  expect(g.instanceCount).toBeGreaterThan(100)
  expect(g.instanceCount).toBeLessThanOrEqual(root.count)
  const records = () => root.array.slice(0, g.instanceCount * root.data.stride)
  const original = records()
  for (let k = 0; k < g.instanceCount; ++k) {
    const x = root.getX(k), z = root.getZ(k)
    if (Math.hypot(x - 23, z + 179) > 11.8 + Math.SQRT2) throw Error('Submitted a fully collapsed root')
    if (runway(x,z) || apron(x,z) < 0 || bank(x,z) < 0) throw Error('Grass outside verge')
    const left = Math.floor(x / 2) * 2, top = Math.floor(z / 2) * 2
    const u = (x-left)/2, v = (z-top)/2
    const nw = altitude(left,top), se = altitude(left+2,top+2)
    const cross = u > v ? altitude(left+2,top) : altitude(left,top+2)
    const y = nw*(1-Math.max(u,v)) + se*Math.min(u,v) + cross*Math.abs(u-v)
    if (Math.abs(root.getY(k) + .008 - y) > .0001) throw Error('Root missed the terrain triangle')
    const dx = (u > v ? cross - nw : se - cross) / 2
    const dz = (u > v ? se - cross : cross - nw) / 2
    if (Math.abs(grade.getX(k) - dx) + Math.abs(grade.getY(k) - dz) > .0001)
      throw Error('Scattered shoots missed the terrain grade')
  }
  const version = root.data.version
  update(start.clone().addScalar(.1), baseline)
  expect(root.data.version).toBe(version)
  update(new T.Vector3(-38, 10, 0), baseline)
  expect(mesh.visible).toBe(false)
  update(start, baseline)
  expect(records()).toEqual(original)
  update(start, seasonModifiers('winter'))
  expect(mesh.visible).toBe(false)
  update(start.clone().setY(900), baseline)
  expect(mesh.visible).toBe(false)
  update(start, seasonModifiers('summer'))
  expect(mesh.visible).toBe(true)
  expect(records()).toEqual(original)
  // Wide enough to clear the outermost tufts as well as the grass underfoot.
  strips.push(stakedStrip('Test', 'grass', start.x, start.z, 300, 110, start.y - 1.65, 0))
  try {
    update(start, baseline)
    expect(mesh.visible).toBe(false)
    strips[strips.length - 1] = stakedStrip('Test', 'grass', 1700, 900, 300, 45, 12, 0)
    update(start, baseline)
    expect(records()).toEqual(original)
  } finally {
    strips.pop()
  }
  g.dispose()
  mesh.material.dispose()
  shade.dispose()
})

it('keeps the middle layer planted across a walking step within the previous survey budgets', async () => {
  const scene = new T.Scene(), shade = new T.Texture()
  const update = sward(scene, shade, new PlantWind())
  const near = scene.children[0] as T.Mesh<T.InstancedBufferGeometry, T.MeshLambertMaterial>
  const meadow = near.children[0] as typeof near
  expect(near.children).toHaveLength(5)
  const outer = near.children[1] as typeof near
  expect(meadow.material).toBe(near.material)
  expect(meadow.geometry.getAttribute('position').count).toBeLessThanOrEqual(22)
  expect(meadow.geometry.getIndex()!.count / 3).toBeLessThanOrEqual(10)
  const roots = meadow.geometry.getAttribute('root') as T.InterleavedBufferAttribute
  const record = (i: number) => roots.array.slice(i * roots.data.stride, (i + 1) * roots.data.stride).join()
  // The original single draw at the two spruce-walk cameras on 85aa75e was
  // 290,000 vertices. The recarved survey keeps this bench damper, which
  // grows about 8% more grass on it.
  for (const [x, vertices, triangles] of [[35, 315000, 177500], [101, 315000, 177500]]) {
    const eye = new T.Vector3(x, altitude(x, -180) + 1.65, -180)
    update(eye, baseline)
    expect(meadow.visible).toBe(true)
    const layers = [near.geometry, meadow.geometry]
    expect(layers.reduce((n, g) => n + g.instanceCount * g.getAttribute('position').count, 0)).toBeLessThanOrEqual(vertices)
    expect(layers.reduce((n, g) => n + g.instanceCount * g.getIndex()!.count / 3, 0)).toBeLessThanOrEqual(triangles)
    // The outer tufts fill over several calls, then stay within their own budget.
    const count = () => outer.geometry.instanceCount
    const first = count()
    for (let i = 0; i < 400; i++) update(eye, baseline)
    expect(count()).toBeGreaterThan(first)
    expect(count() * outer.geometry.getIndex()!.count / 3).toBeLessThanOrEqual(130000)
    const outerRoots = outer.geometry.getAttribute('root') as T.InterleavedBufferAttribute
    const filled = outerRoots.data.version
    update(eye, baseline)
    expect(outerRoots.data.version).toBe(filled)
    for (let i = 0; i < count(); i++) {
      const u = outerRoots.getX(i), v = outerRoots.getZ(i)
      if (runway(u, v) || apron(u, v) < 0 || bank(u, v) < 0) throw Error('Outer tufts on protected ground')
    }
    const persistent: string[] = []
    const limit = meadow.geometry.getAttribute('horizon').getX(0)
    expect(limit).toBeGreaterThan(20)
    let middle = 0
    for (let i = 0; i < meadow.geometry.instanceCount; i++) {
      const u = roots.getX(i), v = roots.getZ(i)
      if (runway(u, v) || apron(u, v) < 0 || bank(u, v) < 0) throw Error('Meadow on protected ground')
      const d = Math.hypot(u - eye.x, v - eye.z)
      if (d >= 12 && d < 18) middle++
      if (d < limit - 2) persistent.push(record(i))
    }
    // Where bluejoint stands over it, most of what covers the ground is that.
    const high = (near.children[3] as typeof near).geometry, tops = high.getAttribute('root')
    for (let i = 0; i < high.instanceCount; i++) {
      const d = Math.hypot(tops.getX(i) - eye.x, tops.getZ(i) - eye.z)
      if (d >= 12 && d < 18) middle++
    }
    expect(middle).toBeGreaterThan(700)
    update(eye.clone().setX(x + 2), baseline)
    const moved = new Set(Array.from({ length: meadow.geometry.instanceCount }, (_, i) => record(i)))
    expect(persistent.every(row => moved.has(row))).toBe(true)
  }
  near.geometry.dispose()
  meadow.geometry.dispose()
  outer.geometry.dispose()
  near.material.dispose()
  shade.dispose()
})

it('gathers grass into tussocks that share a lean and a colour', () => {
  const kinds = new Set<string>()
  for (let i = 0; i < 40; i++) {
    const x = -13.7 + i * 1.31, z = 8.2 - i * .77, a = clump(x, z)
    // A root beside the middle of a tussock belongs to the same one.
    expect(clump(a.x + .01, a.z - .01)).toEqual(a)
    expect(Math.hypot(a.x - x, a.z - z)).toBeLessThan(1.3)
    expect(Math.hypot(a.leanX, a.leanZ)).toBeGreaterThan(.09)
    expect(Math.hypot(a.leanX, a.leanZ)).toBeLessThan(.41)
    kinds.add([a.leanX, a.leanZ, a.tint].join())
  }
  expect(kinds.size).toBeGreaterThan(25)
})

it('grows bluejoint tall and thick on damp thawed ground, clear of the field, and none on frost', () => {
  const damp = { moisture: .4, permafrost: 0, scree: 0, soil: 1, willow: 0, alder: 0, canopy: .1 }
  expect(bluejoint(damp)).toBeGreaterThan(.95)
  for (const spoilt of [{ permafrost: 1 }, { scree: .5 }, { moisture: .1 }, { soil: .1 }, { canopy: .9 }]) expect(bluejoint({ ...damp, ...spoilt })).toBeLessThan(.05)
  expect(bluejoint({ ...damp, canopy: .9 }, true)).toBeGreaterThan(.95)

  const scene = new T.Scene(), shade = new T.Texture(), update = sward(scene, shade, new PlantWind())
  const near = scene.children[0] as T.Mesh<T.InstancedBufferGeometry, T.MeshLambertMaterial>
  const tall = near.children.slice(2) as (typeof near)[]
  // A meadow in the woods east of the lake, and the ground beside the home field.
  for (const [x, z] of [[8980, -9200], [40, -420]]) {
    const eye = new T.Vector3(x, altitude(x, z) + 1.7, z)
    for (let i = 0; i < 400; i++) update(eye, baseline)
    let triangles = 0
    for (const { geometry: g } of tall) {
      triangles += g.instanceCount * g.getIndex()!.count / 3
      const root = g.getAttribute('root') as T.InterleavedBufferAttribute
      expect(g.instanceCount).toBeLessThanOrEqual(root.count)
      for (let k = 0; k < g.instanceCount; k++) if (stripsBy(root.getX(k), root.getZ(k)).some(s => stripDistance(s, root.getX(k), root.getZ(k)) < 6)) throw Error('Tall grass on the edge of a field')
    }
    expect(triangles).toBeLessThan(900000)
    if (z < -4000) {
      const root = tall[0].geometry.getAttribute('root') as T.InterleavedBufferAttribute, n = tall[0].geometry.instanceCount
      expect(n).toBeGreaterThan(2500)
      const heights = Array.from({ length: n }, (_, k) => root.getW(k)).sort((a, b) => a - b)
      expect(heights[n >> 1]).toBeGreaterThan(.55)
      expect(heights.at(-1)! / heights[Math.floor(n / 20)]).toBeGreaterThan(1.5)
    }
  }
  for (const mesh of [near, ...near.children as (typeof near)[]]) mesh.geometry.dispose()
  near.material.dispose()
  shade.dispose()
})

it('gathers one layer of tall grass a frame on a run through a meadow, and has them all again soon after', () => {
  const scene = new T.Scene(), shade = new T.Texture(), update = sward(scene, shade, new PlantWind())
  const near = scene.children[0] as T.Mesh<T.InstancedBufferGeometry, T.MeshLambertMaterial>
  const roots = (near.children.slice(2) as (typeof near)[]).map(m => m.geometry.getAttribute('root') as T.InterleavedBufferAttribute)
  const eye = new T.Vector3(8980, altitude(8980, -9200) + 1.7, -9200)
  const versions = () => roots.map(r => r.data.version)
  for (let i = 0; i < 400; i++) update(eye, baseline)
  let most = 0
  for (let i = 0; i < 300; i++) {
    const before = versions()
    eye.x += .08
    eye.y = altitude(eye.x, eye.z) + 1.7
    update(eye, baseline)
    most = Math.max(most, versions().filter((v, k) => v !== before[k]).length)
  }
  expect(most).toBe(1)
  for (let i = 0; i < 60; i++) update(eye, baseline)
  const settled = versions()
  update(eye, baseline)
  expect(versions()).toEqual(settled)
  for (const mesh of [near, ...near.children as (typeof near)[]]) mesh.geometry.dispose()
  near.material.dispose()
  shade.dispose()
})
