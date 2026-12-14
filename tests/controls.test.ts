// Brakes, rudder and the auto-coordination as the player works them on an Xbox controller: a
// digital brake button (A), digital rudder bumpers (LB/RB) eased like a foot, and the stick.
import { describe, expect, it } from 'vitest'
import { Plane, heelBrakes, kt, neutral, rad, step, type Controls } from '../src/flight'
import { easeRudder } from '../src/gamepad'
import { Pilot } from './pilot'

const deg = 180 / Math.PI
const tick = (p: Plane, c: Partial<Controls>) => p.tick({ ...neutral, ...c })

// Rolling straight down the strip at `knots`, power off, tail down.
function rolling(knots: number) {
  const p = new Plane()
  const a = new Pilot()
  while (p.speed * kt < knots + 2 && p.time < 30) tick(p, { power: 1, pitch: 0.3, rudder: a.steer(p, 0) })
  while (p.throttle > 0 || p.speed * kt > knots) tick(p, { power: -1, pitch: 1, rudder: a.steer(p, 0) })
  return p
}
// What the bumpers and A do over `seconds`: `bumper(t)` -1, 0 or 1, `brake(t)` 0 or 1.
function press(p: Plane, seconds: number, bumper: (t: number) => number, brake: (t: number) => number) {
  let foot = 0
  const h = p.heading
  for (let t = 0; t < seconds; t += step) {
    foot = easeRudder(foot, bumper(t), step)
    tick(p, { power: -1, pitch: 1, rudder: foot, ...heelBrakes(brake(t), foot) })
  }
  return (p.heading - h) * deg
}

describe('brakes on a controller', { timeout: 60_000 }, () => {
  it('build at the speed of a foot, so a tap only touches them', () => {
    const p = rolling(10)
    for (let t = 0; t < 0.05; t += step) tick(p, { brake: true })
    expect(p.brakes[0]).toBeLessThan(0.25)
    for (let t = 0; t < 0.25; t += step) tick(p, { brake: true })
    expect(p.brakes[0]).toBe(1)
    for (let t = 0; t < 0.2; t += step) tick(p, {})
    expect(p.brakes).toEqual([0, 0])
  })
  it('take differential only from the rudder held', () => {
    expect(heelBrakes(1, 0)).toEqual({ brakeLeft: 1, brakeRight: 1 })
    expect(heelBrakes(1, 0.4).brakeLeft).toBeCloseTo(0.74)
    expect(heelBrakes(1, 0.4).brakeRight).toBe(1)
    expect(heelBrakes(1, -1).brakeLeft).toBe(1)
    expect(heelBrakes(1, -1).brakeRight).toBeCloseTo(0.35)
    expect(heelBrakes(0, 1)).toEqual({ brakeLeft: 0, brakeRight: 0 })
  })
  it('a tap of the brakes never spins the Cub, with or without a bumper held', () => {
    for (const knots of [5, 15, 30]) {
      const tap = (t: number) => (t < 0.2 ? 1 : 0)
      // Both brakes tapped: the heading hardly moves.
      expect(Math.abs(press(rolling(knots), 3, () => 0, tap))).toBeLessThan(1.5)
      // Holding right rudder, a tap adds little to the turn the rudder alone makes.
      const turning = press(rolling(knots), 3, () => 1, () => 0)
      const braked = press(rolling(knots), 3, () => 1, tap)
      expect(Math.abs(braked - turning)).toBeLessThan(8)
    }
  })
  it('stop the Cub straight from a taxi when held', () => {
    const p = rolling(15)
    const turned = press(p, 6, () => 0, () => 1)
    expect(p.groundSpeed).toBeLessThan(0.3)
    expect(Math.abs(turned)).toBeLessThan(3)
  })
})

describe('taxiing on the bumpers and brakes', { timeout: 60_000 }, () => {
  // Taxiing straight at 6 kt, power as given, then the player's inputs: `bumper(t)` and `brake(t)`.
  function taxi(power: number, seconds: number, bumper: (t: number) => number, brake: (t: number) => number) {
    const p = new Plane()
    const a = new Pilot()
    while (p.groundSpeed * kt < 6 && p.time < 30) tick(p, { power: 1, rudder: a.steer(p, 0) })
    while (p.throttle > power + 0.01 || p.groundSpeed * kt > 6) tick(p, { power: -1, rudder: a.steer(p, 0) })
    const h = p.heading
    const yaw: number[] = []
    let foot = 0,
      fastest = 0
    for (let t = 0; t < seconds; t += step) {
      foot = easeRudder(foot, bumper(t), step)
      tick(p, { power: (power - p.throttle) * 8, rudder: foot, ...heelBrakes(brake(t), foot) })
      yaw.push(p.yawRate * deg)
      fastest = Math.max(fastest, p.groundSpeed * kt)
    }
    expect(p.crash).toBe('')
    const at = (t: number) => yaw[Math.min(yaw.length - 1, Math.round(t / step))]
    return { turned: (p.heading - h) * deg, peak: Math.max(...yaw.map(Math.abs)), at, fastest }
  }
  it('turns tightly but steadily on a full bumper and the brake, power off or at half', () => {
    const off = taxi(0, 2, () => 1, () => 1),
      half = taxi(0.47, 2, () => 1, () => 1)
    console.log('full RB + A for 2 s at 6 kt', JSON.stringify({ off, half }))
    for (const r of [off, half]) {
      expect(r.turned).toBeGreaterThan(5)
      expect(r.turned).toBeLessThan(50)
      expect(r.peak).toBeLessThan(25)
    }
  })
  it('stops and reverses the turn on the opposite bumper, and stops turning when let go', () => {
    // The player's sequence: right bumper, then left, then hands off; with the brake held and without.
    // At taxi power: more, held for ten seconds, is a take-off run, or with one brake on at full
    // rudder (the heels hold about 900 N against some 2,000 N of thrust at half throttle) a
    // widening circle.
    for (const [brake, powers] of [[0, [0, 0.2]], [1, [0, 0.3]]] as const) {
      for (const power of powers) {
        const r = taxi(power, 10, (t) => (t < 4 ? 1 : t < 8 ? -1 : 0), (t) => (t < 8 ? brake : 0))
        console.log('RB, LB, let go', JSON.stringify({ brake, power, peak: r.peak, at: [3, 5.5, 7, 9].map(r.at), fastest: r.fastest }))
        expect(r.fastest).toBeLessThan(14)
        expect(r.peak).toBeLessThan(30)
        // Turning left within a second and a half of the left bumper, unless the brake has stopped it.
        if (!brake) expect(r.at(5.5)).toBeLessThan(-3)
        else expect(r.at(5.5)).toBeLessThan(1)
        // Hands off: the turn is gone within a second.
        expect(Math.abs(r.at(9))).toBeLessThan(2)
      }
    }
  })
})

