import { Coat } from './coat'

const dark = 0x38241b,
  brown = 0x614330,
  silver = 0x90694a,
  black = 0x181418

export function grizzly() {
  const trunk = new Coat(),
    head = new Coat(),
    jaw = new Coat(),
    teeth = new Coat()
  // The high scapular hump and sloping rump distinguish a brown bear in silhouette.
  trunk.loft(
    [
      [-1.01, 0.86, 0.01, 0.01, dark],
      [-0.94, 0.87, 0.22, 0.27, brown],
      [-0.76, 0.88, 0.35, 0.39, brown],
      [-0.53, 0.87, 0.4, 0.43, 0x73513a],
      [-0.12, 0.84, 0.417, 0.385, brown],
      [0.105, 0.872, 0.406, 0.424, 0x765339],
      [0.39, 0.997, 0.418, 0.542, silver],
      [0.54, 1.005, 0.39, 0.508, 0x886246],
      [0.713, 0.986, 0.341, 0.337, brown],
      [0.86, 1, 0.27, 0.28, dark],
      [0.97, 1, 0.02, 0.025, dark],
    ],
    0.081,
    false,
    (p, n, c) => {
      // Dark saddle, pale scapular mantle and a warm flank underneath the guard coat.
      const cape = Math.exp(-((p.z - 0.4) ** 2) * 9) * Math.max(0, n.y + 0.22)
      c.r *= 0.82 + cape * 0.34
      c.g *= 0.86 + cape * 0.55
      c.b *= 0.94 + cape * 0.87
    },
    true,
    { mantle: true, density: 0.95 },
  )
  head.loft(
    [
      [-0.19, 0, 0.02, 0.02, brown],
      [-0.07, 0, 0.26, 0.245, 0x73503b],
      [0.08, 0.005, 0.278, 0.246, 0x674631],
      [0.184, 0.002, 0.244, 0.222, brown],
      [0.268, -0.009, 0.187, 0.17, 0x503526],
      [0.335, -0.051, 0.141, 0.111, 0x89684e],
      [0.403, -0.064, 0.127, 0.104, 0x967259],
      [0.514, -0.041, 0.117, 0.104, 0x977254],
      [0.565, -0.06, 0.086, 0.068, dark],
      [0.58, -0.058, 0.01, 0.01, black],
    ],
    0.022,
    false,
    (p, n, c) => {
      const mask = Math.exp(-((Math.abs(p.x) - 0.135) ** 2 * 305 + (p.y - 0.053) ** 2 * 180))
      if (p.z > 0.17) c.multiplyScalar(1 - mask * 0.72)
      if (p.z > 0.34) c.multiplyScalar(0.94 + 0.25 * n.y)
    },
  )
  head.oval([0, -0.039, 0.557], [0.099, 0.061, 0.057], 0x201d1e, -0.19, 0, 0.84)
  head.oval([0, -0.089, 0.558], [0.056, 0.052, 0.044], 0x191616, 0, 0, 0.48)
  head.oval([0, -0.142, 0.406], [0.125, 0.033, 0.148], black, 0, 0, 0.42)
  head.oval([0, -0.18, 0.232], [0.14, 0.093, 0.102], 0x271315)
  jaw.oval([0, -0.024, 0.146], [0.113, 0.056, 0.182], dark)
  jaw.oval([0, 0.008, 0.163], [0.117, 0.036, 0.165], black)
  jaw.oval([0, 0.031, 0.139], [0.095, 0.033, 0.136], 0x61242d, 0, 0, 0.53)
  for (const s of [-1, 1]) {
    head.oval([s * 0.202, 0.195, 0.033], [0.084, 0.086, 0.058], 0x684b34, -0.34, -s * 0.38)
    head.oval([s * 0.209, 0.206, 0.073], [0.057, 0.057, 0.029], 0x221918, -0.34, -s * 0.38)
    head.oval([s * 0.128, 0.05, 0.28], [0.069, 0.046, 0.041], dark, 0, s * 0.24)
    // A small eye set back in the fur. The brow ridge overhangs it and the
    // wet cornea makes its own catchlight.
    head.oval([s * 0.127, 0.043, 0.304], [0.024, 0.016, 0.016], 0x0f0b0a, 0, 0, 0.84, [16, 10])
    head.oval([s * 0.13, 0.043, 0.313], [0.013, 0.013, 0.009], 0x5a3118, 0, 0, 0.9, [16, 10])
    head.oval([s * 0.131, 0.043, 0.318], [0.009, 0.01, 0.007], 0x090707, 0, 0, 1, [18, 12])
    head.oval([s * 0.137, 0.072, 0.296], [0.06, 0.019, 0.035], 0x44291b, -0.2, s * 0.24)
    head.oval([s * 0.048, -0.036, 0.609], [0.028, 0.014, 0.011], 0x070507, 0, -s * 0.43)
    // Raised lip of the rhinarium and the dark crease of the nostril.
    head.sweep(
      [
        [s * 0.021, -0.041, 0.612],
        [s * 0.04, -0.018, 0.612],
        [s * 0.067, -0.022, 0.601],
        [s * 0.081, -0.052, 0.586],
      ],
      [0.002, 0.006, 0.008, 0.001],
      0x302829,
      0,
      0.59,
    )
    head.tine([s * 0.067, -0.044, 0.598], [s * 0.09, -0.073, 0.577], 0.009, 0.002, 0x130f0e)
    teeth.tine([s * 0.089, -0.163, 0.483], [s * 0.084, -0.214, 0.467], 0.019, 0.004, 0xc9b88e)
    jaw.tine([s * 0.069, 0.022, 0.226], [s * 0.069, 0.085, 0.231], 0.015, 0.003, 0xc9b88e)
    for (let j = 0; j < 3; j++) {
      teeth.tine(
        [s * (0.011 + j * 0.021), -0.165, 0.515],
        [s * (0.011 + j * 0.021), -0.193, 0.515],
        0.012,
        0.007,
        0xcdbb98,
      )
      head.tine(
        [s * 0.118, -0.094 + j * 0.009, 0.485],
        [s * 0.206, -0.13 + j * 0.02, 0.51 + j * 0.024],
        0.0013,
        0.0003,
        0xb9a68e,
      )
    }
  }
  return { trunk, head, jaw, teeth }
}

