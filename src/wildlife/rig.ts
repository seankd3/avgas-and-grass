import * as T from 'three'
import { bank, smooth } from '../land'
import { bearLeg, grizzly } from './bear'
import { type Behavior, type Mammal } from './behavior'
import { Coat, grainTexture, underfur, type Point } from './coat'

function ungulate(s: Mammal) {
  const trunk = new Coat(),
    head = new Coat()
  const moose = s === 'moose',
    sheep = s === 'sheep',
    fox = s === 'fox'
  const coat = fox ? 0xb8531e : sheep ? 0xeae6da : moose ? 0x493326 : 0x74513d
  const neck = moose ? 0x37251d : sheep ? 0xe1dccd : 0xd2c5ab,
    horn = 0xac8a60
  trunk.loft(
    [
      [-1.13, 1.48, 0.02, 0.02, neck],
      [-1, 1.46, 0.28, 0.37, coat],
      [-0.68, 1.46, 0.366, 0.456, coat],
      [-0.19, 1.43, 0.38, 0.436, coat],
      [0.45, moose ? 1.58 : 1.51, moose ? 0.33 : 0.35, moose ? 0.56 : 0.434, coat],
      [0.62, moose ? 1.59 : 1.53, moose ? 0.3 : 0.32, 0.49, coat],
      [0.87, 1.66, 0.26, 0.33, neck],
      [1.06, 1.87, 0.203, 0.3, neck],
      [1.19, 1.92, 0.03, 0.04, neck],
    ],
    sheep ? 0.065 : 0.051,
    false,
    (p, n, c) => {
      if (s === 'caribou') {
        // Cream rump, ventral bib and belly broken by a dark lateral stripe.
        const rump = smooth(-0.79, -1.08, p.z)
        const bib = smooth(0.42, 0.89, p.z) * smooth(0.84, -0.26, n.y)
        const belly = smooth(-0.32, -0.69, n.y)
        c.multiplyScalar(1 - 0.61 * Math.exp(-((n.y + 0.28) ** 2) * 46))
        c.lerp(new T.Color(0xe5dccc), Math.max(rump, bib, belly))
      }
      if (moose) c.multiplyScalar(0.81 + 0.19 * n.y)
    },
  )
  if (fox) {
    trunk.tine([0, 1.55, -1], [0, 0.8, -1.79], 0.12, 0.23, coat)
    trunk.tine([0, 0.8, -1.79], [0, 0.74, -2.29], 0.23, 0.024, neck)
  }
  // A moose's long nose droops past a shorter lower jaw.
  const snout: Parameters<Coat['loft']>[0] = moose
    ? [
        [0.44, -0.15, 0.13, 0.166, coat],
        [0.58, -0.2, 0.144, 0.174, 0x6c4b3b],
        [0.67, -0.26, 0.132, 0.16, 0x735140],
        [0.72, -0.31, 0.03, 0.03, 0x2c211b],
      ]
    : [
        [0.44, -0.16, 0.14, 0.174, coat],
        [0.61, -0.22, 0.104, 0.089, 0x271f19],
        [0.69, -0.25, 0.02, 0.018, 0x2c211b],
      ]
  head.loft(
    [
      [-0.16, 0, 0.018, 0.018, coat],
      [0.03, 0.02, 0.22, 0.25, coat],
      [0.21, -0.03, 0.197, 0.246, coat],
      ...snout,
    ],
    0.018,
  )
  if (moose) {
    head.loft(
      [
        [-0.115, 0.103, 0.104, 0.16, 0x412c21],
        [-0.256, 0.138, 0.066, 0.145, 0x33201a],
        [-0.42, 0.137, 0.048, 0.095, 0x241612],
        [-0.58, 0.083, 0.012, 0.016, 0x211914],
      ],
      0.048,
      true,
    )
    // The lower jaw sits back under the pendulous upper lip.
    head.oval([0, -0.335, 0.41], [0.1, 0.07, 0.15], 0x3f2a20)
    head.oval([0, -0.372, 0.622], [0.118, 0.072, 0.092], 0x6a4a3a, 0.35)
  }
  for (const d of [-1, 1]) {
    if (moose) {
      // A wet eye set into the skull under a heavy lid. Specular supplies the catchlight.
      head.oval([d * 0.177, 0.032, 0.196], [0.027, 0.022, 0.031], 0x131111, 0, 0, 0.78, [14, 10])
      head.oval([d * 0.182, 0.049, 0.194], [0.031, 0.013, 0.037], coat, -0.12)
      head.oval([d * 0.113, -0.235, 0.655], [0.017, 0.042, 0.03], 0x1d1411, 0.25, -d * 0.5, 0.4)
    } else {
      head.oval([d * 0.19, 0.03, 0.2], [0.032, 0.03, 0.038], 0x131111, 0, 0, 0.92)
      head.oval([d * 0.218, 0.042, 0.213], [0.005, 0.006, 0.006], 0xe0dcdb)
      head.oval([d * 0.12, -0.212, 0.631], [0.026, 0.032, 0.042], 0x251915, 0, 0, 0.54)
    }
    head.oval([d * 0.246, 0.202, -0.06], [0.094, 0.219, 0.061], coat, 0.06, -d * 0.91)
    head.oval([d * 0.26, 0.214, -0.02], [0.064, 0.158, 0.04], 0x56362a, 0.06, -d * 0.91)
    if (fox) continue
    const point = (x: number, y: number, z: number): Point => [x * d, y, z]
    if (sheep) {
      const spiral: Point[] = [],
        radii = []
      for (let i = 0; i <= 22; i++) {
        const a = i * 0.284 - 0.34,
          r = 0.32 - i * 0.0077
        spiral.push(point(0.151 + 0.012 * i, Math.cos(a) * r - 0.04, 0.075 - Math.sin(a) * r))
        radii.push(0.111 - 0.0049 * i)
      }
      head.sweep(spiral, radii, 0xb79a70, 34)
    } else if (moose) {
      head.sweep(
        [point(0.12, 0.15, 0.07), point(0.33, 0.244, 0.02), point(0.56, 0.365, -0.03)],
        [0.06, 0.045, 0.079],
        horn,
      )
      // A scooped blade with irregular fingers extending past its outer rim.
      head.sweep(
        [
          point(0.65, 0.55, -0.429),
          point(0.625, 0.47, -0.306),
          point(0.567, 0.402, -0.085),
          point(0.557, 0.396, 0.11),
          point(0.576, 0.446, 0.246),
          point(0.6, 0.51, 0.295),
        ],
        [0.012, 0.139, 0.189, 0.168, 0.104, 0.008],
        0xa48260,
        0,
        0.2,
        point(-0.84, 0.56, 0),
      )
      for (let j = 0; j < 8; j++) {
        const z = j * 0.089 - 0.37,
          x = 0.651 + 0.039 * Math.cos(7 * z)
        const y = 0.508 + z * z * 0.41
        head.sweep(
          [
            point(x - 0.067, y - 0.101, z * 0.86),
            point(x, y, z),
            point(x + 0.058, y + 0.112, z * 1.12),
            point(x + 0.085, y + 0.21 + 0.057 * Math.sin(2 * j + d), z * 1.35),
          ],
          [0.043, 0.04, 0.024, 0.002],
          0xc2a77b,
        )
      }
      head.sweep(
        [point(0.31, 0.24, 0.025), point(0.385, 0.31, 0.24), point(0.361, 0.51, 0.45)],
        [0.051, 0.043, 0.004],
        horn,
      )
      head.sweep(
        [point(0.38, 0.31, 0.22), point(0.482, 0.42, 0.33), point(0.489, 0.56, 0.36)],
        [0.033, 0.021, 0.003],
        horn,
      )
    } else {
      // Rounded, dark velvet beams, crown and forward brow shovel.
      const velvet = 0x785339
      head.sweep(
        [
          point(0.13, 0.135, 0.055),
          point(0.246, 0.352, -0.158),
          point(0.407, 0.69, -0.317),
          point(0.442, 0.909, -0.213),
          point(0.396, 1.064, 0.095),
          point(0.358, 1.19, 0.222),
        ],
        [0.051, 0.044, 0.038, 0.033, 0.024, 0.009],
        velvet,
        0,
        0.03,
      )
      for (let i = 0; i < 4; i++) {
        const z = -0.284 + i * 0.1
        head.sweep(
          [
            point(0.421, 0.795 + i * 0.081, z),
            point(0.46 + i * 0.029, 1.019 + i * 0.048, z - 0.044),
            point(0.457 + i * 0.037, 1.126 + i * 0.058, z + 0.021),
          ],
          [0.028, 0.021, 0.007],
          velvet,
          0,
          0.03,
        )
      }
      head.sweep(
        [point(0.214, 0.29, -0.106), point(0.278, 0.357, 0.16), point(0.234, 0.539, 0.38)],
        [0.033, 0.026, 0.007],
        velvet,
        0,
        0.03,
      )
      if (d === 1)
        head.sweep(
          [
            point(0.134, 0.175, 0.037),
            point(0.094, 0.159, 0.312),
            point(0.043, 0.164, 0.537),
            point(0.052, 0.253, 0.603),
          ],
          [0.033, 0.046, 0.093, 0.008],
          velvet,
          0,
          0.03,
          point(1, 0, 0),
        )
    }
  }
  return { trunk, head }
}

