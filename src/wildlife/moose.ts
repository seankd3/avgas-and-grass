import { Coat, type Point } from './coat'

const back = 0x4b3628, hump = 0x5c4433, flank = 0x3a281e, belly = 0x2b1e18
const face = 0x453026, bridge = 0x5d4738, muzzle = 0x7a6657, wet = 0x2b231f
const beam = 0x5e4732, bone = 0x8d7255, tip = 0xd9c8a6

/** A bull in September: high shoulders, a long drooping face and broad cupped antlers. */
export function bull(trunk = new Coat(), head = new Coat()) {
  trunk.loft(
    [
      [-1.13, 1.45, 0.02, 0.02, flank],
      [-1.01, 1.43, 0.26, 0.34, back],
      [-0.7, 1.45, 0.355, 0.435, back],
      [-0.2, 1.455, 0.385, 0.45, back],
      [0.26, 1.53, 0.365, 0.53, hump],
      [0.5, 1.6, 0.315, 0.555, hump],
      [0.73, 1.665, 0.265, 0.45, hump],
      [0.93, 1.78, 0.205, 0.325, back],
      [1.08, 1.89, 0.165, 0.26, back],
      [1.19, 1.92, 0.03, 0.04, back],
    ],
    0.056,
    false,
    (p, n, c) => {
      // Nearly black below, with a grizzled ridge along the back and over the hump.
      c.multiplyScalar(0.78 + 0.27 * n.y)
      c.g *= 0.97 + 0.05 * n.y
    },
    false,
    { density: 0.92, mantle: true },
  )
  // The face falls away from the brow, pinches below the eyes and swells again at the nose.
  head.loft(
    [
      [-0.2, 0.05, 0.02, 0.02, back],
      [-0.09, 0.045, 0.15, 0.19, back],
      [0.07, 0.01, 0.158, 0.218, face],
      [0.22, -0.055, 0.136, 0.196, face],
      [0.38, -0.145, 0.106, 0.156, bridge],
      [0.51, -0.21, 0.108, 0.15, bridge],
      [0.62, -0.268, 0.132, 0.165, muzzle],
      [0.7, -0.325, 0.137, 0.155, muzzle],
      [0.755, -0.385, 0.108, 0.115, muzzle],
      [0.785, -0.43, 0.02, 0.025, wet],
    ],
    0.017,
    false,
    (p, n, c) => {
      // Dark down the front of the face and between the nostrils, pale round the lips.
      if (p.z > 0.3) c.multiplyScalar(1 - 0.34 * Math.max(0, n.y) * Math.exp(-((p.x / 0.07) ** 2)))
      if (p.z > 0.56 && n.y < -0.1) c.multiplyScalar(1.16)
    },
  )
  // The chin sits well back under the hanging lip.
  head.oval([0, -0.33, 0.44], [0.088, 0.082, 0.17], face, 0.62)
  head.oval([0, -0.425, 0.575], [0.084, 0.06, 0.09], bridge, 0.6)
  // The bell: a flap of skin and long hair under the throat.
  trunk.loft(
    [
      [1.66, 1.1, 0.075, 0.13, flank],
      [1.52, 1.13, 0.05, 0.125, belly],
      [1.33, 1.16, 0.04, 0.09, belly],
      [1.13, 1.15, 0.01, 0.018, belly],
    ],
    0.085,
    true,
  )
  for (const d of [-1, 1]) {
    const at = (x: number, y: number, z: number): Point => [x * d, y, z]
    // Small dark eyes, high and wide on the skull under a heavy lid.
    head.oval(at(0.142, 0.056, 0.2), [0.022, 0.024, 0.031], 0x160d09, 0, 0, 1, [16, 10])
    head.oval(at(0.139, 0.083, 0.194), [0.028, 0.016, 0.05], face, 0.3, 0, 0, [12, 8])
    head.oval(at(0.137, 0.03, 0.196), [0.025, 0.012, 0.043], bridge, 0.3, 0, 0, [12, 8])
    // Comma nostrils that open sideways.
    head.oval(at(0.123, -0.325, 0.685), [0.02, 0.043, 0.028], 0x120c0a, 0.62, -d * 0.12, 0.7, [12, 8])
    head.oval(at(0.121, -0.281, 0.667), [0.024, 0.017, 0.044], muzzle, 0.75, 0, 0, [12, 8])
    // Long mobile ears, held out below the antlers.
    head.sweep(
      [at(0.12, 0.15, -0.05), at(0.28, 0.217, -0.093), at(0.45, 0.24, -0.085)],
      [0.045, 0.085, 0.004], back, 0, 0, [0, 0.25, 1],
    )
    head.sweep(
      [at(0.17, 0.176, -0.04), at(0.28, 0.217, -0.066), at(0.41, 0.236, -0.07)],
      [0.02, 0.054, 0.003], muzzle, 0, 0, [0, 0.25, 1],
    )
    head.sweep(
      [at(0.075, 0.19, 0.0), at(0.2, 0.27, 0.0), at(0.33, 0.325, -0.015), at(0.43, 0.375, -0.02)],
      [0.043, 0.036, 0.04, 0.044], beam, 0, 0.16,
    )
    // The palm faces up and forward. Its points run round the outer and rear edge.
    head.palm({
      from: at(0.36, 0.342, -0.014), out: at(0.95, 0.24, 0.05), face: at(-0.22, 0.9, 0.42), cup: 0.36, thick: 0.026,
      rim: [
        [-80, 0.06, 0.07], [-56, 0.17, 0.35], [-33, 0.27, 0.5], [-9, 0.35, 0.55], [10, 0.39, 0.63], [33, 0.43, 0.6],
        [50, 0.46, 0.68], [73, 0.48, 0.63], [88, 0.46, 0.65], [108, 0.35, 0.47], [140, 0.1, 0.11],
      ],
      base: beam, blade: bone, tip,
    })
    // The smaller brow palm reaches forward over the face.
    head.palm({
      from: at(0.25, 0.285, 0.02), out: at(0.3, 0.42, 0.88), face: at(-0.62, 0.72, -0.2), cup: 0.75, thick: 0.02,
      rim: [[-64, 0.05, 0.06], [-30, 0.14, 0.31], [-3, 0.19, 0.4], [21, 0.17, 0.29], [60, 0.05, 0.06]],
      base: beam, blade: bone, tip,
    })
  }
  return { trunk, head }
}
