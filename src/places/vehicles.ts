import * as T from 'three'
import { finish as f } from './materials'
import { black, cream, iron, red, sides, timber, Yard } from './yard'

// Long-bed single cab, nose toward +Z. Leave real gaps around the tyres
// and inside the bed so the truck reads correctly from ground and air.
export function pickup(shell: Yard, near: Yard, x: number, z: number, abandoned = false) {
  const paint = abandoned ? 0xa7603d : 0x4f8580,
    finish = abandoned ? f.rust : f.paint
  const chrome = abandoned ? 0x807665 : 0xb5bab8
  shell.box(black, x, 0.48, z, 1.54, 0.25, 4.99)
  shell.box(paint, x, 0.81, z + 1.03, 1.94, 0.56, 3.02, finish)
  shell.box(paint, x, 1.11, z + 1.78, 1.96, 0.13, 1.51, finish).rotation.x = 0.042
  shell.box(0x413b35, x, 0.72, z - 1.53, 1.94, 0.14, 2.05, f.boards)
  shell.box(paint, x, 0.89, z - 2.55, 1.96, 0.52, 0.11, finish)
  // Windscreen and the rear pane sit between narrow steel pillars.
  shell.box(0xa1bcc7, x, 1.41, z + 0.887, 1.83, 0.71, 0.06, f.glass).rotation.x = -0.44
  shell.box(paint, x, 1.41, z - 0.425, 1.85, 0.71, 0.09, finish)
  near.box(0xb2c0ca, x, 1.46, z - 0.482, 1.5, 0.435, 0.035, f.glass)
  shell.box(cream, x, 1.777, z + 0.137, 1.92, 0.096, 1.23, finish)
  near.box(black, x, 1.72, z + 0.13, 1.93, 0.025, 1.27)
  for (const k of sides) {
    const side = x + k * 0.95
    shell.box(paint, side, 0.899, z - 1.53, 0.132, 0.526, 2.03, finish)
    near.box(chrome, side, 1.169, z - 1.53, 0.15, 0.039, 2.04)
    shell.box(0xaec3cb, side - k * 0.06, 1.433, z + 0.156, 0.043, 0.602, 1.165, f.glass)
    near.box(cream, side - k * 0.038, 1.425, z + 0.89, 0.098, 0.741, 0.071).rotation.x = -0.445
    near.box(paint, side - k * 0.021, 1.43, z - 0.34, 0.099, 0.64, 0.18, finish)
    near.box(black, side - k * 0.025, 1.44, z + 0.535, 0.035, 0.62, 0.031)
    near.box(black, side + k * 0.065, 0.873, z, 0.031, 0.039, 5.06)
    for (const edge of [-0.468, 0.983])
      near.box(black, side + k * 0.067, 0.854, z + edge, 0.036, 0.53, 0.016)
    near.box(chrome, side + k * 0.107, 0.498, z + 0.17, 0.165, 0.062, 1.893)
    near.box(cream, side - k * 0.05, 1.135, z + 0.263, 0.159, 0.067, 1.377)
    near.box(cream, side + k * 0.066, 0.969, z, 0.032, 0.142, 5.06, finish)
    near.box(chrome, side + k * 0.09, 1.057, z - 0.18, 0.043, 0.038, 0.18)
    near.box(iron, side + k * 0.12, 1.254, z + 0.66, 0.345, 0.028, 0.04)
    near.box(chrome, side + k * 0.262, 1.339, z + 0.66, 0.139, 0.223, 0.086)
    near.box(0xb31f0e, side - k * 0.1, 0.956, z - 2.619, 0.19, 0.289, 0.047)
    for (const end of sides) {
      const wheel = z + 1.641 * end
      shell.rod(
        0x17171a,
        [side - k * 0.22, 0.423, wheel],
        [side + k * 0.135, 0.423, wheel],
        0.418,
        0.418,
        20,
      )
      for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI) / 12
        near.box(
          black,
          side,
          0.423 + 0.414 * Math.sin(a),
          wheel + 0.414 * Math.cos(a),
          0.337,
          0.073,
          0.038,
        ).rotation.x = -a
      }
      near.rod(
        chrome,
        [side + k * 0.135, 0.423, wheel],
        [side + k * 0.159, 0.423, wheel],
        0.252,
        0.252,
        18,
      )
      near.rod(iron, [side + k * 0.159, 0.423, wheel], [side + k * 0.171, 0.423, wheel], 0.196, 0.196, 16)
      near.rod(
        chrome,
        [side + k * 0.171, 0.423, wheel],
        [side + k * 0.209, 0.423, wheel],
        0.118,
        0.118,
        10,
      )
      for (let j = 0; j < 6; j++) {
        const a = (j * Math.PI) / 3,
          y = 0.423 + 0.157 * Math.sin(a),
          u = wheel + 0.157 * Math.cos(a)
        near.rod(chrome, [side + k * 0.17, y, u], [side + k * 0.192, y, u], 0.018, 0.018, 6)
      }
      for (let j = 0; j <= 10; j++) {
        const a = (j * Math.PI) / 10
        near.box(
          paint,
          side,
          0.423 + 0.49 * Math.sin(a),
          wheel + 0.49 * Math.cos(a),
          0.213,
          0.179,
          0.071,
        ).rotation.x = -a
      }
    }
    near.box(chrome, x, 0.51, z + k * 2.62, 2.09, 0.195, 0.18, finish)
    near.box(0x61532d, x, 0.478, z + k * 2.725, 0.34, 0.153, 0.023)
    near.box(chrome, x + k * 0.764, 0.903, z + 2.554, 0.43, 0.34, 0.045)
    for (const j of sides)
      near.box(0xf4e8bc, x + k * 0.761 + j * 0.096, 0.946, z + 2.588, 0.166, 0.157, 0.038)
    near.box(0xda7018, x + k * 0.761, 0.79, z + 2.589, 0.338, 0.062, 0.037)
  }
  near.box(black, x, 0.869, z + 2.547, 1.107, 0.476, 0.053)
  for (let i = 0; i < 6; i++) near.box(chrome, x, 0.685 + i * 0.072, z + 2.582, 1.079, 0.023, 0.025)
  near.box(0x243a52, x, 0.871, z + 2.61, 0.164, 0.072, 0.023)
  if (abandoned) {
    near.box(0x365a91, x, 1.142, z - 1.439, 1.79, 0.33, 1.59, f.tarp).rotation.x = 0.127
    near.rod(timber, [x - 0.54, 1.08, z - 2.8], [x + 0.63, 1.51, z - 0.65], 0.115)
  }
  shell.solid(x, z, 2.1, 1.17, 5.4)
  shell.solid(x, z + 0.257, 1.9, 0.61, 1.52, 1.17)
}

