import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { weather as skies } from '../env/weather'
import { Plane } from '../flight'
import { compile, hasCompiler, programOf } from '../render/shaderTest'
import { Atmosphere } from '../weather/atmosphere'
import { softBeds } from '../weather/softBeds'
import { creaky, softSound } from '../weather/softAudio'
import { bootMud, clods, mire, muddyBoots, soil } from './mud'

/** An airplane rolling through whatever `over` says is under its wheels. */
function rolling(speed: number, over: { soak?: number; fresh?: number; water?: number; sunk?: number }) {
  const p = new Plane()
  p.wheelContacts = p.wheelContacts.map((c) => ({ ...c, load: 2500, speed, water: over.water ?? 0, snow: over.fresh ?? 0 }))
  for (let i = 0; i < 3; i++) {
    Object.assign(p.going[i], { soak: over.soak ?? 0, fresh: over.fresh ?? 0 })
    p.sunk[i] = over.sunk ?? 0
  }
  return p
}
const mud = { soak: 1, sunk: 0.05 }
function drive(w: Atmosphere, p: Plane, speed: number, seconds: number) {
  for (let t = 0; t < seconds; t += 1 / 60) soil(w, p, speed, 1 / 60)
  return [w.mudWheels, w.mudBody, w.mudGlass]
}

describe('mud on the airplane', () => {
  it('does not appear on dry ground, on snow or standing still in mud', () => {
    expect(drive(new Atmosphere(), rolling(15, {}), 15, 30)).toEqual([0, 0, 0])
    expect(drive(new Atmosphere(), rolling(15, { ...mud, fresh: 0.1 }), 15, 30)).toEqual([0, 0, 0])
    expect(drive(new Atmosphere(), rolling(0, mud), 0, 30)).toEqual([0, 0, 0])
  })
  it('coats the wheels first, and the skin and glass only at speed', () => {
    const [wheels, body, glass] = drive(new Atmosphere(), rolling(3, mud), 3, 8)
    expect(wheels).toBeGreaterThan(0.6)
    expect(body).toBeLessThan(0.25)
    expect(glass).toBe(0)
    const fast = drive(new Atmosphere(), rolling(16, mud), 16, 14)
    expect(fast[1]).toBeGreaterThan(0.5)
    expect(fast[2]).toBeGreaterThan(0.4)
    for (const x of drive(new Atmosphere(), rolling(25, mud), 25, 600)) expect(x).toBeLessThanOrEqual(1)
  })
  it('comes off in rain, water and clean snow', () => {
    const caked = () => Object.assign(new Atmosphere(), { mudWheels: 0.9, mudBody: 0.8, mudGlass: 0.7 })
    const flying = new Plane()
    flying.wheelContacts = flying.wheelContacts.map((c) => ({ ...c, load: 0 }))
    const wet = caked()
    wet.set('rain', 0)
    wet.lying.set(0, 0, 0, 0)
    wet.advance(1 / 60, { x: 0, y: 30, z: 0, speed: 40 })
    expect(wet.localRain).toBeGreaterThan(0.2)
    const [, body, glass] = drive(wet, flying, 40, 60)
    expect(glass).toBeLessThan(0.2)
    expect(body).toBeLessThan(0.75)
    expect(drive(caked(), rolling(8, { water: 0.2 }), 8, 20)[0]).toBeLessThan(0.2)
    expect(drive(caked(), rolling(8, { fresh: 0.1 }), 8, 30)[0]).toBeLessThan(0.4)
    // A dry minute changes next to nothing.
    expect(drive(caked(), flying, 0, 60)[1]).toBeGreaterThan(0.78)
  })
  it('survives a save, and an old save without it comes up clean', () => {
    const w = Object.assign(new Atmosphere(), { mudWheels: 0.9, mudBody: 0.5, mudGlass: 0.3, mudBoots: 0.6 })
    const saved = JSON.parse(JSON.stringify(w.carry()))
    const back = new Atmosphere()
    back.resume(saved)
    expect(back.carry()).toEqual(w.carry())
    for (const k of ['mudWheels', 'mudBody', 'mudGlass', 'mudBoots']) delete saved[k]
    const old = new Atmosphere()
    old.resume(saved)
    expect([old.mudWheels, old.mudBody, old.mudGlass, old.mudBoots]).toEqual([0, 0, 0, 0])
    w.resetAircraft()
    expect(w.mudWheels + w.mudBody + w.mudGlass).toBe(0)
  })
  it('sticks to boots in mud and comes off in snow or a stream', () => {
    const w = new Atmosphere()
    for (let i = 0; i < 25; i++) muddyBoots(w, { soak: 0, fresh: 0 }, 0, 0)
    expect(w.mudBoots).toBe(0)
    for (let i = 0; i < 25; i++) muddyBoots(w, { soak: 1, fresh: 0 }, 0.03, 0)
    const caked = w.mudBoots
    expect(caked).toBeGreaterThan(0.8)
    for (let i = 0; i < 10; i++) muddyBoots(w, { soak: 1, fresh: 0.1 }, 0.03, 0)
    expect(w.mudBoots).toBeLessThan(caked * 0.6)
    for (let i = 0; i < 10; i++) muddyBoots(w, { soak: 1, fresh: 0 }, 0.03, 0.2)
    expect(w.mudBoots).toBeLessThan(0.1)
  })
  it('browns the boots without touching the belt cut from the same leather', () => {
    const root = new T.Group(), leather = new T.MeshStandardMaterial({ roughness: 0.6 })
    const belt = new T.Mesh(new T.BoxGeometry(), leather)
    root.add(belt)
    for (const name of ['Left boot', 'Right boot']) root.add(Object.assign(new T.Mesh(new T.BoxGeometry(), leather), { name }))
    const show = bootMud(root), boot = root.children[1] as T.Mesh<T.BoxGeometry, T.MeshStandardMaterial>
    show.update(0)
    expect(boot.material).toBe(leather)
    show.update(0.9)
    expect(boot.material.color.r).toBeLessThan(0.5)
    expect((belt.material as T.MeshStandardMaterial).color.r).toBe(1)
    show.update(0)
    expect(boot.material.color.r).toBeCloseTo(1, 5)
  })
  it.skipIf(!hasCompiler)('compiles on the paint, bare and clear-coated, and as clods and glass', () => {
    const scene = new T.Scene(), { system } = skies(scene, new T.Texture())
    const root = new T.Group()
    root.userData.aircraft = true
    const map = new T.Texture()
    const paints = [new T.MeshStandardMaterial(), new T.MeshPhysicalMaterial({ clearcoat: 0.6, map })]
    for (const paint of paints) root.add(new T.Mesh(new T.BoxGeometry(), paint))
    scene.add(root)
    system.update(new T.PerspectiveCamera())
    for (const paint of paints) {
      const { fragmentShader, uniforms } = programOf(paint)
      expect(fragmentShader).toContain('mudOn(')
      expect(uniforms.wxMudFrame.value).toBe(root.matrixWorld)
      const physical = paint instanceof T.MeshPhysicalMaterial
      expect(compile(fragmentShader, 'frag', `#define STANDARD\n${physical
        ? '#define PHYSICAL\n#define USE_CLEARCOAT\n#define IOR\n#define USE_MAP\n#define MAP_UV uv' : ''}`)).toBe('')
    }
    const { material } = clods(new T.Scene()).mesh as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
    expect(compile(material.vertexShader, 'vert')).toBe('')
    expect(compile(material.fragmentShader, 'frag')).toBe('')
  })
})