export function bearLeg(front: boolean) {
  const upper = new Coat(),
    lower = new Coat(),
    paw = new Coat()
  upper.loft(
    [
      [0.32, 0, 0.01, 0.01, brown],
      [0.18, 0, 0.162, 0.205, brown],
      [0, 0, 0.2, front ? 0.25 : 0.296, 0x513627],
      [-0.24, front ? -0.049 : 0.038, 0.164, 0.22, dark],
      [-0.435, 0, 0.124, 0.152, dark],
      [-0.53, 0, 0.04, 0.044, dark],
    ],
    0.055,
    true,
  )
  lower.loft(
    [
      [0.1, 0, 0.018, 0.018, dark],
      [0, 0, 0.123, 0.149, dark],
      [-0.168, front ? 0.012 : -0.055, 0.109, 0.131, 0x301f16],
      [-0.315, 0.024, 0.098, 0.116, 0x291b16],
      [-0.346, 0.06, 0.05, 0.064, black],
    ],
    0.039,
    true,
  )
  paw.oval([0, 0, 0.069], [0.131, 0.089, 0.174], 0x33231c)
  // The heel and five toe pads meet the same sole plane as the planted paw.
  paw.oval([0, -0.071, 0.063], [0.098, 0.017, 0.109], 0x191619, 0, 0, 0.18, [12, 6])
  for (let i = -2; i <= 2; i++) {
    const z = 0.206 - i * i * 0.009,
      x = i * 0.047
    paw.oval([x, -0.025, z], [0.036, 0.057, 0.067], 0x271b16, 0, 0, 0, [10, 7])
    paw.oval([x, -0.073, z], [0.026, 0.015, 0.046], 0x1c1615, 0, 0, 0.2, [8, 5])
    const length = (front ? 0.135 : 0.093) - i * i * 0.004
    paw.sweep(
      [
        [x, -0.024, z + (front ? 0.046 : 0.025)],
        [x * 1.05, -0.017, z + length * 0.67],
        [x * 1.11, -0.034, z + length * 0.91],
        [x * 1.14, -0.076, z + length],
      ],
      [0.014, 0.011, 0.007, 0.0003],
      0x9f876c,
    )
  }
  return { upper, lower, paw }
}
