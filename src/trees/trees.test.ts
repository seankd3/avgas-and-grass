import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { collisions } from '../collision'
import type { Obstacle } from '../world'
import { brokenList, MOST_BROKEN } from './broken'
import { restAngle, strike, topple, woodOf } from './breakage'
import { CUTS, fallenTrees, halves, nearestCut } from './fallen'

const spruce = woodOf(0)
const nose = 70000, wing = 6000, cub = 900

describe('breaking a stem', () => {
  it('matches a cantilever worked by hand', () => {
    // 6 m white spruce, 108 mm at the butt, met 1.5 m up: below a third of its height, so the butt goes.
    // M = 34 MPa · π·0.108³/32 = 4204.8 N·m, over 1.5 m is 2803 N.
    const b = strike(6, 1.5, spruce, cub, 25, nose)
    expect(b.at).toBe(0)
    expect(b.forceN).toBeCloseTo((34e6 * Math.PI * 0.108 ** 3) / 32 / 1.5, 6)
    expect(b.forceN).toBeCloseTo(2803, -1)
    // Frustum 108 mm to 81 mm over 1.5 m = 0.010601 m³; ¾ × 41 kJ/m³ of it = 326 J.
    expect(b.workJ).toBeCloseTo(326, 0)
    expect(b.breaks).toBe(true)
  })
  it('breaks a stem hit high up partway along, where the stress peaks', () => {
    const h = 12, z = 6
    const { at, forceN } = strike(h, z, spruce, cub, 25, nose)
    expect(at).toBe(3) // (3·6 − 12)/2
    const force = (y: number) => (34e6 * Math.PI * (0.018 * (h - y)) ** 3) / 32 / (z - y)
    for (const y of [0, 1, 2, 2.9, 3.1, 4, 5]) expect(force(y)).toBeGreaterThan(forceN)
  })
  it('lets small stems go and is stopped by big ones', () => {
    expect(strike(5, 1.2, spruce, cub, 25, nose).kept).toBeGreaterThan(0.9)
    expect(strike(22, 1.2, spruce, cub, 25, nose)).toMatchObject({ breaks: false, kept: 0 })
    // A wingtip folds long before the engine mount does.
    expect(strike(11, 2, spruce, cub, 25, wing).breaks).toBe(false)
    expect(strike(11, 2, spruce, cub, 25, nose).breaks).toBe(true)
  })
  it('needs the energy: a taxiing airplane only leans on the same tree', () => {
    expect(strike(6, 1.5, spruce, cub, 0.5, nose).breaks).toBe(false)
    expect(strike(6, 1.5, spruce, cub, 0, nose)).toMatchObject({ breaks: false, kept: 0 })
  })
  it('never gives the airplane energy', () => {
    for (const h of [4.5, 8, 14, 25]) for (const z of [0.1, 2, 9, 40]) for (const v of [1, 10, 40]) {
      const b = strike(h, z, spruce, cub, v, 1e9)
      expect(b.kept).toBeGreaterThanOrEqual(0)
      expect(0.5 * cub * v * v * (1 - b.kept ** 2)).toBeGreaterThanOrEqual(b.breaks ? b.workJ : 0)
    }
  })
})

describe('the top going over', () => {
  it('speeds up as its height turns to motion', () => {
    // ω² = ω₀² + 2·2.5·g/L·(cos θ₀ − cos θ), for a cone hinged at its base.
    const s = { angle: 0.1, spin: 0.3, left: 0 }
    while (s.angle < 1.2) topple(s, 10, 3, 1 / 120)
    expect(s.spin).toBeCloseTo(Math.sqrt(0.09 + ((5 * 9.80665) / 10) * (Math.cos(0.1) - Math.cos(s.angle))), 1)
  })
  it('falls the same at any frame rate', () => {
    const run = (fps: number) => {
      const s = { angle: 0, spin: 0.4, left: 0 }
      for (let i = 0; i < 1.5 * fps; i++) topple(s, 9, 1.7, 1 / fps)
      return s.angle
    }
    expect(run(30)).toBeCloseTo(run(120), 6)
    expect(run(60)).toBeCloseTo(run(120), 6)
  })
  it('comes to rest with its tip on the ground', () => {
    expect(restAngle(0, 0, 0, 0, 10, () => 0)).toBeCloseTo(Math.PI / 2, 1)
    // From 2 m up a 10 m top tips past level: 90° + asin(0.2).
    expect(restAngle(0, 2, 0, 0, 10, () => 0)).toBeCloseTo(Math.PI / 2 + Math.asin(0.2), 1)
    expect(restAngle(0, 0, 0, 0, 10, (_, z) => z * 0.3)).toBeLessThan(1.35) // into a hill
  })
})

const stem = (x: number, z = 0, h = 6) => ({ x, y: 0, z, h, width: 1.8, id: 1, angle: 0.4 })

