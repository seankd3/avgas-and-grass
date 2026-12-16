import * as T from 'three'
import { finish as f } from './materials'
import { black, cream, iron, red, sides, timber, type Parts, type Yard } from './yard'

const enamel = 0x587568,
  steel = 0xb7b6aa,
  ochre = 0xd29336,
  oxide = 0xb63121

// Outside dimensions in metres, including handles and guards. The origin is
// the centre of the footprint on the floor. Controls face local +Z.
const machines = {
  workbench: { width: 2.12, height: 1.84, depth: 1.02, emit: workbench },
  'drill-press': { width: 0.5, height: 1.77, depth: 0.76, emit: drillPress },
  welder: { width: 0.66, height: 0.79, depth: 0.54, emit: welder },
  lathe: { width: 1.9, height: 1.34, depth: 0.76, emit: lathe },
  'milling-machine': { width: 1.56, height: 2.16, depth: 1.42, emit: mill },
  'engine-hoist': { width: 1.03, height: 2.06, depth: 1.73, emit: hoist },
  'hydraulic-press': { width: 0.92, height: 1.82, depth: 0.68, emit: press },
  generator: { width: 0.94, height: 0.74, depth: 0.62, emit: generator },
}

export type ShopMachineId = keyof typeof machines
export const SHOP_MACHINE_IDS = Object.keys(machines) as readonly ShopMachineId[]

export function shopMachineFootprint(id: ShopMachineId, turns: 0 | 1 | 2 | 3 = 0) {
  const { width, height, depth } = machines[id]
  return turns % 2 ? { width: depth, height, depth: width } : { width, height, depth }
}

// Both the near mesh and its solid use strip-local coordinates. Quarter
// turns keep even a long lathe tight to its box before the strip rotation.
export function emitShopMachine(
  yard: Yard,
  id: ShopMachineId,
  x = 0,
  y = 0,
  z = 0,
  turns: 0 | 1 | 2 | 3 = 0,
) {
  const { width, height, depth } = shopMachineFootprint(id, turns)
  yard.place(x, y, z, (turns * Math.PI) / 2, machines[id].emit)
  yard.solid(x, z, width, height, depth, y, true)
}

// The cable ends and the cast panel use the same socket centres.
export const panelSockets = { inputs: [0.17, 0.26], outputs: [0.44, 0.53, 0.62, 0.71] }

