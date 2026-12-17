import { describe, expect, it } from 'vitest'
import { Plane, kt, neutral, rad, step, type Controls } from '../src/flight'
import { altitude, river, strips } from '../src/land'
import * as Damage from '../src/sim/damage'
import * as Gear from '../src/sim/gear'
import { Systems } from '../src/systems'
import { configurations } from '../src/systems'
import { cockpitState } from '../src/cockpit/interaction'
import { Career, freshState } from '../src/career/model'
import { load, save } from '../src/career/save'
import { workOrder } from '../src/career/economy'
import { flat, places } from '../src/career/test/fixtures'
import { Pilot } from './pilot'

const total = (d: Damage.State) => Damage.parts.reduce((t, p) => t + d.parts[p], 0)

// Fall onto the strip from just above it at a sink rate, then let it settle.
function drop(rate: number, wheels: 'Tundra' | 'Standard' = 'Tundra') {
  const p = new Plane()
  p.wheels = wheels
  p.reset()
  p.gearCompression = [0, 0, 0]
  p.ground = false
  p.y += 0.02
  p.vy = -rate
  for (let i = 0; i < 6 / step; i++) p.tick(neutral)
  return p
}

describe('damage from impact energy', () => {
  it('grows with the sink rate: a firm landing is free, a hard one stretches the bungees, a heavy one folds the gear', () => {
    const results = [2, 5, 7, 10].map((rate) => drop(rate))
    const damage = results.map((p) => total(p.damage))
    expect(damage[0]).toBe(0)
    expect(damage[1]).toBeGreaterThan(0)
    for (let i = 1; i < damage.length; i++) expect(damage[i]).toBeGreaterThan(damage[i - 1])
    // 5 m/s on tundra tyres: the shock cord takes it and the legs stay straight.
    expect(results[1].damage.parts.bungeeLeft).toBeGreaterThan(0)
    expect(Damage.folding(results[1].damage, 0)).toBe(0)
    // 10 m/s: both vees fold and the belly takes the rest.
    expect(Damage.folding(results[3].damage, 0)).toBe(1)
    expect(Damage.folding(results[3].damage, 1)).toBe(1)
    expect(results[3].damage.crush.belly).toBeGreaterThan(0)
    // None of it ends the flight; the pilot is hurt only by the heavy one.
    for (const p of results.slice(0, 3)) {
      expect(p.crash).toBe('')
      expect(p.impacts.injury).toBe(0)
    }
    // Damage and its contacts bring the airplane to rest (or an idling creep) rather than through
    // the ground.
    for (const p of results) {
      expect(p.groundSpeed).toBeLessThan(1)
      expect(p.y).toBeGreaterThan(strips[0].y)
    }
  })
  it('takes a hard touchdown in the gear: tundra tyres shrug off what bends standard gear', () => {
    const tundra = drop(4.3, 'Tundra'),
      standard = drop(4.3, 'Standard')
    expect(Damage.damaged(tundra.damage)).toBe(false)
    expect(standard.damage.parts.bungeeLeft).toBeGreaterThan(0.3)
    expect(standard.damage.parts.legLeft).toBeGreaterThan(0)
    expect(standard.crash).toBe('')
  })
  it('bends the propeller when it noses over under braking, and keeps the pilot', () => {
    const p = new Plane()
    p.reset()
    const s = strips[0]
    // Rolling out tail-up at 35 kt with the engine at 2,000 rpm, then stood on the brakes.
    Object.assign(p, { pitch: 0.02, vz: -18, throttle: 0.55, rpm: 2000 })
    p.y = s.y + p.clearance - 0.05
    let lowest = 0
    for (let i = 0; i < 4 / step; i++) {
      p.tick({ ...neutral, brake: true, pitch: -1 })
      lowest = Math.min(lowest, p.pitch)
    }
    expect(lowest).toBeLessThan(-20 * rad)
    expect(p.damage.parts.prop).toBeGreaterThan(0.05)
    expect(p.faults.vibration).toBeGreaterThan(0)
    expect(p.crash).toBe('')
  })
  it('crumples a wingtip that catches the ground in a low turn, and carries on', () => {
    const p = new Plane()
    p.reset(0, true)
    const s = strips[0]
    // Banked 34° left at 50 kt over the strip, sinking, the left tip a foot off the gravel.
    Object.assign(p, { x: s.x, z: s.z, heading: 0, pitch: 0.05, bank: -0.6, vx: 0, vy: -1.5, vz: -50 / kt })
    p.y = s.y + 2.16 + 0.3
    p.gearCompression = [0, 0, 0]
    for (let i = 0; i < 2.5 / step; i++) p.tick(neutral)
    expect(p.damage.parts.tipLeft).toBeGreaterThan(0.05)
    expect(p.damage.crush.tipLeft).toBeGreaterThan(0)
    expect(p.damage.dents.length).toBeGreaterThan(0)
    expect(p.damage.parts.tipRight).toBe(0)
    expect(p.crash).toBe('')
  })
})

