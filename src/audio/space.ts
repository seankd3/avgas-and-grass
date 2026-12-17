// Where the airplane's sound sources sit and how they carry through air. The airplane's own
// frame: x right, y up, -z forward, origin at the fuselage datum (the model root in aircraft.ts).

export type Vec = { x: number; y: number; z: number }
export type Pose = { position: Vec; quaternion: Vec & { w: number } }

export const seat: Vec = { x: 0, y: 0.795, z: -0.088 } // the pilot's head, front seat

export const sources = {
  stackLeft: { x: -0.26, y: -0.42, z: -1.3 },
  stackRight: { x: 0.26, y: -0.42, z: -1.3 },
  engine: { x: 0, y: 0.05, z: -1.5 },
  prop: { x: 0, y: 0.03, z: -2.12 },
  gearLeft: { x: -0.99, y: -0.95, z: -0.62 },
  gearRight: { x: 0.99, y: -0.95, z: -0.62 },
  tailwheel: { x: 0, y: -0.385, z: 4.47 },
  stallHorn: { x: -0.32, y: 0.78, z: -0.55 }, // left side of the panel
} satisfies Record<string, Vec>
export type Source = keyof typeof sources

/**
 * Low-pass corner for air absorption over a distance. Absorption grows with the square of
 * frequency, about 0.1 dB per metre at 8 kHz in cool, moderately humid air, so the corner where
 * a path has lost 3 dB falls as one over the square root of distance.
 */
export function absorptionCutoff(distance: number) {
  return Math.min(20000, 44700 / Math.sqrt(Math.max(0.01, distance)))
}

/**
 * How loudly a source radiates toward a listener, from the angle between the airplane's nose
 * and the direction to the listener (0 dead ahead, PI dead astern).
 *  - prop: rotational noise peaks just behind the plane of the disk and is weakest on the axis
 *  - exhaust: the short stacks point down and aft
 *  - engine: induction and valve noise escape forward through the cowl openings
 */
export function directivity(source: Source, angle: number) {
  const c = Math.cos(angle)
  switch (source) {
    case 'prop':
      return 0.45 + 0.55 * Math.sin(angle * 0.92) ** 2 // peak near 98 degrees
    case 'stackLeft':
    case 'stackRight':
      return 0.65 + 0.35 * ((1 - c) / 2)
    case 'engine':
      return 0.7 + 0.3 * ((1 + c) / 2)
    default:
      return 1
  }
}