function workbench(p: Parts) {
  p.box(enamel, 0.49, 0.746, 0.31, 0.76, 0.14, 0.067, f.paint)
  p.box(red, 0.35, 0.746, 0.35, 0.05, 0.074, 0.032, f.paint)
  for (const x of [...panelSockets.inputs, ...panelSockets.outputs]) {
    const rim = panelSockets.inputs.includes(x) ? ochre : cream
    p.rod(rim, [x, 0.746, 0.343], [x, 0.746, 0.353], 0.038, 0.038, 8, f.paint)
    p.rod(black, [x, 0.746, 0.353], [x, 0.746, 0.36], 0.028, 0.028, 8)
  }
  for (const k of sides) {
    for (const j of sides) p.box(iron, k * 0.94, 0.41, -0.08 + j * 0.33, 0.08, 0.82, 0.08, f.paint)
    p.box(iron, k * 0.94, 1.32, -0.46, 0.055, 1.04, 0.055, f.paint)
    p.box(timber, 0, 0.75, -0.08 + k * 0.33, 1.82, 0.14, 0.06, f.boards)
  }
  p.box(timber, 0, 0.22, -0.08, 1.86, 0.055, 0.72, f.boards)
  p.box(0xb69161, 0, 0.87, -0.08, 2.12, 0.1, 0.86, f.boards)
  p.box(0xa07c55, 0, 1.4, -0.435, 1.86, 0.82, 0.04, f.ply)
  // A magnetic rail with graduated spanners, then four wood-handled drivers.
  p.box(iron, 0, 1.56, -0.397, 1.76, 0.05, 0.04, f.plain)
  for (let i = 0; i < 7; i++) {
    const x = -0.76 + i * 0.13,
      r = 0.039 - i * 0.0025,
      h = 0.32 - i * 0.025
    p.shape(steel, new T.TorusGeometry(r, 0.009, 4, 8), x, 1.58, -0.369, f.chrome)
    p.box(steel, x, 1.58 - r - h / 2, -0.369, r * 0.75, h, 0.013, f.chrome)
    p.shape(
      steel,
      new T.TorusGeometry(r, 0.009, 4, 8, 4.4),
      x,
      1.58 - h - 2 * r,
      -0.369,
      f.chrome,
    ).rotation.z = -0.63
  }
  for (let i = 0; i < 4; i++) {
    const x = 0.29 + 0.14 * i
    p.rod(i % 2 ? red : ochre, [x, 1.53, -0.35], [x, 1.67, -0.35], 0.031, 0.024, 8, f.paint)
    p.rod(steel, [x, 1.53, -0.35], [x, 1.31, -0.35], 0.009)
  }
  // Swivel base, sliding jaw and tommy bar.
  const blue = 0x395775
  p.rod(blue, [-0.72, 0.92, 0.23], [-0.72, 0.98, 0.23], 0.12, 0.083, 12, f.paint)
  p.box(blue, -0.72, 1, 0.265, 0.127, 0.088, 0.36, f.paint)
  for (const z of [0.27, 0.411]) {
    p.box(blue, -0.72, 1.06, z, 0.19, 0.115, 0.07, f.paint)
    p.box(steel, -0.72, 1.115, z, 0.204, 0.038, 0.081, f.chrome)
  }
  p.rod(iron, [-0.72, 1, 0.44], [-0.72, 1, 0.51], 0.031)
  p.rod(steel, [-0.77, 0.84, 0.48], [-0.69, 1.096, 0.48], 0.01)
}

function drillPress(p: Parts) {
  p.box(iron, 0, 0.041, 0, 0.5, 0.082, 0.76, f.paint)
  p.rod(enamel, [0, 0.082, -0.18], [0, 0.21, -0.18], 0.132, 0.08, 12, f.paint)
  p.rod(steel, [0, 0.18, -0.18], [0, 1.67, -0.18], 0.052, 0.052, 12, f.chrome)
  p.box(enamel, 0, 0.895, -0.04, 0.14, 0.106, 0.43, f.paint)
  for (const k of sides) p.box(iron, 0, 0.97, 0.159 + k * 0.19, 0.37, 0.058, 0.02, f.plain)
  for (let i = -2; i <= 2; i++) p.box(iron, i * 0.076, 0.97, 0.159, 0.066, 0.058, 0.36, f.plain)
  p.box(enamel, 0, 1.49, 0, 0.204, 0.265, 0.52, f.paint)
  p.rod(iron, [0, 1.31, -0.293], [0, 1.65, -0.293], 0.085, 0.085, 12, f.paint)
  p.box(red, 0, 1.51, 0.27, 0.087, 0.076, 0.04, f.paint)
  for (const z of [-0.226, 0.226]) p.rod(enamel, [0, 1.62, z], [0, 1.77, z], 0.15, 0.14, 16, f.paint)
  p.box(enamel, 0, 1.695, 0, 0.29, 0.149, 0.46, f.paint)
  p.rod(steel, [0, 1.36, 0.16], [0, 1.27, 0.16], 0.041, 0.041, 10, f.chrome)
  p.rod(iron, [0, 1.27, 0.16], [0, 1.18, 0.16], 0.047, 0.023, 12)
  p.rod(black, [0, 1.18, 0.16], [0, 1.09, 0.16], 0.006)
  p.rod(iron, [0.1, 1.45, 0.12], [0.174, 1.45, 0.12], 0.048)
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3
    const at = (r: number): [number, number, number] => [0.16, 1.45 + r * Math.sin(a), 0.12 + r * Math.cos(a)]
    p.rod(steel, at(0), at(0.18), 0.011)
    p.rod(black, at(0.175), at(0.24), 0.016, 0.025)
  }
}

