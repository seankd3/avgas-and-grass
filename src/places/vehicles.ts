import * as T from 'three'
import { random } from '../land'
import { tarp } from './gear'
import { turned } from './hardware'
import { belt, block, loft, plate, rounded, type Spot } from './loft'
import { finish as f } from './materials'
import { black, cream, iron, red, sides, timber, type Parts, Yard } from './yard'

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
      // The mud coat reads V as height. It climbs highest close round the arch and behind the wheel.
      const reach = Math.hypot(u - wheel, h - 0.402) - 0.51 - (u < wheel ? 0.22 : 0)
      uv.push((u - stations[0]) / (stations.at(-1)! - stations[0]), Math.min(1, Math.max(0, (h - 0.4) / 0.8 - 0.16 + Math.min(0.24, Math.max(0, reach)))))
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
  const paint = abandoned ? 0x8c6450 : 0x3f7670,
    finish = abandoned ? f.rust : f.body, sills = abandoned ? f.rust : f.muddy
  const chrome = abandoned ? 0x807665 : 0xb5bab8
  shell.mud(x, z, 3.35, 7, true)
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
  // The hood is one pressing, crowned across and rolled down to the grille, with a raised centre.
  const lid = ([u, top]: number[]): Spot[] => {
    const across = Array.from({ length: 13 }, (_, i) => -0.9 + i * 0.15)
    const crown = (a: number) => top + 0.035 - 0.075 * Math.abs(a / 0.9) ** 3 + 0.014 * T.MathUtils.smoothstep(0.42 - Math.abs(a), 0, 0.07)
    return [...across.map((a): Spot => [x + a, crown(a), z + u]), ...across.reverse().map((a): Spot => [x + a, crown(a) - 0.07, z + u])]
  }
  shell.shape(paint, loft([[1.0, 1.19], [1.4, 1.178], [2.1, 1.143], [2.42, 1.112], [2.53, 1.076], [2.565, 1.03]].map(lid)), 0, 0, 0, finish)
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
    for (const end of sides) bedside(shell, x, z, k, end, paint, sills)
    near.rod(black, [x + k * 0.63, 1.168, z + 1.046], [x + k * 0.27, 1.238, z + 1.005], 0.014)
    near.rod(black, [x + k * 0.54, 1.229, z + 1.015], [x + k * 0.062, 1.233, z + 1.011], 0.016)
    near.box(black, x + 0.895 * k, 1.118, z + 1.77, 0.012, 0.02, 1.5)
    near.box(0xe49136, x + 1.014 * k, 0.964, z + 2.367, 0.021, 0.067, 0.151)
    // Door sash above and below the pane, open between them.
    for (const v of [1.132, 1.729]) near.box(black, side - k * 0.051, v, z + 0.363, 0.051, 0.04, 0.721)
    const quarter = new T.BoxGeometry(0.042, 0.569, 0.339)
    const q = quarter.attributes.position
    for (let i = 0; i < q.count; i++) if (q.getZ(i) > 0) q.setZ(i, 0.172 - (q.getY(i) + 0.284) * 0.47)
    quarter.computeVertexNormals()
    near.shape(0xaec3cb, quarter, side - k * 0.047, 1.432, z + 0.855, f.glass)
    near.shape(paint, block(0.15, 0.05, 2.06, 0.022, 2), side - k * 0.02, 1.165, z - 1.53, finish)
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
    near.shape(iron, block(0.17, 0.05, 1.89, 0.02), side + k * 0.107, 0.498, z + 0.17, sills)
    near.box(cream, side - k * 0.05, 1.135, z + 0.263, 0.159, 0.067, 1.377)
    near.box(cream, side + k * 0.066, 0.983, z, 0.021, 0.109, 5.06, finish)
    near.shape(chrome, block(0.035, 0.03, 0.17, 0.014), side + k * 0.085, 1.057, z - 0.18, f.chrome)
    near.box(iron, side + k * 0.12, 1.254, z + 0.66, 0.345, 0.028, 0.04)
    near.shape(chrome, block(0.15, 0.225, 0.075, 0.03, 2), side + k * 0.262, 1.339, z + 0.66, f.chrome)
    near.shape(0x8a9aa2, new T.PlaneGeometry(0.115, 0.19), side + k * 0.262, 1.339, z + 0.6215, f.glass).rotation.y = Math.PI
    // The lamp is let into the corner behind a chromed ring, amber above white.
    near.shape(chrome, block(0.155, 0.36, 0.04, 0.03, 2), side - k * 0.09, 0.93, z - 2.606, f.chrome)
    near.shape(0x9c1a0e, block(0.12, 0.2, 0.05, 0.022, 2), side - k * 0.09, 0.985, z - 2.617, f.body)
    near.shape(0xb9662a, block(0.12, 0.055, 0.05, 0.02, 2), side - k * 0.09, 0.85, z - 2.617, f.body)
    near.shape(0xd8d6cc, block(0.12, 0.045, 0.05, 0.018, 2), side - k * 0.09, 0.795, z - 2.617, f.body)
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
      if (!abandoned) shell.mud(x + k * 0.86, wheel - 0.95, 0.62, 1.15, true)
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
    // Bumpers bow a little and wrap the corners.
    near.shape(chrome, loft([-1.06, -1.05, -1.02, -0.97, -0.9, -0.8, -0.65, -0.4, 0, 0.4, 0.65, 0.8, 0.9, 0.97, 1.02, 1.05, 1.06].map(a => rounded(Math.abs(a) > 1.055 ? 0.02 : 0.07, Math.abs(a) > 1.055 ? 0.12 : 0.185, 0.035)
      .map(([d, v]): Spot => [x + a, 0.51 + v, z + k * (2.68 - 0.12 * Math.abs(a) ** 6 + d)]))), 0, 0, 0, f.chrome)
    for (const j of sides) near.box(iron, x + j * 0.42, 0.5, z + k * 2.56, 0.07, 0.1, 0.2)
    near.box(0x61532d, x, 0.478, z + k * 2.724, 0.31, 0.153, 0.012)
    // One round sealed beam each side in a plated ring, over an amber lamp.
    near.shape(paint, block(0.36, 0.42, 0.06, 0.025), x + k * 0.755, 0.885, z + 2.55, finish)
    near.shape(chrome, turned([[0.128, 0], [0.13, 0.03], [0.115, 0.045], [0.098, 0.03]], 24), x + k * 0.755, 0.935, z + 2.575, f.chrome).rotation.x = Math.PI / 2
    near.shape(0xf1ecd6, turned([[0.104, 0.02], [0.08, 0.04], [0.045, 0.052], [0.001, 0.056]], 20), x + k * 0.755, 0.935, z + 2.575, f.lens).rotation.x = Math.PI / 2
    near.shape(0xd0721f, block(0.24, 0.07, 0.035, 0.015), x + k * 0.755, 0.745, z + 2.585, f.body)
  }
  near.box(black, x, 0.869, z + 2.547, 1.107, 0.476, 0.053)
  for (let i = 0; i < 6; i++)
    near.box(chrome, x, 0.685 + i * 0.072, z + 2.582, 1.079, 0.023, 0.025, f.chrome)
  for (let i = -4; i <= 4; i++) near.box(iron, x + i * 0.116, 0.879, z + 2.577, 0.011, 0.427, 0.012)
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

