// Every place the on-foot player touches the aircraft, in the local frame of `aircraftModel.root`
// (+x is the right wing, +y up, -z toward the propeller). Measured from the PA-18 airframe in
// src/airframe and src/cockpit. If the model changes, re-point these numbers; nothing else in
// src/player needs to change.
export type Point = readonly [number, number, number]
export type Box = { at: Point; half: Point }
export type Rod = { a: Point; b: Point; r: number }

export const anchors = {
  // The right clamshell door: the window half hinges up under the wing, the fabric half drops.
  door: {
    side: 0.404, // outer skin, x
    hingeTop: 0.99,
    hingeBottom: -0.329,
    split: 0.327, // window sill, where the two halves meet
    front: -0.46,
    back: 0.36,
    handle: [0.43, 0.243, 0.18] as Point,
    // The airframe's own closed door is cut away inside this box while the door is open.
    cut: { min: [0.372, -0.322, -0.455] as Point, max: [0.6, 0.982, 0.355] as Point },
  },
  // Pilot's eye in the front seat, matching main.ts's cockpit camera, and how far it looks down.
  seat: { eye: [0, 0.795, -0.088] as Point, pitch: -0.18 },
  // Where the player stands after climbing out (y is ignored: the feet go to the ground), and the
  // path the head takes through the door, from outside in.
  outside: [1.2, 0, 0.55] as Point, // behind the rear lift strut
  doorway: [
    [0.92, 0.36, 0.02],
    [0.36, 0.62, -0.06],
  ] as Point[],
  // Fuel caps on top of each wing root, and the sight tubes on the cabin side below them.
  tanks: [
    { side: 'left', cap: [-1.13, 1.17, -0.303] as Point, gauge: [-0.327, 0.9035, -0.226] as Point },
    { side: 'right', cap: [1.13, 1.17, -0.303] as Point, gauge: [0.327, 0.9035, -0.226] as Point },
  ],
  // The baggage bay behind the rear seat: one point to reach for, and where stowed things sit
  // (on the floor; long guns lie lengthwise into the tail cone).
  cargo: {
    reach: [0.12, -0.02, 1.0] as Point,
    slots: [
      [-0.13, -0.29, 1.12],
      [0.13, -0.29, 1.12],
      [-0.12, -0.27, 1.32],
      [0.12, -0.27, 1.32],
    ] as Point[],
    long: [0, -0.24, 1.55] as Point,
  },
  // Main wheels, for swapping tires on foot.
  wheels: [
    [-0.99, -1.0, -0.56],
    [0.99, -1.0, -0.56],
  ] as Point[],
  // Collision hull for walking around the aircraft.
  hull: [
    { at: [0, 0.33, -0.5], half: [0.4, 0.72, 1.38] }, // engine and cabin
    { at: [0, 0.15, 1.55], half: [0.37, 0.45, 0.69] }, // rear fuselage
    { at: [0, 0.1, 3.3], half: [0.22, 0.3, 1.06] },
    { at: [0, 0.67, 4.0], half: [0.04, 0.56, 0.7] }, // fin and rudder
    { at: [0, 0.12, 4.25], half: [1.6, 0.04, 0.35] }, // stabilizer
    { at: [0, 1.1, 0.04], half: [5.37, 0.12, 0.82] }, // wing
    { at: [-0.99, -1.0, -0.56], half: [0.17, 0.48, 0.48] }, // tires
    { at: [0.99, -1.0, -0.56], half: [0.17, 0.48, 0.48] },
    { at: [0, -0.3, 4.4], half: [0.08, 0.16, 0.2] }, // tailwheel
  ] as Box[],
  rods: [-1, 1].flatMap((s): Rod[] => [
    // Lift struts, front and rear on each side, and the main gear legs.
    { a: [s * 0.379, -0.34, -0.395], b: [s * 3.61, 1.0, -0.508], r: 0.045 },
    { a: [s * 0.379, -0.34, -0.395], b: [s * 3.61, 1.0, 0.336], r: 0.045 },
    { a: [s * 0.347, -0.336, -0.8], b: [s * 0.8, -0.92, -0.56], r: 0.04 },
    { a: [s * 0.347, -0.336, -0.3], b: [s * 0.8, -0.92, -0.56], r: 0.04 },
  ]),
}

// Fuel drums by the hangar at Spruce Creek, in world coordinates (see world.ts). Red ones hold avgas.
export const drums = [0, 1, 2].map((i) => [-24, 8.75, 8 + i * 0.83] as Point)
