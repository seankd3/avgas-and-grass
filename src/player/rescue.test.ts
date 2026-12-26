import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { Plane, neutral, step, type Controls } from '../flight'
import { createTracks, spade, type Tracks } from '../fx/tracks'
import type { Air } from '../fx/tracks/exposure'
import { altitude, localPoint, strips } from '../land'
import { wallow } from '../sim/soft'
import { sampleSurface } from '../surface'
import { baseline } from '../wilderness/seasons'
import { anchors } from './anchors'
import { kitAboard } from './freight'
import * as I from './inventory'
import { grips, Push } from './push'
import { bed, bite, boardAt, rescue, stroke, type Task } from './rescue'
import { catalog } from './catalog'

const still: Air = { rain: 0, snow: 0, temp: -5, wx: 0, wz: 0 }
const eye = new T.Vector3()
const home = strips[0]
/** Flat open tundra near home, where the snow lies as it falls. */
const field = (() => {
  for (let r = 150; r < 3000; r += 10)
    for (let a = 0; a < 6.28; a += 0.4) {
      const x = home.x + r * Math.cos(a), z = home.z + r * Math.sin(a), on = sampleSurface(x, z), y = altitude(x, z)
      const flat = [[5, 0], [-5, 0], [0, 5], [0, -5], [3, 3]].every(([dx, dz]) => Math.abs(altitude(x + dx, z + dz) - y) < 0.03)
      if (on.kind === 'tundra' && on.compaction === 0 && flat && land(1).at(x, z).fresh > 0.7) return { x, z, heading: 0 }
    }
  throw new Error('no flat tundra')
})()
const start = field
/** The ground after a day of this weather, held as deep or as wet as the test wants it. */
function land(fresh: number, soak = 0) {
  const tracks = createTracks(undefined, () => baseline)
  tracks.update(10000, () => still, soak, eye)
  Object.assign(tracks.exposure, { fresh, soak, frozen: false, blowX: 0, blowZ: 0, crust: 0, damp: 0, glaze: 0 })
  return tracks
}
function parked(tracks: Tracks, baggage = 0, at: { x: number; z: number } = start, heading = field.heading) {
  const p = new Plane(), root = new T.Group()
  p.setLoad({ baggage })
  p.place(at.x, at.z, heading)
  const run = (seconds: number, c: (p: Plane) => Partial<Controls>) => {
    const from = { x: p.x, z: p.z }
    for (let i = 0; i < seconds / step; i++) {
      root.position.set(p.x, p.y, p.z)
      root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
      root.updateMatrixWorld(true)
      tracks.wheels(p, root)
      p.tick({ ...neutral, rpm: 0, ...c(p) })
    }
    return Math.hypot(p.x - from.x, p.z - from.z)
  }
  run(1, () => ({ empty: true }))
  return { p, root, run }
}
const ahead = (p: Plane) => ({ x: Math.sin(p.heading), z: -Math.cos(p.heading) })
const leaning = (which: number, turn = 0) => {
  const push = new Push()
  return (p: Plane) => ({ empty: true, shove: push.lean(p, grips[which], Math.sin(p.heading + turn), -Math.cos(p.heading + turn), 1, step) })
}
const wheels = [...anchors.wheels, anchors.hull[anchors.hull.length - 1].at]
/** A board with its near end under a wheel, as the hands lay it. */
function board(root: T.Object3D, wheel: readonly [number, number, number], way: { x: number; z: number }) {
  const at = root.localToWorld(new T.Vector3(...wheel))
  return { x: at.x + way.x * 0.63, z: at.z + way.z * 0.63, heading: Math.atan2(way.x, way.z), length: 1.5, width: 0.25 }
}
/** Each wheel's own hole, and the ground ahead of it, a spade at a time. */
function clear(tracks: Tracks, { p, root }: ReturnType<typeof parked>, metres: number) {
  const { x: dx, z: dz } = ahead(p)
  for (const w of wheels) {
    const at = root.localToWorld(new T.Vector3(...w))
    for (let d = 0; d <= metres; d += 0.55) tracks.dig(at.x + dx * d, at.z + dz * d, dx, dz)
  }
}