/** A fat tyre on a pressed wheel, turned about Z. */
export function balloon(y: Parts, x: number, h: number, z: number, r: number, width: number, k: number, hub: number) {
  const w = width / 2
  const tire = new T.LatheGeometry(([
    [r * 0.45, -0.8], [r * 0.62, -0.98], [r * 0.82, -1], [r * 0.95, -0.82], [r, -0.5], [r, 0.5], [r * 0.95, 0.82], [r * 0.82, 1], [r * 0.62, 0.98], [r * 0.45, 0.8],
  ] as const).map(([a, b]) => new T.Vector2(a, b * w)), 20)
  // Soft enough to stand on a flat patch of itself.
  const p = tire.attributes.position
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.min(p.getZ(i), r * 0.95))
  tire.computeVertexNormals()
  y.shape(0x232325, tire, x, h, z, f.plain).rotation.x = Math.PI / 2
  for (let i = 0; i < 14; i++) {
    const a = (i * Math.PI) / 7
    if (Math.sin(a) < -0.96) continue
    y.box(0x1a1a1b, x + r * 0.99 * Math.cos(a), h + r * 0.99 * Math.sin(a), z + (i % 2 ? 0.27 : -0.27) * width, 0.028, 0.055, width * 0.42).rotation.z = a
  }
  y.rod(hub, [x, h, z + k * w * 0.42], [x, h, z + k * w * 0.72], r * 0.47, r * 0.42, 14, f.body)
  y.rod(iron, [x, h, z + k * w * 0.72], [x, h, z + k * w * 0.86], r * 0.14, r * 0.12, 8)
}

const oval = (w: number, h: number, r: number, at: (u: number, v: number) => Spot) => rounded(w, h, r).map(([u, v]) => at(u, v))