describe('a wreck going over', () => {
  it('passes through the vertical instead of sticking there', () => {
    const p = new Plane()
    p.reset(0, true)
    Object.assign(p, { x: 0, z: -1200, y: 600, vx: 0, vy: 0, vz: 0, heading: 0.3, pitch: 80 * rad, bank: 0 })
    Object.assign(p, { rollRate: 0, pitchRate: 2, yawRate: 0, crash: 'Fatal crash' })
    for (let i = 0; i < 0.3 / step; i++) p.tick(neutral)
    // 80° and about 34° more of nose-up rotation: over the top, now heading the other way.
    expect(p.pitch / rad).toBeGreaterThan(50)
    expect(p.pitch / rad).toBeLessThan(75)
    expect(Math.abs(Math.cos(p.heading - 0.3) + 1)).toBeLessThan(0.05)
    expect(Math.abs(Math.cos(p.bank) + 1)).toBeLessThan(0.05)
  })
  it('comes to rest on its back without the crush running away', () => {
    const p = new Plane()
    p.reset()
    const s = strips[0]
    // Over on its back, still pitching, falling onto the tail and fin.
    Object.assign(p, { bank: Math.PI, pitch: 0.1, vz: -5, vy: -2, pitchRate: -2.6, rollRate: 0.8, crash: 'Fatal crash' })
    p.y = s.y + 1.6
    p.gearCompression = [0, 0, 0]
    let fastest = 0
    for (let i = 0; i < 4 / step; i++) {
      p.tick(neutral)
      fastest = Math.max(fastest, Math.hypot(p.rollRate, p.pitchRate, p.yawRate))
    }
    expect(fastest).toBeLessThan(5)
    expect(Math.abs(p.y - s.y)).toBeLessThan(3)
    expect(p.groundSpeed).toBeLessThan(1)
    for (const name of Object.keys(Damage.points) as Damage.Point[]) expect(p.damage.crush[name]).toBeLessThanOrEqual(Damage.points[name].most)
  })
})