describe('the sound of snow and mud', () => {
  const heard = (p: Plane, set: Parameters<Atmosphere['set']>[0], lying = 0, above = 1.7) => {
    const w = new Atmosphere()
    w.set(set, 0)
    w.lying.x = lying
    p.y = 0
    return { ...softSound(w, p, above, 'open', false) }
  }
  it('is silent on dry ground', () => {
    expect(heard(rolling(12, {}), 'clear')).toMatchObject({ hiss: 0, creak: 0, squelch: 0, clods: 0 })
  })
  it('creaks in the cold, slops in the thaw and squelches in mud', () => {
    const cold = heard(rolling(3, { fresh: 0.1 }), { temp: -15 }), thaw = heard(rolling(3, { fresh: 0.1 }), { temp: 2 })
    expect(cold.creak).toBeGreaterThan(0.8)
    expect(cold.squelch).toBe(0)
    expect(thaw.creak).toBe(0)
    expect(thaw.squelch).toBeGreaterThan(0.1)
    expect(creaky(-5)).toBe(0)
    const slow = heard(rolling(2, mud), { temp: 5 }), fast = heard(rolling(14, mud), { temp: 5 })
    expect(slow.squelch).toBeGreaterThan(0.5)
    expect(slow.clods).toBe(0)
    expect(fast.clods).toBeGreaterThan(0.8)
    expect(mire(rolling(2, mud), 0)).toBeCloseTo(1, 5)
  })
  it('hisses where snow blows past the ear, and not up high', () => {
    const windy = { temp: -10, wx: 12, wz: 0 }
    expect(heard(rolling(0, {}), windy, 0.1).hiss).toBeGreaterThan(0.6)
    expect(heard(rolling(0, {}), windy, 0.1, 60).hiss).toBe(0)
    expect(heard(rolling(0, {}), windy, 0).hiss).toBe(0)
  })
  it('bakes loops that are finite, use their range and join without a click', () => {
    for (const [name, bed] of Object.entries(softBeds(16000))) {
      let peak = 0, square = 0, step = 0
      for (let i = 0; i < bed.length; i++) {
        peak = Math.max(peak, Math.abs(bed[i]))
        square += bed[i] ** 2
        if (i) step = Math.max(step, Math.abs(bed[i] - bed[i - 1]))
      }
      expect(peak, name).toBeCloseTo(0.9, 5)
      expect(Math.sqrt(square / bed.length), name).toBeGreaterThan(0.02)
      expect(Math.abs(bed[0] - bed.at(-1)!), name).toBeLessThanOrEqual(step)
    }
  })
})
