import * as T from 'three'
import { smooth } from '../land'
import { bearLeg, grizzly } from './bear'
import { type Behavior, type Mammal } from './behavior'
import { Coat, underfur } from './coat'

function ungulate(s: Mammal) {
  const trunk = new Coat(),
    head = new Coat()
  const moose = s === 'moose',
    sheep = s === 'sheep',
    fox = s === 'fox'
  const coat = fox ? 0xb8531e : sheep ? 0xd9cfba : moose ? 0x493326 : 0x74513d
  const neck = moose ? 0x37251d : 0xd2c5ab,
    horn = 0xac8a60
  trunk.loft(
    [
      [-1.13, 1.48, 0.02, 0.02, neck],
      [-1, 1.46, 0.28, 0.37, coat],
      [-0.68, 1.46, 0.366, 0.456, coat],
      [-0.19, 1.43, 0.38, 0.436, coat],
      [0.45, 1.51, 0.35, moose ? 0.56 : 0.434, coat],
      [0.62, 1.53, 0.32, 0.49, coat],
      [0.87, 1.66, 0.26, 0.33, neck],
      [1.06, 1.87, 0.203, 0.3, neck],
      [1.19, 1.92, 0.03, 0.04, neck],
    ],
    0.051,
  )
  if (fox) {
    trunk.tine([0, 1.55, -1], [0, 0.8, -1.79], 0.12, 0.23, coat)
    trunk.tine([0, 0.8, -1.79], [0, 0.74, -2.29], 0.23, 0.024, neck)
  }
  head.loft(
    [
      [-0.16, 0, 0.018, 0.018, coat],
      [0.03, 0.02, 0.22, 0.25, coat],
      [0.21, -0.03, 0.197, 0.246, coat],
      [0.44, -0.16, 0.14, 0.174, coat],
      [0.61, -0.22, moose ? 0.163 : 0.104, moose ? 0.174 : 0.089, moose ? 0x735140 : 0x271f19],
      [0.69, -0.25, 0.02, 0.018, 0x2c211b],
    ],
    0.018,
  )
  if (moose) {
    head.oval([0, -0.303, 0.135], [0.07, 0.24, 0.104], 0x2e201a, 0.27)
    head.oval([0, -0.345, 0.466], [0.125, 0.051, 0.164], 0x38261e)
  }
  for (const d of [-1, 1]) {
    head.oval([d * 0.19, 0.03, 0.2], [0.032, 0.03, 0.038], 0x131111)
    head.oval([d * 0.218, 0.042, 0.213], [0.005, 0.006, 0.006], 0xe0dcdb)
    head.oval([d * 0.12, -0.212, 0.631], [0.026, 0.032, 0.042], 0x251915)
    head.oval([d * 0.246, 0.202, -0.06], [0.094, 0.219, 0.061], coat, 0.06, -d * 0.91)
    head.oval([d * 0.26, 0.214, -0.02], [0.064, 0.158, 0.04], 0x56362a, 0.06, -d * 0.91)
    if (fox) continue
    if (sheep) {
      for (let i = 0; i < 19; i++) {
        const a = i * 0.317,
          r = 0.336 - i * 0.011
        head.oval(
          [d * (0.21 + i * 0.012), Math.cos(a) * r, 0.083 - Math.sin(a) * r],
          [r * 0.33, r * 0.35, r * 0.36],
          horn,
        )
      }
    } else if (moose) {
      head.tine([d * 0.115, 0.15, 0.073], [d * 0.53, 0.31, 0], 0.062, 0.073, horn)
      head.oval([d * 0.6, 0.431, 0.021], [0.182, 0.042, 0.359], horn, -0.24, d * 0.95)
      head.tine([d * 0.4, 0.27, 0.02], [d * 0.426, 0.402, 0.37], 0.047, 0.018, horn)
      head.tine([d * 0.405, 0.339, 0.21], [d * 0.526, 0.529, 0.346], 0.029, 0.004, horn)
      for (let j = 0; j < 8; j++) {
        const z = (j - 3.5) * 0.097
        const edge = 0.605 + 0.108 * Math.cos(4 * z)
        const y = 0.435 + 0.22 * z + 0.146 * Math.cos(4 * z)
        head.tine([d * 0.59, 0.413 + 0.21 * z, z * 0.9], [d * edge, y, z * 1.04], 0.071, 0.048, horn)
        head.tine(
          [d * edge, y, z * 1.04],
          [d * (edge + 0.137 - z * z), y + 0.165 + 0.072 * Math.sin(j * 2), z * 1.51],
          0.046,
          0.004,
          0xc2a77b,
        )
      }
    } else {
      head.tine([d * 0.13, 0.13, 0.06], [d * 0.45, 0.64, -0.24], 0.048, 0.033, horn)
      head.tine([d * 0.45, 0.64, -0.24], [d * 0.39, 1.05, 0.13], 0.033, 0.008, horn)
      for (let i = 0; i < 4; i++)
        head.tine(
          [d * 0.44, 0.65 + i * 0.1, -0.235 + i * 0.09],
          [d * (0.45 + i * 0.04), 0.95 + i * 0.083, -0.34 + i * 0.15],
          0.024,
          0.003,
          horn,
        )
      head.tine([d * 0.23, 0.31, -0.045], [d * 0.26, 0.51, 0.41], 0.029, 0.006, horn)
    }
  }
  return { trunk, head }
}