/** `far` takes the parts that make its shape from a distance. */
export function runabout(y: Yard, x: number, z: number, snow: boolean, broken = false, far = y, paint = snow ? red : 0x506539) {
  const grip = (h: number, u: number, back: number) => {
    y.rod(iron, [u + 0.22, h - 0.36, z], [u, h, z], 0.026)
    for (const k of sides) {
      y.rod(iron, [u, h, z], [u - back, h + 0.045, z + k * 0.27], 0.013)
      y.rod(black, [u - back, h + 0.045, z + k * 0.25], [u - back - 0.03, h + 0.04, z + k * 0.4], 0.02)
      y.rod(iron, [u - back + 0.05, h + 0.045, z + k * 0.25], [u - back + 0.06, h + 0.04, z + k * 0.37], 0.008, 0.008, 5)
    }
  }
  /** A tube rack with its slats fore and aft. */
  const deck = (u: number, h: number, long: number, wide: number) => {
    for (const k of sides) {
      y.rod(black, [u + k * long / 2, h, z - wide / 2], [u + k * long / 2, h, z + wide / 2], 0.014, 0.014, 6)
      for (const j of sides) y.rod(black, [u + j * long * 0.36, h, z + k * wide * 0.22], [u + j * long * 0.25, h - 0.2, z + k * wide * 0.2], 0.012, 0.012, 5)
    }
    for (let i = -2; i <= 2; i++) y.rod(black, [u - long / 2, h + 0.008, z + (i * wide) / 4], [u + long / 2, h + 0.008, z + (i * wide) / 4], 0.011, 0.011, 5)
  }
  if (snow) {
    // The belt under its tunnel, long behind the seat.
    const loop = belt([{ x: x - 1.02, y: 0.23, r: 0.2 }, { x: x + 0.28, y: 0.2, r: 0.17 }], 34)
    far.shape(0x1b1b1d, loft([-0.19, 0.19].map(w => loop.map((p): Spot => [p.x, p.y, z + w]))), 0, 0, 0)
    for (const p of loop) y.box(0x2b2b2d, p.x, p.y, z, 0.022, 0.045, 0.37).rotation.z = p.turn
    for (const u of [-1.02, -0.6, -0.2, 0.28]) y.rod(cream, [x + u, 0.21, z - 0.205], [x + u, 0.21, z + 0.205], u < -1 || u > 0 ? 0.11 : 0.065, undefined, 12)
    far.shape(0x2d3032, block(1.62, 0.13, 0.46, 0.03), x - 0.42, 0.49, z, f.paint)
    for (const k of sides) y.box(iron, x - 0.3, 0.3, z + k * 0.3, 1.0, 0.02, 0.17)
    far.shape(0x1d1d20, loft([[-0.98, 0.16, 0.3], [-0.88, 0.25, 0.36], [-0.2, 0.22, 0.36], [0.06, 0.26, 0.3], [0.1, 0.2, 0.24]].map(([u, h, w]) =>
      oval(w, h, 0.08, (s, v): Spot => [x + u, 0.55 + h / 2 + v, z + s]))), 0, 0, 0, f.cloth)
    // Nose and cowl in one moulding, its edge rolled under.
    const cowl = (at: (u: number, v: number, w: number) => Spot) => loft(([
      [0.02, 0.84, 0.36, 0.5], [0.14, 0.93, 0.32, 0.62], [0.42, 0.9, 0.27, 0.7], [0.72, 0.78, 0.25, 0.72], [0.98, 0.64, 0.26, 0.64], [1.12, 0.52, 0.29, 0.46], [1.17, 0.44, 0.34, 0.24],
    ] as const).map(([u, top, foot, w]) => oval(w, top - foot, 0.13, (s, v) => at(u, (top + foot) / 2 + v, s))))
    if (broken) {
      // Cowl off and stood on its nose, with the engine left as it was.
      y.shape(paint, cowl((u, v, w) => [u - 0.6, v - 0.6, w]), x + 1.02, 0.52, z + 0.16, f.body).rotation.set(0, 0.25, 1.2)
      y.shape(iron, block(0.4, 0.34, 0.42, 0.03), x + 0.44, 0.6, z, f.rust)
      for (let j = -3; j <= 3; j++) y.box(0x53575a, x + 0.44 + j * 0.05, 0.84, z, 0.014, 0.17, 0.4)
      y.rod(0x6c4a35, [x + 0.7, 0.55, z - 0.2], [x + 0.82, 0.5, z + 0.2], 0.075, 0.06, 10, f.rust)
    } else {
      far.shape(paint, cowl((u, v, w) => [x + u, v, z + w]), 0, 0, 0, f.body)
      const shield = [-1, -0.55, 0, 0.55, 1].map(s => [0.34 - 0.2 * s * s, 0.27 * s] as const)
      y.shape(0x9fb7bf, loft([[0.86, 0], [1.2, -0.17]].map(([h, back]): Spot[] => [
        ...shield.map(([u, w]): Spot => [x + u + back, h - 0.05 * (w / 0.27) ** 2, z + w]),
        ...[...shield].reverse().map(([u, w]): Spot => [x + u + back - 0.008, h - 0.05 * (w / 0.27) ** 2, z + w]),
      ])), 0, 0, 0, f.glass)
      y.shape(0xd8d6c8, block(0.05, 0.12, 0.26, 0.02), x + 1.03, 0.6, z, f.lens).rotation.z = 0.35
      for (const k of sides) for (let i = 0; i < 4; i++) y.box(black, x + 0.44 + i * 0.07, 0.63, z + k * 0.355, 0.03, 0.15, 0.012).rotation.z = -0.3
      for (const k of sides) y.box(cream, x + 0.55, 0.5, z + k * 0.362, 0.62, 0.035, 0.012, f.body)
    }
    grip(1.06, x + 0.06, 0.1)
    deck(x - 1.12, 0.62, 0.34, 0.5)
    for (const k of sides) {
      const v = z + k * 0.47
      const ski = (u: number): Spot[] => {
        const h = 0.045 + (u > 0.55 ? 0.62 * (u - 0.55) ** 2 : 0), w = 0.065 * (u > 0.7 ? 1 - (u - 0.7) * 0.8 : 1)
        return [[u, h, w], [u, h + 0.02, w], [u, h + 0.02, -w], [u, h, -w]]
      }
      const blade = loft([-0.42, 0.2, 0.55, 0.68, 0.8, 0.92, 1.02].map(ski))
      if (broken && k > 0) {
        y.shape(0x24262a, blade, x - 0.4, 0.015, z + 0.87, f.body).rotation.y = 0.22
        continue
      }
      far.shape(0x24262a, blade, x + 0.68, 0, v, f.body)
      y.rod(iron, [x + 0.72, 0.09, v], [x + 0.66, 0.46, z + k * 0.31], 0.024)
      y.rod(iron, [x + 0.38, 0.3, z + k * 0.2], [x + 0.7, 0.13, v], 0.017)
      y.rod(red, [x + 0.74, 0.14, v - k * 0.03], [x + 0.6, 0.5, z + k * 0.29], 0.03, 0.03, 8, f.body)
    }
  } else {
    far.shape(0x232528, block(1.24, 0.2, 0.24, 0.04), x, 0.42, z)
    y.shape(0x3b3e40, block(0.4, 0.36, 0.3, 0.05), x + 0.02, 0.5, z, f.paint)
    for (let j = 0; j < 6; j++) y.box(0x55595b, x + 0.06, 0.6 + j * 0.022, z, 0.24, 0.009, 0.34)
    y.rod(0x57483d, [x - 0.02, 0.4, z + 0.2], [x - 0.78, 0.47, z + 0.24], 0.05, 0.065, 10, f.rust)
    // Fenders pressed over each pair of wheels, the tank between, then the seat.
    for (const j of sides) {
      const arc = Array.from({ length: 9 }, (_, i) => (0.1 + 0.8 * i / 8) * Math.PI)
      for (const k of sides) far.shape(paint, loft(arc.map((t): Spot[] => {
        const r = 0.37 + 0.03 * Math.cos(2 * t), u = x + j * 0.62 + r * Math.cos(t), h = 0.36 + r * Math.sin(t) * 1.04, s = Math.cos(t), v = Math.sin(t)
        return [[u, h, z + k * 0.14], [u - 0.05 * s, h - 0.05 * v, z + k * 0.56], [u - 0.07 * s, h - 0.07 * v, z + k * 0.56], [u - 0.025 * s, h - 0.025 * v, z + k * 0.14]]
      })), 0, 0, 0, f.body)
      far.shape(paint, block(0.52, 0.1, 0.34, 0.04), x + j * 0.62, 0.72, z, f.body)
      deck(x + j * 0.66, 0.9, 0.46, 0.72)
      for (const k of sides) far.rod(0x232325, [x + j * 0.62, 0.285, z + k * 0.35], [x + j * 0.62, 0.285, z + k * 0.5], 0.26, 0.26, 10)
      for (const k of sides) balloon(y, x + j * 0.62, 0.285, z + k * 0.43, 0.29, 0.25, k, 0x82817a)
      y.rod(iron, [x + j * 0.62, 0.285, z - 0.36], [x + j * 0.62, 0.285, z + 0.36], 0.03)
    }
    far.shape(paint, loft([[-0.12, 0.13, 0.22], [0, 0.22, 0.3], [0.22, 0.25, 0.32], [0.42, 0.16, 0.26]].map(([u, h, w]) =>
      oval(w, h, 0.08, (s, v): Spot => [x + u, 0.71 + h / 2 + v, z + s]))), 0, 0, 0, f.body)
    far.shape(0x1c1c1f, loft([[-0.72, 0.1, 0.26], [-0.62, 0.16, 0.32], [-0.2, 0.13, 0.29], [0.02, 0.15, 0.2]].map(([u, h, w]) =>
      oval(w, h, 0.06, (s, v): Spot => [x + u, 0.76 + h / 2 + v, z + s]))), 0, 0, 0, f.cloth)
    y.rod(black, [x + 0.14, 0.96, z], [x + 0.14, 0.985, z], 0.045, 0.04, 12)
    grip(1.08, x + 0.2, 0.09)
    y.shape(paint, block(0.14, 0.13, 0.24, 0.04), x + 0.32, 1.0, z, f.body)
    y.rod(0xe8e4d4, [x + 0.385, 1.0, z], [x + 0.4, 1.0, z], 0.052, 0.045, 14, f.lens)
    // A brush guard, with the winch line hooked to it.
    for (const k of sides) y.rod(black, [x + 0.86, 0.34, z + k * 0.17], [x + 1.0, 0.76, z + k * 0.17], 0.015, 0.015, 6)
    for (const h of [0.4, 0.58, 0.76]) y.rod(black, [x + 0.88 + (h - 0.4) * 0.33, h, z - 0.2], [x + 0.88 + (h - 0.4) * 0.33, h, z + 0.2], 0.013, 0.013, 6)
    for (const k of sides) y.box(0x992517, x - 1.0, 0.74, z + k * 0.2, 0.02, 0.05, 0.09)
  }
  y.solid(x + (snow ? 0.28 : 0), z, snow ? 2.89 : 2, broken ? 1.47 : snow ? 1.19 : 1, 1.26)
}

