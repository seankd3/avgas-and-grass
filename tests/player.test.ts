import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { StickLook, stick, zoomScale } from '../src/player/look'
import * as I from '../src/player/inventory'
import { canCapacity, fill, fillTanks, pour, tankCapacity } from '../src/player/fuel'
import { newGun, rounds, update, type Gun, type Revolver, type Shotgun } from '../src/player/guns'
import { physics, body } from '../src/player/body'
import { altitude } from '../src/land'

describe('look response', () => {
  it('ignores the dead zone and turns at the same rate on both axes', () => {
    const look = new StickLook()
    expect(look.delta(0.06, 0.06, 0.016)).toEqual([0, 0])
    const [yaw] = new StickLook().delta(1, 0, 0.1)
    const [, pitch] = new StickLook().delta(0, 1, 0.1)
    expect(yaw).toBeCloseTo(pitch, 10)
    expect(yaw / 0.1).toBeCloseTo(stick.rate, 5)
  })
  it('keeps the stick direction on diagonals (radial dead zone)', () => {
    const [x, y] = new StickLook().delta(0.6, 0.3, 0.016)
    expect(x / y).toBeCloseTo(2, 6)
  })
  it('is gentle near center and boosts both axes after holding the edge', () => {
    const small = new StickLook().delta(0.3, 0, 1)[0]
    expect(small).toBeLessThan(stick.rate * 0.3 * 0.5)
    const held = new StickLook()
    held.delta(0, -1, 0.5) // hold full up for half a second
    const [, boosted] = held.delta(0, -1, 0.1)
    expect(-boosted / 0.1).toBeCloseTo(stick.rate * (1 + stick.boost), 3)
    const turned = new StickLook()
    turned.delta(1, 0, 0.5)
    expect(turned.delta(1, 0, 0.1)[0] / 0.1).toBeCloseTo(-boosted / 0.1, 6)
  })
  it('slows the view in proportion to the zoom', () => {
    expect(zoomScale(62, 62)).toBe(1)
    expect(zoomScale(46, 62)).toBeLessThan(0.75)
  })
})

describe('inventory', () => {
  const shotgun = { id: 's', kind: 'shotgun' as const },
    revolver = { id: 'r', kind: 'revolver' as const },
    can = { id: 'c', kind: 'jerrycan' as const },
    crate = { id: 'k', kind: 'crate' as const }
  it('carries both guns and holds the last one picked up', () => {
    let inv = I.pickUp(I.empty(), shotgun).inv
    inv = I.pickUp(inv, revolver).inv
    expect(inv.long).toEqual(shotgun)
    expect(inv.side).toEqual(revolver)
    expect(I.heldItem(inv)).toEqual(revolver)
  })
  it('swaps a bulky thing for another, and sets it down to draw a gun', () => {
    let inv = I.pickUp(I.empty(), shotgun).inv
    let r = I.pickUp(inv, can)
    expect(r.dropped).toEqual([])
    expect(I.heldItem(r.inv)).toEqual(can)
    r = I.pickUp(r.inv, crate)
    expect(r.dropped).toEqual([can])
    inv = r.inv
    const c = I.cycle(inv)
    expect(c.dropped).toEqual(crate)
    expect(c.inv.held).toBe('long')
    expect(c.inv.hands).toBeNull()
    // Picking up a gun while carrying something bulky drops the bulky thing.
    const g = I.pickUp(I.pickUp(I.empty(), can).inv, revolver)
    expect(g.dropped).toEqual([can])
    expect(g.inv.hands).toBeNull()
  })
  it('swaps between the two guns, holsters on hold, and draws the long gun from empty hands', () => {
    let inv = I.pickUp(I.pickUp(I.empty(), shotgun).inv, revolver).inv
    inv = I.cycle(inv).inv
    expect(inv.held).toBe('long')
    inv = I.cycle(inv).inv
    expect(inv.held).toBe('side')
    inv = I.holster(inv)
    expect(inv.held).toBeNull()
    inv = I.cycle(inv).inv
    expect(inv.held).toBe('long')
    // With one gun, Y goes between it and empty hands.
    let one = I.pickUp(I.empty(), revolver).inv
    one = I.cycle(one).inv
    expect(one.held).toBeNull()
    expect(I.cycle(one).inv.held).toBe('side')
    expect(I.select(inv, 'hands').inv.held).toBe('long') // nothing bulky to select
    expect(I.select(inv, null).inv.held).toBeNull()
  })
  it('drops and removes what is held', () => {
    const inv = I.pickUp(I.pickUp(I.empty(), shotgun).inv, can).inv
    const d = I.drop(inv)
    expect(d.dropped).toEqual(can)
    expect(d.inv.held).toBeNull()
    expect(d.inv.long).toEqual(shotgun)
    const removed = I.remove(inv, 's')
    expect(removed.long).toBeNull()
    expect(removed.held).toBe('hands')
    expect(I.burden(I.pickUp(I.empty(), crate).inv)).toEqual({ speed: 0.72, sprint: false })
  })
})

