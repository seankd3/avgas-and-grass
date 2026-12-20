import * as T from 'three'
import { MeshLambertNodeMaterial } from 'three/webgpu'
import {
  Fn,
  abs,
  attribute,
  clamp,
  cos,
  float,
  max,
  modelNormalMatrix,
  normalLocal,
  normalize,
  positionLocal,
  sign,
  sin,
  vec3,
} from 'three/tsl'
import { primaries, tailEdge } from './wing'
import { bird, stature, type Species } from './behavior'

// Volumetric impostors keep their silhouettes when seen vertically from a plane.
// Geometry is in units of animal height. A single per-instance phase drives the feet or wings.
export function silhouette(s: Species) {
  const xyz: number[] = [],
    rgb: number[] = [],
    motion: number[] = []
  function part(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    l: number,
    pitch = 0,
    move = 0,
    roll = 0,
    detail = move ? 0 : 1,
  ) {
    const p = new T.IcosahedronGeometry(1, detail)
      .scale(w, h, l)
      .rotateX(pitch)
      .rotateZ(roll)
      .translate(x, y, z).attributes.position
    const c = new T.Color(color)
    for (let i = 0; i < p.count; i++) {
      xyz.push(p.getX(i), p.getY(i), p.getZ(i))
      rgb.push(c.r, c.g, c.b)
      motion.push(move * (bird(s) ? 1 : Math.max(0, 0.55 - p.getY(i))))
    }
  }
  if (bird(s)) {
    const eagle = s === 'eagle',
      wing = eagle ? 0x392a24 : 0x1d2027
    part(wing, 0, 0, 0, 0.34, 0.36, 1.06)
    part(eagle ? 0xf2eddb : wing, 0, 0.08, 1, 0.235, 0.238, 0.31)
    part(eagle ? 0xc69336 : 0x13131b, 0, 0.03, 1.21, 0.102, 0.103, 0.182)
    // Closed, cambered vanes retain their thickness edge-on. A wide base
    // overlaps the neighbouring vane but the tips have clear air between them.
    function vane(x: number, z: number, tx: number, ty: number, tz: number, width: number, tail = false) {
      const c = new T.Color(tail && eagle ? 0xe9e6d5 : wing)
      const dx = tx - x, dz = tz - z
      const k = width / Math.hypot(dx, dz)
      const mx = x + dx * 0.56, mz = z + dz * 0.56
      const y = tail ? 0 : 0.059
      const points = [
        [x, y, z], [mx - k * dz, y, mz + k * dx], [mx, y + 0.035, mz],
        [mx + k * dz, y, mz - k * dx], [mx, y - 0.035, mz], [tx, ty, tz],
      ]
      for (const i of [0,1,2, 2,1,5, 0,2,3, 3,2,5, 0,3,4, 4,3,5, 0,4,1, 1,4,5]) {
        xyz.push(...points[i])
        rgb.push(c.r, c.g, c.b)
        motion.push(tail ? 0 : 1)
      }
    }
    for (let j = -5; j <= 5; j++) {
      const x = j * 0.103
      vane(0, -0.49, x, -0.034, tailEdge(eagle, x), 0.14, true)
    }
    for (const d of [-1, 1]) {
      part(wing, d * 0.93, 0.084, -0.014, 1.09, 0.108, 0.762, 0, 1)
      part(wing, d * 1.78, 0.072, 0.141, 0.86, 0.081, 0.482, 0, 1)
      for (let j = 0; j < 8; j++) {
        const x = d * (0.32 + 0.212 * j)
        vane(x, 0.31, x + d * 0.237, -0.054, -0.708, 0.219)
      }
      for (const [j, [x, z]] of primaries(eagle).entries()) {
        const u = j / 9
        vane(d * (1.54 + u * 0.28), 0.19, d * x, 0.061 + 0.13 * u * u, z, 0.179)
      }
    }
  } else {
    const bear = s === 'bear',
      coat = { bear: 0x563925, moose: 0x382b26, caribou: 0x684931, sheep: 0xe3dfd4, fox: 0xbe5b28 }[s]
    const pale = s === 'caribou' ? 0xd1c4aa : coat
    part(coat, 0, 0.64, 0, bear ? 0.325 : 0.19, bear ? 0.34 : 0.227, bear ? 0.76 : 0.51)
    if (bear) {
      part(0x917155, 0, 0.782, 0.31, 0.31, 0.368, 0.291)
      part(0x816650, 0, 0.706, 0.903, 0.11, 0.094, 0.144)
    }
    if (s === 'moose') part(0x32211b, 0, 0.688, 0.547, 0.052, 0.169, 0.059)
    if (s === 'fox') {
      part(coat, 0, 0.568, -0.737, 0.123, 0.137, 0.442, -0.67)
      part(0xf3e9d4, 0, 0.332, -1.142, 0.083, 0.092, 0.158, -0.21, 0, 0, 0)
    }
    part(pale, 0, bear ? 0.72 : 0.808, 0.387, bear ? 0.248 : 0.121, 0.17, 0.274, bear ? 0 : -0.83)
    part(
      coat,
      0,
      bear ? 0.765 : 0.84,
      bear ? 0.69 : 0.62,
      bear ? 0.191 : 0.102,
      bear ? 0.18 : 0.112,
      0.212,
      0.27,
    )
    if (s === 'caribou') part(pale, 0, 0.69, -0.414, 0.137, 0.17, 0.119)
    for (const d of [-1, 1]) {
      for (const f of [-1, 1])
        part(coat, d * 0.135, 0.327, f * 0.365, bear ? 0.114 : 0.053, 0.4, bear ? 0.16 : 0.075, 0, f * d)
      if (s === 'fox') part(0x291b18, d * 0.072, 0.952, 0.539, 0.051, 0.134, 0.053, 0, 0, -d * 0.31, 0)
      if (s === 'sheep') part(0xb19566, d * 0.132, 0.886, 0.515, 0.068, 0.132, 0.138)
      if (s === 'moose') {
        part(0xb39972, d * 0.159, 0.96, 0.49, 0.032, 0.154, 0.032, -0.22, 0, -d * 1.08, 0)
        part(0xb49a73, d * 0.269, 1.059, 0.46, 0.026, 0.118, 0.172, 0, 0, -d * 0.61)
        for (const z of [0.33, 0.44, 0.55])
          part(0xc9ac7c, d * 0.328, 1.15, z, 0.015, 0.102, 0.022, 0, 0, -d * 0.42, 0)
      }
      if (s === 'caribou') {
        part(0xb39972, d * 0.153, 1.078, 0.61, 0.024, 0.187, 0.036, -0.39, 0, -d * 0.68)
        part(0xc2ac84, d * 0.24, 1.243, 0.59, 0.022, 0.139, 0.029, 0.58, 0, d * 0.26)
        part(0xbda07f, d * 0.185, 1.16, 0.678, 0.02, 0.115, 0.018, 0.93)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  g.computeVertexNormals()
  g.setIndex(motion.map((_, i) => i))
  return { g, motion: Float32Array.from(motion) }
}

// The motion shaders read each mesh's attributes. Share their nodes so
// turning toward a new species can reuse the same compiled animation.
function animation(isBird: boolean) {
  const nodes: Pick<MeshLambertNodeMaterial, 'positionNode' | 'normalNode'> = { positionNode: null, normalNode: null }
  if (isBird) {
    nodes.positionNode = Fn(() => {
      const pos = positionLocal
      const ph = attribute('phase', 'vec2')
      const motion = attribute('motion', 'float')
      const side = sign(pos.x)
      const span = max(float(0), abs(pos.x).sub(0.19))
      const joint = clamp(span.sub(1.12).div(0.4), float(0), float(1))
      const wrist = joint.mul(joint).mul(0.2).add(max(float(0), span.sub(1.52)))
      const bend = motion.mul(ph.y)
      const flap = motion.mul(ph.x)
      const hand = flap.sub(bend)
      const sweep = max(bend, float(0)).mul(0.41)
      const reach = wrist.mul(cos(sweep))
      const dx = side.mul(span.sub(wrist).mul(cos(flap)).add(reach.mul(cos(hand))).sub(span))
      const dy = span.sub(wrist).mul(sin(flap)).add(reach.mul(sin(hand)))
      const dz = wrist.mul(sin(sweep)).negate()
      return pos.add(vec3(dx, dy, dz))
    })()

    nodes.normalNode = Fn(() => {
      const pos = positionLocal
      const ph = attribute('phase', 'vec2')
      const motion = attribute('motion', 'float')
      const side = sign(pos.x)
      const span = max(float(0), abs(pos.x).sub(0.19))
      const joint = clamp(span.sub(1.12).div(0.4), float(0), float(1))
      const tilt = side.mul(motion.mul(ph.x).sub(motion.mul(ph.y).mul(joint)))
      const c = cos(tilt)
      const sn = sin(tilt)
      const rotN = vec3(normalLocal.x.mul(c).sub(normalLocal.y.mul(sn)), normalLocal.x.mul(sn).add(normalLocal.y.mul(c)), normalLocal.z)
      return normalize(modelNormalMatrix.mul(rotN))
    })()
  } else {
    nodes.positionNode = Fn(() => {
      const pos = positionLocal.toVar()
      const ph = attribute('phase', 'vec2')
      const motion = attribute('motion', 'float')
      pos.z.addAssign(motion.mul(ph.x))
      return pos
    })()
  }
  return nodes
}

const wings = /* @__PURE__ */ animation(true)
const stride = /* @__PURE__ */ animation(false)

export function batch(parent: T.Object3D, s: Species, limit: number, geometry: T.BufferGeometry) {
  const phase = new T.InstancedBufferAttribute(new Float32Array(limit * 2), 2).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('phase', phase)
  const isBird = bird(s)
  const material = new MeshLambertNodeMaterial({ vertexColors: true, fog: true, ...(isBird ? wings : stride) })
  const mesh = new T.InstancedMesh(geometry, material, limit)
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.count = 0
  mesh.castShadow = !isBird
  mesh.frustumCulled = false // Individual animals have already passed the camera frustum.
  parent.add(mesh)
  const pose = new T.Object3D()
  return {
    mesh,
    add(position: T.Vector3, yaw: number, size: number, cycle: number, dead: boolean, bend = 0, identity: object = position) {
      const i = mesh.count++
      pose.position.copy(position)
      pose.scale.setScalar(stature[s] * size)
      pose.rotation.set(0, yaw, dead ? 1.54 : 0, 'YXZ')
      if (dead) pose.position.y += pose.scale.x * 0.28
      pose.updateMatrix()
      mesh.setMatrixAt(i, pose.matrix)
      phase.setXY(i, cycle, bend)
    },
    finish() {
      mesh.visible = mesh.count > 0
      if (!mesh.visible) return
      // A distant eagle should only upload one transform and one phase,
      // even if the batch was culled by the previous render pass.
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
      phase.clearUpdateRanges()
      phase.addUpdateRange(0, mesh.count * 2)
      mesh.instanceMatrix.needsUpdate = phase.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      mesh.dispose()
    },
  }
}

// Store by identity so that culling a neighbour never transfers its velocity.
export function previousPoses(geometry: T.BufferGeometry, limit: number) {
  const matrices = new T.InstancedBufferAttribute(new Float32Array(limit * 16), 16).setUsage(T.DynamicDrawUsage)
  const phases = new T.InstancedBufferAttribute(new Float32Array(limit * 2), 2).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('priorPose', matrices)
  geometry.setAttribute('priorPhase', phases)
  const records = new WeakMap<object, { frame: number; pose: T.Matrix4; cycle: number; bend: number }>()
  let frame = 0
  return {
    record(i: number, id: object, pose: T.Matrix4, cycle: number, bend: number) {
      const last = records.get(id)
      const valid = last && last.frame === frame - 1
      matrices.set((valid ? last.pose : pose).elements, i * 16)
      phases.setXY(i, valid ? last.cycle : cycle, valid ? last.bend : bend)
      if (last) {
        last.frame = frame
        last.pose.copy(pose)
        last.cycle = cycle
        last.bend = bend
      } else records.set(id, { frame, pose: pose.clone(), cycle, bend })
    },
    finish(count: number) {
      frame++
      if (!count) return
      for (const attribute of [matrices, phases]) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, count * attribute.itemSize)
        attribute.needsUpdate = true
      }
    },
  }
}