describe('the shovel', () => {
  it('clears a spade-wide patch of snow and leaves the rest', () => {
    const tracks = land(0.25), { x, z } = start
    const lying = tracks.at(x, z).fresh
    expect(lying).toBeGreaterThan(0.1)
    expect(tracks.soft(x, z)).toBe('snow')
    expect(tracks.dig(x, z, 0, 1)).toBe('snow')
    for (const off of [-0.45, 0, 0.45]) expect(tracks.at(x + off * spade, z).fresh).toBeCloseTo(0.03, 5)
    expect(tracks.at(x + 0.7 * spade, z).fresh).toBeGreaterThan(0.8 * lying)
    // The wheel still stands down in the hole.
    expect(tracks.at(x, z).rut).toBeCloseTo(lying - 0.03, 2)
    expect(tracks.soft(x, z)).toBeUndefined()
    expect(tracks.dig(x, z, 0, 1)).toBeUndefined()
  })
  it('scrapes the soft top off mud, and the save keeps it', () => {
    const tracks = land(0, 1), { x, z } = start, on = { kind: 'tundra', compaction: 0 } as const, tyre = { width: 0.33, radius: 0.37 }
    const wet = tracks.at(x, z)
    expect(tracks.soft(x, z)).toBe('mud')
    tracks.dig(x, z, 0, 1)
    const firmer = tracks.at(x, z)
    expect(wallow(3500, tyre, on, firmer).drag).toBeLessThan(0.4 * wallow(3500, tyre, on, wet).drag)
    const back = createTracks(undefined, () => baseline)
    back.restore(JSON.parse(JSON.stringify(tracks.serialize())))
    expect(back.at(x, z).soak).toBeCloseTo(firmer.soak, 1)
    expect(back.soft(x, z)).toBeUndefined()
  })
  it('finds nothing to dig on dry ground', () => {
    expect(land(0).soft(start.x, start.z)).toBeUndefined()
  })
})

describe('snowshoes', () => {
  const walk = (tracks: Tracks, tread: 'boot' | 'tramp') => {
    for (let d = 0; d < 12; d += tread === 'tramp' ? 0.6 : 0.72) tracks[tread](start.x, start.z + d, 0, 1, 0, 3)
  }
  it('sink about a quarter as deep as boots and keep the pace', () => {
    const tracks = land(0.3)
    const boots = tracks.walk(start.x, start.z, 0), shoes = tracks.walk(start.x, start.z, 0, true)
    expect(shoes.depth / boots.depth).toBeGreaterThan(0.15)
    expect(shoes.depth / boots.depth).toBeLessThan(0.33)
    expect(shoes.pace).toBeGreaterThan(boots.pace + 0.15)
  })
  it('tread a path a wheel rolls easily on', () => {
    const tracks = land(0.2), tyre = { width: 0.33, radius: 0.37 }, on = { kind: 'gravel', compaction: 0.5 } as const
    const drag = (off: number) => {
      let sum = 0, n = 0
      for (let d = 3; d < 9; d += 0.1, n++) sum += wallow(3500, tyre, on, tracks.at(start.x + off, start.z + d)).drag
      return sum / n
    }
    const loose = drag(0)
    walk(tracks, 'tramp')
    expect(drag(0)).toBeLessThan(0.6 * loose)
    walk(tracks, 'tramp')
    for (const off of [-0.25, 0, 0.25]) expect(drag(off)).toBeLessThan(0.25 * loose)
    expect(drag(0.6)).toBeGreaterThan(0.95 * loose)
  })
  it('go on the feet, leave the hands free, and come off again', () => {
    const shoes = { id: 's', kind: 'snowshoes' as const }, can = { id: 'c', kind: 'jerrycan' as const }
    const on = I.strapOn(I.pickUp(I.empty(), shoes).inv)
    expect(on).toMatchObject({ feet: shoes, hands: null, held: null })
    expect(I.carried(on)).toEqual([shoes])
    const full = I.pickUp(on, can).inv
    expect(I.strapOff(full)).toBe(full)
    expect(I.strapOff(on)).toMatchObject({ feet: null, hands: shoes, held: 'hands' })
    expect(I.remove(on, 's').feet).toBeNull()
  })
})

