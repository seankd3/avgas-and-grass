// What a crash costs: the structure keeps what it takes, and the pilot is hurt by what the cabin feels.
import { describe, expect, it } from 'vitest'
import { Plane, axes, kt, neutral, rad, step } from '../src/flight'
import { strips } from '../src/land'
import * as Damage from '../src/sim/damage'
import { strike, woodOf } from '../src/trees/breakage'

type Way = { down: number; ahead: number; pitch?: number; bank?: number; floats?: boolean; damage?: Damage.State }
// Onto the home strip's gravel from just above it, moving `down` and `ahead` m/s.
function hit({ down, ahead, pitch = 0, bank = 0, floats = false, damage }: Way) {
  const p = new Plane()
  if (damage) p.damage = damage
  p.floats = floats
  p.reset(0, true)
  const { x, y, z } = strips[0]
  Object.assign(p, { x, z, heading: 0, pitch: pitch * rad, bank: bank * rad, vx: 0, vy: -down, vz: -ahead, throttle: 0 })
  // Its lowest corner a hand off the ground, whichever way up it is: a wingtip, the spinner, a wheel or a keel.
  const b = axes(0, pitch * rad, bank * rad)
  const corners = [...Object.values(Damage.points).map((h) => h.at), ...(floats ? [[2.9, -1.6, 1.3], [-3, -1.6, 1.3], [2.9, -1.6, -1.3], [-3, -1.6, -1.3]] : [[0.7, -1.45, 0.9], [0.7, -1.45, -0.9]])]
  p.y = y + 0.1 - Math.min(...corners.map((c) => b[0][1] * c[0] + b[1][1] * c[1] + b[2][1] * c[2]))
  let into = 0, back = 0, lowest = Infinity, high = 0
  const rock = [Infinity, -Infinity] // the least and the most pitch in the last second, rad
  for (let t = 0; t < 6; t += step) {
    const was = p.vy
    p.tick({ ...neutral, rpm: 0 })
    if (p.ground && !into) into = -was
    if (!into) continue
    back = Math.max(back, p.vy)
    lowest = Math.min(lowest, p.y)
    high = Math.max(high, p.y - lowest)
    if (t > 5) (rock[0] = Math.min(rock[0], p.pitch)), (rock[1] = Math.max(rock[1], p.pitch))
  }
  return { p, into, back, high, hurt: p.impacts.injury, rocks: (rock[1] - rock[0]) / rad }
}

describe('into the ground', { timeout: 120_000 }, () => {
  it('kills in a vertical dive at 99 kt, and the wreck stays where it fell', () => {
    const r = hit({ down: 99 / kt, ahead: 1, pitch: -88 })
    expect(r.p.crash).toBe('Fatal crash')
    expect(r.p.damage.crush.nose).toBe(Damage.points.nose.most)
    expect(r.back).toBeLessThan(4)
    expect(r.high).toBeLessThan(2)
    expect(r.p.groundSpeed).toBeLessThan(0.5)
  })
  it('kills at 25 m/s down in any attitude, and never bounces the wreck away', () => {
    for (const floats of [false, true])
      for (const pitch of [-90, -60, -30, 0, 10])
        for (const bank of [0, 45, 90, 180])
          for (const down of [25, 45]) {
            const r = hit({ down, ahead: 25, pitch, bank, floats }), name = JSON.stringify({ floats, pitch, bank, down })
            expect(r.hurt, name).toBeGreaterThan(75)
            expect(r.back, name).toBeLessThan(9)
            expect(r.high, name).toBeLessThan(5)
          }
  })
  it('comes to rest once it is over, and does not rock on a blade', () => {
    const rocking: number[] = []
    for (const pitch of [-88, -70, -45])
      for (const bank of [0, 12])
        for (const down of [12, 25]) {
          const { p, rocks } = hit({ down, ahead: 35, pitch, bank }), name = JSON.stringify({ pitch, bank, down })
          rocking.push(rocks)
          expect(p.groundSpeed, name).toBeLessThan(0.3)
        }
    // Degrees over the sixth second. On a blade that sprang back it was nine.
    expect(rocking.reduce((a, b) => a + b) / rocking.length, `${rocking}`).toBeLessThan(4)
  })
  it('hurts more the harder it is, flat and nose down', () => {
    for (const pitch of [2, -88]) {
      const hurt = [2, 5, 8, 11, 14, 17, 24].map((down) => hit({ down, ahead: 0, pitch }).hurt)
      for (let i = 1; i < hurt.length; i++) expect(hurt[i], `pitch ${pitch}: ${hurt}`).toBeGreaterThanOrEqual(hurt[i - 1])
      // Walked away from at 8 m/s, badly hurt at 17, not survived at 24.
      expect(hurt[2]).toBe(0)
      expect(hurt[5]).toBeGreaterThan(40)
      expect(hurt[6]).toBeGreaterThan(100)
    }
  })
  it('hurts no less in an airplane already folded', () => {
    const folded = Damage.intact()
    folded.crush.nose = Damage.points.nose.most
    folded.crush.spinner = Damage.points.spinner.most
    const way = { down: 18, ahead: 2, pitch: -85 }
    expect(hit({ ...way, damage: folded }).hurt).toBeGreaterThan(hit(way).hurt)
  })
  it('crushes the same and comes back as slowly at any step', () => {
    // The nose straight down onto hard ground, 790 kg behind it, at 11 m/s.
    const fall = (dt: number) => {
      const s = Damage.intact(), t = new Damage.Tracker(), mass = 790
      let y = 2.12, v = -11, back = 0
      for (let time = 0; time < 1; time += dt) {
        let F = -mass * 9.81
        Damage.contacts(s, t, {
          world: ([f, u, r]) => [r, -f, u], position: [0, y, 0], floor: 0, rpm: 0, dt,
          velocity: () => [0, v + (F * dt) / mass, 0], push: (_, f) => { F += f[1] },
          effective: () => mass, ground: () => [0, 0],
        })
        v += (F * dt) / mass
        y += v * dt
        back = Math.max(back, v)
      }
      return { crush: s.crush.nose, back }
    }
    const fine = fall(1 / 960)
    // All of its energy, against the engine mount's strength and its own weight.
    expect(fine.crush * 0.9).toBeCloseTo((0.5 * 790 * 11 ** 2) / 70000, 0)
    for (const rate of [60, 120, 240]) {
      const r = fall(1 / rate)
      expect(Math.abs(r.crush / fine.crush - 1), `${rate} Hz`).toBeLessThan(0.2)
      expect(r.back, `${rate} Hz`).toBeLessThan(1)
    }
  })
})