describe('fuel', () => {
  it('moves fuel from the can to the tank at the pour rate', () => {
    const r = pour(20, 30, 2)
    expect(r.can).toBeCloseTo(17)
    expect(r.tank).toBeCloseTo(33)
    expect(r.spilled).toBe(0)
  })
  it('spills what does not fit and stops when the can is empty', () => {
    const r = pour(20, tankCapacity - 1, 2)
    expect(r.tank).toBeCloseTo(tankCapacity)
    expect(r.spilled).toBeCloseTo(2)
    expect(pour(0.5, 10, 2)).toEqual({ can: 0, tank: 10.5, spilled: 0 })
    expect(fill(19, 5)).toBe(canCapacity)
  })
  it('fills both wing tanks evenly up to capacity, for the career fuel stand', () => {
    const r = fillTanks({ left: 10, right: tankCapacity - 2 }, 30)
    expect(r.tanks.right).toBeCloseTo(tankCapacity)
    expect(r.tanks.left).toBeCloseTo(10 + 30 - 2)
    expect(r.into).toBeCloseTo(30)
    const full = fillTanks({ left: tankCapacity, right: tankCapacity - 1 }, 50)
    expect(full.into).toBeCloseTo(1)
    expect(full.tanks.right).toBeCloseTo(tankCapacity)
  })
})

function run(g: Gun, steps: [boolean, boolean][], dt = 0.05) {
  const events: string[] = []
  for (const [fire, reload] of steps) {
    const r = update(g, { fire, reload }, dt)
    g = r.gun
    events.push(...r.events)
  }
  return { g, events }
}
const idle = (n: number): [boolean, boolean][] => Array.from({ length: n }, () => [false, false])

describe('pump shotgun', () => {
  it('fires, pumps the next shell into the chamber and is ready again', () => {
    const { g, events } = run(newGun('shotgun'), [[true, false], ...idle(20)])
    const s = g as Shotgun
    expect(events).toEqual(['fire', 'pump'])
    expect(s.chambered).toBe(true)
    expect(s.tube).toBe(4)
    expect(s.phase).toBe('ready')
  })
  it('ignores the trigger while pumping', () => {
    const { events } = run(newGun('shotgun'), [[true, false], [true, false], ...idle(20)])
    expect(events.filter((e) => e === 'fire')).toHaveLength(1)
  })
  it('reloads shell by shell and firing cuts the reload short', () => {
    let { g } = run(newGun('shotgun'), [[true, false], ...idle(20), [true, false], ...idle(20)])
    expect((g as Shotgun).tube).toBe(3)
    const r = run(g, [[false, true], ...idle(16)])
    g = r.g
    expect(r.events.filter((e) => e === 'insert').length).toBeGreaterThanOrEqual(1)
    const inserted = (g as Shotgun).tube - 3
    const cut = run(g, [[true, false], ...idle(20)])
    expect(cut.events[0]).toBe('fire')
    expect((cut.g as Shotgun).phase).toBe('ready')
    expect((cut.g as Shotgun).reserve).toBe(14 - inserted)
  })
  it('clicks empty, reloads on its own and pumps a shell in at the end', () => {
    const empty: Shotgun = { kind: 'shotgun', tube: 0, chambered: false, reserve: 2, phase: 'ready', t: 0 }
    const { g, events } = run(empty, [[true, false], ...idle(60)])
    expect(events).toEqual(['dry', 'insert', 'insert', 'pump'])
    expect(rounds(g)).toBe(2)
    expect((g as Shotgun).chambered).toBe(true)
    expect(g.reserve).toBe(0)
  })
})

