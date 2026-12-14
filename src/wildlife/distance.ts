import * as T from 'three'
import { bird, stature, type Species } from './behavior'

// Volumetric impostors keep their silhouettes when seen vertically from a plane.
// Geometry is in units of animal height. A single per-instance phase drives the feet or wings.
function silhouette(s: Species) {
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
  ) {
    const p = new T.IcosahedronGeometry(1, move ? 0 : 1)
      .scale(w, h, l)
      .rotateX(pitch)
      .rotateZ(roll)
      .translate(x, y, z).attributes.position
    const c = new T.Color(color)
    for (let i = 0; i < p.count; i++) {
      xyz.push(p.getX(i), p.getY(i), p.getZ(i))
      rgb.push(c.r, c.g, c.b)
      motion.push(move * (bird(s) ? Math.abs(p.getX(i)) : Math.max(0, 0.55 - p.getY(i))))
    }
  }
  if (bird(s)) {
    const eagle = s === 'eagle',
      wing = eagle ? 0x392a24 : 0x1d2027
    part(wing, 0, 0, 0, 0.42, 0.42, 1.28)
    part(eagle ? 0xf2eddb : wing, 0, 0.08, 1, 0.32, 0.34, 0.53)
    part(eagle ? 0xc69336 : 0x13131b, 0, 0.03, 1.45, 0.169, 0.13, 0.31)
    part(eagle ? 0xe9e6d5 : wing, 0, 0, -1, 0.58, 0.11, 0.66)
    for (const d of [-1, 1]) {
      part(wing, d * 1.41, 0, 0, 1.68, 0.139, 0.94, 0, 1)
      for (let j = 0; j < 7; j++)
        part(wing, d * (2.14 + j * 0.112), 0, -0.49 + 0.118 * j, 0.93, 0.08, 0.16, 0, 1)
    }
  } else {
    const bear = s === 'bear',
      coat = { bear: 0x563925, moose: 0x382b26, caribou: 0x684931, sheep: 0xe3dfd4, fox: 0xbe5b28 }[s]
    const pale = s === 'caribou' ? 0xd1c4aa : coat
    part(coat, 0, 0.64, 0, 0.315, bear ? 0.4 : 0.29, 0.81)
    part(pale, 0, bear ? 0.72 : 0.808, 0.43, 0.248, 0.261, 0.43, bear ? 0 : -0.83)
    part(coat, 0, bear ? 0.73 : 0.91, 0.753, 0.174, 0.16, 0.3, 0.27)
    if (s === 'caribou') part(pale, 0, 0.69, -0.568, 0.174, 0.19, 0.21)
    for (const d of [-1, 1]) {
      for (const f of [-1, 1])
        part(coat, d * 0.135, 0.327, f * 0.365, bear ? 0.114 : 0.053, 0.4, bear ? 0.16 : 0.075, 0, f * d)
      if (s === 'moose' || s === 'caribou') {
        part(0xb39972, d * 0.153, 1.078, 0.61, 0.024, 0.187, 0.036, -0.39, 0, -d * 0.68)
        part(0xc2ac84, d * 0.24, 1.243, 0.59, 0.022, 0.139, s === 'moose' ? 0.134 : 0.029, 0.58, 0, d * 0.26)
        part(0xbda07f, d * 0.185, 1.16, 0.678, 0.02, 0.115, 0.018, 0.93)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  g.setAttribute('motion', new T.Float32BufferAttribute(motion, 1))
  g.computeVertexNormals()
  return g
}

export function batch(parent: T.Object3D, s: Species, limit: number) {
  const geometry = silhouette(s)
  const phase = new T.InstancedBufferAttribute(new Float32Array(limit), 1).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('phase', phase)
  const material = new T.MeshLambertMaterial({ vertexColors: true })
  material.customProgramCacheKey = () => (bird(s) ? 'wing' : 'hoof')
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute float phase, motion;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n' +
          (bird(s) ? 'transformed.y += motion * phase;' : 'transformed.z += motion * phase;'),
      )
  }
  const mesh = new T.InstancedMesh(geometry, material, limit)
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.count = 0
  mesh.castShadow = !bird(s)
  mesh.frustumCulled = false // Individual animals have already passed the camera frustum.
  parent.add(mesh)
  const pose = new T.Object3D()
  return {
    mesh,
    add(position: T.Vector3, yaw: number, size: number, cycle: number, dead: boolean) {
      const i = mesh.count++
      pose.position.copy(position)
      pose.scale.setScalar(stature[s] * size)
      pose.rotation.set(0, yaw, dead ? 1.54 : 0, 'YXZ')
      if (dead) pose.position.y += pose.scale.x * 0.28
      pose.updateMatrix()
      mesh.setMatrixAt(i, pose.matrix)
      phase.setX(i, cycle)
    },
    finish() {
      mesh.visible = mesh.count > 0
      if (!mesh.visible) return
      // A distant eagle should only upload one transform and one phase,
      // even if the batch was culled by the previous render pass.
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
      phase.clearUpdateRanges()
      phase.addUpdateRange(0, mesh.count)
      mesh.instanceMatrix.needsUpdate = phase.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      mesh.dispose()
    },
  }
}