describe('flying with damage', () => {
  // Climbing at full power at 60 kt high over the valley, wings held level by the pilot.
  function climb(d?: (s: Damage.State) => void) {
    const p = new Plane()
    p.reset(0, true)
    d?.(p.damage)
    Object.assign(p, { x: 0, z: -1200, y: 600, vx: 0, vy: 0, vz: -60 / kt, pitch: 0.08 })
    const a = new Pilot()
    let worst = 0,
      aileron = 0,
      vy = 0
    const seconds = 30
    for (let i = 0; i < seconds / step; i++) {
      const c: Controls = { ...neutral, power: 1, roll: a.bank(p, 0), pitch: a.airspeed(p, 60) }
      p.tick(c)
      Object.assign(p, { x: 0, z: -1200, y: 600 })
      if (i * step > seconds / 2) {
        worst = Math.max(worst, Math.abs(p.bank))
        aileron = Math.max(aileron, Math.abs(c.roll))
        vy += (p.vy * step) / (seconds / 2)
      }
    }
    return { p, worst, aileron, vy }
  }
  it('stays flyable after minor damage: a torn panel, a crumpled tip and a dinged prop', () => {
    const sound = climb()
    const hurt = climb((d) => {
      d.parts.fabricLeft = 0.3
      d.parts.tipRight = 0.3
      d.parts.prop = 0.15
    })
    expect(hurt.p.crash).toBe('')
    // The pilot holds the wings level with aileron to spare.
    expect(hurt.worst).toBeLessThan(3 * rad)
    expect(hurt.aileron).toBeLessThan(0.7)
    // It still climbs, but less: the drag, lost lift and lost thrust are real.
    expect(hurt.vy).toBeGreaterThan(0.5)
    expect(hurt.vy).toBeLessThan(sound.vy - 0.3)
    expect(hurt.p.faults.vibration).toBeGreaterThan(0)
  })
  it('flies exactly as before with no damage', () => {
    const p = new Plane()
    expect(Damage.effects(p.damage).drag).toBe(0)
    expect(Damage.effects(p.damage).thrust).toBe(1)
    for (let i = 0; i < 3; i++) {
      const s = Gear.gear('Tundra')[i]
      expect(Damage.strut(s, i, p.damage)).toBe(s)
    }
  })
  it('stops a seized engine and drains a split tank', () => {
    const s = new Systems()
    s.reset('running', { x: 0, y: 100, z: 0, speed: 30, throttle: 0.7 })
    const c = { ...cockpitState(), ...configurations.running }
    for (let i = 0; i < 2 / step; i++) s.update(step, { x: 0, y: 100, z: 0, speed: 30, throttle: 0.7 }, c)
    expect(s.rpm).toBeGreaterThan(1500)
    const d = Damage.intact()
    d.parts.engine = 0.9
    d.parts.tankLeft = 0.8
    const f = Damage.effects(d)
    Object.assign(s.faults, { load: f.load, seized: f.seized, water: f.drowned, leak: f.leak })
    const left = s.fuel.left
    for (let i = 0; i < 60 / step; i++) s.update(step, { x: 0, y: 100, z: 0, speed: 30, throttle: 0.7 }, c)
    expect(s.rpm).toBe(0)
    expect(left - s.fuel.left).toBeGreaterThan(2)
  })
  it('reduces engine power and rpm from mechanical engine damage before seizure', () => {
    const healthy = new Systems(),
      hurt = new Systems()
    const fly = { x: 0, y: 100, z: 0, speed: 30, throttle: 0.8 }
    const c = { ...cockpitState(), ...configurations.running }
    healthy.reset('running', fly)
    hurt.reset('running', fly)
    const d = Damage.intact()
    d.parts.engine = 0.55
    const f = Damage.effects(d)
    expect(f.seized).toBe(false)
    expect(f.engine).toBeLessThan(0.75)
    hurt.faults.power = f.engine
    for (let i = 0; i < 6 / step; i++) {
      healthy.update(step, fly, c)
      hurt.update(step, fly, c)
    }
    expect(hurt.running).toBe(true)
    expect(hurt.rpm).toBeLessThan(healthy.rpm - 200)
    expect(hurt.power).toBeLessThan(healthy.power * 0.75)
  })
  it('clamps nose crush in repeated high-energy cabin obstacle impacts', () => {
    const d = Damage.intact()
    const t = new Damage.Tracker()
    Damage.obstacle(d, t, 'cabin', 60, 800)
    Damage.obstacle(d, t, 'cabin', 60, 800)
    expect(d.crush.nose).toBeLessThanOrEqual(Damage.points.nose.most)
  })
})

describe('the river', () => {
  const z0 = 0
  const deep = () => {
    expect(altitude(river(z0), z0)).toBeLessThan(-5)
  }
  it('skims on tundra tyres at 50 kt and flies off again', () => {
    deep()
    const p = new Plane()
    p.reset(0, true)
    const t = p.trimFor(50 / kt, 0)
    // Level at 50 kt along the river with the wheels a few inches over the water, settling onto it.
    const heading = Math.atan(river(z0 - 1) - river(z0))
    Object.assign(p, { x: river(z0), z: z0, heading, bank: 0, trim: t.trim, throttle: t.throttle })
    Object.assign(p, { pitch: t.alpha, vx: (Math.sin(heading) * 50) / kt, vy: -0.6, vz: (-Math.cos(heading) * 50) / kt, y: 1.75 })
    p.gearCompression = [0, 0, 0]
    const a = new Pilot()
    let touched = false,
      lowest = 0,
      slowest = Infinity,
      leftAgain = false
    for (let i = 0; i < 6 / step; i++) {
      // Ease it down onto the water, then power up and hold it level along the surface until it
      // lifts away on its own.
      p.tick({ ...neutral, power: touched ? 1 : 0, pitch: a.climb(p, touched ? 0.3 : -0.6), roll: a.heading(p, Math.atan(river(p.z - 1) - river(p.z))) })
      if (p.ground) touched = true
      if (touched && !p.ground && p.y > 2) leftAgain = true
      lowest = Math.min(lowest, p.pitch)
      slowest = Math.min(slowest, p.speed * kt)
      expect(altitude(p.x, p.z)).toBeLessThan(0) // still over the river
    }
    expect(touched).toBe(true)
    expect(p.crash).toBe('')
    expect(lowest).toBeGreaterThan(-10 * rad)
    expect(slowest).toBeGreaterThan(38)
    expect(leftAgain).toBe(true)
    // The gear takes the skim without harm.
    expect(total(p.damage)).toBeLessThan(0.05)
  })
  it('noses over at 15 kt: the wheels dig in, the airplane goes over, the pilot climbs out wet', () => {
    deep()
    const p = new Plane()
    p.reset()
    // Rolling into the river off the bank at 15 kt, three-point, engine at idle.
    Object.assign(p, { x: river(z0), z: z0, heading: 0, vx: 0, vy: 0, vz: -15 / kt, rpm: 700 })
    p.y = 1.5
    p.gearCompression = [0, 0, 0]
    let lowest = 0,
      over = false
    for (let i = 0; i < 8 / step; i++) {
      p.tick(neutral)
      lowest = Math.min(lowest, p.pitch)
      if (Math.abs(p.bank) > 2) over = true
    }
    expect(lowest < -35 * rad || over).toBe(true)
    expect(p.crash).toBe('')
    expect(p.impacts.fatal).toBe(false)
    // The engine took water and the propeller hit it.
    expect(p.damage.water > 0 || p.damage.parts.prop > 0).toBe(true)
  })
  it('no longer ends the flight on touching water', () => {
    const p = new Plane()
    p.x = river(-900)
    p.z = -900
    p.y = p.clearance
    p.ground = false
    p.tick(neutral)
    expect(p.crash).toBe('')
  })
})