function hoof(front: boolean, s: Mammal) {
  const upper = new Coat(),
    lower = new Coat(),
    paw = new Coat()
  const h = s === 'sheep' ? 0xe7decd : s === 'caribou' ? 0x644737 : 0x4c392e
  const sock = s === 'sheep' || s === 'caribou' ? 0xded5c2 : 0x968572
  upper.loft(
    [
      [0.33, 0, 0.01, 0.01, h],
      [0.09, 0, 0.154, 0.231, h],
      [-0.22, front ? -0.034 : 0.09, 0.12, 0.156, h],
      [-0.57, 0, 0.06, 0.086, sock],
      [-0.72, 0, 0.058, 0.065, sock],
    ],
    0.024,
    true,
  )
  const moose = s === 'moose'
  const cannon: Parameters<Coat['loft']>[0] = moose
    ? [
        [-0.56, 0, 0.042, 0.046, sock],
        // Fetlock knuckle, then a pastern sloping forward into the coronet.
        [-0.645, 0.004, 0.05, 0.056, sock],
        [-0.715, 0.043, 0.056, 0.06, h],
      ]
    : [
        [-0.58, 0, 0.042, 0.046, sock],
        [-0.715, 0.041, 0.062, 0.067, h],
      ]
  lower.loft(
    [[0.05, 0, 0.028, 0.028, h], [0, 0, 0.069, 0.084, sock], [-0.19, front ? 0 : -0.09, 0.055, 0.06, sock], ...cannon],
    0,
    true,
  )
  for (const sign of [-1, 1]) {
    if (!moose) {
      paw.oval([sign * 0.037, -0.041, 0.083], [0.039, 0.061, 0.091], 0x302820, 0.37, -sign * 0.06, 0.28)
      continue
    }
    // Two claws parted by a cleft, with a small dewclaw behind each. The
    // ground clips the low side of each claw into a flat sole.
    paw.oval([sign * 0.031, -0.058, 0.074], [0.028, 0.04, 0.085], 0x2a231d, 0.56, -sign * 0.05, 0.3)
    paw.oval([sign * 0.026, 0.018, -0.042], [0.012, 0.02, 0.014], 0x231c18, -0.45, -sign * 0.2, 0.3, [8, 6])
  }
  return { upper, lower, paw }
}

