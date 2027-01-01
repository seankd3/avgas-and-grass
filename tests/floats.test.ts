import { Group, Mesh, Raycaster, Scene, Vector2, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { floats as drawFloats } from '../src/airframe/floats'
import { Plane, kt, neutral, step, type Controls } from '../src/flight'
import { altitude, clamp, runway, strips } from '../src/land'
import { seaWaves, waveAt } from '../src/env/water/seaWaves'
import { physics } from '../src/player/body'
import * as Float from '../src/sim/floats'
import { atHome, harbor } from '../src/sim/harbor'
import { floats as lines } from '../src/sim/parts/n72ak'
import { compile } from '../src/sim/parts/compile'
import { group, mat } from '../src/shapes'
import { contact } from '../src/wilderness/water'
import { baseline, type Season } from '../src/wilderness/seasons'
import { sea } from './spots'

const deg = Math.PI / 180
const open = sea(250)
function afloat(at = open, heading = 0) {
  const p = new Plane()
  p.floats = true
  p.place(at.x, at.z, heading)
  return p
}
const run = (p: Plane, seconds: number, c: Partial<Controls> = {}, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds / step); i++) {
    p.tick({ ...neutral, ...c })
    each?.()
  }
}
const stopped = { rpm: 0 }
/** A train of waves running south, `height` crest to trough. */
function waves(p: Plane, height: number, length: number) {
  const k = (2 * Math.PI) / length, w = Math.sqrt(9.81 * k), a = height / 2
  let n = 0, t = 0
  p.weather.waves = (_x, z, out) => {
    if (n++ % 20 === 0) t += step // the floats look at twenty places each step
    out.height = a * Math.cos(k * z - w * t)
    out.slopeX = 0
    out.slopeZ = -a * k * Math.sin(k * z - w * t)
  }
}
/** Full power, stick back over the hump, eased onto the step, then flown off. */
function takeOff(p: Plane) {
  const from = { x: p.x, z: p.z }
  let steepest = 0, hump = 0
  p.flaps = p.flap = 1 / 3
  for (let i = 0; i < 40 / step; i++) {
    const pitch = p.speed < 9 ? 0.7 : clamp(((p.speed > 20 ? 11 : 8) * deg - p.pitch) * 5 - p.pitchRate * 1.5, -1, 1)
    p.tick({ ...neutral, power: 1, pitch, rudder: clamp(-p.heading * 5 - p.yawRate, -1, 1), roll: clamp(-p.bank * 3, -1, 1) })
    if (p.pitch > steepest) (steepest = p.pitch), (hump = p.groundSpeed)
    if (!p.ground && p.agl > 1) return { seconds: i * step, metres: Math.hypot(p.x - from.x, p.z - from.z), speed: p.speed * kt, steepest: steepest / deg, hump: hump * kt }
  }
  throw Error('It never flew')
}
/** Onto the water from 30 cm up: sink in m/s, pitch in degrees, speed in knots. */
function arrive(sink: number, pitch: number, knots: number, swell?: [number, number]) {
  const p = afloat()
  if (swell) waves(p, ...swell)
  Object.assign(p, { y: p.y + 0.3, pitch: pitch * deg, vz: -knots / kt, vy: -sink, ground: false })
  let least = p.pitch
  for (let i = 0; i < 10 / step; i++) {
    p.tick({ ...neutral, pitch: clamp((7 * deg - p.pitch) * 4 - p.pitchRate, -1, 1), roll: clamp(-p.bank * 3, -1, 1), rudder: clamp(-p.heading * 5 - p.yawRate, -1, 1) })
    least = Math.min(least, p.pitch)
  }
  const { floatLeft, floatRight, frame } = p.damage.parts
  return { p, least: least / deg, bottoms: (floatLeft + floatRight) / 2, frame, upright: Math.abs(p.bank) < 0.3 && Math.abs(p.pitch) < 0.4 }
}