describe('the damage persists', () => {
  class Memory {
    data = new Map<string, string>()
    get length() {
      return this.data.size
    }
    key(i: number) {
      return [...this.data.keys()][i] ?? null
    }
    getItem(k: string) {
      return this.data.get(k) ?? null
    }
    setItem(k: string, v: string) {
      this.data.set(k, v)
    }
    removeItem(k: string) {
      this.data.delete(k)
    }
  }
  it('saves and loads part by part, with its dents and tears', () => {
    // A hard landing in the flight model, flown with the career's damage.
    const c = new Career(places, freshState(5), { altitude: flat })
    const p = drop(7)
    c.state.plane.damage = p.damage
    const store = new Memory()
    expect(save(store, c.state)).toBe(true)
    const back = load(store, 5)
    expect(back.note).toBe('loaded')
    expect(back.state.plane.damage).toEqual(p.damage)
    const again = new Plane()
    again.damage = back.state.plane.damage
    expect(again.faults).toEqual(p.faults)
  })
  it('loads an older save without damage as an intact airplane', () => {
    const store = new Memory()
    const s = freshState(2) as unknown as { plane: Record<string, unknown> }
    delete s.plane.damage
    store.setItem('gg-career', JSON.stringify(s))
    const back = load(store, 2)
    expect(back.state.plane.damage).toEqual(Damage.intact())
  })
  it('costs money and shop time to repair, and the toolbox fixes what it can in the field', () => {
    const c = new Career(places, freshState(7), { altitude: flat })
    const d = c.state.plane.damage
    d.parts.legLeft = 0.6
    d.parts.prop = 0.3
    d.parts.fabricLeft = 0.45
    d.parts.tyreRight = 0.7
    d.tears.push({ at: [0, 1.1, -3], size: 0.3, taped: false })
    // In the field: tape over the tear, the spare tube in the flat.
    expect(Damage.fieldWork(d)).toEqual(['tape', 'tyre'])
    const before = c.money,
      clock = c.state.minutes
    expect(c.fieldRepair('tape')).toBe(true)
    expect(c.fieldRepair('tyre')).toBe(true)
    expect(c.state.plane.damage.tears[0].taped).toBe(true)
    expect(c.state.plane.damage.parts.fabricLeft).toBeLessThan(0.2)
    expect(c.state.plane.damage.parts.tyreRight).toBe(0)
    expect(c.state.minutes - clock).toBeGreaterThanOrEqual(65)
    expect(c.money).toBeLessThan(before)
    // The leg and the propeller need Hank.
    expect(Damage.fieldWork(c.state.plane.damage)).toEqual([])
    const order = workOrder(c.state.plane, 'damage')
    expect(order.cost).toBeGreaterThan(1000)
    const money = c.money
    expect(c.repair('damage')).toBe(true)
    // The bill, and hangar and insurance for the days it's in the shop.
    expect(money - c.money).toBeGreaterThanOrEqual(order.cost)
    expect(Damage.damaged(c.state.plane.damage)).toBe(false)
  })
})