describe('remembering broken trees', () => {
  it('keeps a bounded list, oldest out first', () => {
    const list = brokenList()
    for (let i = 0; i < MOST_BROKEN + 5; i++) list.add({ ...stem(i * 3), at: 0.16, heading: 0 })
    expect(list.size).toBe(MOST_BROKEN)
    expect(list.has(0, 0)).toBe(false)
    expect(list.has((MOST_BROKEN + 4) * 3, 0)).toBe(true)
  })
  it('survives a save and drops nonsense', () => {
    const list = brokenList()
    list.add({ ...stem(-1234.56, 98765.4), at: 0.29, heading: 2 })
    const back = brokenList()
    back.restore(JSON.parse(JSON.stringify([...list.save(), [1, 2], 'x', [0, 0, 0, -4, 1, 0, 0, 0, 0]])))
    expect([...back.all()]).toEqual([...list.all()])
    expect(back.has(-1234.56, 98765.4)).toBe(true)
    expect(back.has(-1234.56, 98766)).toBe(false)
    back.restore(undefined)
    expect(back.size).toBe(0)
  })
})

describe('the airplane and the trees', () => {
  const level = new T.Quaternion()
  it('finds the stem it is in, and flies through where a broken one stood', async () => {
    const list = brokenList()
    const fixed: Obstacle & { id: number } = { x: 0, y: 0, z: 0, h: 6, w: 0.8, d: 0.8, id: 1 }
    const mast: Obstacle = { x: 120, y: 0, z: 0, h: 9, w: 0.5, d: 0.5 }
    const streamed: Obstacle = { x: 40, y: 0, z: 0, h: 7, w: 0.8, d: 0.8 }
    const obstacles = Object.assign([fixed, mast], { nearby: (_: T.Vector3, test: (o: Obstacle) => boolean) => test(streamed) })
    const c = await collisions(obstacles, [{ x: 80, y: 0, z: 0, h: 6, w: 8, d: 8 }], list)
    for (const o of [fixed, streamed]) {
      const at = new T.Vector3(o.x, 1.5, 0)
      expect(c.struck(at, level)).toBe('cabin')
      expect(c.trunk(at, level, 'cabin')).toMatchObject({ tree: { x: o.x, h: o.h }, height: 1.5 })
      list.add({ ...stem(o.x), at: 0.16, heading: 0 })
      expect(c.struck(at, level)).toBeUndefined()
      expect(c.trunk(at, level, 'cabin')).toBeUndefined()
    }
    // A cabin wall or a mast is not a tree, nor is a tree with a build standing in it.
    expect(c.struck(new T.Vector3(120, 1.5, 0), level)).toBe('cabin')
    expect(c.trunk(new T.Vector3(120, 1.5, 0), level, 'cabin')).toBeUndefined()
    expect(c.struck(new T.Vector3(80, 1.5, 0), level)).toBe('cabin')
    expect(c.trunk(new T.Vector3(80, 1.5, 0), level, 'cabin')).toBeUndefined()
    list.restore()
    c.setBuilt([{ x: 0, y: 0, z: 0, h: 3, w: 3, d: 3 }])
    expect(c.trunk(new T.Vector3(0, 1.5, 0), level, 'cabin')).toBeUndefined()
    c.dispose()
  })
  it('breaks once, falls away from the blow and lies where it landed', () => {
    const list = brokenList(), scene = new T.Scene()
    const model = new T.CylinderGeometry(0.02, 0.03, 1, 6, 20).translate(0, 0.5, 0)
    const wood = fallenTrees(scene, list, () => 0, { models: [model, model], map: new T.Texture() })
    const plane = { mass: cub, vx: 25, vy: 0, vz: 0 }
    expect(wood.hit({ tree: { ...stem(5), w: 0.8, d: 0.8 }, height: 1.5 }, 'cabin', plane)).toBeGreaterThan(0.8)
    expect(wood.hit({ tree: { ...stem(9, 0, 24), w: 2, d: 2 }, height: 1.5 }, 'cabin', plane)).toBeUndefined()
    expect(wood.hit(undefined, 'cabin', plane)).toBeUndefined()
    expect(list.size).toBe(1)
    const eye = new T.Vector3()
    for (let i = 0; i < 600; i++) wood.update(1 / 60, eye)
    const top = scene.getObjectByName('broken trees')!.children[0].children.at(-1)!
    top.updateWorldMatrix(true, false)
    const tip = new T.Vector3(0, 6 * (1 - CUTS[0]), 0).applyMatrix4(top.matrixWorld)
    expect(tip.x).toBeGreaterThan(10) // 5 m out and nearly 6 m on, the way the airplane was going
    expect(Math.abs(tip.z)).toBeLessThan(0.05)
    expect(Math.abs(tip.y)).toBeLessThan(0.1)
    list.restore()
    wood.update(1 / 60, eye)
    expect(scene.getObjectByName('broken trees')!.children).toHaveLength(0)
    wood.dispose()
    // Until the forest hands over its models nothing gives way.
    expect(fallenTrees(scene, list, () => 0).hit({ tree: { ...stem(5), w: 0.8, d: 0.8 }, height: 1.5 }, 'cabin', plane)).toBeUndefined()
    expect(list.size).toBe(0)
  })
  it('cuts a model into two halves that make up the whole', () => {
    const model = new T.CylinderGeometry(0.02, 0.03, 1, 6, 20).translate(0, 0.5, 0)
    const [low, high] = halves(model, 0.45)
    expect(low.index!.count + high.index!.count).toBe(model.index!.count)
    expect(low.getAttribute('position')).toBe(model.getAttribute('position'))
    expect(low.index!.count).toBeGreaterThan(0)
    expect(high.index!.count).toBeGreaterThan(low.index!.count)
    expect(nearestCut(0)).toBe(0.045)
    expect(nearestCut(0.9)).toBe(0.45)
  })
})