function welder(p: Parts) {
  for (const k of sides) {
    p.rod(black, [k * 0.205, 0.092, -0.15], [k * 0.267, 0.092, -0.15], 0.092, 0.092, 12)
    p.rod(steel, [k * 0.267, 0.092, -0.15], [k * 0.276, 0.092, -0.15], 0.04)
    p.box(iron, k * 0.175, 0.069, 0.131, 0.055, 0.138, 0.076, f.plain)
    p.rod(iron, [k * 0.18, 0.65, -0.14], [k * 0.18, 0.772, -0.22], 0.018)
  }
  p.rod(black, [-0.2, 0.772, -0.22], [0.2, 0.772, -0.22], 0.018)
  p.box(oxide, 0, 0.408, -0.038, 0.456, 0.56, 0.454, f.paint)
  p.box(cream, 0, 0.55, 0.19, 0.398, 0.185, 0.016, f.plain)
  p.rod(black, [0, 0.535, 0.195], [0, 0.535, 0.24], 0.063, 0.057, 16)
  p.box(steel, -0.012, 0.554, 0.243, 0.019, 0.078, 0.007, f.plain).rotation.z = 0.56
  for (let i = -4; i <= 4; i++) {
    const a = i * 0.39
    p.box(
      black,
      0.083 * Math.sin(a),
      0.535 + 0.083 * Math.cos(a),
      0.2,
      0.006,
      0.011,
      0.005,
      f.plain,
    ).rotation.z = -a
  }
  for (let i = 0; i < 5; i++) p.box(black, 0, 0.3 + i * 0.028, 0.19, 0.315, 0.013, 0.01, f.plain)
  for (const k of sides) {
    p.rod(iron, [0.22 * k, 0.594, 0], [0.327 * k, 0.594, 0], 0.021)
    for (let i = 0; i < 3; i++)
      p.shape(black, new T.TorusGeometry(0.18, 0.013, 5, 16), k * (0.25 + 0.027 * i), 0.399, 0).rotation.y =
        Math.PI / 2
    p.rod(black, [k * 0.123, 0.212, 0.18], [k * 0.123, 0.212, 0.25], 0.022)
    p.rod(black, [k * 0.123, 0.212, 0.25], [k * 0.282, 0.32, 0.16], 0.013)
    p.box(steel, 0.305, 0.363, 0.17 + k * 0.018, 0.032, 0.147, 0.018, f.chrome).rotation.x = -k * 0.18
  }
  p.box(iron, -0.299, 0.38, 0.171, 0.04, 0.182, 0.035, f.plain).rotation.x = 0.15
}

// Three-spoke handwheel and offset crank, on the table ends or apron.
function wheel(p: Parts, x: number, y: number, z: number, side = 0) {
  const r = 0.089
  p.shape(iron, new T.TorusGeometry(r, 0.012, 5, 14), x, y, z).rotation.y = (side * Math.PI) / 2
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3,
      u = r * Math.cos(a)
    p.rod(steel, [x, y, z], [x + (side ? 0 : u), y + r * Math.sin(a), z - side * u], 0.009, 0.009, 5)
  }
  const dx = side * 0.068,
    dz = side ? 0 : 0.068
  p.rod(steel, [x - dx, y, z - dz], [x + dx * 0.3, y, z + dz * 0.3], 0.027)
  p.rod(black, [x + dz, y, z - dx], [x + dz + dx, y, z - dx + dz], 0.014)
}