describe('by hand', { timeout: 120_000 }, () => {
  it('moves an idle Cub on gravel at a walk, forward or back, and turns it by the tail', () => {
    const go = (which: number, turn: number, seconds: number, baggage = 0) => {
      const tracks = land(0), { p, run } = parked(tracks, baggage, localPoint(home, 0, home.length / 2 - 90), home.heading), heading = p.heading
      const moved = run(seconds, leaning(which, turn))
      return { moved, turned: p.heading - heading, p }
    }
    const on = go(0, 0, 5), back = go(2, Math.PI, 5), round = go(0, Math.PI / 2, 5)
    expect(on.moved).toBeGreaterThan(0.8)
    expect(on.p.groundSpeed).toBeLessThan(1.4)
    expect(Math.abs(on.turned)).toBeLessThan(0.05)
    expect(back.moved).toBeGreaterThan(0.8)
    // The tail goes right, so the nose goes left.
    expect(round.turned).toBeLessThan(-0.6)
    expect(round.p.crash).toBe('')
  })
  it('cannot shift it in deep snow, creeps it along once it is dug free, and further by heaving or on boards', () => {
    const go = (dug: boolean, heaving = false, boards = false) => {
      const tracks = land(0.3), stand = parked(tracks), lean = leaning(0), push = new Push()
      if (dug) clear(tracks, stand, 3)
      if (boards) tracks.planks(anchors.wheels.map((w) => board(stand.root, w, ahead(stand.p))))
      let t = 0
      // Lean for a bit over half a second, draw breath, and throw the weight in again.
      return stand.run(8, (p) => {
        if (!heaving) return lean(p)
        t += step
        if (t % 1.4 < 0.7) return { empty: true, shove: push.lean(p, grips[0], ahead(p).x, ahead(p).z, 1, step) }
        push.rest(step)
        return { empty: true }
      })
    }
    const stuck = go(false, true), steady = go(true), heaved = go(true, true), planked = go(true, false, true)
    expect(stuck).toBeLessThan(0.02)
    expect(steady).toBeGreaterThan(0.2)
    expect(heaved).toBeGreaterThan(steady)
    expect(planked).toBeGreaterThan(1)
  })
  it('rolls over loose sand on boards, where it will not budge without them', () => {
    const beach = strips.find((s) => s.name === 'Cape Seal')!, at = localPoint(beach, 0, beach.length / 2 - 90)
    const go = (boards: boolean) => {
      const tracks = land(0), { p, root, run } = parked(tracks, 0, at, beach.heading), way = ahead(p)
      if (boards) tracks.planks(anchors.wheels.map((w) => board(root, w, way)))
      return run(4, leaning(0))
    }
    expect(go(false)).toBeLessThan(0.05)
    expect(go(true)).toBeGreaterThan(0.5)
  })
  it('a loaded Cub sticks at full throttle, and gets away on its boards', () => {
    const go = (boards: boolean) => {
      const tracks = land(0.5), { p, root, run } = parked(tracks, 190), way = ahead(p), heading = p.heading
      if (boards)
        tracks.planks(anchors.wheels.map((w) => board(root, w, way)))
      const moved = run(4, () => ({ rpm: undefined, power: 1, pitch: 0.4, rudder: Math.max(-1, Math.min(1, 4 * (heading - p.heading) - p.yawRate)) } as unknown as Partial<Controls>))
      return { moved, tracks, root }
    }
    const stuck = go(false), away = go(true)
    expect(away.moved).toBeGreaterThan(1.2)
    expect(away.moved).toBeGreaterThan(2 * stuck.moved)
  })
})

