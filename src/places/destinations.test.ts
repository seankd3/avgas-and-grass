import { inland } from '../worldsim'
import { lighting } from './light'
import * as T from 'three'
import { expect, it } from 'vitest'
import { awayLayout, homeLayout } from '../career/office'
import { placesFrom } from '../career/places'
import { collisions } from '../collision'
import { altitude, localPoint, strips } from '../land'
import type { Obstacles } from '../world'
import { camp, markers } from './destinations'
import { Yard } from './yard'

function settlement(i: number) {
  const obstacles: Obstacles = []
  const shell = new Yard(strips[i], obstacles),
    near = new Yard(strips[i], obstacles)
  markers(shell)
  camp(shell, near, [])
  return { shell, near, obstacles }
}

it('keeps the hangar bay open and its sliding doors, roof, truck and shed solid', async () => {
  const world = await collisions(settlement(0).obstacles)
  try {
    const blocked = (x: number, z: number, y = 1.68) => world.blocked(new T.Vector3(x, 8 + y, z))
    for (let x = -23; x >= -41; x--) expect(blocked(x, -4)).toBe(false)
    expect(blocked(-26.5, -8)).toBe(true)
    expect(blocked(-26.5, 0)).toBe(true)
    expect(blocked(-45.4, -4)).toBe(true)
    expect(blocked(-36, -4, 9)).toBe(true)
    expect(blocked(-36, -4, 5)).toBe(false)
    expect(blocked(-19, 18)).toBe(true)
    expect(blocked(-30, 15)).toBe(true)
  } finally {
    world.dispose()
  }
})

it('keeps every runway, career pad and fuel point clear after rotation', () => {
  const places = placesFrom(strips)
  for (const [i, s] of strips.entries()) {
    const { obstacles } = settlement(i)
    const layout = i ? awayLayout(places[i]) : homeLayout(places[i])
    const points = [layout.fuel, ...Array.from({ length: 12 }, (_, n) => layout.pad(n))]
    if (!i) points.push(homeLayout(places[i]).office)
    for (const o of obstacles) {
      expect([o.x, o.y, o.z, o.w, o.d, o.h].every(Number.isFinite)).toBe(true)
      expect(Math.min(o.w, o.d, o.h)).toBeGreaterThan(0)
      const across = (o.x - s.x) * s.cos + (o.z - s.z) * s.sin
      const radius = (Math.abs(s.cos) * o.w + Math.abs(s.sin) * o.d) / 2
      expect(Math.abs(across) - radius, s.name).toBeGreaterThan(s.width / 2)
      for (const p of points) {
        const gap = Math.max(Math.abs(o.x - p.x) - o.w / 2, Math.abs(o.z - p.z) - o.d / 2)
        expect(gap, s.name).toBeGreaterThan(0.31)
      }
    }
  }
})

it('puts the moorings on the lake and the clinic on its actual angled footprint', () => {
  const village = strips.findIndex((s) => s.type === 'village')
  const walls = settlement(village).obstacles
  const at = (x: number, z: number) => {
    const p = localPoint(strips[village], x, z)
    return walls.some((o) => Math.abs(o.x - p.x) < o.w / 2 && Math.abs(o.z - p.z) < o.d / 2)
  }
  expect(at(-27.55, -34.8)).toBe(true)
  expect(at(-26.8, -34.8)).toBe(false)
  const dock = settlement(strips.findIndex((s) => s.type === 'lodge')).obstacles.filter((o) => inland(o.x, o.z) > 0.3)
  expect(dock.length).toBeGreaterThan(4)
  expect(dock.some((o) => inland(o.x, o.z) > 0.8)).toBe(true)
})

it('batches each settlement into two draws per detail level before effects', () => {
  const material = new T.MeshStandardMaterial()
  for (const [i, s] of strips.entries()) {
    const { shell, near } = settlement(i)
    for (const yard of [shell, near]) {
      const root = new T.Group()
      yard.bake(root, material, material, true)
      // The glacier has no instanced boxes in its close batch. Adding a
      // single untextured fitting here would create a sixth strip draw.
      const limit = s.type === 'glacier' && yard === near ? 1 : 2
      expect(root.children.length, s.name).toBeLessThanOrEqual(limit)
      const bounds = new T.Box3().setFromObject(root)
      expect(bounds.isEmpty()).toBe(false)
      expect(bounds.max.y).toBeLessThan(16)
      for (const mesh of root.children) (mesh as T.Mesh).geometry.dispose()
    }
  }
  material.dispose()
})

