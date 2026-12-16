// Small, dependency-free 3D and linear-algebra helpers for the engineering core.
// Right-handed, Y up. Quaternions are [x, y, z, w]. Matrices are row-major 3x3 arrays.

export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]
export type Mat3 = [number, number, number, number, number, number, number, number, number]
export type Pose = { position: Vec3; quaternion: Quat }

export const ZERO: Vec3 = [0, 0, 0]
export const IDENTITY_QUAT: Quat = [0, 0, 0, 1]
export const identityPose = (): Pose => ({ position: [0, 0, 0], quaternion: [0, 0, 0, 1] })
export const pose = (position: Vec3 = [0, 0, 0], quaternion: Quat = [0, 0, 0, 1]): Pose => ({ position, quaternion })

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
export const distance = (a: Vec3, b: Vec3) => length(sub(a, b))
export function normalize(a: Vec3): Vec3 {
  const l = length(a)
  return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}
/** Any unit vector perpendicular to `a`. */
export function perpendicular(a: Vec3): Vec3 {
  const n = normalize(a)
  const helper: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  return normalize(cross(n, helper))
}
/** The part of `v` perpendicular to the unit vector `n`. */
export const reject = (v: Vec3, n: Vec3): Vec3 => sub(v, scale(n, dot(v, n)))
export const angleBetween = (a: Vec3, b: Vec3) =>
  Math.acos(Math.max(-1, Math.min(1, dot(normalize(a), normalize(b)))))

export function quatMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}
export const quatConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]
export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3])
  return l > 1e-15 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1]
}
export function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
  const n = normalize(axis)
  const s = Math.sin(angle / 2)
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)]
}
/** The shortest rotation taking unit vector `from` onto unit vector `to`. */
export function quatFromTo(from: Vec3, to: Vec3): Quat {
  const a = normalize(from)
  const b = normalize(to)
  const d = dot(a, b)
  if (d < -1 + 1e-12) return quatFromAxisAngle(perpendicular(a), Math.PI)
  const c = cross(a, b)
  return quatNormalize([c[0], c[1], c[2], 1 + d])
}
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q
  // v + 2w(q×v) + 2 q×(q×v)
  const tx = 2 * (y * v[2] - z * v[1])
  const ty = 2 * (z * v[0] - x * v[2])
  const tz = 2 * (x * v[1] - y * v[0])
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)]
}
/** Signed rotation angle of `q` about unit `axis` (twist component of a swing-twist split). */
export function twistAngle(q: Quat, axis: Vec3): number {
  const p = dot([q[0], q[1], q[2]], axis)
  return 2 * Math.atan2(p, q[3])
}

export function composePose(parent: Pose, child: Pose): Pose {
  return {
    position: add(parent.position, rotate(parent.quaternion, child.position)),
    quaternion: quatNormalize(quatMul(parent.quaternion, child.quaternion)),
  }
}
export function invertPose(p: Pose): Pose {
  const qi = quatConj(p.quaternion)
  return { position: scale(rotate(qi, p.position), -1), quaternion: qi }
}
export const transformPoint = (p: Pose, v: Vec3): Vec3 => add(p.position, rotate(p.quaternion, v))
export const transformDir = (p: Pose, v: Vec3): Vec3 => rotate(p.quaternion, v)

export function mat3FromQuat(q: Quat): Mat3 {
  const [x, y, z, w] = q
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ]
}
export function mat3Mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]
  return r
}
export const mat3Transpose = (a: Mat3): Mat3 => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]]
export const mat3Add = (a: Mat3, b: Mat3): Mat3 => a.map((v, i) => v + b[i]) as Mat3
export const diag3 = (x: number, y: number, z: number): Mat3 => [x, 0, 0, 0, y, 0, 0, 0, z]
export const mat3Vec = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
]
/** Rotate an inertia tensor from body axes into the frame of `q`: R I Rᵀ. */
export const rotateInertia = (i: Mat3, q: Quat): Mat3 => {
  const r = mat3FromQuat(q)
  return mat3Mul(mat3Mul(r, i), mat3Transpose(r))
}
/** Parallel-axis (Steiner) term for a point mass m offset by d: m(|d|² I − d dᵀ). */
export function steiner(m: number, d: Vec3): Mat3 {
  const dd = dot(d, d)
  return [
    m * (dd - d[0] * d[0]), -m * d[0] * d[1], -m * d[0] * d[2],
    -m * d[1] * d[0], m * (dd - d[1] * d[1]), -m * d[1] * d[2],
    -m * d[2] * d[0], -m * d[2] * d[1], m * (dd - d[2] * d[2]),
  ]
}

/** Solve A x = b in place by Gaussian elimination with partial pivoting. A is n×n row-major. */
export function solveDense(a: Float64Array, b: Float64Array, n: number): Float64Array {
  const lu = luFactor(a, n)
  return luSolve(lu, b)
}

export type LU = { lu: Float64Array; piv: Int32Array; n: number; singular: boolean }
export function luFactor(a: Float64Array, n: number): LU {
  const lu = new Float64Array(a)
  const piv = new Int32Array(n)
  let singular = false
  for (let i = 0; i < n; i++) piv[i] = i
  for (let k = 0; k < n; k++) {
    let p = k
    let max = Math.abs(lu[k * n + k])
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(lu[i * n + k])
      if (v > max) (max = v), (p = i)
    }
    if (max < 1e-300) {
      singular = true
      continue
    }
    if (p !== k) {
      for (let j = 0; j < n; j++) {
        const t = lu[k * n + j]
        lu[k * n + j] = lu[p * n + j]
        lu[p * n + j] = t
      }
      const t = piv[k]
      piv[k] = piv[p]
      piv[p] = t
    }
    const d = lu[k * n + k]
    for (let i = k + 1; i < n; i++) {
      const f = (lu[i * n + k] /= d)
      if (f === 0) continue
      for (let j = k + 1; j < n; j++) lu[i * n + j] -= f * lu[k * n + j]
    }
  }
  return { lu, piv, n, singular }
}
export function luSolve({ lu, piv, n }: LU, b: Float64Array): Float64Array {
  const x = new Float64Array(n)
  for (let i = 0; i < n; i++) x[i] = b[piv[i]]
  for (let i = 0; i < n; i++) {
    let s = x[i]
    for (let j = 0; j < i; j++) s -= lu[i * n + j] * x[j]
    x[i] = s
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i]
    for (let j = i + 1; j < n; j++) s -= lu[i * n + j] * x[j]
    const d = lu[i * n + i]
    x[i] = d !== 0 ? s / d : 0
  }
  return x
}

/** Piecewise-linear lookup in a table of [x, y] rows sorted by x, clamped at the ends. */
export function lerpTable(table: readonly (readonly [number, number])[], x: number): number {
  if (x <= table[0][0]) return table[0][1]
  for (let i = 1; i < table.length; i++) {
    const [x1, y1] = table[i]
    if (x <= x1) {
      const [x0, y0] = table[i - 1]
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
    }
  }
  return table[table.length - 1][1]
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
