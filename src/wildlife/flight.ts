import { primaries, tailEdge } from './wing'
import { Coat, type Point } from './coat'

// Dimensions in stature units, +Z forward. The two wings share a vertex mask
// so that even a flock beating out of phase only costs one instanced draw.
export function plumage(eagle: boolean) {
  const body = new Coat()
  const mantle = eagle ? 0x43352b : 0x222637
  const crown = eagle ? 0xedeadb : 0x20232b
  const beak = eagle ? 0xe5aa30 : 0x11121b
  const primary = eagle ? 0x302823 : 0x191e2b
  body.loft([
    [-1, 0, 0.03, 0.04, mantle],
    [-0.73, 0, 0.21, 0.227, mantle],
    [-0.14, -0.023, 0.327, 0.367, mantle],
    [0.31, -0.023, 0.306, 0.345, mantle],
    [0.59, 0.012, 0.244, 0.249, crown],
    [0.86, 0.066, 0.22, 0.221, crown],
    [1.067, 0.064, 0.167, 0.146, crown],
    [1.173, 0.044, 0.03, 0.03, beak],
  ])
  body.sweep(
    [
      [0, 0.046, 1.013],
      [0, 0.066, 1.171],
      [0, 0.045, 1.303],
      [0, eagle ? -0.02 : 0.016, 1.352],
      [0, eagle ? -0.127 : -0.018, eagle ? 1.323 : 1.407],
    ],
    [0.113, 0.096, 0.071, 0.044, 0.004],
    beak,
  )
  for (let i = -5; i <= 5; i++) {
    const x = i * 0.103,
      z = tailEdge(eagle, x)
    body.sweep(
      [
        [0, 0.028, -0.58],
        [x * 0.61, 0.023, -1],
        [x, 0.007 - Math.abs(x) * 0.062, z + 0.062],
        [x, 0.005 - Math.abs(x) * 0.072, z],
      ],
      [0.043, 0.113, 0.077, 0.011],
      eagle ? 0xe5e0d2 : primary,
      0,
      0,
      [0, 1, 0],
    )
  }
  for (const d of [-1, 1]) {
    body.oval([d * 0.179, 0.092, 1.004], [0.038, 0.031, 0.04], beak, 0, 0, 0, [10, 7])
    body.oval([d * 0.204, 0.096, 1.021], [0.022, 0.024, 0.022], 0x0c0b08, 0, 0, 0, [10, 7])
    body.oval([d * 0.177, 0.141, 0.976], [0.061, 0.036, 0.111], crown, 0.15)
    body.oval([d * 0.112, -0.191, -0.64], [0.065, 0.053, 0.192], beak, 0.36)
    if (eagle) {
      // Three tucked toes per foot with recurved dark hooks.
      for (let j = -1; j <= 1; j++) {
        const x = d * (0.114 + j * 0.038)
        body.tine([x, -0.208, -0.601], [x, -0.271, -0.708], 0.024, 0.017, beak)
        body.sweep(
          [[x, -0.27, -0.705], [x, -0.317, -0.693], [x, -0.331, -0.621]],
          [0.018, 0.012, 0.001], 0x241e19,
        )
      }
    }
    for (let i = 0; i < 12; i++) {
      const angle = (i + 0.5) * Math.PI / 12
      const x = d * Math.sin(angle),
        y = Math.cos(angle)
      const hackle = eagle ? 0 : Math.max(0, -y) ** 3
      body.sweep(
        [
          [x * 0.187, 0.042 + y * 0.172, 0.837],
          [x * 0.233, 0.012 + y * 0.231, 0.62],
          [x * 0.294, y * 0.342 - 0.129 * hackle, 0.398 - 0.041 * Math.sin(i * 11) - 0.099 * hackle],
        ],
        [0.025, 0.044, 0.002],
        crown,
        0,
        0,
        [x, y, 0],
      )
    }
  }

  const wingStart = body.vertexCount
  for (const d of [-1, 1]) {
    const point = (x: number, y: number, z: number): Point => [x * d, y, z]
    const vane = (path: Point[], widths: number[], color: number) =>
      body.sweep(path, widths, color, 0, 0, [0, 1, 0], 8)
    vane(
      [
        point(0.12, 0.08, 0.105),
        point(0.64, 0.135, 0.086),
        point(1.46, 0.106, 0.183),
        point(1.96, 0.071, 0.274),
        point(2.61, 0.034, 0.203),
      ],
      [0.236, 0.432, 0.412, 0.274, 0.009],
      mantle,
    )
    // Broad overlapping secondaries, a second tier of shorter coverts and
    // individually slotted outer primaries with a slight upward curl.
    for (let j = 0; j < 15; j++) {
      const x = 0.31 + j * 0.114,
        end = -0.684 + 0.063 * Math.cos(j * 0.39)
      vane(
        [
          point(x, 0.09, 0.152),
          point(x + 0.08, 0.04, -0.271),
          point(x + 0.16, -0.044, end + 0.094),
          point(x + 0.16, -0.063, end),
        ],
        [0.069, 0.126, 0.092, 0.012],
        j % 3 ? mantle : primary,
      )
      vane(
        [point(x, 0.17, 0.231), point(x + 0.04, 0.179, 0.004), point(x + 0.124, 0.106, -0.392)],
        [0.061, 0.098, 0.013],
        eagle ? 0x594537 : 0x394357,
      )
    }
    for (const [j, [x, z]] of primaries(eagle).entries()) {
      const u = j / 9
      const curl = 0.015 + 0.13 * u * u
      const rx = 1.62 + 0.23 * u,
        rz = 0.23
      const dx = x - rx,
        dz = z - rz
      vane(
        [
          point(rx, 0.082, rz),
          point(rx + 0.34 * dx, 0.072 + curl * 0.12, rz + 0.34 * dz),
          point(rx + 0.68 * dx, 0.058 + curl * 0.45, rz + 0.68 * dz),
          point(rx + 0.88 * dx, 0.052 + curl * 0.82, rz + 0.88 * dz),
          point(x, 0.056 + curl, z),
        ],
        [0.061, 0.158, 0.118, j < 4 ? 0.072 : 0.044, 0.005],
        j % 3 ? primary : mantle,
      )
    }
  }
  const g = body.geometry()
  const motion = new Float32Array(body.vertexCount)
  motion.fill(1, wingStart)
  g.deleteAttribute('surface')
  return { g, motion }
}
