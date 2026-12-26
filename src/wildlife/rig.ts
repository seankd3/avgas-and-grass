import * as T from 'three'
import { bank, smooth } from '../land'
import { bearLeg, grizzly } from './bear'
import { type Behavior, type Mammal } from './behavior'
import { Coat, grainTexture, underfur, type Point } from './coat'

export function quadruped(s: Mammal, trunk = new Coat(), head = new Coat()) {
  const moose = s === 'moose',
    sheep = s === 'sheep',
    fox = s === 'fox'
  const coat = fox ? 0xb8531e : sheep ? 0xeae6da : moose ? 0x493326 : 0x74513d
  const neck = moose ? 0x37251d : sheep ? 0xe1dccd : fox ? 0xc15e27 : 0xd2c5ab,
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
        const rump = smooth(-0.73, -0.99, p.z + 0.08 * n.y)
        const bib = smooth(0.42, 0.89, p.z) * smooth(0.84, -0.26, n.y)
        const belly = smooth(-0.32, -0.69, n.y)
        c.multiplyScalar(1 - 0.61 * Math.exp(-((n.y + 0.28) ** 2) * 46))
        c.lerp(new T.Color(0xe5dccc), Math.max(rump, bib, belly))
      }
      if (moose) c.multiplyScalar(0.81 + 0.19 * n.y)
      if (fox) c.lerp(new T.Color(0xe6d4b4), smooth(-0.12, -0.7, n.y) * smooth(-0.91, 0.48, p.z))
    },
    false,
    { density: fox ? 0.71 : s === 'caribou' ? 0.83 : moose ? 0.98 : 1 },
  )
  if (fox) {
    // Build the brush tip-first so its guard hairs lie away from the rump.
    trunk.loft(
      [
        [-2.49, 0.68, 0.009, 0.012, 0xfaf4de],
        [-2.32, 0.643, 0.143, 0.155, 0xf1e8d1],
        [-2.17, 0.683, 0.194, 0.22, 0xe6d8bb],
        [-2.09, 0.718, 0.22, 0.244, 0x5b3424],
        [-1.81, 0.89, 0.235, 0.281, 0xaa481b],
        [-1.5, 1.16, 0.197, 0.246, 0x983a17],
        [-1.22, 1.41, 0.119, 0.18, coat],
        [-0.96, 1.51, 0.098, 0.128, coat],
      ],
      0.109, false, undefined, false, { sides: 16, density: 0.78 },
    )
  }
  if (s === 'caribou') {
    trunk.loft(
      [
        [1.93, 1.047, 0.151, 0.132, neck],
        [1.68, 0.992, 0.184, 0.171, 0xe9dfc8],
        [1.43, 0.873, 0.164, 0.201, 0xe1d6bb],
        [1.21, 0.773, 0.072, 0.113, 0xc9b99b],
        [1.12, 0.722, 0.01, 0.015, 0xbaa586],
      ],
      0.105, true, undefined, false, { sides: 16 },
    )
  }
  // A moose's long nose droops past a shorter lower jaw.
  const snout: Parameters<Coat['loft']>[0] = moose
    ? [
        [0.44, -0.15, 0.13, 0.166, coat],
        [0.58, -0.2, 0.144, 0.174, 0x6c4b3b],
        [0.67, -0.26, 0.132, 0.16, 0x735140],
        [0.72, -0.31, 0.03, 0.03, 0x2c211b],
      ]
    : fox ? [
        [0.33, -0.056, 0.143, 0.148, coat],
        [0.47, -0.084, 0.096, 0.092, 0xe9ba87],
        [0.635, -0.097, 0.061, 0.058, 0x44332b],
      ] : [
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
    false,
    (p, n, c) => {
      if (fox) c.lerp(new T.Color(0xf2dfbf), smooth(-0.05, -0.56, n.y))
    },
  )
  if (fox) head.oval([0, -0.084, 0.634], [0.065, 0.052, 0.053], 0x181418, 0, 0, 0.86, [12, 8])
  if (moose) {
    head.loft(
      [
        [-0.115, 0.103, 0.104, 0.16, 0x412c21],
        [-0.256, 0.138, 0.066, 0.145, 0x33201a],
        [-0.47, 0.164, 0.057, 0.103, 0x241612],
        [-0.697, 0.109, 0.012, 0.019, 0x211914],
      ],
      0.071,
      true,
    )
    // The lower jaw sits back under the pendulous upper lip.
    head.oval([0, -0.335, 0.41], [0.1, 0.07, 0.15], 0x3f2a20)
    head.oval([0, -0.372, 0.622], [0.118, 0.072, 0.092], 0x54352a, 0.35, 0, 0.39)
  }
  for (const d of [-1, 1]) {
    const point = (x: number, y: number, z: number): Point => [x * d, y, z]
    if (fox) {
      head.sweep(
        [point(0.139, 0.132, 0), point(0.198, 0.314, -0.04), point(0.245, 0.51, -0.088)],
        [0.134, 0.098, 0.005], 0x271c1c, 0, 0, [0, 0, 1],
      )
      head.sweep(
        [point(0.145, 0.179, 0.026), point(0.19, 0.31, -0.015), point(0.229, 0.441, -0.053)],
        [0.089, 0.067, 0.003], 0xcba98b, 0, 0, [0, 0, 1],
      )
      head.oval(point(0.14, 0.044, 0.307), [0.039, 0.034, 0.038], 0xb2752b, 0, d * 0.25, 0.78, [14, 9])
      head.oval(point(0.157, 0.045, 0.332), [0.013, 0.027, 0.014], 0x100d0b, 0, 0, 1, [12, 8])
      continue
    }
    // Wet corneas and raised lids catch light from the scene as the head turns.
    head.oval(point(0.198, 0.026, 0.203), [0.027, 0.026, 0.037], 0x21140e, 0, 0, 1, [16, 10])
    head.oval(point(0.191, 0.055, 0.198), [0.034, 0.018, 0.053], coat, -0.12, 0, 0, [12, 8])
    if (moose) {
      head.oval(point(0.16, 0.089, 0.194), [0.059, 0.04, 0.116], 0x362116, 0.27)
      head.oval(point(0.119, -0.235, 0.655), [0.022, 0.042, 0.034], 0x1d1411, 0.25, -d * 0.5, 0.67, [12, 8])
    } else {
      head.oval(point(0.081, -0.212, 0.617), [0.026, 0.032, 0.042], 0x251915, 0, 0, 0.64, [12, 8])
    }
    head.oval(point(0.246, 0.202, -0.06), [0.094, 0.219, 0.061], coat, 0.06, -d * 0.91)
    head.oval(point(0.26, 0.214, -0.02), [0.064, 0.158, 0.04], 0x56362a, 0.06, -d * 0.91)
    if (sheep) {
      const spiral: Point[] = [],
        radii = []
      for (let i = 0; i <= 22; i++) {
        const a = i * 0.294 - 0.34,
          r = 0.343 - i * 0.0083
        spiral.push(point(0.151 + 0.012 * i, Math.cos(a) * r - 0.04, 0.075 - Math.sin(a) * r))
        radii.push(0.118 - 0.0052 * i)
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
      // Each root starts inside the blade. The rear tines rake back,
      // while the shorter front fingers curl in toward the brow.
      const fingers = [
        [0.63, 0.49, -0.34, 0.75, 0.79, -0.59],
        [0.612, 0.46, -0.26, 0.836, 0.834, -0.41],
        [0.59, 0.426, -0.174, 0.874, 0.779, -0.261],
        [0.567, 0.402, -0.08, 0.887, 0.855, -0.115],
        [0.56, 0.391, 0.012, 0.83, 0.761, 0.031],
        [0.557, 0.396, 0.102, 0.802, 0.797, 0.153],
        [0.563, 0.418, 0.183, 0.724, 0.693, 0.283],
        [0.579, 0.455, 0.255, 0.669, 0.661, 0.417],
      ]
      for (const [x, y, z, tx, ty, tz] of fingers) {
        const dx = tx - x,
          dy = ty - y,
          dz = tz - z
        head.sweep(
          [
            point(x, y, z),
            point(x + 0.42 * dx + 0.032, y + 0.38 * dy + 0.014, z + 0.28 * dz),
            point(x + 0.8 * dx + 0.01, y + 0.76 * dy - 0.012, z + 0.72 * dz),
            point(tx - 0.025, ty + 0.017 * d, tz),
          ],
          [0.055, 0.039, 0.022, 0.002],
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
      if (d === 1) {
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
        for (let i = -1; i <= 1; i++)
          head.tine(point(0.044, 0.171 + i * 0.039, 0.523), point(0.04, 0.19 + i * 0.113, 0.718 - i * i * 0.04),
            0.029, 0.003, velvet, 0.03)
      }
    }
  }
  return { trunk, head }
}

function legParts(front: boolean, s: Mammal) {
  const upper = new Coat(),
    lower = new Coat(),
    paw = new Coat()
  const fox = s === 'fox'
  const h = fox ? 0xa74b20 : s === 'sheep' ? 0xe7decd : s === 'caribou' ? 0x644737 : 0x4c392e
  const sock = fox ? 0x211918 : s === 'moose' ? 0x30231e : 0xded5c2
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
  if (fox) {
    paw.oval([0, -0.035, 0.057], [0.096, 0.061, 0.124], sock, 0, 0, 0, [10, 7])
    for (const i of [-1.5, -0.5, 0.5, 1.5])
      paw.oval([i * 0.043, -0.057, 0.162 - i * i * 0.013], [0.032, 0.039, 0.059], 0x191314, 0, 0, 0, [8, 5])
    return { upper, lower, paw }
  }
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
  const body = grizz ?? quadruped(s)
  const limbs = [false, true].map((front) => {
    const leg = bear ? bearLeg(front) : legParts(front, s)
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

// Both detail levels use the same rest pose before animation.
export function proportions(s: Mammal) {
  return s === 'bear'
    ? { size: 1, width: 0.221, reach: 0.53, headY: 1.046, headZ: 0.759, thigh: 0.425, shin: 0.346 }
    : {
        size: { moose: 1, caribou: 0.663, sheep: 0.49, fox: 0.246 }[s],
        width: 0.177, reach: 0.737, headY: 1.946, headZ: 1.057, thigh: 0.704, shin: 0.7,
      }
}

/** Joint heights in rig units, before `size`. */
export const joints = (s: Mammal) => (s === 'bear' ? { hip: 0.855, ankle: 0.088 } : { hip: 1.49, ankle: 0.097 })

/** Where an animal is in its stride, in radians. The legs of a bigger one take longer steps. */
export const cycle = (s: Mammal, stride: number, scale: number) => stride / (proportions(s).size * scale)

/** Metres in a stride and the share of it a foot stays down: only as far as its leg can follow the ground. */
export function step(speed: number, leg: number) {
  const stride = 1.3 + 3.5 * smooth(0, 12, speed)
  return { stride, contact: Math.min(0.56 - 0.32 * smooth(4, 9, speed), (2 * 0.66 * leg) / stride) }
}

/** How far each leg runs ahead in the stride. `side` is -1 or 1, `f` 1 in front. */
export const beat = (side: number, f: number, speed: number) =>
  (side === 1 ? Math.PI : 0) * (1 - 0.84 * smooth(4, 9, speed)) + f * (1.61 + 1.39 * smooth(1, 4, speed))

/** Calls back for each foot that comes down between two strides, in metres right and ahead of the body. */
export function footfalls(b: Behavior, before: number, scale: number, land: (right: number, ahead: number) => void) {
  const s = b.species as Mammal, { size, width, reach, thigh, shin } = proportions(s)
  const from = cycle(s, before, scale), to = cycle(s, b.stride, scale), turn = 2 * Math.PI
  const { contact, stride } = step(b.speed, thigh + shin)
  for (let i = 0; i < 4; i++) {
    const f = i >> 1, side = i % 2 ? 1 : -1, offset = beat(side, f, b.speed)
    if (Math.floor((to + offset) / turn) <= Math.floor((from + offset) / turn)) continue
    land(side * width * size * scale, ((f ? reach : -reach) + stride * contact / 2) * size * scale)
  }
}

export function anatomy(s: Mammal, parts: T.BufferGeometry[]) {
  const bear = s === 'bear'
  const texture = grainTexture(),
    materials: T.Material[] = []
  const { size, width, reach, headY, headZ } = proportions(s)
  const { thigh, shin } = proportions(s)
  const { hip, ankle } = joints(s)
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
      const neck = mesh(torso, 1, 0, headY, headZ)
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
      return {
        root,
        pose(b: Behavior, time: number, scale: number, detail: boolean) {
          fine = detail
          // One stride cycle per scaled stride length, so planted feet keep ground speed.
          const a = cycle(s, b.stride, scale),
            gait = smooth(0, 1, b.speed),
            gallop = smooth(4, 9, b.speed)
          const pant = Math.sin(time * 3 + b.nerve * 7),
            up = b.rise
          const fall = b.action === 'dead' ? smooth(0, 0.6, b.age) : 0
          shadow.mesh.visible = !fall
          const charge = b.action === 'charge' || b.action === 'bluff'
          // Something out there: the head snaps up and holds still.
          const listen = b.action === 'listen'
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
          back.rotation.z = sway * (bear ? 0.068 : 0.052)
          back.rotation.x = -up * 1.24 + gallop * Math.sin(a + 0.3) * 0.115
          neck.rotation.x =
            up * 1.08 +
            0.014 * pant -
            0.032 * gait * Math.sin(a * 2 - 0.55) +
            (b.action === 'graze' ? 0.36 + 0.102 * pant : charge ? -0.135 : b.action === 'search' ? 0.24 : listen ? -0.17 * smooth(0, 0.35, b.age) : 0.05)
          neck.rotation.y = b.alert || listen ? 0 : 0.17 * Math.sin(time * 1.37 + b.nerve * 11)
          if (bear) {
            // Counter-roll against the loaded shoulder. The nose trails the stride,
            // then sweeps in short arcs while scenting. Leave the leg pivots alone.
            const sniff = b.action === 'graze' || b.action === 'search' ? Math.sin(2.2 * time + b.nerve * 5) : 0
            neck.rotation.z = -0.72 * back.rotation.z
            neck.rotation.y += 0.045 * sway + 0.105 * sniff
            neck.rotation.x += 0.035 * sniff + (charge ? 0.19 - 0.083 * gallop * Math.sin(a - 0.23) : 0)
            neck.position.y = headY - 0.024 * gait * Math.cos(2 * a - 0.7) - (charge ? 0.061 : 0)
          }
          if (chin)
            chin.rotation.x = charge
              ? 0.61 + 0.109 * pant
              : b.action === 'warn'
                ? 0.45 * (1 - smooth(0.26, 0.36, b.age))
                : -0.082 + 0.023 * pant
          if (chin && teeth) teeth.visible = chin.rotation.x > 0.12
          const { contact, stride } = step(b.speed, thigh + shin)
          const extent = (stride * contact) / 2
          for (const { upper, lower, paw, side, f, foot } of legs) {
            // Walk, diagonal trot and then a staggered gallop. Advance the foot
            // backwards at ground speed during stance, easing it over the return.
            const phase = ((a + beat(side, f, b.speed)) / (2 * Math.PI)) % 1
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