function lathe(p: Parts) {
  for (const k of sides) {
    const x = k * 0.656
    p.box(iron, x, 0.04, -0.04, 0.434, 0.08, 0.555, f.plain)
    p.box(enamel, x, 0.405, -0.04, 0.4, 0.69, 0.52, f.paint)
    p.box(0x41584f, x, 0.423, 0.223, 0.33, 0.567, 0.017, f.paint)
    p.box(steel, x, 0.65, 0.245, 0.135, 0.022, 0.035, f.chrome)
    p.box(iron, 0, 0.79, -0.04 + k * 0.328, 1.9, 0.084, 0.024, f.paint)
    p.box(steel, 0, 0.944, -0.038 + k * 0.125, 1.71, 0.045, 0.056, f.chrome)
  }
  p.box(iron, 0, 0.751, -0.04, 1.9, 0.033, 0.68, f.paint)
  p.box(enamel, 0, 0.847, -0.04, 1.72, 0.161, 0.311, f.paint)
  p.box(enamel, -0.662, 1.125, -0.04, 0.453, 0.43, 0.475, f.paint)
  p.box(cream, -0.676, 1.204, 0.2, 0.336, 0.168, 0.013, f.plain)
  for (const x of [-0.769, -0.588]) p.rod(iron, [x, 1.2, 0.203], [x, 1.2, 0.24], 0.039)
  p.rod(steel, [-0.44, 1.166, -0.04], [-0.293, 1.166, -0.04], 0.146, 0.146, 16, f.chrome)
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3
    p.box(
      iron,
      -0.275,
      1.166 + 0.082 * Math.cos(a),
      -0.04 + 0.082 * Math.sin(a),
      0.059,
      0.107,
      0.04,
      f.plain,
    ).rotation.x = a
  }
  // Power feed, travelling saddle, compound slide and tool post.
  p.rod(steel, [-0.81, 0.871, 0.177], [0.832, 0.871, 0.177], 0.018, 0.018, 8, f.chrome)
  for (const x of [-0.8, 0.817]) p.box(iron, x, 0.87, 0.145, 0.058, 0.113, 0.15, f.plain)
  p.box(iron, 0.069, 0.995, -0.023, 0.342, 0.069, 0.447, f.paint)
  p.box(enamel, 0.069, 0.93, 0.219, 0.335, 0.191, 0.094, f.paint)
  p.box(steel, 0.05, 1.056, -0.043, 0.21, 0.056, 0.285, f.chrome)
  p.box(black, 0.05, 1.137, 0, 0.117, 0.11, 0.138, f.plain)
  p.box(steel, -0.029, 1.16, 0.016, 0.185, 0.032, 0.036, f.plain)
  wheel(p, 0.039, 0.926, 0.31)
  p.box(enamel, 0.633, 1.05, -0.04, 0.223, 0.184, 0.244, f.paint)
  p.rod(enamel, [0.48, 1.166, -0.04], [0.748, 1.166, -0.04], 0.092, 0.085, 12, f.paint)
  p.rod(steel, [0.35, 1.166, -0.04], [0.49, 1.166, -0.04], 0.015, 0.045, 10, f.chrome)
  wheel(p, 0.811, 1.166, -0.04, 1)
}

function mill(p: Parts) {
  const grey = 0x707b7a
  p.box(iron, 0, 0.08, -0.108, 0.67, 0.16, 1.192, f.paint)
  p.box(grey, 0, 0.888, -0.377, 0.46, 1.46, 0.458, f.paint)
  p.rod(grey, [0, 1.57, -0.377], [0, 1.709, -0.377], 0.267, 0.214, 16, f.paint)
  p.box(grey, 0, 1.765, -0.157, 0.273, 0.182, 1.106, f.paint)
  p.rod(grey, [0, 1.463, 0.327], [0, 1.91, 0.327], 0.126, 0.156, 16, f.paint)
  p.box(grey, 0, 1.937, 0.222, 0.334, 0.152, 0.598, f.paint)
  p.rod(iron, [0, 2.01, 0.024], [0, 2.16, 0.024], 0.129, 0.119, 12, f.paint)
  p.rod(steel, [0, 1.467, 0.327], [0, 1.342, 0.327], 0.064, 0.057, 12, f.chrome)
  p.rod(iron, [0, 1.346, 0.327], [0, 1.265, 0.327], 0.049, 0.024)
  p.rod(iron, [0.105, 1.708, 0.327], [0.195, 1.708, 0.327], 0.04)
  p.rod(steel, [0.18, 1.708, 0.327], [0.18, 1.547, 0.512], 0.013)
  p.rod(black, [0.18, 1.547, 0.512], [0.18, 1.5, 0.565], 0.022)
  // Elevating screw under the knee and polished dovetail ways.
  p.rod(iron, [0, 0.16, 0.249], [0, 0.657, 0.249], 0.081)
  for (const k of sides) {
    p.box(steel, k * 0.162, 0.829, -0.137, 0.058, 1.23, 0.042, f.chrome)
    p.box(steel, k * 0.182, 0.886, 0.187, 0.078, 0.044, 0.68, f.chrome)
    wheel(p, k * 0.712, 0.978, 0.327, k)
  }
  p.box(grey, 0, 0.751, 0.176, 0.451, 0.24, 0.713, f.paint)
  p.box(iron, 0, 0.959, 0.327, 1.3, 0.107, 0.348, f.paint)
  for (let i = -2; i <= 2; i++) p.box(steel, 0, 1.023, 0.327 + i * 0.068, 1.29, 0.023, 0.054, f.plain)
  p.rod(iron, [0, 0.788, 0.5], [0, 0.788, 0.628], 0.033)
  wheel(p, 0, 0.788, 0.64)
}

