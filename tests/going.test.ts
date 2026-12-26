import { Matrix4, Quaternion, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { axes, neutral, Plane, step, type Controls, type Wheels } from '../src/flight'
import { createTracks, type Tracks } from '../src/fx/tracks'
import { firm, type Going } from '../src/sim/soft'
import { strips } from '../src/land'
import { baseline } from '../src/wilderness/seasons'
import { cub, stock, takeoffRoll } from '../src/career/loadsheet'
import { full, grounds, takeoff } from './softTable'

vi.mock('../src/surface', async (real) => {
  const surface = await real<typeof import('../src/surface')>(), { lay } = await import('./laid')
  return { ...surface, sampleSurface: lay(surface.sampleSurface) }
})

const share = (v: number) => Math.max(-1, Math.min(1, v))
const roll = (name: keyof typeof grounds, wheels: Wheels = 'Tundra', freight = 0) => takeoff(grounds[name], wheels, freight)
const straight = (p: Plane, heading: number) => share(12 * (heading - p.heading) - 3 * p.yawRate)
/** On the home strip, over ground that is the same everywhere, or its own under each wheel. */
function on(going: Partial<Going> | Partial<Going>[], wheels: Wheels = 'Tundra') {
  const p = new Plane()
  p.wheels = wheels
  p.reset()
  p.going = [0, 1, 2].map(i => ({ ...firm(), ...(Array.isArray(going) ? going[i] : going) }))
  return p
}
const push = (p: Plane, speed: number) => {
  p.vx = speed * Math.sin(p.heading)
  p.vz = -speed * Math.cos(p.heading)
}
/** The airplane leaves its marks behind it, and feels what is there. */
function drive(tracks: Tracks, p: Plane, seconds: number, c: (p: Plane) => Partial<Controls>) {
  const m = new Matrix4(), at = { position: new Vector3(), quaternion: new Quaternion() }
  let shake = 0
  for (let t = 0; t < seconds; t += step) {
    p.tick({ ...neutral, ...c(p) })
    const [f, u, r] = axes(p.heading, p.pitch, p.bank)
    m.makeBasis(new Vector3(...r), new Vector3(...u), new Vector3(-f[0], -f[1], -f[2]))
    at.quaternion.setFromRotationMatrix(m)
    tracks.wheels(p, { ...at, position: at.position.set(p.x, p.y, p.z) })
    shake = Math.max(shake, p.rumble)
  }
  return shake
}
const coasting = () => ({ rpm: 0, engine: 0 })

describe('the take-off run', { timeout: 60_000 }, () => {
  it('grows with the snow until a heavy airplane sticks, and a light one only just gets away', () => {
    const bare = roll('bare', 'Tundra', full).off
    const runs = (['powder 5 cm', 'powder 10 cm', 'powder 20 cm'] as const).map(name => roll(name, 'Tundra', full).off)
    expect([...runs].sort((a, b) => a - b)).toEqual(runs)
    expect(runs[0]).toBeGreaterThan(1.05 * bare)
    expect(runs[2]).toBeGreaterThan(1.5 * bare)
    expect(runs[2]).toBeLessThan(3 * bare)
    expect(roll('powder 60 cm', 'Tundra', full).off).toBe(Infinity)
    const light = roll('powder 60 cm').off
    expect(light).toBeGreaterThan(1.3 * roll('bare').off)
    expect(light).toBeLessThan(400)
  })
  it('is stopped by a bog when heavy, and by no rain on a made strip', () => {
    expect(roll('soaked tundra, low', 'Tundra', full).stuck).toBe(true)
    expect(roll('soaked tundra, low').off).toBeGreaterThan(1.3 * roll('dry tundra').off)
    expect(roll('soaked tundra, high', 'Tundra', full).off).toBeLessThan(250)
    for (const w of ['Tundra', 'Standard'] as const)
      expect(roll('soaked gravel strip', w, full).off).toBeLessThan(1.15 * roll('bare', w, full).off)
  })
  it('is worse over a crust that breaks, and near normal in a packed track', () => {
    expect(roll('crust 20 cm', 'Tundra', full).most).toBeLessThan(0.5 * roll('powder 20 cm', 'Tundra', full).most)
    expect(roll('packed track 20 cm', 'Tundra', full).off).toBeLessThan(1.15 * roll('bare', 'Tundra', full).off)
  })
  it('goes far better on tundra tyres than on standard ones where it is soft', () => {
    const longer = (name: keyof typeof grounds, w: Wheels, freight: number) => roll(name, w, freight).off / roll('bare', w, freight).off
    expect(longer('powder 20 cm', 'Standard', full)).toBeGreaterThan(1.2 * longer('powder 20 cm', 'Tundra', full))
    expect(longer('powder 40 cm', 'Standard', 0)).toBeGreaterThan(1.2 * longer('powder 40 cm', 'Tundra', 0))
    expect(roll('soaked tundra, low', 'Standard').off).toBe(Infinity)
  })
  it('starts whenever the propeller pulls harder than the ground holds', () => {
    // It used to be set back to rest each step, though the wheels were already slipping forward.
    expect(roll('wet snow 10 cm', 'Tundra', full).off).toBeLessThan(400)
  })
  it('is what the load sheet says, near enough', () => {
    const c = { surface: 'gravel', elevationM: 0, temperatureC: 15, headwindMs: 0, engine: 1 } as const
    const sheet = (going?: Partial<Going>) => takeoffRoll(cub.maxGrossKg, { ...c, going: going && { ...firm(), ...going } }, stock)
    const bare = roll('bare', 'Tundra', full).off
    for (const name of ['powder 5 cm', 'powder 10 cm', 'powder 20 cm', 'wet snow 10 cm', 'packed track 20 cm', 'soaked gravel strip'] as const) {
      const said = sheet(grounds[name].going) / sheet(), measured = roll(name, 'Tundra', full).off / bare
      expect(said / measured, name).toBeGreaterThan(0.75)
      expect(said / measured, name).toBeLessThan(1.33)
    }
    for (const name of ['powder 60 cm', 'crust 40 cm'] as const) {
      expect(sheet(grounds[name].going), name).toBeGreaterThan(5 * sheet())
      expect(Number.isFinite(sheet(grounds[name].going))).toBe(true)
    }
  })
})

describe('how it feels', { timeout: 60_000 }, () => {
  it('goes on its nose when it lands in deep snow with the brakes on, and not with the stick back and the heels off', () => {
    const land = (fresh: number, c: Partial<Controls>) => {
      const p = on({ fresh })
      p.y += 0.35
      push(p, 17)
      p.vy = -0.8
      p.ground = false
      let low = p.pitch
      for (let t = 0; t < 5; t += step) { p.tick({ ...neutral, ...coasting(), pitch: 1, ...c }); low = Math.min(low, p.pitch) }
      return low
    }
    const bare = land(0, {}), deep = land(0.4, {})
    expect(deep).toBeLessThan(bare - 0.02)
    expect(deep).toBeGreaterThan(-0.1)
    expect(land(0.4, { brake: true })).toBeLessThan(-0.5)
    expect(land(0.4, { pitch: 0 })).toBeLessThan(-0.5)
  })
  it('swings toward the wheel in the deeper snow', () => {
    const swing = (left: number, right: number) => {
      const p = on([{ fresh: left }, { fresh: right }, {}]), h = p.heading
      push(p, 10)
      for (let t = 0; t < 2; t += step) p.tick({ ...neutral, ...coasting(), pitch: 1 })
      return p.heading - h
    }
    expect(swing(0.2, 0)).toBeLessThan(-0.05)
    expect(swing(0, 0.2)).toBeGreaterThan(0.05)
    expect(Math.abs(swing(0.2, 0.2))).toBeLessThan(0.01)
  })
  it('gets along better in deep snow with the weight off the tailwheel', () => {
    const after = (pitch: number) => {
      const p = on({ fresh: 0.4 }), h = p.heading
      p.throttle = 1
      for (let t = 0; t < 8; t += step) p.tick({ ...neutral, power: 1, pitch, rudder: straight(p, h) })
      expect(p.damage.parts.prop).toBe(0)
      return p.groundSpeed
    }
    expect(after(0.2)).toBeGreaterThan(1.05 * after(1))
  })
  it('is steered and shaken by frozen ruts', () => {
    const taxi = (ruts: 'none' | 'along' | 'across') => {
      const tracks = createTracks(undefined, () => baseline), p = on({}), h = p.heading
      const [fx, fz, rx, rz] = [Math.sin(h), -Math.cos(h), Math.cos(h), Math.sin(h)]
      const rut = (x: number, z: number, dx: number, dz: number) => {
        for (let k = 0; k < 12; k++) tracks.store.add(x + dx * 4 * k, z + dz * 4 * k, Math.atan2(dx, dz), 4, { width: 0.35, depth: 0.1, ground: 'soil' }, 'strip')
      }
      if (ruts === 'along') for (const s of [-1, 1]) { const o = s * p.craft.gear.track + 0.12; rut(p.x + rx * o, p.z + rz * o, fx, fz) }
      if (ruts === 'across') for (let k = 1; k < 8; k++) rut(p.x + fx * 3 * k - rx * 20, p.z + fz * 3 * k - rz * 20, rx, rz)
      const { x, z } = p
      push(p, 6)
      const shake = drive(tracks, p, 3, coasting)
      return { shake, aside: (p.x - x) * rx + (p.z - z) * rz }
    }
    const [none, along, across] = (['none', 'along', 'across'] as const).map(taxi)
    expect(Math.abs(none.aside)).toBeLessThan(0.02)
    expect(along.aside).toBeGreaterThan(0.08) // down into the ruts, which lie 12 cm to the right
    expect(along.aside).toBeLessThan(0.2)
    expect(across.shake).toBeGreaterThan(3 * none.shake)
  })
  it('packs a way out of deep snow by going back and forth over it', () => {
    const wild = strips.find(s => s.name === 'Cape Seal')!, tracks = createTracks(undefined, () => baseline)
    tracks.exposure.fresh = 0.6
    const p = new Plane()
    p.setLoad({ passenger: 110 })
    p.place(wild.x, wild.z, wild.heading)
    const { x, z, heading } = p, out = () => {
      p.throttle = 1
      drive(tracks, p, 6, p => ({ power: 1, pitch: 0.7, rudder: straight(p, heading) }))
      const far = Math.hypot(p.x - x, p.z - z)
      p.throttle = 0
      drive(tracks, p, 0.5, coasting)
      p.place(x, z, heading) // pushed back in its own track
      return far
    }
    const [first, second, third] = [out(), out(), out()]
    expect(second).toBeGreaterThan(1.5 * first)
    expect(third).toBeGreaterThan(second)
  })
  it('never traps a full airplane at home, whatever the weather', () => {
    const home = strips.find(s => s.name === 'Spruce Creek')!
    for (const weather of [{ fresh: 0.6, crust: 1 }, { fresh: 0.6, damp: 1 }, { soak: 1 }]) {
      const tracks = createTracks(undefined, () => baseline)
      Object.assign(tracks.exposure, weather)
      const p = new Plane()
      p.setLoad({ passenger: full })
      p.place(home.x, home.z, home.heading)
      p.surfaceWetness = weather.soak ?? 0
      p.throttle = 1
      drive(tracks, p, 6, p => ({ power: 1, pitch: 0.7, rudder: straight(p, home.heading) }))
      expect(p.groundSpeed, JSON.stringify(weather)).toBeGreaterThan(8)
    }
  })
})