describe('a board', () => {
  it('beds down along the way asked, is firm to stand on, and comes back from a save', () => {
    const tracks = land(0.3), position = new T.Vector3(), quaternion = new T.Quaternion()
    bed({ ...start, dx: 0.6, dz: -0.8 }, position, quaternion)
    const saved = JSON.parse(JSON.stringify({ pos: position.toArray(), quat: quaternion.toArray() }))
    const board = boardAt(new T.Vector3().fromArray(saved.pos), new T.Quaternion().fromArray(saved.quat))!
    expect(Math.sin(board.heading)).toBeCloseTo(0.6, 1)
    expect(Math.abs(position.y - altitude(start.x, start.z))).toBeLessThan(0.05)
    tracks.planks([board])
    expect(tracks.at(start.x + 0.6 * 0.7, start.z - 0.8 * 0.7).fresh).toBe(0)
    expect(tracks.at(start.x + 0.8 * 0.3, start.z + 0.6 * 0.3).fresh).toBeGreaterThan(0.1)
    expect(tracks.walk(start.x, start.z, 0).pace).toBe(1)
    tracks.planks([])
    expect(tracks.at(start.x, start.z).fresh).toBeGreaterThan(0.1)
    // On edge against a wing strut it is no use to a wheel.
    expect(boardAt(position, new T.Quaternion().setFromEuler(new T.Euler(0, 0, 1.4)))).toBeUndefined()
  })
  it('weighs its own weight in the baggage, alone or with the other', () => {
    const aboard = (boards: number) => kitAboard([{ kind: 'planks', place: 'cargo', fuel: 0, boards }], 0.72)[0].kg
    expect([aboard(1), aboard(2)]).toEqual([catalog.planks.mass, 2 * catalog.planks.mass])
  })
})

describe('the hands', () => {
  function hands(tracks: Tracks) {
    const { p, root } = parked(tracks), done: string[] = []
    const kit = rescue({
      root, plane: p, ground: tracks,
      ray: (from, dir, max) => {
        for (let d = 0; d < max; d += 0.02) {
          const point = from.clone().addScaledVector(dir, d)
          if (point.y <= altitude(point.x, point.z)) return { point, normal: new T.Vector3(0, 1, 0), distance: d, what: 'terrain' }
        }
        return null
      },
      dug: (what) => done.push(what), lay: () => done.push('lay'), strap: () => done.push('strap'),
    })
    const stand = root.localToWorld(new T.Vector3(3.4, 0, 0)).setY(0)
    stand.y = altitude(stand.x, stand.z) + 1.66
    const see = (at: T.Vector3) => ({ eye: stand, dir: at.clone().sub(stand).normalize(), pace: 1 })
    return { p, root, kit, done, stand, see }
  }
  it('dig once a stroke while the button is held, until the ground is clear', () => {
    const tracks = land(0.25), { kit, done, see, stand } = hands(tracks)
    const s = see(stand.clone().add(new T.Vector3(0.6, -1.66, 0.4)))
    kit.frame(1 / 60, { ...s, kind: 'shovel', fire: false, held: false })
    expect(kit.task).toMatchObject({ kind: 'dig', what: 'snow' })
    for (let t = 0; t < stroke * 3; t += 1 / 60) {
      kit.frame(1 / 60, { ...s, kind: 'shovel', fire: !t, held: true })
      if (t < stroke * bite - 0.05) expect(done).toEqual([])
      if (!done.length) expect(kit.work).toBeGreaterThan(1)
    }
    expect(done).toEqual(['snow'])
    expect(kit.task).toBeNull()
    expect(kit.work).toBe(0)
  })
  it('hold the airplane while the button is down and let go of it after', () => {
    const { kit, root, p, see, stand } = hands(land(0))
    root.localToWorld(stand.set(0, 0, 5.6))
    stand.y = altitude(stand.x, stand.z) + 1.66
    const s = see(root.localToWorld(new T.Vector3(0, 0.12, 4.3)))
    const hold = (held: boolean, kind: I.Kind | null = null) => kit.frame(1 / 60, { ...s, kind, fire: held, held })
    hold(false)
    expect((kit.task as Extract<Task, { kind: 'push' }>).grip.what).toBe('tail')
    expect(kit.lean(0, 1, 1, step)).toBeUndefined()
    expect(hold(true)).toBe('pushed')
    expect(Math.hypot(...kit.lean(0, 1, 1, step)!.force)).toBeGreaterThan(300)
    hold(false)
    expect(kit.grip).toBeNull()
    hold(true)
    p.rpm = 1500
    hold(true)
    expect(kit.grip).toBeNull()
  })
})
