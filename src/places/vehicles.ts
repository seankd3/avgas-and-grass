import * as T from 'three'
import { random } from '../land'
import { tarp } from './gear'
import { finish as f } from './materials'
import { black, cream, iron, red, sides, timber, Yard } from './yard'

// Rolled shoulder and wheel opening cut from the same side panel. Stations
// run fore-aft in metres. The inner return keeps daylight out of the arch.
function bedside(y: Yard, x: number, z: number, k: number, end: number, paint: number, finish: number) {
  const wheel = 1.68 * end
  const stations = [end > 0 ? -0.34 : -2.55]
  for (let i = 0; i <= 16; i++) stations.push(wheel - 0.51 * Math.cos((i * Math.PI) / 16))
  stations.push(end > 0 ? 2.52 : -0.39)
  const coords: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  for (const [i, u] of stations.entries()) {
    const arch = Math.sqrt(Math.max(0, 0.51 ** 2 - (u - wheel) ** 2))
    const bottom = Math.max(0.513, 0.402 + arch)
    const rows = [
      [0.71, bottom],
      [0.988, bottom],
      [1.006, 0.961],
      [1.002, 1.093],
      [0.968, 1.147],
      [0.881, 1.162],
      [0.844, 1.126],
      [0.844, Math.max(0.726, bottom)],
    ]
    for (const [j, [w, h]] of rows.entries()) {
      coords.push(k * w, h, u)
      uv.push((u - stations[0]) / (stations.at(-1)! - stations[0]), (h - 0.4) / 0.8)
      if (!i || !j) continue
      const b = i * rows.length + j,
        a = b - rows.length
      indices.push(...(k === 1 ? [a - 1, a, b, b, b - 1, a - 1] : [a - 1, b, a, b, a - 1, b - 1]))
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  y.shape(paint, geo, x, 0, z, finish)
}

// Mud thrown by each tyre, as small ragged flakes standing just off the
// lower side panel. Wet and dense around the lip of the arch, then a drier
// fan that thins with height and distance behind the wheel.
function spray(y: Yard, x: number, z: number, k: number, wheel: number, seed: number, amount: number) {
  const rng = random(seed)
  const wet: number[] = [],
    dry: number[] = []
  const cell = 0.028
  for (let u = wheel - 1.62; u < wheel + 0.75; u += cell) {
    if (u < -2.53 || u > 2.5 || (u > -0.4 && u < -0.33)) continue
    for (let h = 0.52; h < 0.95; h += cell) {
      const r = Math.hypot(u - wheel, h - 0.402)
      if (r < 0.548) continue
      const lift = (h - 0.52) / 0.43,
        back = wheel - u
      const rim = Math.max(0, 1 - (r - 0.548) / 0.2) ** 1.2
      const fan = back > 0.25 ? 1.5 * Math.exp(-(back - 0.45) / 0.65) * (1 - lift) ** 1.1 : 0
      const density = amount * Math.max(rim, Math.min(1, fan))
      if (rng() > density) continue
      const bottom = Math.max(0.513, 0.402 + Math.sqrt(Math.max(0, 0.51 ** 2 - (u - wheel) ** 2)))
      const side = 0.988 + (0.018 * (h - bottom)) / (0.961 - bottom) + 0.007 + rng() * 0.003
      const w = cell * (0.8 + rng() * 0.9),
        t = cell * (0.6 + rng() * 0.8)
      const a = u + (rng() - 0.5) * cell,
        b = h + (rng() - 0.5) * cell
      // Flakes stretch along the throw, tangent to the tyre. The width runs
      // a quarter turn from the length on every flake, so one winding per
      // side faces outward whichever way the throw points.
      const lean = Math.atan2(h - 0.402, u - wheel)
      const th = Math.cos(lean) * t,
        tu = -Math.sin(lean) * t
      const wh = (tu / t) * (w / 2),
        wu = (-th / t) * (w / 2)
      const quad = [
        [b - th - wh, a - tu - wu],
        [b - th + wh, a - tu + wu],
        [b + th + wh, a + tu + wu],
        [b + th - wh, a + tu - wu],
      ]
      const out = rim > fan * 0.7 || rng() < 0.3 ? wet : dry
      for (const i of k === 1 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2])
        out.push(k * side, quad[i][0], quad[i][1])
    }
  }
  for (const [color, coords] of [
    [0x564736, wet],
    [0x8d7e68, dry],
  ] as const) {
    if (!coords.length) continue
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
    const uv = new Float32Array((coords.length / 3) * 2)
    for (let i = 0; i < uv.length / 2; i++) uv.set([(coords[i * 3 + 2] + 2.6) / 5.2, coords[i * 3 + 1]], i * 2)
    geo.setAttribute('uv', new T.BufferAttribute(uv, 2))
    geo.setIndex(Array.from({ length: uv.length / 2 }, (_, i) => i))
    geo.computeVertexNormals()
    y.shape(color, geo, x, 0, z)
  }
}

// Flat quads laid on a pane. `at` maps (across, up) on the pane to the cab.
// Each quad is wound to face `facing`, the side it is seen from; UVs span
// the pane so a finish reads across the whole of it.
function onPane(
  y: Yard,
  at: (a: number, v: number) => T.Vector3,
  facing: T.Vector3,
  [w, h]: number[],
  quads: number[][][],
  color: number,
  tile = 0,
) {
  const coords: number[] = [],
    uv: number[] = []
  const [e1, e2] = [new T.Vector3(), new T.Vector3()]
  for (const quad of quads) {
    const corners = quad.map(([a, v]) => at(a, v))
    e1.subVectors(corners[1], corners[0])
    e2.subVectors(corners[2], corners[0])
    for (const i of e1.cross(e2).dot(facing) > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
      coords.push(...corners[i].toArray())
      uv.push(quad[i][0] / w + 0.5, quad[i][1] / h + 0.5)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(Array.from({ length: coords.length / 3 }, (_, i) => i))
  geo.computeVertexNormals()
  y.shape(color, geo, 0, 0, 0, tile)
}

// Road dust dried on a pane as small specks, so the glass reads as a
// surface while the cab stays visible between them.
function dust(
  y: Yard,
  at: (a: number, v: number) => T.Vector3,
  facing: T.Vector3,
  [w, h]: number[],
  density: (a: number, v: number) => number,
  seed: number,
) {
  const rng = random(seed)
  const quads: number[][][] = []
  const cell = 0.022
  for (let a = -w / 2 + cell / 2; a < w / 2; a += cell)
    for (let v = -h / 2 + cell / 2; v < h / 2; v += cell) {
      const thick = density(a, v)
      if (rng() > thick) continue
      // Specks grow where the film is thick until they close into a crust.
      const c = [a + (rng() - 0.5) * cell, v + (rng() - 0.5) * cell]
      const r = (0.003 + rng() * 0.004) * (1 + 1.4 * thick * thick),
        turn = rng() * Math.PI
      quads.push(
        [0, 1, 2, 3].map((i) => [
          c[0] + r * Math.cos(turn + (i * Math.PI) / 2),
          c[1] + r * Math.sin(turn + (i * Math.PI) / 2),
        ]),
      )
    }
  onPane(y, at, facing, [w, h], quads, 0x7f725f)
}

// 5.44 m long, 2.01 m across the body, 3.36 m wheelbase. Single cab,
// open box, nose toward +Z. Both trucks use the same stampings.
export function pickup(shell: Yard, near: Yard, x: number, z: number, abandoned = false) {
  const paint = abandoned ? 0xa7603d : 0x4f8580,
    finish = abandoned ? f.rust : f.paint
  const chrome = abandoned ? 0x807665 : 0xb5bab8
  shell.mud(x, z, 3.35, 7)
  shell.box(black, x, 0.48, z, 1.32, 0.23, 4.99)
  shell.box(paint, x, 0.842, z + 2.36, 1.89, 0.53, 0.37, finish)
  shell.box(paint, x, 0.842, z + 0.386, 1.89, 0.53, 1.44, finish)
  for (const k of sides) {
    shell.rod(iron, [x - 0.85, 0.401, z + k * 1.68], [x + 0.85, 0.401, z + k * 1.68], 0.085)
    for (const flap of [1.14, -2.22]) {
      near.box(black, x + 0.834 * k, 0.362, z + flap, 0.287, 0.37, 0.052)
      // Packed mud on the face toward the tyre, thickest at the bottom.
      near.box(0x3d3024, x + 0.834 * k, 0.27, z + flap + 0.029, 0.27, 0.19, 0.008)
      near.box(0x6c5d4a, x + 0.834 * k, 0.398, z + flap + 0.029, 0.25, 0.07, 0.006)
    }
    near.box(black, x + 0.72 * k, 0.837, z - 1.68, 0.167, 0.236, 1.02)
  }
  shell.box(iron, x, 0.867, z + 1.68, 1.38, 0.423, 1.1, f.paint)
  shell.box(paint, x, 1.11, z + 1.78, 1.81, 0.13, 1.51, finish).rotation.x = 0.042
  shell.box(0x413b35, x, 0.688, z - 1.472, 1.69, 0.11, 2.19, f.paint)
  shell.box(paint, x, 0.89, z - 2.55, 1.96, 0.52, 0.11, finish)
  // The windscreen is clear glass in a rubber gasket between narrow steel
  // pillars. A tinted band and road dust outside the two wiper arcs mark
  // the pane; through it the sun and the roof's shadow fall across the
  // dash, and the back and far door glass show beyond the bench.
  const rake = -0.44,
    [cos, sin] = [Math.cos(rake), Math.sin(rake)]
  // (across, up the glass, out of the glass) to the cab.
  const glass = (a: number, v: number, n: number) =>
    new T.Vector3(x + a, 1.41 + v * cos - n * sin, z + 0.874 + v * sin + n * cos)
  const screen = (yard: Yard, color: number, [a, v, n]: number[], [w, h, d]: number[], tile?: number) => {
    const pose = yard.box(color, 0, 0, 0, w, h, d, tile)
    pose.position.copy(glass(a, v, n))
    pose.rotation.x = rake
    return pose
  }
  for (const k of sides) {
    screen(shell, black, [0, k * 0.331, 0], [1.81, 0.046, 0.062])
    screen(shell, black, [k * 0.882, 0, 0], [0.046, 0.708, 0.062])
  }
  screen(near, 0x6f8a96, [0, 0.262, 0.012], [1.74, 0.092, 0.012], f.glass)
  dust(
    near,
    (a, v) => glass(a, v - 0.055, 0.02),
    new T.Vector3(0, -sin, cos),
    [1.73, 0.54],
    (a, v) => {
      const swept = Math.min(...sides.map((k) => Math.hypot(a - k * 0.36, v + 0.27))) - 0.6
      const rim = Math.max(0, 1 - Math.min(0.865 - Math.abs(a), 0.27 - Math.abs(v)) / 0.06)
      return Math.min(1, 0.03 + 0.85 * Math.min(1, Math.max(0, swept / 0.1)) + 0.35 * rim)
    },
    Math.round(x * 13 + z * 7),
  )
  // Dash and instrument hood under the glass, wheel and column, mirror,
  // and a bench against the back wall.
  shell.box(0x4a433b, x, 1.136, z + 0.79, 1.78, 0.058, 0.36)
  near.box(0x1d1c1c, x + 0.42, 1.19, z + 0.7, 0.5, 0.075, 0.17)
  near.box(0x3a3632, x, 1.12, z + 0.6, 1.76, 0.03, 0.04)
  const wheelGeo = new T.TorusGeometry(0.19, 0.016, 5, 20)
  near.shape(0x1b1a1a, wheelGeo, x + 0.42, 1.31, z + 0.47).rotation.x = -0.55
  near.rod(0x1b1a1a, [x + 0.42, 1.31, z + 0.47], [x + 0.42, 1.17, z + 0.72], 0.022)
  near.box(black, x, 1.665, z + 0.67, 0.24, 0.065, 0.025)
  shell.box(0x7a6250, x, 1.135, z - 0.09, 1.72, 0.06, 0.5)
  shell.box(0x7a6250, x, 1.27, z - 0.3, 1.72, 0.3, 0.11).rotation.x = -0.16
  // Back wall around the rear opening. Its pane faces out, so from inside
  // the cab the bed and hangar show through it.
  shell.box(paint, x, 1.149, z - 0.425, 1.85, 0.188, 0.09, finish)
  shell.box(paint, x, 1.721, z - 0.425, 1.85, 0.088, 0.09, finish)
  for (const k of sides) shell.box(paint, x + k * 0.838, 1.46, z - 0.425, 0.175, 0.435, 0.09, finish)
  near.shape(0xb2c0ca, new T.PlaneGeometry(1.5, 0.435), x, 1.46, z - 0.4995, f.glass).rotation.y = Math.PI
  // Rubber gasket lip around it on the cab side.
  for (const k of sides) {
    near.box(black, x, 1.46 + k * 0.205, z - 0.376, 1.5, 0.026, 0.01)
    near.box(black, x + k * 0.737, 1.46, z - 0.376, 0.026, 0.436, 0.01)
  }
  // A thinner film on the inside of the back glass, heavier along its foot.
  dust(
    near,
    (a, v) => new T.Vector3(x + a, 1.46 + v, z - 0.497),
    new T.Vector3(0, 0, 1),
    [1.48, 0.42],
    (a, v) => 0.12 + 0.6 * Math.max(0, -v / 0.21) ** 2,
    Math.round(x * 11 + z * 5) + 1,
  )
  const roof = new T.BoxGeometry(1.88, 0.096, 1.23, 10, 1, 6)
  const pos = roof.attributes.position
  for (let i = 0; i < pos.count; i++)
    pos.setY(i, pos.getY(i) - 0.06 * pos.getX(i) ** 4 - 0.34 * pos.getZ(i) ** 4)
  roof.computeVertexNormals()
  shell.shape(cream, roof, x, 1.799, z + 0.137, finish)
  near.box(black, x, 1.72, z + 0.13, 1.93, 0.025, 1.27)
  for (const k of sides) {
    const side = x + k * 0.95
    for (const end of sides) bedside(shell, x, z, k, end, paint, finish)
    near.rod(black, [x + k * 0.63, 1.168, z + 1.046], [x + k * 0.27, 1.238, z + 1.005], 0.014)
    near.rod(black, [x + k * 0.54, 1.229, z + 1.015], [x + k * 0.062, 1.233, z + 1.011], 0.016)
    near.box(iron, x + 0.87 * k, 1.098, z + 1.83, 0.033, 0.023, 1.29)
    near.box(0xe49136, x + 1.014 * k, 0.964, z + 2.367, 0.021, 0.067, 0.151)
    // Door sash above and below the pane, open between them.
    for (const v of [1.132, 1.729]) near.box(black, side - k * 0.051, v, z + 0.363, 0.051, 0.04, 0.721)
    const quarter = new T.BoxGeometry(0.042, 0.569, 0.339)
    const q = quarter.attributes.position
    for (let i = 0; i < q.count; i++) if (q.getZ(i) > 0) q.setZ(i, 0.172 - (q.getY(i) + 0.284) * 0.47)
    quarter.computeVertexNormals()
    near.shape(0xaec3cb, quarter, side - k * 0.047, 1.432, z + 0.855, f.glass)
    near.box(chrome, side, 1.169, z - 1.53, 0.15, 0.039, 2.04)
    // The door pane faces out only: from inside the cab you see through it.
    const pane = new T.PlaneGeometry(0.96, 0.562).rotateY((k * Math.PI) / 2)
    shell.shape(0xaec3cb, pane, side - k * 0.0165, 1.433, z + 0.196, f.glass)
    near.box(cream, side - k * 0.038, 1.425, z + 0.89, 0.098, 0.741, 0.071).rotation.x = -0.445
    near.box(paint, side - k * 0.021, 1.43, z - 0.34, 0.099, 0.64, 0.18, finish)
    near.box(black, side - k * 0.025, 1.44, z + 0.679, 0.049, 0.62, 0.031)
    near.box(black, side + k * 0.061, 0.922, z, 0.026, 0.026, 5.06)
    near.box(chrome, side + k * 0.062, 1.045, z, 0.022, 0.016, 5.06, f.chrome)
    for (const edge of [-0.366, 1.076])
      near.box(black, side + k * 0.064, 0.837, z + edge, 0.035, 0.604, 0.016)
    near.box(chrome, side + k * 0.107, 0.498, z + 0.17, 0.165, 0.062, 1.893)
    near.box(cream, side - k * 0.05, 1.135, z + 0.263, 0.159, 0.067, 1.377)
    near.box(cream, side + k * 0.066, 0.983, z, 0.021, 0.109, 5.06, finish)
    near.box(chrome, side + k * 0.09, 1.057, z - 0.18, 0.043, 0.038, 0.18)
    near.box(iron, side + k * 0.12, 1.254, z + 0.66, 0.345, 0.028, 0.04)
    near.box(chrome, side + k * 0.262, 1.339, z + 0.66, 0.139, 0.223, 0.086)
    near.box(0xb31f0e, side - k * 0.1, 0.956, z - 2.619, 0.19, 0.289, 0.047)
    for (const end of sides) {
      const wheel = z + 1.68 * end
      // Rounded shoulders, recessed steel wheel and a separate rolled lip.
      const tire = new T.LatheGeometry(
        [
          [0.183, -0.132],
          [0.307, -0.143],
          [0.378, -0.117],
          [0.401, -0.088],
          [0.401, 0.088],
          [0.378, 0.117],
          [0.307, 0.143],
          [0.183, 0.132],
          [0.183, -0.132],
        ].map(([r, a]) => new T.Vector2(r, a)),
        28,
      )
      // Settle the tread onto the gravel: a flat contact patch and a
      // sidewall that bulges just above it.
      const p = tire.attributes.position
      for (let i = 0; i < p.count; i++) {
        const load = Math.max(0, (-p.getX(i) - 0.3) / 0.101) ** 2
        p.setXY(i, p.getX(i) - 0.017 * load, p.getY(i) * (1 + 0.075 * load))
      }
      tire.computeVertexNormals()
      shell.shape(0x242325, tire, x + k * 0.862, 0.411, wheel).rotation.z = Math.PI / 2
      spray(near, x, z, k, 1.68 * end, Math.round(x * 31 + z * 17) + 5 * k + end, abandoned ? 0.55 : 0.9)
      if (!abandoned) shell.mud(x + k * 0.86, wheel - 0.95, 0.62, 1.15)
      for (let i = 0; i < 32; i++) {
        const a = (i * Math.PI) / 16
        near.box(
          0x19191a,
          x + k * 0.862,
          0.411 + 0.398 * Math.sin(a),
          wheel + 0.398 * Math.cos(a),
          0.215,
          0.037,
          0.031,
        ).rotation.x = -a
      }
      const rim = (c: number, r: number, a: number, b: number) =>
        near.rod(
          c,
          [x + k * a, 0.411, wheel],
          [x + k * b, 0.411, wheel],
          r,
          r,
          24,
          c === chrome ? f.chrome : f.plain,
        )
      rim(chrome, 0.206, 0.73, 1.009)
      rim(iron, 0.169, 1.009, 1.013)
      rim(chrome, 0.123, 1.013, 1.021)
      rim(iron, 0.068, 1.021, 1.073)
      for (let j = 0; j < 8; j++) {
        const a = (j * Math.PI) / 4
        for (const r of [0.093, 0.15]) {
          const h = 0.411 + r * Math.sin(a),
            u = wheel + r * Math.cos(a)
          near.rod(
            r < 0.1 ? chrome : black,
            [x + k * 1.01, h, u],
            [x + k * (r < 0.1 ? 1.046 : 1.017), h, u],
            0.016,
            0.016,
            6,
          )
        }
      }
      const path = new T.CatmullRomCurve3(
        Array.from({ length: 17 }, (_, i) => {
          const a = 0.205 + (i * (Math.PI - 0.41)) / 16
          return new T.Vector3(0, 0.402 + 0.507 * Math.sin(a), 0.507 * Math.cos(a))
        }),
      )
      near.shape(paint, new T.TubeGeometry(path, 16, 0.026, 5, false), x + k * 0.996, 0, wheel, finish)
    }
    near.box(chrome, x, 0.51, z + k * 2.62, 2.09, 0.195, 0.18, f.chrome)
    near.box(0x61532d, x, 0.478, z + k * 2.725, 0.34, 0.153, 0.023)
    near.box(chrome, x + k * 0.764, 0.903, z + 2.554, 0.43, 0.34, 0.045, f.chrome)
    for (const j of sides)
      near.box(0xf4e8bc, x + k * 0.761 + j * 0.096, 0.946, z + 2.588, 0.166, 0.157, 0.038, f.lens)
    near.box(0xda7018, x + k * 0.761, 0.79, z + 2.589, 0.338, 0.062, 0.037)
  }
  near.box(black, x, 0.869, z + 2.547, 1.107, 0.476, 0.053)
  for (let i = 0; i < 6; i++)
    near.box(chrome, x, 0.685 + i * 0.072, z + 2.582, 1.079, 0.023, 0.025, f.chrome)
  for (let i = -4; i <= 4; i++) near.box(iron, x + i * 0.116, 0.879, z + 2.577, 0.011, 0.427, 0.012)
  near.box(black, x, 0.517, z + 2.715, 1.91, 0.049, 0.016)
  near.box(black, x, 1.047, z - 2.615, 0.26, 0.083, 0.026)
  near.box(chrome, x, 1.057, z - 2.634, 0.211, 0.024, 0.023, f.chrome)
  for (let i = -5; i <= 5; i++) near.box(iron, x + i * 0.127, 0.753, z - 1.438, 0.034, 0.019, 2.061)
  near.rod(iron, [x - 0.624, 0.384, z - 1.73], [x - 0.734, 0.349, z - 2.742], 0.047)
  if (abandoned) {
    tarp(near, x, 1.263, z - 1.439, 1.78, 1.86)
    near.rod(timber, [x - 0.54, 1.08, z - 2.8], [x + 0.63, 1.51, z - 0.65], 0.115)
  }
  shell.solid(x, z, 2.1, 1.17, 5.44)
  shell.solid(x, z + 0.257, 1.9, 0.672, 1.52, 1.17)
}

/** `far` takes the parts that make its shape from a distance. */
export function runabout(y: Yard, x: number, z: number, snow: boolean, broken = false, far = y, paint = snow ? red : 0x506539) {
  far.box(iron, x, 0.43, z, 1.87, 0.35, 0.77)
  if (broken) {
    y.box(0x923628, x + 1.07, 0.992, z, 0.97, 0.228, 0.882, f.rust).rotation.z = 1.03
    y.box(iron, x + 0.44, 0.646, z, 0.49, 0.376, 0.59, f.rust)
    for (let j = -2; j < 3; j++) y.box(black, x + 0.416 + j * 0.077, 0.763, z, 0.032, 0.24, 0.641)
    y.box(black, x - 0.15, 0.06, z + 0.87, 1.59, 0.091, 0.16).rotation.y = 0.22
    y.solid(x - 0.15, z + 0.87, 1.6, 0.12, 0.49)
  } else far.box(paint, x + 0.55, 0.68, z, 1.07, 0.47, 0.85, f.paint).rotation.z = -0.24
  far.box(black, x - 0.38, 0.692, z, 1.26, 0.199, 0.54)
  if (!broken) y.box(cream, x + 1.078, 0.656, z, 0.045, 0.156, 0.356)
  y.box(iron, x - 0.794, 0.849, z, 0.679, 0.063, 0.932)
  for (let i = -2; i <= 2; i++) y.box(black, x - 0.784 + i * 0.115, 0.913, z, 0.029, 0.068, 0.916)
  if (snow && !broken)
    y.box(0xa9cbd4, x + 0.369, 0.965, z, 0.064, 0.536, 0.717, f.glass).rotation.z = 0.47
  y.rod(iron, [x + 0.3, 0.55, z], [x + 0.08, 1.04, z], 0.036)
  y.rod(black, [x + 0.08, 1.04, z - 0.46], [x + 0.08, 1.04, z + 0.46], 0.032)
  for (const k of sides) {
    if (snow) {
      y.rod(iron, [x + 0.5, 0.37, z + k * 0.32], [x + 0.85, 0.1, z + k * 0.51], 0.04)
      if (broken && k === 1) continue
      y.box(black, x + 0.79, 0.063, z + k * 0.51, 1.59, 0.105, 0.16)
      y.box(black, x + 1.665, 0.143, z + k * 0.51, 0.265, 0.113, 0.16).rotation.z = 0.62
      y.box(black, x - 0.49, 0.198, z, 0.999, 0.385, 0.529)
    } else
      for (const j of sides) {
        y.rod(
          black,
          [x + j * 0.63, 0.306, z + k * 0.341],
          [x + j * 0.63, 0.306, z + k * 0.636],
          0.307,
          0.307,
          12,
        )
        y.rod(iron, [x + j * 0.63, 0.306, z + k * 0.636], [x + j * 0.63, 0.306, z + k * 0.652], 0.151)
      }
  }
  y.solid(x + (snow ? 0.28 : 0), z, snow ? 2.89 : 2, broken ? 1.47 : snow ? 1.19 : 1, 1.26)
}

export function dozer(shell: Yard, near: Yard, x: number, z: number) {
  const yellow = 0xe1a038
  shell.box(yellow, x, 1.23, z, 4.2, 1.14, 1.83, f.rust)
  shell.box(0xbabdc4, x - 0.96, 2.4, z, 1.81, 1.62, 1.89, f.glass)
  shell.box(yellow, x - 0.96, 3.23, z, 2.25, 0.175, 2.22, f.paint)
  for (const k of sides) {
    const t = z + k * 1.154
    shell.box(iron, x, 0.587, t, 3.48, 1.09, 0.694, f.tar)
    for (const j of sides) {
      near.box(yellow, x - 0.96 + j * 0.896, 2.474, z + k * 0.952, 0.105, 1.52, 0.105)
      near.rod(iron, [x + j * 1.74, 0.588, t - 0.34], [x + j * 1.74, 0.588, t + 0.34], 0.545, 0.545, 12)
    }
    for (let j = -3; j <= 3; j++)
      near.rod(
        yellow,
        [x + j * 0.546, 0.543, t + k * 0.34],
        [x + j * 0.546, 0.543, t + k * 0.375],
        0.259,
        0.259,
        10,
        f.rust,
      )
    for (let j = -7; j <= 7; j++) near.box(black, x + j * 0.244, 1.153, t, 0.071, 0.075, 0.703)
    near.rod(yellow, [x + 0.94, 1.48, t], [x + 2.625, 0.46, t], 0.106)
    near.box(yellow, x + 2.75, 0.687, z + k * 1.73, 0.7, 1.32, 0.15, f.rust)
  }
  shell.box(0x927c5f, x + 2.79, 0.74, z, 0.256, 1.38, 3.53, f.rust).rotation.z = 0.15
  shell.box(yellow, x + 2.67, 1.45, z, 0.39, 0.12, 3.62)
  near.rod(iron, [x + 1.32, 1.6, z + 0.536], [x + 1.32, 2.83, z + 0.536], 0.094)
  shell.solid(x + 0.32, z, 5.34, 1.81, 3.03)
  shell.solid(x - 0.96, z, 2.03, 1.48, 2.02, 1.81)
}

export function wreck(y: Yard, x: number, z: number, fabric?: number) {
  // Broken strut, starboard wing detached and resting on the gravel.
  const alloy = fabric ?? 0xccc6b7
  const skin = fabric === undefined ? f.rust : f.paint
  y.rod(alloy, [x - 3.3, 1.1, z], [x + 2.92, 0.67, z], 0.21, 0.697, 12, skin)
  y.rod(iron, [x + 2.91, 0.67, z], [x + 3.49, 0.579, z], 0.681, 0.51, 12, f.rust)
  y.box(0x485457, x + 1.256, 1.316, z, 2.05, 0.742, 1.131, f.glass).rotation.z = -0.12
  y.box(alloy, x + 1.27, 1.714, z, 2.2, 0.116, 1.35, f.rust).rotation.z = -0.12
  for (const k of sides) {
    y.rod(alloy, [x + 0.19, 1.038, z + k * 0.574], [x + 0.31, 1.826, z + k * 0.574], 0.047)
    y.rod(alloy, [x + 2.31, 0.963, z + k * 0.574], [x + 2.18, 1.611, z + k * 0.574], 0.067)
    y.rod(alloy, [x + 1.12, 1.101, z + k * 0.574], [x + 1.19, 1.746, z + k * 0.574], 0.039)
    y.rod(red, [x - 3.08, 1.172, z + k * 0.229], [x + 0.24, 1.103, z + k * 0.522], 0.047)
    y.rod(black, [x + 3.32, 0.61, z + k * 0.264], [x + 3.547, 0.59, z + k * 0.25], 0.106)
    y.box(iron, x + 3.66, 0.571 + k * 0.188, z + k * 0.427, 0.064, 0.119, 0.91, f.rust).rotation.x =
      -0.412
  }
  y.rod(alloy, [x + 3.48, 0.58, z], [x + 3.89, 0.57, z], 0.184, 0.057, 12, f.rust)
  y.box(alloy, x + 1.15, 1.322, z - 2.829, 1.74, 0.218, 5.667, skin).rotation.x = -0.185
  const wing = y.box(alloy, x - 1, 0.113, z + 3.52, 1.73, 0.226, 5.16, skin)
  wing.rotation.y = -0.36
  y.box(red, x - 3, 1.789, z, 0.93, 1.593, 0.136, f.rust).rotation.z = 0.317
  y.box(alloy, x - 2.92, 1.207, z, 1.143, 0.137, 3.426, f.paint)
  y.box(red, x + 1.15, 0.871, z - 5.351, 1.75, 0.228, 0.651, fabric === undefined ? undefined : f.paint).rotation.x = -0.185
  y.rod(iron, [x + 0.84, 0.57, z - 0.51], [x + 1.11, 1.084, z - 3.94], 0.047)
  if (fabric === undefined)
    y.shape(cream, new T.PlaneGeometry(1.319, 0.314), x - 0.809, 1.025, z + 0.439, f.tail).rotation.z = -0.07
  y.solid(x, z, 6.88, 1.71, 1.35)
  y.solid(x + 1.15, z - 2.82, 1.74, 1.54, 5.67)
  // Follow the broken panel with short boxes on the sand.
  for (let i = -2; i <= 2; i++) {
    const offset = (i * wing.scale.z) / 5
    y.solid(
      wing.position.x + offset * Math.sin(wing.rotation.y),
      wing.position.z + offset * Math.cos(wing.rotation.y),
      1.99,
      wing.scale.y,
      1.56,
    )
  }
  y.solid(x - 3, z, 1.13, 2.55, 0.22)
}