describe('floats at rest', () => {
  it('displaces two thousand pounds a side, four fifths more than the seaplane gross asks', () => {
    expect(Float.displacement / 0.45359237).toBeGreaterThan(1900)
    expect(Float.displacement / 0.45359237).toBeLessThan(2100)
    // 14 CFR 23.751, at the PA-18-150 seaplane's 1,760 lb.
    expect((2 * lines.displacement) / 1760).toBeGreaterThan(1.8)
  })
  it('weighs what the exchange of wheels for floats adds', () => {
    const kg = (w: 'Standard' | 'Floats') => compile(w).emptyItems.reduce((n, i) => n + i.kg, 0)
    const added = (kg('Floats') - kg('Standard')) / 0.45359237
    expect(added).toBeGreaterThan(165)
    expect(added).toBeLessThan(190)
  })
  it('lies still at its waterline, holding up its weight with the propeller clear', () => {
    const p = afloat()
    run(p, 15, stopped)
    expect(Math.abs(p.agl)).toBeLessThan(0.01)
    expect(p.groundSpeed).toBeLessThan(0.05)
    expect(p.pitch / deg).toBeGreaterThan(3)
    expect(p.pitch / deg).toBeLessThan(9)
    expect(p.ground).toBe(true)
    expect(p.wheelContacts[0].water).toBeGreaterThan(0.2)
    expect(p.wheelContacts[0].water).toBeLessThan(0.45)
    const { hub, radius } = p.craft.propeller
    expect(p.y + hub[0] * Math.sin(p.pitch) + (hub[1] - radius) * Math.cos(p.pitch)).toBeGreaterThan(0.4)
    expect(p.damage.parts.prop).toBe(0)
  })
  it('settles deeper under a load', () => {
    const p = afloat()
    p.setLoad({ passenger: 80 })
    run(p, 15, stopped)
    // 80 kg over about 6 m² of waterline.
    expect(p.agl).toBeLessThan(-0.008)
    expect(p.agl).toBeGreaterThan(-0.05)
  })
  it('drifts downwind and swings its nose into the wind', () => {
    const p = afloat()
    p.weather.wind = { x: 6, y: 0, z: 0 } // from the west, on the left side
    run(p, 60, stopped)
    expect(p.x - open.x).toBeGreaterThan(8)
    expect(Math.sin(p.heading)).toBeLessThan(-0.6)
    expect(Math.abs(p.bank) / deg).toBeLessThan(5)
  })
  it('stays by its anchor once the pilot steps off, and lets go when they are back', () => {
    const p = afloat()
    p.weather.wind = { x: 10, y: 0, z: 0 }
    run(p, 60, { ...stopped, empty: true })
    expect(Math.hypot(p.x - open.x, p.z - open.z)).toBeLessThan(10)
    expect(p.anchor).toBeTruthy()
    run(p, 0.1, stopped)
    expect(p.anchor).toBe(null)
  })
  it('steers with the water rudders at idle', () => {
    const p = afloat()
    run(p, 25, { rudder: 1 })
    expect(p.heading).toBeGreaterThan(1)
    expect(p.groundSpeed * kt).toBeGreaterThan(1.5)
    expect(p.groundSpeed * kt).toBeLessThan(7)
  })
})

describe('flying off the water', () => {
  it('climbs over the hump, planes and flies at gross in about the published 700 ft', () => {
    const p = afloat()
    p.setLoad({ passenger: 80 })
    expect(p.balance.weight).toBeGreaterThan(1740)
    const t = takeOff(p)
    console.log('gross float takeoff', t.metres / 0.3048, 'ft', t.seconds, 's')
    expect(t.metres / 0.3048).toBeGreaterThan(550)
    expect(t.metres / 0.3048).toBeLessThan(850)
    expect(t.seconds).toBeGreaterThan(9)
    expect(t.seconds).toBeLessThan(25)
    expect(t.speed).toBeGreaterThan(38)
    expect(t.speed).toBeLessThan(58)
    // Nose highest while it plows, well short of the step.
    expect(t.steepest).toBeGreaterThan(10)
    expect(t.hump).toBeGreaterThan(6)
    expect(t.hump).toBeLessThan(20)
    expect(p.damage.parts.floatLeft).toBe(0)
  })
  it('gets off sooner when it is light', () => {
    const heavy = afloat()
    heavy.setLoad({ passenger: 80 })
    expect(takeOff(afloat()).metres).toBeLessThan(takeOff(heavy).metres - 15)
  })
})