describe('revolver', () => {
  it('fires six, leaves the cases in the cylinder, then reloads from the speedloader', () => {
    let g = newGun('revolver')
    const fire: [boolean, boolean][] = []
    for (let i = 0; i < 6; i++) fire.push([true, false], ...idle(8))
    let r = run(g, fire)
    g = r.g
    const events = r.events
    expect(events.filter((e) => e === 'fire')).toHaveLength(6)
    // The last shot empties it, and it starts reloading on its own.
    r = run(g, idle(60))
    expect([...events, ...r.events].filter((e) => e !== 'fire')).toEqual(['open', 'eject', 'load', 'close'])
    const v = r.g as Revolver
    expect(v.live).toBe(6)
    expect(v.spent).toBe(0)
    expect(v.reserve).toBe(6)
  })
  it('loads only what the reserve holds and clicks when empty', () => {
    const low: Revolver = { kind: 'revolver', live: 0, spent: 6, reserve: 2, phase: 'ready', t: 0 }
    const r = run(low, [[false, true], ...idle(60)])
    expect((r.g as Revolver).live).toBe(2)
    const dry = run({ ...(r.g as Revolver), live: 0, reserve: 0 }, [[true, false], ...idle(10)])
    expect(dry.events).toEqual(['dry'])
  })
})

describe('on-foot body', () => {
  it('walks on the terrain, is stopped by obstacles and the aircraft, and steps up a low ledge', async () => {
    const x = 12,
      z = -150
    const ground = altitude(x, z)
    const plane = new T.Group()
    plane.position.set(x + 6, ground + 1.4, z)
    const phys = await physics(
      [
        { x, z: z - 3, y: ground - 0.1, w: 4, d: 0.5, h: 3 }, // a wall ahead
        { x: x - 3, z, y: ground, w: 1, d: 3, h: 0.25 }, // a low step to the left
      ],
      plane,
    )
    try {
      phys.place(new T.Vector3(x, ground, z))
      let highest = -Infinity
      const walk = (dx: number, dz: number, n = 240) => {
        let grounded = false
        highest = -Infinity
        for (let i = 0; i < n; i++) {
          grounded = phys.move(new T.Vector3(dx / 120, -0.3 / 120, dz / 120)).grounded
          phys.step()
          highest = Math.max(highest, phys.feet.y)
        }
        return grounded
      }
      expect(walk(0, 0, 30)).toBe(true)
      expect(phys.feet.y).toBeCloseTo(altitude(phys.feet.x, phys.feet.z), 1)
      walk(0, -3) // toward the wall
      expect(phys.feet.z).toBeGreaterThan(z - 3 + 0.25 + body.radius - 0.05)
      phys.place(new T.Vector3(x, ground, z))
      walk(3, 0) // toward the aircraft's cabin
      expect(phys.feet.x).toBeLessThan(x + 6 - 0.4)
      phys.place(new T.Vector3(x, ground, z))
      walk(-3, 0, 180) // over the step
      expect(highest).toBeGreaterThan(ground + 0.2)
      expect(phys.feet.x).toBeLessThan(x - 3.5)
      expect(phys.resize(body.crouching)).toBe(true)
      expect(phys.resize(body.standing)).toBe(true)
      const hit = phys.ray(new T.Vector3(x, ground + 1.6, z + 2), new T.Vector3(0, 0, -1), 20)
      expect(hit?.what).toBe('obstacle')
    } finally {
      phys.dispose()
    }
  })
})