function hoof(front: boolean, sheep: boolean) {
  const upper = new Coat(),
    lower = new Coat()
  const h = sheep ? 0xcdc5b3 : 0x4c392e
  upper.loft(
    [
      [0.33, 0, 0.01, 0.01, h],
      [0.09, 0, 0.16, 0.253, h],
      [-0.22, front ? -0.034 : 0.09, 0.135, 0.169, h],
      [-0.57, 0, 0.06, 0.086, 0x98826b],
      [-0.72, 0, 0.058, 0.065, 0xa49280],
    ],
    0.024,
    true,
  )
  lower.loft(
    [
      [0.05, 0, 0.028, 0.028, h],
      [0, 0, 0.069, 0.084, 0x968572],
      [-0.19, front ? 0 : -0.09, 0.055, 0.06, 0xb2a08c],
      [-0.58, 0, 0.042, 0.046, 0x937962],
      [-0.69, 0.036, 0.054, 0.063, h],
    ],
    0,
    true,
  )
  for (const sign of [-1, 1])
    lower.tine([sign * 0.033, -0.671, 0.041], [sign * 0.04, -0.797, 0.094], 0.034, 0.049, 0x2d2620)
  return { upper, lower }
}

// Geometry is shared among animals. Only the joints have per-animal state.
export function buildParts(s: Mammal) {
  const bear = s === 'bear'
  const body = bear ? grizzly() : ungulate(s)
  const limbs = [false, true].map((front) => {
    const leg = bear ? bearLeg(front) : hoof(front, s === 'sheep')
    return [leg.upper.geometry(), leg.lower.geometry()]
  })
  const trunk = body.trunk.geometry(),
    head = body.head.geometry()
  const jaw = 'jaw' in body && body.jaw instanceof Coat ? body.jaw.geometry() : undefined
  return [trunk, head, ...limbs.flat(), ...(jaw ? [jaw] : [])]
}

export function anatomy(s: Mammal, parts = buildParts(s)) {
  const bear = s === 'bear'
  const [trunk, head, rearUpper, rearLower, frontUpper, frontLower, jaw] = parts
  const limbs = [[rearUpper, rearLower], [frontUpper, frontLower]]
  const material = underfur()
  const hip = bear ? 0.855 : 1.49,
    reach = bear ? 0.53 : 0.737
  return {
    dispose() {
      for (const g of [trunk, head, jaw, ...limbs.flat()]) g?.dispose()
      material.dispose()
    },
    rig() {
      const root = new T.Group(),
        back = new T.Group()
      const mesh = (parent: T.Object3D, geometry: T.BufferGeometry, x = 0, y = 0, z = 0) => {
        const m = new T.Mesh(geometry, material)
        m.position.set(x, y, z)
        m.castShadow = m.receiveShadow = true
        parent.add(m)
        return m
      }
      root.add(back)
      const torso = mesh(back, trunk, 0, -hip, reach)
      const neck = mesh(torso, head, 0, bear ? 1.046 : 1.946, bear ? 0.759 : 1.057)
      const chin = jaw && mesh(neck, jaw, 0, -0.192, 0.212)
      const legs = [0, 1, 2, 3].map((i) => {
        const f = i >> 1,
          side = i % 2 ? 1 : -1
        const upper = mesh(
          f ? torso : root,
          limbs[f][0],
          side * (bear ? 0.232 : 0.213),
          hip,
          f ? reach : -reach,
        )
        const lower = mesh(upper, limbs[f][1], 0, bear ? -0.425 : -0.704)
        return { upper, lower, side, f }
      })
      const size = { bear: 1, moose: 1, caribou: 0.663, sheep: 0.49, fox: 0.246 }[s]
      return {
        root,
        pose(b: Behavior, time: number, scale: number) {
          const a = b.stride,
            gait = smooth(0, 1, b.speed),
            gallop = smooth(4, 9, b.speed)
          const pant = Math.sin(time * 3 + b.nerve * 7),
            up = b.rise
          const fall = b.action === 'dead' ? smooth(0, 0.6, b.age) : 0
          const charge = b.action === 'charge' || b.action === 'bluff'
          const bob = gait * (0.034 * Math.sin(a * 2) + gallop * 0.055 * Math.sin(a))
          root.scale.setScalar(scale * size)
          back.position.set(0, hip + bob + pant * 0.007, -reach)
          back.rotation.x = -up * 1.24 + gallop * Math.sin(a + 0.3) * 0.115
          neck.rotation.x =
            up * 1.08 + 0.014 * pant + (b.action === 'graze' ? 0.36 + 0.102 * pant : charge ? -0.135 : 0.05)
          neck.rotation.y = b.alert ? 0 : 0.17 * Math.sin(time * 1.37 + b.nerve * 11)
          if (chin)
            chin.rotation.x = charge
              ? 0.61 + 0.109 * pant
              : b.action === 'warn'
                ? 0.45 * (1 - smooth(0.26, 0.36, b.age))
                : -0.082 + 0.023 * pant
          for (const { upper, lower, side, f } of legs) {
            const offset =
              (side === 1 ? Math.PI : 0) * (1 - 0.84 * gallop) + f * (1.61 + 1.39 * smooth(1, 4, b.speed))
            const swing = Math.sin(a + offset) * gait
            const fold = Math.max(0, Math.cos(a + offset)) * gait
            upper.rotation.x = swing * (0.34 + 0.48 * gallop) + (f ? up * 0.87 : 0)
            lower.rotation.x = (f ? 1 : -1) * (fold * (0.53 + 0.46 * gallop) + up * 0.38)
          }
          root.rotation.z += fall * 1.54
          root.position.y += fall * 0.4 * scale * size
        },
      }
    },
  }
}
