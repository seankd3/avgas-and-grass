import * as T from 'three'
import { smooth } from '../land'
import { Coat, type Point } from './coat'

const brown = 0x67503f, saddle = 0x57412f, cream = 0xd8ccb4, bib = 0xe6dcc6
const face = 0x5a4434, bridge = 0x4a382c, lip = 0xc9bda8, wet = 0x2a221d
const beam = 0x6f5439, bone = 0x9c7c58, tip = 0xdccaa6

/** A bull caribou in autumn: pale mane, dark face and tall swept antlers with a shovel over the nose. */
export function bull(trunk = new Coat(), head = new Coat()) {
  trunk.loft(
    [
      [-1.13, 1.48, 0.02, 0.02, cream],
      [-1, 1.46, 0.28, 0.36, brown],
      [-0.68, 1.46, 0.36, 0.44, brown],
      [-0.19, 1.43, 0.38, 0.44, saddle],
      [0.45, 1.5, 0.345, 0.44, saddle],
      [0.62, 1.53, 0.31, 0.47, brown],
      [0.87, 1.66, 0.235, 0.35, cream],
      [1.06, 1.86, 0.17, 0.26, cream],
      [1.19, 1.92, 0.03, 0.04, cream],
    ],
    0.051,
    false,
    (p, n, c) => {
      // Cream rump, bib and belly, broken by a dark stripe along the flank.
      const rump = smooth(-0.73, -0.99, p.z + 0.08 * n.y)
      const front = smooth(0.42, 0.89, p.z) * smooth(0.84, -0.26, n.y)
      const under = smooth(-0.32, -0.69, n.y)
      c.multiplyScalar(1 - 0.55 * Math.exp(-((n.y + 0.28) ** 2) * 46) * smooth(0.9, 0.6, p.z))
      c.lerp(new T.Color(bib), Math.max(rump, front, under))
    },
    false,
    { density: 0.83 },
  )
  // The long mane under the throat.
  trunk.loft(
    [
      [1.86, 1.06, 0.12, 0.13, cream],
      [1.68, 0.992, 0.16, 0.165, bib],
      [1.43, 0.873, 0.15, 0.19, bib],
      [1.21, 0.773, 0.072, 0.113, cream],
      [1.12, 0.722, 0.01, 0.015, cream],
    ],
    0.115, true, undefined, false, { sides: 16 },
  )
  head.loft(
    [
      [-0.19, 0.03, 0.018, 0.018, cream],
      [-0.07, 0.035, 0.15, 0.185, 0x9c8871],
      [0.08, 0.0, 0.158, 0.212, brown],
      [0.23, -0.055, 0.135, 0.178, face],
      [0.38, -0.115, 0.101, 0.132, bridge],
      [0.51, -0.165, 0.096, 0.114, face],
      [0.605, -0.2, 0.1, 0.106, lip],
      [0.665, -0.23, 0.076, 0.078, lip],
      [0.695, -0.25, 0.02, 0.022, wet],
    ],
    0.016,
    false,
    (p, n, c) => {
      if (p.z > 0.3) c.lerp(new T.Color(wet), 0.55 * smooth(0.2, 0.9, n.y) * smooth(0.72, 0.62, p.z))
      if (p.z < 0.35) c.lerp(new T.Color(cream), 0.5 * smooth(-0.35, -0.8, n.y))
    },
  )
  head.oval([0, -0.262, 0.47], [0.066, 0.05, 0.13], lip, 0.35)
  for (const d of [-1, 1]) {
    const at = (x: number, y: number, z: number): Point => [x * d, y, z]
    head.oval(at(0.146, 0.034, 0.195), [0.021, 0.025, 0.032], 0x140d0a, 0, 0, 1, [16, 10])
    head.oval(at(0.142, 0.062, 0.19), [0.028, 0.016, 0.05], face, 0.25, 0, 0, [12, 8])
    head.oval(at(0.141, 0.007, 0.19), [0.024, 0.011, 0.044], 0x8a745f, 0.25, 0, 0, [12, 8])
    head.oval(at(0.072, -0.205, 0.635), [0.019, 0.03, 0.026], 0x120d0b, 0.4, 0, 0.7, [12, 8])
    head.sweep(
      [at(0.12, 0.13, -0.07), at(0.265, 0.17, -0.115), at(0.42, 0.165, -0.12)],
      [0.045, 0.08, 0.004], 0x8d7a66, 0, 0, [0, 0.2, 1],
    )
    head.sweep(
      [at(0.17, 0.142, -0.06), at(0.27, 0.17, -0.086), at(0.385, 0.166, -0.103)],
      [0.02, 0.052, 0.003], cream, 0, 0, [0, 0.2, 1],
    )
    // One long beam: back and out, then up and forward again.
    head.sweep(
      [
        at(0.085, 0.16, 0.04), at(0.2, 0.36, -0.15), at(0.36, 0.64, -0.33),
        at(0.45, 0.88, -0.27), at(0.45, 1.06, -0.03), at(0.42, 1.13, 0.09),
      ],
      [0.043, 0.036, 0.03, 0.027, 0.025, 0.021], beam, 0, 0.3, undefined, 10,
    )
    // The top flattens into a narrow hand of points.
    head.palm({
      from: at(0.43, 1.06, -0.05), out: at(0.1, 0.72, 0.68), face: at(-0.95, 0.12, 0.05), cup: 0.35, thick: 0.017,
      rim: [[-74, 0.05, 0.06], [-46, 0.11, 0.26], [-19, 0.14, 0.33], [7, 0.15, 0.37], [35, 0.12, 0.31], [66, 0.09, 0.22], [98, 0.05, 0.06]],
      base: beam, blade: bone, tip,
    })
    // A single point off the back of the bend.
    head.sweep([at(0.38, 0.72, -0.34), at(0.42, 0.79, -0.44), at(0.43, 0.9, -0.49)], [0.022, 0.016, 0.002], bone, 0, 0.3)
    // The second branch reaches forward over the brow.
    head.sweep([at(0.13, 0.25, -0.04), at(0.23, 0.36, 0.1), at(0.255, 0.43, 0.24)], [0.028, 0.022, 0.018], beam, 0, 0.3)
    head.palm({
      from: at(0.25, 0.41, 0.2), out: at(0.05, 0.62, 0.78), face: at(-0.95, 0.12, 0), cup: 0.4, thick: 0.013,
      rim: [[-62, 0.03, 0.04], [-24, 0.07, 0.21], [8, 0.08, 0.24], [40, 0.06, 0.17], [80, 0.03, 0.04]],
      base: beam, blade: bone, tip,
    })
    // Bulls carry the brow shovel on one side: a thin blade standing upright over the nose.
    if (d === 1) {
      head.sweep([[0.08, 0.17, 0.05], [0.06, 0.16, 0.2], [0.045, 0.165, 0.33]], [0.028, 0.02, 0.018], beam, 0, 0.3)
      head.palm({
        from: [0.047, 0.165, 0.3], out: [0, 0.15, 0.99], face: [1, 0, 0], cup: 0, thick: 0.012,
        rim: [[-75, 0.05, 0.06], [-36, 0.14, 0.2], [-4, 0.18, 0.28], [31, 0.17, 0.25], [70, 0.08, 0.1]],
        base: beam, blade: bone, tip,
      })
    }
  }
  return { trunk, head }
}