export function dozer(shell: Yard, near: Yard, x: number, z: number) {
  const yellow = 0xc48a26, steel = 0x5c5650
  const at = (u: number, v: number, w: number): Spot => [x + u, v, z + w]
  for (const k of sides) {
    const t = z + k * 1.12
    const line = belt([{ x: x + 1.42, y: 0.5, r: 0.41 }, { x: x - 1.38, y: 0.62, r: 0.5 }, { x: x - 0.9, y: 0.3, r: 0.21 }, { x: x + 0.95, y: 0.3, r: 0.21 }], 44)
    shell.shape(0x2c2926, loft([-0.23, 0.23].map(w => line.map((p): Spot => [p.x, p.y, t + w]))), 0, 0, 0, f.rust)
    // Shoes lap round it, each with its one tall grouser.
    for (const p of line) {
      const out = new T.Vector2(Math.sin(p.turn), -Math.cos(p.turn))
      near.box(0x57504a, p.x + 0.018 * out.x, p.y + 0.018 * out.y, t, 0.158, 0.03, 0.51).rotation.z = p.turn
      near.box(0x6d655c, p.x + 0.06 * out.x + 0.05 * out.y, p.y + 0.06 * out.y - 0.05 * out.x, t, 0.022, 0.062, 0.51).rotation.z = p.turn
    }
    shell.shape(yellow, block(2.3, 0.26, 0.3, 0.05), x + 0.05, 0.47, t + k * 0.09, f.muddy)
    for (let i = 0; i < 5; i++) near.rod(steel, [x - 0.85 + i * 0.44, 0.26, t + k * 0.12], [x - 0.85 + i * 0.44, 0.26, t + k * 0.262], 0.15, 0.13, 14, f.rust)
    near.rod(0x7b6c58, [x + 1.42, 0.5, t], [x + 1.42, 0.5, t + k * 0.255], 0.33, 0.3, 20, f.rust)
    near.rod(yellow, [x + 1.42, 0.5, t + k * 0.25], [x + 1.42, 0.5, t + k * 0.285], 0.14, 0.12, 14, f.body)
    near.rod(0x7b6c58, [x - 1.38, 0.62, t], [x - 1.38, 0.62, t + k * 0.25], 0.36, 0.36, 9, f.rust)
    near.rod(yellow, [x - 1.38, 0.62, t + k * 0.2], [x - 1.38, 0.62, t + k * 0.3], 0.24, 0.2, 18, f.body)
    for (let i = 0; i < 9; i++) {
      const a = (i * 2 * Math.PI) / 9
      near.rod(iron, [x - 1.38 + 0.17 * Math.cos(a), 0.62 + 0.17 * Math.sin(a), t + k * 0.29], [x - 1.38 + 0.17 * Math.cos(a), 0.62 + 0.17 * Math.sin(a), t + k * 0.32], 0.018, 0.018, 6)
    }
    shell.shape(yellow, block(2.5, 0.05, 0.56, 0.02), x - 0.5, 1.2, z + k * 1.05, f.body)
    // Push arm outside the track, and the lift ram from hood to blade.
    shell.shape(yellow, block(3.05, 0.24, 0.13, 0.03), x + 1.05, 0.5, z + k * 1.5, f.muddy)
    near.rod(iron, [x - 0.3, 0.5, z + k * 1.36], [x - 0.3, 0.5, z + k * 1.6], 0.1, 0.1, 14)
    near.rod(yellow, [x + 1.55, 1.78, z + k * 0.62], [x + 2.02, 1.25, z + k * 0.62], 0.07, 0.07, 12, f.body)
    near.rod(0xc4c6c4, [x + 2.0, 1.28, z + k * 0.62], [x + 2.5, 0.72, z + k * 0.62], 0.034, 0.034, 10, f.chrome)
    near.rod(yellow, [x + 1.2, 0.62, z + k * 1.5], [x + 2.5, 1.02, z + k * 1.42], 0.055, 0.055, 10, f.muddy)
    // Lamps, and a roll bar post at each corner.
    near.rod(yellow, [x + 1.85, 2.16, z + k * 0.36], [x + 1.98, 2.16, z + k * 0.36], 0.05, 0.085, 14, f.body)
    near.rod(0xe8e2cc, [x + 1.98, 2.16, z + k * 0.36], [x + 1.995, 2.16, z + k * 0.36], 0.078, 0.07, 14, f.lens)
    for (const u of [-1.72, -0.2]) shell.shape(yellow, block(0.11, 1.9, 0.11, 0.02), x + u, 2.12, z + k * 0.86, f.body)
    near.rod(yellow, [x - 1.66, 1.75, z + k * 0.9], [x - 0.26, 1.75, z + k * 0.9], 0.022, 0.022, 8, f.body)
  }
  shell.shape(steel, block(3.1, 0.56, 1.3, 0.06), x, 0.92, z, f.muddy)
  // Hood falling a little to the nose, its side doors louvred and one left off.
  shell.shape(yellow, loft([[-0.12, 2.1], [0.2, 2.14], [1.5, 2.08], [1.74, 2.05]].map(([u, top]) =>
    oval(0.84, top - 1.16, 0.09, (s, v) => at(u, (top + 1.16) / 2 + v, s)))), 0, 0, 0, f.body)
  shell.shape(yellow, block(0.2, 1.26, 1.06, 0.05), x + 1.84, 1.55, z, f.body)
  near.box(0x16171a, x + 1.945, 1.56, z, 0.012, 1.04, 0.86)
  for (let i = 0; i < 13; i++) near.box(0x6b5a35, x + 1.955, 1.56, z - 0.39 + i * 0.065, 0.02, 1.02, 0.012)
  for (const k of sides) {
    near.box(0x1b1c1e, x + 0.85, 1.6, z + k * 0.422, 1.3, 0.62, 0.012)
    if (k < 0) near.shape(yellow, block(1.26, 0.6, 0.02, 0.008), x + 0.85, 1.6, z - 0.432, f.muddy)
    else {
      near.shape(0x5a4d34, block(0.95, 0.42, 0.06, 0.02), x + 0.85, 1.52, z + 0.44, f.rust)
      for (let i = 0; i < 4; i++) near.rod(0x4a4640, [x + 0.5 + i * 0.23, 1.62, z + 0.45], [x + 0.5 + i * 0.23, 1.82, z + 0.45], 0.045, 0.045, 8, f.rust)
    }
    for (let i = 0; i < 6; i++) if (k < 0) near.box(0x2a2214, x + 0.42 + i * 0.16, 1.62, z - 0.444, 0.1, 0.36, 0.006)
  }
  near.rod(0x4b4038, [x + 1.15, 2.05, z + 0.2], [x + 1.15, 2.56, z + 0.2], 0.095, 0.095, 14, f.rust)
  near.rod(0x4b4038, [x + 1.15, 2.5, z + 0.2], [x + 1.15, 3.0, z + 0.2], 0.05, 0.05, 12, f.rust)
  near.rod(iron, [x + 0.72, 2.05, z - 0.2], [x + 0.72, 2.42, z - 0.2], 0.06, 0.06, 12, f.paint)
  near.rod(0x24262a, [x + 0.72, 2.42, z - 0.2], [x + 0.72, 2.58, z - 0.2], 0.13, 0.11, 16)
  // Cowl, seat and levers under an open canopy.
  shell.shape(yellow, block(0.16, 0.7, 1.0, 0.04), x - 0.16, 1.75, z, f.body)
  shell.shape(0x242426, block(0.52, 0.14, 0.66, 0.05), x - 1.12, 1.62, z, f.cloth)
  shell.shape(0x242426, block(0.13, 0.6, 0.66, 0.05), x - 1.42, 1.94, z, f.cloth).rotation.z = 0.12
  shell.shape(yellow, block(0.62, 0.86, 1.36, 0.08), x - 1.74, 1.46, z, f.body)
  shell.shape(steel, block(1.3, 0.14, 1.5, 0.02), x - 0.8, 1.24, z, f.rust)
  for (const [u, w, h] of [[-0.42, -0.12, 0.42], [-0.42, 0, 0.4], [-0.42, 0.12, 0.42], [-0.82, 0.42, 0.34], [-0.9, 0.5, 0.36]]) {
    near.rod(iron, at(u, 1.3, w), at(u - 0.12, 1.45 + h, w), 0.012, 0.012, 6)
    near.shape(black, new T.SphereGeometry(0.03, 8, 6), x + u - 0.12, 1.46 + h, z + w)
  }
  shell.shape(yellow, block(1.96, 0.09, 1.98, 0.04), x - 0.95, 3.1, z, f.body)
  near.box(iron, x - 0.95, 3.02, z, 1.8, 0.06, 0.1)
  // The mouldboard is rolled steel, scoured bright where the dirt climbs it.
  const face = Array.from({ length: 10 }, (_, i) => {
    const t = i / 9
    return [2.86 - 0.3 * Math.sin(Math.PI * (0.12 + 0.8 * t)) + 0.1 * t, 0.1 + 1.16 * t] as const
  })
  const board = (w: number): Spot[] => [...face.map(([u, v]) => at(u, v, w)), ...[...face].reverse().map(([u, v]) => at(u - 0.045, v, w))]
  shell.shape(0xa87f35, loft([-1.72, -0.9, 0, 0.9, 1.72].map(board)), 0, 0, 0, f.muddy)
  for (const k of sides) shell.shape(yellow, plate([[2.52, 0.06], [2.98, 0.04], [3.0, 0.36], [2.9, 1.28], [2.6, 1.3], [2.42, 0.7]], 0.05), x, 0, z + k * 1.74, f.muddy)
  for (let i = 0; i < 4; i++) {
    near.shape(0x8f8c85, block(0.03, 0.2, 0.84, 0.008), x + 2.88, 0.14, z - 1.29 + i * 0.86, f.paint).rotation.z = -0.16
    for (const w of [-0.27, 0, 0.27]) near.rod(0x3a3836, [x + 2.88, 0.17, z - 1.29 + i * 0.86 + w], [x + 2.906, 0.165, z - 1.29 + i * 0.86 + w], 0.022, 0.022, 6)
  }
  for (const w of [-1.1, -0.4, 0.4, 1.1]) near.shape(yellow, block(0.1, 0.96, 0.08, 0.02), x + 2.5, 0.72, z + w, f.muddy)
  shell.solid(x + 0.32, z, 5.34, 1.81, 3.03)
  shell.solid(x - 0.96, z, 2.03, 1.48, 2.02, 1.81)
}

