import * as T from 'three'
import { bake, box, group, rod } from '../shapes'
import type { Plane } from '../flight'
import type { Finishes } from '../cockpit/materials'
import { smooth } from '../land'
import { floats as lines } from '../sim/parts/n72ak'
import { hull, place, rudderAngle, sternpost } from '../sim/floats'
import { loft, sheet, type Point } from './skin'

const spread = [1.15, -0.35] as const // where the bars cross, metres ahead of the step
const tanV = Math.tan((lines.deadrise * Math.PI) / 180)

// The pair of floats, drawn from the same lines the water pushes on (src/sim/floats.ts): riveted
// aluminium hulls with a V bottom, a step and a rising afterbody, two spreader bars, the struts and
// wires up to the fuselage, and a rudder on each stern that lifts for the run.
export function floats(root: T.Group, m: Finishes) {
  const gear = group(root)
  gear.name = 'Floats'
  const rigging = group(gear)
  // A point on a float: `s` ahead of the step, `h` over its keel, `out` from the keel, model axes.
  const at = (side: number, s: number, h: number, out: number): Point => {
    const [ahead, up] = place(s, h)
    return [side * (lines.track + out), up, -ahead]
  }
  const rows = 15
  for (const side of [-1, 1]) {
    for (const aft of [false, true]) {
      const along = (i: number) => {
        const t = i / (rows - 1)
        return aft ? -1e-6 - lines.aft * t : lines.fore * (1 - t) ** 1.3
      }
      // The half section, from the keel round the chine and the gunwale to the middle of the deck.
      const section = (i: number, across: number): Point[] => {
        const s = along(i), { keel, beam, deck } = hull(s), half = Math.max(0.006, beam / 2) * across
        const chine = Math.min(deck - 0.02, keel + Math.abs(half) * tanV)
        return [at(side, s, keel, 0), at(side, s, chine, half), at(side, s, deck, half * 0.93), at(side, s, deck + 0.035, 0)]
      }
      for (const across of [-1, 1])
        for (let panel = 0; panel < 3; panel++)
          loft(rigging, m.metal, rows, 2, (i, j) => [...section(i, across)[panel + j], i / rows, j], side * across > 0)
      const end = (i: number) => {
        const face = i ? side : -side
        const [keel, a, b] = section(i, face), [, c, d, top] = section(i, -face)
        const middle: Point = [(a[0] + c[0]) / 2, a[1], a[2]]
        for (const [p, q] of [[keel, a], [a, b], [b, top]] as const) sheet(rigging, m.metal, middle, p, q, middle)
        for (const [p, q] of [[keel, c], [c, d], [d, top]] as const) sheet(rigging, m.metal, middle, q, p, middle)
      }
      end(rows - 1) // the step's face, or the stern
      if (!aft) {
        // The bow still has width where the curved plates end.
        end(0)
        const [, a, b] = section(0, 1), [, c, d] = section(0, -1)
        rod(rigging, m.rubber, a, c, .026)
        rod(rigging, m.rubber, b, d, .026)
      }
      // Follow the actual panel edges, including the discontinuity at
      // the step. The chine rail and deck rub strip catch different light.
      for (const across of [-1, 1]) {
        let previous = section(0, across)
        for (let i = 1; i < rows; i++) {
          const row = section(i, across)
          rod(rigging, m.metal, previous[1], row[1], .012, .012, 6)
          rod(rigging, m.rim, previous[2], row[2], .009, .009, 6)
          previous = row
        }
      }
    }
    // Non-slip tread follows the deck crown along the boarding area.
    // Keep the outer edge back from the rail and leave the caps clear.
    loft(rigging, m.pad, 12, 2, (i, j) => {
      const s = -1.1 + i * .24
      const { deck, beam } = hull(s)
      const t = j ? .46 : .92
      return [...at(side, s, deck + .035 * (1 - t) + .003, beam * .465 * t), i, j]
    }, side < 0)
    // Narrow lap seams down the outer panels. Seat each rivet in the
    // sloping side plate instead of projecting them from a flat rectangle.
    for (const s of [-1.62, -.86, -.17, .62, 1.4, 2.03]) {
      const { keel, beam, deck } = hull(s)
      const chine = keel + .5 * beam * tanV
      const skin = (t: number, gap: number) =>
        at(side, s, chine + (deck - chine) * t, .5 * beam * (1 - .07 * t) + gap)
      rod(rigging, m.metal, skin(0, 0), skin(1, 0), .004, .004, 5)
      for (let j = 0; j < 5; j++) {
        const t = .1 + .2 * j
        rod(rigging, m.rim, skin(t, 0), skin(t, .006), .006, .004, 6)
      }
    }
    // Mooring cleats and pump-out caps over each compartment.
    for (const s of [2.2, -1.9]) {
      const cleat = at(side, s, hull(s).deck + 0.07, 0)
      box(rigging, m.rim, ...cleat, 0.03, 0.02, 0.16)
      rod(rigging, m.rim, at(side, s, hull(s).deck + 0.01, 0), cleat, 0.014)
    }
    for (const s of [1.75, 1.1, 0.35, -0.45, -1.2])
      rod(rigging, m.rubber, at(side, s, hull(s).deck + 0.025, 0.1), at(side, s, hull(s).deck + 0.05, 0.1), 0.028, 0.028, 12)
    // Struts from the lower longerons to the deck, and the wires that cross between them.
    const fuselage = [[side * 0.327, -0.362, -0.827], [side * 0.327, -0.362, 0.144]] as const
    const feet = [spread[0], spread[1]].map((s) => at(side, s, hull(s).deck, -0.12))
    fuselage.forEach((top, i) => {
      rod(rigging, m.yellow, [...top], feet[i], 0.026, 0.026, 12)
      rod(rigging, m.rim, [feet[i][0], feet[i][1] - 0.02, feet[i][2]], [feet[i][0], feet[i][1] + 0.05, feet[i][2]], 0.045, 0.036, 10)
      rod(rigging, m.metal, [...top], feet[1 - i], 0.005, 0.005, 5)
      rod(rigging, m.metal, [-top[0], top[1], top[2]], feet[i], 0.005, 0.005, 5)
    })
  }
  for (const s of spread) {
    const h = hull(s).deck - 0.05
    rod(rigging, m.metal, at(-1, s, h, 0), at(1, s, h, 0), 0.032, 0.032, 12)
  }
  bake(rigging, true)
  const rudders = [-1, 1].map((side) => {
    const rudder = group(gear, side * lines.track, sternpost[1], -sternpost[0])
    rudder.rotation.order = 'YXZ'
    rod(rudder, m.rim, [0, -0.05, 0], [0, 0.14, 0], 0.012)
    box(rudder, m.metal, 0, -0.13, 0.1, 0.008, 0.3, 0.17)
    bake(rudder, true)
    return rudder
  })
  return (p: Plane) => {
    gear.visible = p.floats
    if (!p.floats) return
    // Down at a taxi, up for the run and in the air, as the sim has them.
    const raised = p.ground ? smooth(5, 8, p.groundSpeed) : 1
    for (const rudder of rudders) rudder.rotation.set(-1.7 * raised, -rudderAngle(p.pedal) * (1 - raised), 0)
  }
}