describe('waves', () => {
  it('feels a long swell whole and hardly a wave shorter than the float', () => {
    // 1 / (1 + (k r)²) with r about a metre.
    for (const length of [3.3, 5, 8, 12, 20, 40]) {
      const k = (2 * Math.PI) / length
      expect(Math.abs(Float.filter(k) - 1 / (1 + (k * 1.03) ** 2)), length + ' m').toBeLessThan(0.12)
    }
    const ride = (length: number) => {
      const p = afloat()
      waves(p, 0.2, length)
      let low = 0, high = 0
      run(p, 5, stopped)
      run(p, 12, stopped, () => ((low = Math.min(low, p.agl)), (high = Math.max(high, p.agl))))
      return high - low
    }
    expect(ride(3.5)).toBeLessThan(0.04)
    expect(ride(40)).toBeGreaterThan(0.16)
    expect(ride(40)).toBeLessThan(0.27)
  })
  it('rides a chop for a minute without pitching itself over or gaining energy', () => {
    const p = afloat()
    waves(p, 0.4, 12)
    let most = 0
    run(p, 60, {}, () => (most = Math.max(most, Math.abs(p.bank), Math.abs(p.pitch))))
    expect(most / deg).toBeLessThan(18)
    expect(p.damage.parts.floatLeft + p.damage.parts.prop).toBe(0)
  })
})

it('rides the very waves the game draws, and takes off through them', () => {
  const waves = seaWaves()
  waves.update(0, new Vector3(open.x, 0, open.z), new Vector2(-6, 0)) // off the open sea
  let time = 0
  const p = afloat()
  p.weather.waves = (x, z, out) => void waveAt(x, z, time, out)
  let low = 0, high = 0, chop = 0
  run(p, 15, stopped, () => {
    time += step
    chop = Math.max(chop, Math.abs(waveAt(p.x, p.z, time).height))
    low = Math.min(low, p.agl)
    high = Math.max(high, p.agl)
  })
  expect(chop).toBeGreaterThan(0.01)
  expect(high - low).toBeGreaterThan(0.005)
  expect(high - low).toBeLessThan(4 * chop)
  expect(p.damage.parts.floatLeft).toBe(0)
  p.heading = 0
  expect(takeOff(p).metres).toBeLessThan(400)
  waves.dispose()
})

it('lets the pilot wade out to a floatplane, and to nothing else', async () => {
  const h = harbor()!, hull = new Group()
  hull.position.set(h.x, h.y + 1.4, h.z)
  const reach = async (floating: boolean) => {
    const phys = await physics([], hull, undefined, () => floating)
    // The nearest dry ground, walking straight at the airplane.
    const from = new Vector3(h.x, 0, h.z)
    const back = new Vector3(strips[0].x - h.x, 0, strips[0].z - h.z).normalize()
    while (contact(from.x, from.z).bed < 0.15) from.add(back)
    expect(Math.hypot(from.x - h.x, from.z - h.z)).toBeLessThan(55)
    phys.place(from.setY(altitude(from.x, from.z)))
    phys.syncPlane(true)
    phys.step()
    let nearest = Infinity
    for (let i = 0; i < 300; i++) {
      phys.move(new Vector3(-back.x * 0.05, -0.02, -back.z * 0.05))
      phys.step()
      nearest = Math.min(nearest, Math.hypot(phys.feet.x - h.x, phys.feet.z - h.z))
    }
    return nearest
  }
  expect(await reach(true)).toBeLessThan(4)
  expect(await reach(false)).toBeGreaterThan(5)
})