/** A wing panel along Z from its root at 0, tapering a little and rounded off at the tip. */
function wing(chord: number, span: number, thick: number, from = 0, to = 1) {
  const foil = [[0, 0], [0.02, 0.3], [0.08, 0.62], [0.2, 0.92], [0.36, 1], [0.6, 0.74], [0.82, 0.36], [1, 0.03], [1, -0.03], [0.75, -0.12], [0.4, -0.24], [0.12, -0.3], [0.02, -0.18]]
  const stations = [0, 0.3, 0.6, 0.86, 0.94, 0.98, 1].filter(t => t > from && t < to)
  return loft([from, ...stations, to].map(t => {
    const tip = t > 0.86 ? Math.sqrt(Math.max(0.02, 1 - ((t - 0.86) / 0.142) ** 2)) : 1
    return foil.map(([c, h]): Spot => [chord * (0.5 - (0.5 + (c - 0.5) * (0.35 + 0.65 * tip))), h * thick * tip, t * span])
  }))
}

/** The registration cut from the middle of its panel, clear of the frame. */
function letters() {
  const geo = new T.PlaneGeometry(0.92, 0.2), { uv } = geo.attributes
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (uv.getX(i) - 0.5) * 0.36, 0.5 + (uv.getY(i) - 0.5) * 0.66)
  return geo
}