describe('the bumpers as rudder', () => {
  it('ease in like a foot: a tap is a nudge, a hold full rudder, let go it recentres', () => {
    const hold = (seconds: number, from = 0, held = 1) => {
      let r = from
      for (let t = 0; t < seconds - 1e-9; t += step) r = easeRudder(r, held, step)
      return r
    }
    expect(hold(0.1)).toBeGreaterThan(0.05)
    expect(hold(0.1)).toBeLessThan(0.12)
    expect(hold(0.3)).toBeLessThan(0.4)
    expect(hold(0.75)).toBe(1)
    expect(hold(0.25, 1, 0)).toBeCloseTo(0, 9)
    // Reversing goes back through the middle first.
    expect(hold(0.1, 1, -1)).toBeGreaterThan(0.5)
    expect(hold(-hold(-1), -1, 1)).toBeLessThan(0)
  })
})

describe('auto-coordination', { timeout: 60_000 }, () => {
  // Take off and climb at 60 kt to 100 m, then roll into a 30° bank and out with the stick alone.
  function airborne(coordinate: boolean) {
    const p = new Plane()
    p.coordinate = coordinate
    const a = new Pilot()
    for (let i = 0; i < 120 / step && p.agl < 100; i++) {
      const c: Partial<Controls> = { power: 1 }
      if (p.ground) {
        c.rudder = a.steer(p, 0)
        c.pitch = p.speed * kt > 40 ? 0.5 : 0
      } else {
        c.roll = a.bank(p, 0)
        c.rudder = coordinate ? 0 : a.coordinate(p)
        c.pitch = p.agl < 12 ? a.climb(p, 1.5) : a.airspeed(p, 60)
      }
      tick(p, c)
    }
    expect(p.agl).toBeGreaterThan(100)
    expect(p.crash).toBe('')
    for (let t = 0; t < 4; t += step) tick(p, { power: 1, pitch: a.climb(p, 0), roll: a.bank(p, 0), rudder: coordinate ? 0 : a.coordinate(p) })
    return { p, a }
  }
  function rollInAndOut(coordinate: boolean, stick: number) {
    const { p, a } = airborne(coordinate)
    let slip = 0,
      away = 0,
      after = 0
    const fly = (c: Partial<Controls>) => {
      tick(p, { power: 1, pitch: a.climb(p, 0), ...c })
      slip = Math.max(slip, Math.abs(p.slip))
    }
    for (const side of [1, -1]) {
      // Roll in: the nose must not swing away from the turn.
      for (let t = 0; t < 4 && p.bank * side < 30 * rad; t += step) {
        fly({ roll: side * stick })
        away = Math.max(away, -side * p.yawRate)
      }
      for (let t = 0; t < 2; t += step) fly({ roll: a.bank(p, side * 30 * rad) })
      for (let t = 0; t < 4 && p.bank * side > 0; t += step) fly({ roll: -side * stick })
      for (let t = 0; t < 3; t += step) {
        fly({ roll: a.bank(p, 0) })
        if (t > 2) after = Math.max(after, Math.abs(p.slip))
      }
    }
    expect(p.crash).toBe('')
    return { slip: slip * deg, away: away * deg, after: after * deg }
  }
  it('holds the ball with the stick alone, rolling in and out, the bumpers untouched', () => {
    const gentle = rollInAndOut(true, 0.4),
      full = rollInAndOut(true, 1),
      off = rollInAndOut(false, 1)
    console.log('coordination at 60 kt', JSON.stringify({ gentle, full, uncoordinated: off }))
    // The nose never swings away from the turn (what's left is the last turn's yaw dying out as the
    // next begins), the ball barely moves, and it settles centred.
    expect(gentle.away).toBeLessThan(0.5)
    expect(full.away).toBeLessThan(0.5)
    expect(gentle.slip).toBeLessThan(1)
    expect(full.slip).toBeLessThan(3)
    expect(gentle.after).toBeLessThan(0.3)
    expect(full.after).toBeLessThan(0.3)
    // Without it, the same full-stick roll swings the nose away and slips several times as far.
    expect(off.away).toBeGreaterThan(2)
    expect(off.slip).toBeGreaterThan(3 * full.slip)
  })
})
