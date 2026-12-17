import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { StickLook, stick, zoomScale } from '../src/player/look'
import * as I from '../src/player/inventory'
import { canCapacity, fill, fillTanks, pour, tankCapacity } from '../src/player/fuel'
import { newGun, rounds, update, type Gun, type Revolver, type Shotgun } from '../src/player/guns'
import { physics, body } from '../src/player/body'
import { tires } from '../src/sim/gear'
import { altitude } from '../src/land'
import { climbTime, inKeys, outKeys, sample, seat } from '../src/player/climb'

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
    expect(I.burden(I.pickUp(I.empty(), crate).inv)).toEqual({ speed: 0.72, sprint: false, jump: true })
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
    // Expanded tip tanks accept fuel past the stock 68.1 L limit.
    const tipCap = 94.5
    const poured = pour(20, 80, 4, undefined, tipCap)
    expect(poured.tank).toBeCloseTo(86)
    expect(poured.spilled).toBe(0)
    const filled = fillTanks({ left: 80, right: 80 }, 40, tipCap)
    expect(filled.into).toBeCloseTo(29)
    expect(filled.tanks.left).toBeCloseTo(tipCap)
    expect(filled.tanks.right).toBeCloseTo(tipCap)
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
  it('keeps a pull made during the pump and fires it the moment the pump closes', () => {
    let r = update(newGun('shotgun'), { fire: true, reload: false }, 0.02)
    expect(r.events).toEqual(['fire'])
    let g = r.gun,
      time = 0.02,
      shot = 0
    // Pull again 0.12 s after the shot, mid-pump.
    for (let i = 0; i < 60 && !shot; i++) {
      r = update(g, { fire: i === 5, reload: false }, 0.02)
      g = r.gun
      time += 0.02
      if (i === 5) expect(r.events).toEqual([])
      if (r.events.includes('fire')) shot = time
    }
    // Recoil and pump take 0.39 s; the buffered shot breaks in the frame they end.
    expect(shot).toBeGreaterThanOrEqual(0.39)
    expect(shot).toBeLessThan(0.415)
    expect(rounds(g)).toBe(4)
  })
  it('lets a pull wait for the gun to come up, and forgets one that waited too long', () => {
    const early = run(newGun('shotgun'), [[true, false], [true, false], ...idle(20)], 0.05)
    expect(early.events.filter((e) => e === 'fire')).toHaveLength(2)
    let g = update(newGun('shotgun'), { fire: true, reload: false, raised: false }, 0.05).gun
    expect(update(g, { fire: false, reload: false, raised: true }, 0.05).events).toEqual(['fire'])
    g = update(newGun('shotgun'), { fire: true, reload: false, raised: false }, 0.05).gun
    g = update(g, { fire: false, reload: false, raised: false }, 0.5).gun
    expect(update(g, { fire: false, reload: false, raised: true }, 0.05).events).toEqual([])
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
  it('fires a second double-action shot buffered during the recovery from the first', () => {
    const r = run(newGun('revolver'), [[true, false], ...idle(1), [true, false], ...idle(10)])
    expect(r.events.filter((e) => e === 'fire')).toHaveLength(2)
    expect(rounds(r.g)).toBe(4)
  })
  it('closes the cylinder early on a pull and fires what it holds', () => {
    const part: Revolver = { kind: 'revolver', live: 3, spent: 3, reserve: 12, phase: 'ready', t: 0 }
    // Reload, pull the trigger while the cylinder is still swinging out.
    let r = run(part, [[false, true], ...idle(2), [true, false], ...idle(12)])
    expect(r.events).toEqual(['open', 'close', 'fire'])
    expect(rounds(r.g)).toBe(2)
    // Pull once the speedloader has seated the rounds: they stay in.
    r = run(part, [[false, true], ...idle(20), [true, false], ...idle(12)])
    expect(r.events).toEqual(['open', 'eject', 'load', 'close', 'fire'])
    expect(rounds(r.g)).toBe(5)
    // An empty revolver keeps loading through a pull.
    const empty: Revolver = { kind: 'revolver', live: 0, spent: 6, reserve: 6, phase: 'ready', t: 0 }
    r = run(empty, [[false, true], ...idle(3), [true, false], ...idle(30)])
    expect(r.events).toEqual(['open', 'eject', 'load', 'close'])
    expect(rounds(r.g)).toBe(6)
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
    plane.position.set(x + 6, ground + tires.Tundra.clearance, z)
    plane.rotation.x = tires.Tundra.threePoint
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

describe('climbing in and out', () => {
  const ground = -tires.Tundra.clearance,
    eye = 1.66
  const dirOf = (yaw: number, pitch: number) => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)]
  // The fastest the view turns and the eye moves along a move, sampled at 240 Hz.
  function speeds(keys: ReturnType<typeof outKeys>, total: number) {
    let turn = 0,
      move = 0
    let last = sample(keys, 0)
    for (let t = 1 / 240; t <= total; t += 1 / 240) {
      const now = sample(keys, t)
      const a = dirOf(last.yaw, last.pitch),
        b = dirOf(now.yaw, now.pitch)
      const angle = Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
      turn = Math.max(turn, angle * 240)
      move = Math.max(move, Math.hypot(now.p[0] - last.p[0], now.p[1] - last.p[1], now.p[2] - last.p[2]) * 240)
      last = now
    }
    return { turn, move }
  }
  it('climbs out from wherever the pilot was looking, without a cut, and stands facing the airplane', () => {
    const start = { p: [0, 0.795, -0.088] as [number, number, number], yaw: -0.8, pitch: -0.3, roll: 0.02 }
    const keys = outKeys(start, ground, eye)
    expect(climbTime.out).toBeGreaterThanOrEqual(2)
    expect(climbTime.out).toBeLessThanOrEqual(3)
    expect(sample(keys, 0)).toEqual({ p: start.p, yaw: start.yaw, pitch: start.pitch, roll: start.roll })
    const end = sample(keys, climbTime.out)
    expect(end.p[1]).toBeCloseTo(ground + eye)
    expect(end.p[0]).toBeGreaterThan(1) // outside the right door
    expect(Math.sin(end.yaw)).toBeLessThan(-0.9) // looking back toward the airplane (-x)
    const { turn, move } = speeds(keys, climbTime.out)
    expect(turn).toBeLessThan(6) // rad/s; the old cut was about 40
    expect(move).toBeLessThan(3) // m/s
  })
  it('climbs in from the gravel and ends exactly on the cockpit view', () => {
    const start = { p: [1.6, ground + eye, 0.7] as [number, number, number], yaw: 4.4, pitch: -0.1, roll: 0 }
    const keys = inKeys(start, ground, eye)
    const end = sample(keys, climbTime.in)
    expect(end).toEqual(seat)
    expect(end.p).toEqual([0, 0.795, -0.088])
    const { turn, move } = speeds(keys, climbTime.in)
    expect(turn).toBeLessThan(6)
    expect(move).toBeLessThan(3)
  })
})

describe('walking around the aircraft', () => {
  it('never wedges the player: from any free spot beside the cabin and struts, some direction moves', async () => {
    const plane = new T.Group()
    plane.position.set(0, altitude(0, 14) + tires.Tundra.clearance, 14)
    plane.rotation.set(tires.Tundra.threePoint, 0, 0, 'YXZ')
    const phys = await physics([], plane)
    const trapped: string[] = []
    try {
      for (let x = -1.6; x <= 1.6; x += 0.05)
        for (let z = 13.6; z <= 14.6; z += 0.05) {
          let blocked = 0
          for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
            phys.place(new T.Vector3(x, altitude(x, z), z))
            phys.step()
            if (phys.touching().length) {
              blocked = -1
              break
            }
            let moved = 0
            for (let i = 0; i < 12; i++) {
              const r = phys.move(new T.Vector3((dx * 3) / 120, -0.3 / 120, (dz * 3) / 120))
              moved += Math.hypot(r.moved.x, r.moved.z)
              phys.step()
            }
            if (moved < 0.02) blocked++
          }
          if (blocked === 4) trapped.push(x.toFixed(2) + ',' + z.toFixed(2))
        }
    } finally {
      phys.dispose()
    }
    expect(trapped).toEqual([])
  }, 60000)

  it('tags registered field solids with their build id on ray hits', async () => {
    const plane = new T.Group()
    plane.position.set(100, altitude(100, 100) + tires.Tundra.clearance, 100)
    const phys = await physics([], plane)
    try {
      const y = altitude(0, 14)
      phys.place(new T.Vector3(0, y, 14))
      phys.solids([{ id: 'gen-1:generator', half: [0.5, 0.4, 0.3], position: new T.Vector3(0, y + 0.4, 12), quaternion: new T.Quaternion() }])
      phys.step()
      const hit = phys.ray(new T.Vector3(0, y + 0.4, 14), new T.Vector3(0, 0, -1), 3)
      expect(hit?.what).toBe('obstacle')
      expect(hit?.solid).toBe('gen-1:generator')
    } finally {
      phys.dispose()
    }
  })
})