export function wreck(y: Yard, x: number, z: number, fabric?: number) {
  const alloy = fabric ?? 0xb9bab4, skin = fabric === undefined ? f.alloy : f.body
  const at = (u: number, v: number, w: number): Spot => [x + u, v, z + w]
  const ring = ([u, foot, top, w, r]: number[]) => oval(w, top - foot, r, (s, v) => at(u, (top + foot) / 2 + v, s))
  // Tail cone, cabin and nose, stove in underneath where it slid.
  y.shape(alloy, loft([[-3.85, 1.12, 1.4, 0.07, 0.03], [-3.3, 0.9, 1.33, 0.36, 0.13], [-2.2, 0.72, 1.31, 0.58, 0.19], [-1.41, 0.61, 1.32, 0.745, 0.22],
    [-0.4, 0.44, 1.33, 0.94, 0.24], [0.2, 0.33, 1.32, 1.06, 0.22], [1.2, 0.24, 1.22, 1.13, 0.2], [2.2, 0.16, 1.14, 1.12, 0.24], [2.5, 0.12, 1.12, 1.08, 0.3]].map(ring)), 0, 0, 0, skin)
  y.shape(0x485457, loft([[-0.28, 1.2, 1.34, 0.8, 0.05], [0.24, 1.18, 1.72, 0.98, 0.1], [1.5, 1.1, 1.72, 1.0, 0.1], [2.24, 1.02, 1.16, 0.96, 0.05]].map(ring)), 0, 0, 0, f.glass)
  y.shape(alloy, loft([[0.1, 1.7, 1.76, 0.98, 0.02], [0.6, 1.71, 1.8, 1.06, 0.03], [1.62, 1.68, 1.78, 1.06, 0.03]].map(ring)), 0, 0, 0, skin)
  for (const k of sides) {
    // Window posts and the door line. The windscreen's own has buckled.
    y.rod(alloy, at(0.24, 1.18, k * 0.5), at(0.26, 1.75, k * 0.5), 0.045, 0.045, 8, skin)
    y.rod(alloy, at(0.98, 1.14, k * 0.51), at(0.98, 1.74, k * 0.51), 0.032, 0.032, 8, skin)
    y.rod(alloy, at(2.22, 1.06, k * 0.47), at(1.58, 1.72, k * 0.48), 0.034, 0.034, 8, skin)
    y.rod(0x2d2f31, at(0.2, 1.17, k * 0.52), at(2.24, 1.08, k * 0.52), 0.014, 0.014, 6)
    // A faded cheat line down the side.
    y.shape(red, loft([[-3.28, 1.12, 0.186], [-2.2, 1.06, 0.294], [-1.41, 1.02, 0.376], [-0.4, 0.98, 0.474], [0.2, 0.96, 0.534], [1.2, 0.91, 0.568], [2.2, 0.85, 0.563]].map(([u, v, w]): Spot[] =>
      [at(u, v - 0.05, k * w), at(u, v + 0.05, k * w), at(u, v + 0.05, k * (w + 0.008)), at(u, v - 0.05, k * (w + 0.008))])), 0, 0, 0, skin)
    // One blade stayed straight. The other bent back round the cowl.
    const blade = Array.from({ length: 7 }, (_, i): Spot[] => {
      const r = 0.1 + i * 0.135, bend = k > 0 ? 0.03 * i : -0.09 * Math.max(0, i - 2) ** 1.5, c = 0.075 * (i > 5 ? 0.6 : 1) + 0.01 * Math.min(i, 3), a = 0.5 - i * 0.06
      const v = 0.57 + k * r * 0.72, w = k * r * 0.69
      return [[-c, -0.012], [0, -0.02], [c, -0.004], [c, 0.004], [0, 0.02], [-c, 0.012]].map(([p, t]) =>
        at(3.62 + bend + p * Math.sin(a) + t * Math.cos(a), v + p * Math.cos(a) * 0.69, w - p * Math.cos(a) * 0.72))
    })
    y.shape(0x35383b, loft(blade), 0, 0, 0, f.body)
    y.rod(0x4d463f, at(3.05, 0.52, k * 0.3), at(3.3, 0.5, k * 0.46), 0.045, 0.04, 8, f.rust)
  }
  // Cowl, open at the front on two rows of fins, dented on the low side.
  const cowl = new T.LatheGeometry([[0.5, -0.5], [0.545, -0.44], [0.555, 0.1], [0.53, 0.34], [0.46, 0.44], [0.4, 0.43], [0.4, 0.3], [0.42, -0.3]].map(([r, h]) => new T.Vector2(r, h)), 24)
  const p = cowl.attributes.position
  for (let i = 0; i < p.count; i++) if (p.getX(i) < -0.2) p.setX(i, -0.2 - (-0.2 - p.getX(i)) * 0.72)
  cowl.computeVertexNormals()
  y.shape(fabric ?? 0xa09f98, cowl, x + 2.98, 0.61, z, skin).rotation.z = -Math.PI / 2 - 0.1
  y.rod(0x1c1b1a, at(2.6, 0.64, 0), at(3.22, 0.6, 0), 0.41, 0.4, 18)
  y.rod(0x57534d, at(3.15, 0.6, 0), at(3.5, 0.58, 0), 0.15, 0.11, 14, f.rust)
  for (let i = 0; i < 7; i++) {
    const a = (i * 2 * Math.PI) / 7
    y.rod(0x6d665c, at(3.24, 0.6, 0), at(3.26, 0.6 + 0.35 * Math.cos(a), 0.35 * Math.sin(a)), 0.055, 0.075, 8, f.rust)
  }
  y.shape(0x8d8f8c, new T.LatheGeometry([[0, 0.33], [0.06, 0.29], [0.11, 0.18], [0.13, 0.02], [0.12, 0]].map(([r, h]) => new T.Vector2(r, h)).reverse(), 16), x + 3.56, 0.57, z, f.body)
    .rotation.z = -Math.PI / 2
  // The port wing still hangs on its strut. The starboard one tore off and lies on the ground.
  const hung = { x: x + 1.15, y: 1.62, z: z - 0.42 }
  for (const [color, from, to] of [[alloy, 0, 0.88], [red, 0.88, 1]] as const) {
    y.shape(color, wing(1.68, -5.25, 0.17, from, to), hung.x, hung.y, hung.z, skin).rotation.x = -0.12
    const loose = y.shape(color, wing(1.68, 5.2, 0.17, from, to), x - 0.08, 0.075, z + 1.08, skin)
    loose.rotation.set(0.012, -0.36, 0.03, 'YXZ')
  }
  // Ribs and the spar stub where it tore.
  for (let i = 0; i < 3; i++) y.rod(0x8a8d8a, [x + 0.42 - i * 0.44, 0.15, z + 1.12 + i * 0.03], [x + 0.5 - i * 0.44, 0.17 + 0.05 * (i % 2), z + 0.68 + 0.1 * i], 0.02, 0.012, 6, f.alloy)
  y.rod(0x8a8d8a, at(0.84, 0.5, -0.5), at(1.3, 1.24, -3.05), 0.036, 0.03, 8, skin)
  y.rod(0x8a8d8a, at(1.7, 0.46, -0.5), at(1.52, 1.25, -3.05), 0.03, 0.026, 8, skin)
  // Tail feathers cut from sheet, the rudder jammed over.
  y.shape(red, plate([[-3.55, 1.3], [-2.55, 1.32], [-3.05, 1.92], [-3.22, 2.28], [-3.42, 2.4], [-3.55, 2.38]], 0.075), x, 0, z, skin)
  const rudder = y.shape(red, plate([[0, -0.1], [0, 1.08], [-0.16, 1.06], [-0.34, 0.86], [-0.42, 0.4], [-0.3, -0.12]], 0.05), x - 3.57, 1.3, z, skin)
  rudder.rotation.y = 0.38
  for (const k of sides) {
    const tail = y.shape(alloy, plate([[0.42, 0], [0.4, 0.2], [0.12, 1.2], [-0.02, 1.56], [-0.24, 1.66], [-0.5, 1.6], [-0.62, 1.3], [-0.6, 0]], 0.06), x - 2.95, 1.2, z + k * 0.14, skin)
    tail.rotation.set(k * Math.PI / 2 - (k > 0 ? 0 : 0.18), 0, 0)
    y.rod(0x8a8d8a, at(-3.0, 0.98, k * 0.16), at(-2.95, 1.18, k * 0.95), 0.014, 0.014, 6, skin)
  }
  if (fabric === undefined)
    for (const k of sides) y.shape(0xb4bac0, letters(), x - 1.75, 0.87, z + k * 0.349, f.tail).rotation.set(-k * 0.02, k > 0 ? -0.108 : Math.PI + 0.108, 0)
  y.solid(x, z, 6.88, 1.71, 1.35)
  y.solid(x + 1.15, z - 2.82, 1.74, 1.54, 5.67)
  // Follow the broken panel with short boxes on the sand.
  for (let i = -2; i <= 2; i++) {
    const offset = (i * 5.16) / 5
    y.solid(x - 1 - offset * Math.sin(0.36), z + 3.52 + offset * Math.cos(0.36), 1.99, 0.226, 1.56)
  }
  y.solid(x - 3, z, 1.13, 2.55, 0.22)
}