describe('landing on the water', () => {
  it('wets extra bottom with spray only while planing into the water', () => {
    const spray = Float.sprayArea
    expect(spray(0.5, 2, 0.4)).toBe(0)
    expect(spray(0.5, -12, 1)).toBe(0)
    expect(spray(0.5, 12, -1)).toBe(0)
    expect(spray(0.5, 12, 0)).toBe(0)
    expect(spray(0.5, 12, 1e-9)).toBeLessThan(1e-7)
    expect(spray(0.5, 12, 1)).toBeGreaterThan(0)
    expect(spray(0.5, 12, 1)).toBeCloseTo(4 * spray(0.25, 12, 1), 8)
    expect(spray(0.5, 12, 12)).toBe(0)
  })
  it('takes a gentle one on glassy water without a mark, and slows down off the step', () => {
    const { p, bottoms, frame, upright } = arrive(0.8, 8, 48)
    expect(bottoms + frame).toBe(0)
    expect(upright).toBe(true)
    expect(p.touchdown).toBeGreaterThan(0.2)
    expect(p.touchdown).toBeLessThan(1.2)
    console.log('glassy water after 10 s', p.groundSpeed * kt, 'kt')
    expect(p.groundSpeed * kt).toBeLessThan(18)
  })
  it('takes a one foot chop', () => {
    const { bottoms, upright } = arrive(0.8, 8, 46, [0.3, 10])
    expect(upright).toBe(true)
    expect(bottoms).toBeLessThan(0.3)
  })
  it('stoves the bottoms in when dropped, the harder the worse', () => {
    const hard = arrive(4, 8, 48), harder = arrive(6, 8, 48)
    expect(hard.bottoms).toBeGreaterThan(0.05)
    expect(harder.bottoms).toBeGreaterThan(hard.bottoms + 0.2)
    expect(harder.frame).toBeGreaterThan(0.1)
  })
  it('digs its bows in and goes over when it is flown on nose low', () => {
    const { p, upright } = arrive(2.5, -10, 60)
    expect(upright).toBe(false)
    expect(p.damage.parts.prop).toBeGreaterThan(0.1)
  })
  it('lies low on the side a torn bottom has flooded', () => {
    const p = afloat()
    p.damage.parts.floatLeft = 1
    run(p, 15, stopped)
    expect(p.bank / deg).toBeLessThan(-3)
    expect(p.faults.flooded[0]).toBeGreaterThan(0.5)
  })
})

describe('changing wheels for floats', () => {
  it('keeps a wadeable harbor by the home strip with room to fly', () => {
    const h = harbor()!
    const { top, bed, ice } = contact(h.x, h.z, { ...baseline, frozenLakes: true } as unknown as Season)
    expect(ice).toBe(false)
    expect(top - bed).toBeLessThan(1.2)
    expect(Math.hypot(h.x - strips[0].x, h.z - strips[0].z)).toBeLessThan(1000)
    expect(h.length).toBeGreaterThanOrEqual(600)
    // Drifting a wingspan to either side on the way out still leaves water under the floats.
    const sin = Math.sin(h.heading), cos = Math.cos(h.heading)
    for (let far = 60; far <= 600; far += 20)
      for (const side of [-11, 11]) {
        const c = contact(h.x + far * sin + side * cos, h.z - far * cos + side * sin)
        expect(c.top - c.bed, `${far} m out, ${side} m across`).toBeGreaterThan(1)
      }
  })
  it('goes to the water on floats and back to the strip on wheels, at home only', () => {
    const p = new Plane()
    p.swap(false)
    p.swap(false)
    expect([p.wheels, p.floats]).toEqual(['Tundra', false]) // none bought: the tyres alone
    p.swap(true)
    expect(p.next(true)).toBe('Floats')
    p.swap(true)
    expect(p.floats).toBe(true)
    expect(p.parked).toBe(true)
    run(p, 5, { ...stopped, empty: true })
    expect(p.wheelContacts[0].water).toBeGreaterThan(0.1)
    expect(p.parked).toBe(true)
    p.swap() // the way back never depends on money or on owning anything
    expect([p.wheels, p.floats]).toEqual(['Tundra', false])
    expect(runway(p.x, p.z)).toBe(strips[0])
    run(p, 1)
    expect(p.groundSpeed).toBeLessThan(0.05)

    const away = afloat()
    expect(atHome(away.x, away.z)).toBe(false)
    expect(away.next(true)).toBeUndefined()
    const bush = new Plane()
    bush.wheels = 'Standard'
    bush.place(strips[1].x, strips[1].z, 0)
    expect(bush.next(true)).toBe('Tundra')
  })
  it('starts over at the harbor, even with its floats torn open', () => {
    const p = afloat()
    p.damage.parts.floatLeft = p.damage.parts.floatRight = 1
    p.reset()
    expect(atHome(p.x, p.z)).toBe(true)
    run(p, 10, { ...stopped, empty: true })
    expect(p.next()).toBe('Tundra')
  })
  it('sits still on a beach and can be left there', () => {
    const p = afloat(strips[0], strips[0].heading)
    run(p, 6, { ...stopped, empty: true })
    expect(p.groundSpeed).toBe(0)
    expect(p.asleep).toBe(true)
    expect(p.y - altitude(p.x, p.z)).toBeGreaterThan(1.5)
  })
  it('comes back from a save as it was, and a save from before floats comes back on wheels', () => {
    const p = afloat()
    run(p, 2, stopped)
    const saved = JSON.parse(JSON.stringify(p.snapshot()))
    const q = new Plane()
    q.restore(saved)
    expect(q.floats).toBe(true)
    run(p, 2, stopped)
    run(q, 2, stopped)
    expect(q.y).toBeCloseTo(p.y, 6)
    const { floats: _, anchor: __, ...old } = JSON.parse(JSON.stringify(new Plane().snapshot()))
    q.restore(old)
    expect(q.floats).toBe(false)
  })
})