// Geometry is shared among animals. Only the joints have per-animal state.
export function buildParts(s: Mammal) {
  const bear = s === 'bear'
  const grizz = bear ? grizzly() : undefined
  const body = grizz ?? ungulate(s)
  const limbs = [false, true].map((front) => {
    const leg = bear ? bearLeg(front) : hoof(front, s)
    return [leg.upper.geometry(), leg.lower.geometry(), leg.paw.geometry()]
  })
  const headParts = grizz ? [grizz.jaw.geometry(), grizz.teeth.geometry()] : []
  return [body.trunk.geometry(), body.head.geometry(), ...limbs.flat(), ...headParts, Coat.contactPlane()]
}

// The 72 m directional shadow map cannot resolve individual toes. The soft
// occlusion underneath them follows the same tangent plane as the leg solver.
function contactShadow(geometry: T.BufferGeometry, width: number, bear: boolean) {
  const feet = Array.from({ length: 4 }, (_, i) => new T.Vector3(i % 2 ? width : -width, 0, 0))
  const material = new T.ShaderMaterial({
    fog: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: { feet: { value: feet }, radius: { value: bear ? 0.195 : 0.136 } },
    vertexShader: `
      varying vec2 ground;
      void main(){
        ground = position.xz;
        vec4 mvPosition = modelViewMatrix * vec4(position,1.);
        gl_Position = projectionMatrix * mvPosition;
      }`,
    fragmentShader: `
      varying vec2 ground;
      uniform vec3 feet[4];
      uniform float radius;
      void main(){
        vec2 belly = ground * vec2(1.65,.91);
        float shade = .29 * exp(-2.6*dot(belly,belly));
        for (int i=0;i<4;i++) {
          vec2 offset = (ground - feet[i].xy) * vec2(1.,.73) / radius;
          shade += feet[i].z * .63 * exp(-1.56*dot(offset,offset));
        }
        gl_FragColor = vec4(.024,.018,.016,min(.79,shade));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.position.y = 0.009
  return { mesh, feet }
}

export function anatomy(s: Mammal, parts: T.BufferGeometry[]) {
  const bear = s === 'bear'
  const texture = grainTexture(),
    materials: T.Material[] = []
  const hip = bear ? 0.855 : 1.49,
    reach = bear ? 0.53 : 0.737
  const thigh = bear ? 0.425 : 0.704,
    shin = bear ? 0.346 : 0.7
  const ankle = bear ? 0.088 : 0.097
  // Moose and bear feet stay planted through the sway and at any scale. The
  // smaller species keep their older stance until they get the same review.
  const planted = bear || s === 'moose'
  return {
    dispose() {
      for (const g of parts) g.dispose()
      for (const m of materials) m.dispose()
      texture.dispose()
    },
    rig() {
      const root = new T.Group(),
        back = new T.Group()
      const motion = new T.Vector4()
      const material = underfur(texture, motion)
      const width = bear ? 0.221 : 0.177
      const shadow = contactShadow(parts[parts.length - 1], width, bear)
      root.add(shadow.mesh)
      materials.push(material, shadow.mesh.material)
      let fine = false
      const mesh = (parent: T.Object3D, part: number, x = 0, y = 0, z = 0) => {
        const m = new T.Mesh(parts[part], material)
        m.position.set(x, y, z)
        m.castShadow = m.receiveShadow = true
        parent.add(m)
        // Set the shared range at draw time, not pose time. Another instance
        // may be farther away. Individual fibres are subpixel on the shadow map.
        const geometry = parts[part]
        m.onBeforeShadow = () => geometry.setDrawRange(0, geometry.userData.skin)
        m.onBeforeRender = () => geometry.setDrawRange(0, fine ? Infinity : geometry.userData.skin)
        return m
      }
      root.add(back)
      const torso = mesh(back, 0, 0, -hip, reach)
      const neck = mesh(torso, 1, 0, bear ? 1.046 : 1.946, bear ? 0.759 : 1.057)
      const chin = bear ? mesh(neck, 8, 0, -0.181, 0.212) : undefined
      const teeth = bear ? mesh(neck, 9) : undefined
      const legs = [0, 1, 2, 3].map((i) => {
        const f = i >> 1,
          side = i % 2 ? 1 : -1,
          part = 2 + f * 3
        const upper = mesh(f ? torso : root, part, side * width, hip, f ? reach : -reach)
        const lower = mesh(upper, part + 1, 0, -thigh)
        const paw = mesh(lower, part + 2, 0, -shin)
        // Roll the leg plane last, about the parent, to cancel the trunk's sway.
        if (planted) upper.rotation.order = 'ZXY'
        return { upper, lower, paw, side, f, foot: shadow.feet[i] }
      })
      const size = { bear: 1, moose: 1, caribou: 0.663, sheep: 0.49, fox: 0.246 }[s]
      return {
        root,
        pose(b: Behavior, time: number, scale: number, detail: boolean) {
          fine = detail
          // One stride cycle per scaled stride length, so planted feet keep ground speed.
          const a = b.stride / (size * (planted ? scale : 1)),
            gait = smooth(0, 1, b.speed),
            gallop = smooth(4, 9, b.speed)
          const pant = Math.sin(time * 3 + b.nerve * 7),
            up = b.rise
          const fall = b.action === 'dead' ? smooth(0, 0.6, b.age) : 0
          shadow.mesh.visible = !fall
          const charge = b.action === 'charge' || b.action === 'bluff'
          const bob = gait * (0.021 * Math.sin(a * 2) + gallop * 0.06 * Math.sin(a))
          const sway = gait * (1 - gallop) * Math.sin(a - 0.5)
          const wet = bear ? smooth(15, 3, bank(root.position.x, root.position.z)) : 0
          motion.set(
            0.014 * sway,
            gait * (0.012 * Math.sin(a * 2 - 1.1) + 0.022 * gallop * Math.sin(a - 0.8)),
            wet,
            root.position.y,
          )
          material.color.setScalar(0.78 + b.nerve * 0.46)
          root.scale.setScalar(scale * size)
          back.position.set(0.037 * sway, hip + bob + pant * 0.007, -reach)
          back.rotation.z = sway * 0.052
          back.rotation.x = -up * 1.24 + gallop * Math.sin(a + 0.3) * 0.115
          neck.rotation.x =
            up * 1.08 +
            0.014 * pant -
            0.032 * gait * Math.sin(a * 2 - 0.55) +
            (b.action === 'graze' ? 0.36 + 0.102 * pant : charge ? -0.135 : 0.05)
          neck.rotation.y = b.alert ? 0 : 0.17 * Math.sin(time * 1.37 + b.nerve * 11)
          if (chin)
            chin.rotation.x = charge
              ? 0.61 + 0.109 * pant
              : b.action === 'warn'
                ? 0.45 * (1 - smooth(0.26, 0.36, b.age))
                : -0.082 + 0.023 * pant
          if (chin && teeth) teeth.visible = chin.rotation.x > 0.12
          const contact = 0.56 - 0.32 * gallop
          const stride = 1.3 + 3.5 * smooth(0, 12, b.speed)
          const extent = Math.min((thigh + shin) * 0.66, (stride * contact) / 2)
          for (const { upper, lower, paw, side, f, foot } of legs) {
            // Walk, diagonal trot and then a staggered gallop. Advance the foot
            // backwards at ground speed during stance, easing it over the return.
            const offset =
              (side === 1 ? Math.PI : 0) * (1 - 0.84 * gallop) + f * (1.61 + 1.39 * smooth(1, 4, b.speed))
            const phase = ((a + offset) / (2 * Math.PI)) % 1
            const swing = Math.max(0, (phase - contact) / (1 - contact))
            const lift = gait * Math.sin(Math.PI * swing) ** 2
            const z = gait * extent * (swing ? -Math.cos(Math.PI * swing) : 1 - (2 * phase) / contact)
            foot.y = (f ? reach : -reach) + z + 0.08
            foot.z = (1 - lift) * (1 - up * f)
            const shoulder = f
              ? bob +
                pant * 0.007 +
                upper.position.x * Math.sin(back.rotation.z) -
                2 * reach * Math.sin(back.rotation.x) * (1 - up)
              : bob
            const drop = hip - ankle + shoulder - lift * (0.134 + gallop * 0.162)
            // Solve in the sagittal plane. Fore wrists fold back, hocks forward.
            const vertical = Math.min(drop, Math.sqrt((thigh + shin) ** 2 - z ** 2))
            const distance = Math.hypot(vertical, z)
            const fold =
              (f ? 1 : -1) *
              Math.acos(Math.min(1, (distance ** 2 - thigh ** 2 - shin ** 2) / (2 * thigh * shin)))
            upper.position.y = hip + (f ? 0 : bob) - (drop - vertical)
            // The sway carries the hips and shoulders sideways. Lean each leg back under it so the
            // foot stays on its track, and undo the trunk roll on the shoulders.
            if (planted) {
              if (!f) upper.position.x = side * width + back.position.x
              upper.rotation.z = -Math.asin(back.position.x / vertical) - (f ? back.rotation.z : 0)
            }
            upper.rotation.x =
              (f ? -back.rotation.x * (1 - up) : 0) -
              Math.atan2(z, vertical) -
              Math.atan2(shin * Math.sin(fold), thigh + shin * Math.cos(fold)) +
              (f ? up * 0.87 : 0)
            lower.rotation.x = fold + (f ? up * 0.38 : 0)
            paw.rotation.x =
              -(upper.rotation.x + lower.rotation.x + f * back.rotation.x) * (1 - up) + lift * 0.36
          }
          root.rotation.z += fall * 1.54
          root.position.y += fall * 0.4 * scale * size
        },
      }
    },
  }
}