it('closes both gable ends when looking up from within the hangar', () => {
  const root = new T.Group()
  const mat = new T.MeshBasicMaterial()
  settlement(0).shell.bake(root, mat, mat, true)
  for (const facing of [-1, 1]) {
    const ray = new T.Raycaster(new T.Vector3(-36, 7.4, 186), new T.Vector3(facing, 0, 0))
    expect(ray.intersectObject(root)[0]?.distance).toBeCloseTo(9.45, 1)
  }
  for (const mesh of root.children) (mesh as T.Mesh).geometry.dispose()
  mat.dispose()
})

it('keeps skylight panels between solid roof bays and out of the shadow casters', () => {
  const { shell, near } = settlement(0)
  const roof = new T.Group(),
    details = new T.Group(),
    m = new T.MeshBasicMaterial()
  shell.bake(roof, m, m, true)
  near.bake(details, m, m, false)
  for (const k of [-1, 1]) {
    const sky = new T.Raycaster(new T.Vector3(-36 + k * 4.6, 7.5, 182.7), new T.Vector3(0, 1, 0))
    expect(sky.intersectObject(roof)).toHaveLength(0)
    expect(sky.intersectObject(details)[0].point.y).toBeCloseTo(8.4, 1)
    sky.ray.origin.z = 179.25
    expect(sky.intersectObject(roof)[0].point.y).toBeGreaterThan(7.4)
  }
  for (const mesh of [...roof.children, ...details.children]) (mesh as T.Mesh).geometry.dispose()
  m.dispose()
})

it('opens the truck arches around both axles while leaving the bed between them hollow', () => {
  const { shell } = settlement(0)
  const body = new T.Group(),
    m = new T.MeshBasicMaterial()
  shell.bake(body, m, m, true)
  const down = new T.Vector3(0, -1, 0)
  const top = (x: number, z: number) =>
    new T.Raycaster(new T.Vector3(x, 3, z), down).intersectObject(body)[0].point.y
  expect(top(-19, 208)).toBeCloseTo(1.846, 1)
  expect(top(-19, 206.4)).toBeCloseTo(0.743, 2)
  for (const end of [-1, 1]) {
    const gap = new T.Raycaster(
      new T.Vector3(-17.6, 0.85, 208 + end * 1.68),
      new T.Vector3(-1, 0, 0),
      0,
      0.59,
    )
    expect(gap.intersectObject(body)).toHaveLength(0)
    gap.ray.origin.y = 0.95
    expect(gap.intersectObject(body).length).toBeGreaterThan(0)
  }
  for (const mesh of body.children) (mesh as T.Mesh).geometry.dispose()
  m.dispose()
})

it('follows the career night switch when the office is replaced', () => {
  const scene = new T.Scene()
  const material = new T.MeshStandardMaterial(),
    trim = new T.MeshStandardMaterial()
  const update = lighting(scene, material, trim, new T.Texture())
  const uniforms: Record<string, T.IUniform> = {}
  material.onBeforeCompile(
    { uniforms, vertexShader: '', fragmentShader: '' } as T.WebGLProgramParametersWithUniforms,
    {} as T.WebGLRenderer,
  )
  const addOffice = (intensity: number) => {
    const group = new T.Group()
    group.name = 'career-office'
    const light = new T.PointLight(0xffffff, intensity)
    group.add(light)
    scene.add(group)
    return light
  }
  const lamp = addOffice(0)
  update()
  expect(uniforms.afterDark.value).toBe(0)
  lamp.intensity = 7
  update()
  expect(uniforms.afterDark.value).toBe(1)
  lamp.parent!.removeFromParent()
  addOffice(0)
  update()
  expect(uniforms.afterDark.value).toBe(0)
  material.dispose()
  trim.dispose()
})