it('draws each hull outside in, on the lines the water meets', () => {
  const root = group(new Scene())
  const paint = new Proxy({}, { get: () => mat(0x888888) }) as Parameters<typeof drawFloats>[1]
  const pose = drawFloats(root, paint)
  const p = afloat()
  pose(p)
  expect(root.children[0].visible).toBe(true)
  let lowest = Infinity
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return
    const at = o.geometry.attributes.position, v = new Vector3()
    for (let i = 0; i < at.count; i++) lowest = Math.min(lowest, v.fromBufferAttribute(at, i).y)
    expect([...at.array].every(Number.isFinite)).toBe(true)
  })
  // The keels point down a little ahead of the step.
  expect(lowest).toBeLessThan(lines.step[1])
  expect(lowest).toBeGreaterThan(lines.step[1] - 0.1)
  // One forebody's six panels face away from its middle, and the step behind them faces aft.
  const skin = root.children[0].children[0].children[0] as Mesh, at = skin.geometry.attributes.position
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3()
  const panels = 6 * 14 * 2 * 3, step = 6 * 2 * 3
  let faces = 0
  for (let i = 0; i < panels + step; i += 3) {
    a.fromBufferAttribute(at, i)
    b.fromBufferAttribute(at, i + 1)
    c.fromBufferAttribute(at, i + 2)
    n.crossVectors(b.clone().sub(a), c.clone().sub(a))
    if (n.length() < 1e-6) continue
    faces++
    if (i >= panels) {
      expect(n.z).toBeGreaterThan(0)
      continue
    }
    const middle = a.add(b).add(c).divideScalar(3)
    const s = -middle.z - lines.step[0], h = Float.hull(s)
    const [, axis] = Float.place(s, (h.keel + h.deck) / 2)
    expect(n.x * (middle.x + lines.track) + n.y * (middle.y - axis)).toBeGreaterThan(0)
  }
  expect(faces).toBeGreaterThan(160)
  // Look straight aft between the two bumpers. Both bows must have
  // a front-facing plate at the last station, with no open hole.
  const [bow, y] = Float.place(lines.fore, Float.hull(lines.fore).deck - .04)
  root.updateMatrixWorld(true)
  for (const side of [-1, 1]) {
    const eye = new Vector3(side * (lines.track + .03), y, -bow - .1)
    const ray = new Raycaster(eye, new Vector3(0, 0, 1), 0, .12)
    expect(ray.intersectObject(root)[0]?.distance).toBeCloseTo(.1, 5)
    // A boot resting on the outboard tread should meet the top of the
    // strip before the deck beneath it, on either mirrored float.
    const s = .4, t = .7, h = Float.hull(s)
    const [forward, up] = Float.place(s, h.deck + .035 * (1 - t))
    ray.set(new Vector3(side * (lines.track + .465 * h.beam * t), up + .1, -forward), new Vector3(0, -1, 0))
    expect(ray.intersectObject(root)[0]?.distance).toBeCloseTo(.097, 4)
  }
  p.floats = false
  pose(p)
  expect(root.children[0].visible).toBe(false)
})