describe('into a tree', () => {
  // As main.ts does it: the blow, then the speed the stem leaves, or none where it stands.
  function meet(what: 'cabin' | 'left', knots: number, tree?: { tall: number; up: number }, damage = Damage.intact()) {
    const p = new Plane()
    p.reset(0, true)
    p.damage = damage
    Object.assign(p, { x: 0, z: -1200, y: 600, heading: 0, bank: 0, pitch: 0.05, vx: 0, vy: 0, vz: -knots / kt })
    p.tick(neutral)
    const stop = Damage.obstacle(p, what, p.groundSpeed, p.mass)
    const { strength } = Damage.points[what === 'cabin' ? 'nose' : 'tipLeft']
    const blow = tree && strike(tree.tall, tree.up, woodOf(undefined), p.mass, p.groundSpeed, strength)
    const slow = (kept: number) => { for (const k of ['vx', 'vy', 'vz'] as const) p[k] *= kept }
    slow(blow?.breaks ? blow.kept : 1 - stop)
    for (let t = 0; t < 0.5; t += step) {
      p.tick(neutral)
      if (!blow?.breaks) slow(0.3)
    }
    return { p, hurt: p.impacts.injury, parts: p.damage.parts, crush: p.damage.crush.nose }
  }
  it('takes only what the top took to snap: the propeller suffers, not the pilot', () => {
    const top = meet('cabin', 57, { tall: 20, up: 16 })
    expect(top.p.crash).toBe('')
    expect(top.hurt).toBe(0)
    expect(top.parts.prop).toBeGreaterThan(0.2)
    expect(top.crush).toBeLessThan(0.3)
    expect(top.p.groundSpeed * kt).toBeGreaterThan(50)
  })
  it('costs fabric and no blood at a taxi', () => {
    for (const what of ['cabin', 'left'] as const)
      for (const knots of [2, 5]) {
        const r = meet(what, knots)
        expect(r.hurt).toBe(0)
        expect(r.p.crash).toBe('')
        expect(r.parts.strutLeft).toBeLessThan(0.2)
        expect(r.parts.engine).toBeLessThan(0.1)
      }
    expect(meet('left', 5).parts.fabricLeft).toBeGreaterThan(0.05)
  })
  it('hurts badly where a trunk stops a wing at 60 kt, and kills where it stops the cabin', () => {
    const wing = meet('left', 60)
    expect(wing.p.crash).toBe('')
    expect(wing.hurt).toBeGreaterThan(40)
    expect(wing.parts.strutLeft).toBeGreaterThan(0.8)
    expect(meet('left', 30).hurt).toBe(0)
    expect(meet('cabin', 60).p.crash).toBe('Fatal crash')
  })
  it('does not kill at a touch because the nose was folded before', () => {
    const folded = Damage.intact()
    folded.crush.nose = Damage.points.nose.most
    expect(meet('cabin', 4, undefined, folded).hurt).toBe(0)
  })
})