function hoist(p: Parts) {
  for (const k of sides) {
    // Hinged legs splay toward the load. Both axles sit one radius off the slab.
    const rear = k * 0.31,
      front = k * 0.458
    p.box(oxide, k * 0.384, 0.156, 0, 0.094, 0.099, 1.714, f.paint).rotation.y = k * 0.094
    for (const [x, z] of [
      [rear, -0.791],
      [front, 0.791],
    ]) {
      p.rod(black, [x - 0.038, 0.056, z], [x + 0.038, 0.056, z], 0.056, 0.056, 12)
      p.box(iron, x, 0.103, z, 0.101, 0.058, 0.063, f.plain)
    }
    p.rod(iron, [rear, 0.222, -0.61], [k * 0.034, 1.185, -0.588], 0.031)
    p.box(iron, rear, 0.205, -0.61, 0.14, 0.083, 0.178, f.plain)
    p.rod(steel, [rear - 0.08, 0.205, -0.61], [rear + 0.08, 0.205, -0.61], 0.026)
  }
  p.box(oxide, 0, 0.213, -0.61, 0.716, 0.12, 0.13, f.paint)
  p.box(oxide, 0, 0.956, -0.586, 0.14, 1.488, 0.14, f.paint)
  p.box(oxide, 0, 1.778, -0.154, 0.12, 0.148, 1.134, f.paint).rotation.x = -0.223
  p.box(iron, 0, 1.946, 0.596, 0.091, 0.097, 0.528, f.paint).rotation.x = -0.223
  p.rod(steel, [-0.089, 1.677, -0.586], [0.089, 1.677, -0.586], 0.043)
  p.rod(oxide, [0, 0.434, -0.53], [0, 1.337, -0.112], 0.082, 0.073, 12, f.paint)
  p.rod(steel, [0, 1.32, -0.12], [0, 1.82, 0.111], 0.04, 0.04, 10, f.chrome)
  p.rod(iron, [0, 0.47, -0.45], [0, 0.948, 0.037], 0.019)
  for (let i = 0; i < 8; i++) {
    const link = p.shape(iron, new T.TorusGeometry(0.02, 0.006, 4, 8), 0, 1.938 - i * 0.049, 0.777)
    link.scale.y = 1.65
    link.rotation.y = ((i % 2) * Math.PI) / 2
  }
  p.rod(ochre, [0, 1.58, 0.777], [0, 1.496, 0.777], 0.015)
  p.shape(ochre, new T.TorusGeometry(0.047, 0.014, 6, 12, 4.62), 0.046, 1.496, 0.777, f.paint).rotation.z =
    Math.PI
}