export function runabout(y: Yard, x: number, z: number, snow: boolean) {
  y.box(iron, x, 0.43, z, 1.87, 0.35, 0.77)
  y.box(snow ? red : 0x506539, x + 0.55, 0.68, z, 1.07, 0.47, 0.85, f.paint).rotation.z = -0.24
  y.box(black, x - 0.38, 0.692, z, 1.26, 0.199, 0.54)
  y.box(cream, x + 1.078, 0.656, z, 0.045, 0.156, 0.356)
  y.box(iron, x - 0.794, 0.849, z, 0.679, 0.063, 0.932)
  for (let i = -2; i <= 2; i++) y.box(black, x - 0.784 + i * 0.115, 0.913, z, 0.029, 0.068, 0.916)
  if (snow) y.box(0xa9cbd4, x + 0.369, 0.965, z, 0.064, 0.536, 0.717, f.glass).rotation.z = 0.47
  y.rod(iron, [x + 0.3, 0.55, z], [x + 0.08, 1.04, z], 0.036)
  y.rod(black, [x + 0.08, 1.04, z - 0.46], [x + 0.08, 1.04, z + 0.46], 0.032)
  for (const k of sides) {
    if (snow) {
      y.rod(iron, [x + 0.5, 0.37, z + k * 0.32], [x + 0.85, 0.1, z + k * 0.51], 0.04)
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
  y.solid(x, z, 2, 1, 1.26)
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

export function wreck(y: Yard, x: number, z: number) {
  // Broken strut, starboard wing detached and resting on the gravel.
  const alloy = 0xccc6b7
  y.rod(alloy, [x - 3.3, 1.1, z], [x + 2.92, 0.67, z], 0.21, 0.697, 12, f.rust)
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
  y.box(alloy, x + 1.15, 1.322, z - 2.829, 1.74, 0.218, 5.667, f.rust).rotation.x = -0.185
  const wing = y.box(alloy, x - 1, 0.113, z + 3.52, 1.73, 0.226, 5.16, f.rust)
  wing.rotation.y = -0.36
  y.box(red, x - 3, 1.789, z, 0.93, 1.593, 0.136, f.rust).rotation.z = 0.317
  y.box(alloy, x - 2.92, 1.207, z, 1.143, 0.137, 3.426, f.paint)
  y.box(red, x + 1.15, 0.871, z - 5.351, 1.75, 0.228, 0.651).rotation.x = -0.185
  y.rod(iron, [x + 0.84, 0.57, z - 0.51], [x + 1.11, 1.084, z - 3.94], 0.047)
  y.shape(cream, new T.PlaneGeometry(1.319, 0.314), x - 0.809, 1.025, z + 0.439, f.tail).rotation.z =
    -0.07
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
