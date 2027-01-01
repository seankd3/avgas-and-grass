// Every place the on-foot player touches the aircraft, in the local frame of `aircraftModel.root`
// (+x is the right wing, +y up, -z toward the propeller). Measured from the PA-18 airframe in
// src/airframe and src/cockpit. If the model changes, re-point these numbers; nothing else in
// src/player needs to change.
import { cap, chord, leadingZ, liftStruts, sightZ, span } from '../airframe/planform'
import { jamb } from '../airframe/door'
import { compile, toBody } from '../sim/parts/compile'
import { floats } from '../sim/parts/n72ak'
import { place } from '../sim/floats'

export type Point = readonly [number, number, number]
export type Box = { at: Point; half: Point }
export type Rod = { a: Point; b: Point; r: number }

const { main, tail, track, width, radius, tailwheelRadius } = compile().gear
const wheels: Point[] = [-track, track].map((x) => [x, main[1], -main[0]])
// A station [arm, waterline, buttline] in inches (src/sim/parts/n72ak.ts) in this frame.
const at = (station: [number, number, number]): Point => {
  const [forward, up, right] = toBody(station)
  return [right, up, -forward]
}
// A float as a walker meets it: from a hand's breadth inside each end, keel to deck.
const [ahead, up] = place((floats.fore - floats.aft) / 2, 0.27)
export const anchors = {
  // The right clamshell door's opening (the airplane's hinged panels are in src/airframe/door.ts),
  // and the handle on its lower half, closed.
  door: {
    x: jamb.x,
    sill: jamb.sill,
    hingeTop: jamb.top,
    hingeBottom: jamb.bottom,
    front: jamb.front,
    back: jamb.back,
    handle: [0.43, 0.243, 0.18] as Point,
  },
  // Pilot's eye in the front seat, matching main.ts's cockpit camera, and how far it looks down.
  seat: { eye: [0, 0.795, -0.088] as Point, pitch: -0.18 },
  // Where the player stands after climbing out (y is ignored: the feet go to the ground), and the
  // path the head takes through the door, from outside in.
  outside: [1.2, 0, 0.55] as Point, // behind the rear lift strut
  offFloat: [1.75, 0, 0.55] as Point, // the same, clear of the float
  // Where else to come out if there is no room there: behind the wing, ahead of it, and beyond the tail.
  wayOut: [[1.1, 0, 1.6], [1.5, 0, -2.6], [-1.1, 0, 1.6], [2.4, 0, 5.4]] as Point[],
  doorway: [
    [0.92, 0.36, 0.09],
    [0.36, 0.58, 0.02],
  ] as Point[],
  // Fuel caps on top of each wing root, and the sight tubes on the cabin side below them.
  tanks: [-1, 1].map((s) => ({
    side: s < 0 ? 'left' : 'right',
    cap: [s * cap.x, cap.y + 0.026, cap.z] as Point,
    gauge: [s * 0.327, 0.9035, sightZ] as Point,
  })),
  // The baggage bay behind the rear seat: one point to reach for, and where stowed things sit
  // (on the floor; long guns lie lengthwise into the tail cone).
  cargo: {
    pod: [0.4, -0.46, 0.25] as Point,
    reach: [0.12, -0.02, 1.0] as Point,
    slots: [
      [-0.13, -0.29, 1.12],
      [0.13, -0.29, 1.12],
      [-0.12, -0.27, 1.32],
      [0.12, -0.27, 1.32],
    ] as Point[],
    long: [0, -0.24, 1.55] as Point,
    // Slung in straps under the hat shelf, above the things on the floor: the boards (each on its
    // own once they are parted), the snowshoes and the shovel.
    slung: { planks: [[0, 0.12, 1.65], [0, 0.18, 1.65]], snowshoes: [[0, 0.24, 1.5]], shovel: [[0, 0.32, 1.6]] } as Record<'planks' | 'snowshoes' | 'shovel', Point[]>,
  },
  // Main wheels, for swapping tires on foot.
  wheels,
  tire: radius,
  // The gascolator's quick drain, poking out under the lower cowl just right of centre and ahead
  // of the firewall (station −24): clear of the gear legs, the prop, the door and the cargo pod.
  sump: at([-27, -17.5, 4]),
  // Collision hull for walking around the aircraft.
  hull: [
    { at: [0, 0.33, -0.5], half: [0.4, 0.72, 1.38] }, // engine and cabin
    { at: [0, 0.15, 1.55], half: [0.37, 0.45, 0.69] }, // rear fuselage
    { at: [0, 0.1, 3.3], half: [0.22, 0.3, 1.06] },
    { at: [0, 0.67, 4.0], half: [0.04, 0.56, 0.7] }, // fin and rudder
    { at: [0, 0.12, 4.25], half: [1.6, 0.04, 0.35] }, // stabilizer
    { at: [0, 1.1, leadingZ + chord / 2], half: [span, 0.12, chord / 2] },
    ...wheels.map((at): Box => ({ at, half: [width / 2, radius, radius] })),
    { at: [0, tail[1], -tail[0]], half: [0.065, tailwheelRadius, tailwheelRadius] },
  ] as Box[],
  floats: [-1, 1].map((s): Box => ({ at: [s * floats.track, up, -ahead], half: [0.3, 0.2, (floats.fore + floats.aft) / 2 - 0.3] })),
  rods: [-1, 1].flatMap((s): Rod[] => [
    // Lift struts, front and rear on each side, and the main gear legs.
    ...liftStruts(s).map(({ anchor, end }) => ({ a: anchor, b: end, r: 0.045 })),
    ...[-0.827, 0.144].map((z): Rod => ({
      a: [s * 0.347, -0.36, z],
      b: [s * (track - 0.224), main[1], -main[0]],
      r: 0.04,
    })),
  ]),
}

// Fuel drums by the hangar at Spruce Creek, in world coordinates (see world.ts). Red ones hold avgas.
export const drums = [0, 1, 2].map((i) => [-24, 8.75, 8 + i * 0.83] as Point)