function press(p: Parts) {
  const blue = 0x395975
  for (const k of sides) {
    const x = k * 0.382
    p.box(iron, x, 0.034, 0, 0.155, 0.068, 0.68, f.paint)
    p.box(blue, x, 0.899, 0, 0.095, 1.702, 0.154, f.paint)
    for (let i = 0; i < 8; i++)
      p.rod(black, [x, 0.343 + i * 0.106, 0.075], [x, 0.343 + i * 0.106, 0.081], 0.022)
    p.rod(steel, [x, 0.767, -0.134], [x, 0.767, 0.134], 0.029)
    p.box(blue, 0, 0.86, k * 0.101, 0.896, 0.136, 0.044, f.paint)
    p.box(iron, k * 0.158, 0.957, 0, 0.2, 0.057, 0.292, f.plain)
    p.rod(iron, [k * 0.179, 1.28, 0], [k * 0.179, 1.687, 0], 0.019)
  }
  p.box(blue, 0, 1.75, 0, 0.92, 0.14, 0.216, f.paint)
  p.box(iron, 0, 1.302, 0, 0.658, 0.088, 0.203, f.paint)
  p.rod(red, [0, 1.346, 0], [0, 1.589, 0], 0.088, 0.075, 12, f.paint)
  p.rod(steel, [0, 1.588, 0], [0, 1.681, 0], 0.047, 0.047, 10, f.chrome)
  p.rod(iron, [0, 1.26, 0], [0, 1.121, 0], 0.051)
  p.rod(iron, [0.065, 1.37, 0], [0.282, 1.523, 0.204], 0.014)
  p.box(ochre, 0, 1.749, 0.11, 0.267, 0.072, 0.009, f.paint)
}

function generator(p: Parts) {
  for (const k of sides) {
    p.box(iron, 0, 0.039, k * 0.237, 0.94, 0.078, 0.088, f.paint)
    const x = k * 0.409
    p.rod(iron, [x, 0.504, -0.269], [x, 0.504, 0.269], 0.025)
    p.rod(iron, [-0.409, 0.504, k * 0.182], [0.409, 0.504, k * 0.182], 0.025)
    for (const j of sides) {
      p.rod(iron, [x, 0.077, j * 0.244], [x, 0.657, j * 0.28], 0.029)
      p.rod(iron, [x, 0.657, j * 0.28], [x, 0.711, j * 0.22], 0.029)
    }
    p.rod(iron, [x, 0.711, -0.22], [x, 0.711, 0.22], 0.029)
  }
  p.box(iron, 0, 0.104, 0, 0.854, 0.059, 0.527, f.plain)
  p.box(ochre, 0, 0.592, 0, 0.74, 0.131, 0.456, f.paint)
  p.rod(black, [-0.213, 0.651, 0], [-0.213, 0.696, 0], 0.069, 0.069, 12)
  p.box(iron, -0.161, 0.297, 0, 0.321, 0.335, 0.363, f.paint)
  p.rod(steel, [-0.031, 0.31, 0], [0.359, 0.31, 0], 0.18, 0.164, 12, f.plain)
  p.rod(red, [-0.178, 0.318, 0.172], [-0.178, 0.318, 0.238], 0.15, 0.142, 16, f.paint)
  for (let i = -2; i <= 2; i++) p.box(black, -0.178, 0.318 + i * 0.036, 0.239, 0.171, 0.017, 0.009, f.plain)
  p.box(black, 0.171, 0.361, 0.202, 0.344, 0.213, 0.097, f.plain)
  for (const x of [0.098, 0.239]) {
    p.rod(cream, [x, 0.344, 0.25], [x, 0.344, 0.266], 0.049, 0.049, 12)
    for (const k of sides) p.box(black, x + k * 0.016, 0.35, 0.267, 0.009, 0.022, 0.005, f.plain)
    p.box(red, x, 0.431, 0.254, 0.042, 0.023, 0.024, f.paint)
  }
  p.rod(iron, [-0.191, 0.421, -0.14], [-0.191, 0.436, -0.238], 0.031)
  p.rod(black, [-0.275, 0.436, -0.218], [0.094, 0.436, -0.218], 0.079, 0.079, 10)
  p.rod(iron, [0.094, 0.436, -0.218], [0.217, 0.436, -0.218], 0.035)
}
