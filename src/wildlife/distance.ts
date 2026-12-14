import * as T from 'three'
import { temporalAA, temporalSurface } from '../render/post/surface'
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
      motion.push(move * (bird(s) ? 1 : Math.max(0, 0.55 - p.getY(i))))
    }
  }
  if (bird(s)) {
    const eagle = s === 'eagle',
      wing = eagle ? 0x392a24 : 0x1d2027
    part(wing, 0, 0, 0, 0.34, 0.36, 1.06)
    part(eagle ? 0xf2eddb : wing, 0, 0.08, 1, 0.235, 0.238, 0.31)
    part(eagle ? 0xc69336 : 0x13131b, 0, 0.03, 1.21, 0.102, 0.103, 0.182)
    part(eagle ? 0xe9e6d5 : wing, 0, 0, -1, 0.58, 0.11, 0.66)
    for (const d of [-1, 1]) {
      part(wing, d * 1.16, 0.06, 0, 1.26, 0.114, 0.81, 0, 1)
      for (let j = 0; j < 7; j++)
        part(wing, d * (1.95 + j * 0.096), 0, -0.49 + 0.118 * j, 0.87, 0.054, 0.167, 0, 1)
    }
  } else {
    const bear = s === 'bear',
      coat = { bear: 0x563925, moose: 0x382b26, caribou: 0x684931, sheep: 0xe3dfd4, fox: 0xbe5b28 }[s]
    const pale = s === 'caribou' ? 0xd1c4aa : coat
    part(coat, 0, 0.64, 0, bear ? 0.325 : 0.19, bear ? 0.34 : 0.227, bear ? 0.76 : 0.51)
    if (bear) {
      part(0x917155, 0, 0.753, 0.294, 0.309, 0.362, 0.31)
      part(0x816650, 0, 0.706, 0.903, 0.11, 0.094, 0.144)
    }
    if (s === 'moose') part(0x32211b, 0, 0.725, 0.547, 0.052, 0.131, 0.059)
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
      if (s === 'sheep') part(0xb19566, d * 0.132, 0.886, 0.515, 0.068, 0.132, 0.138)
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
  g.computeVertexNormals()
  g.setIndex(motion.map((_, i) => i))
  return { g, motion: Float32Array.from(motion) }
}

const wildlifeDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })

export function batch(parent: T.Object3D, s: Species, limit: number, geometry: T.BufferGeometry) {
  const phase = new T.InstancedBufferAttribute(new Float32Array(limit * 2), 2).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('phase', phase)
  const material = new T.MeshLambertMaterial({ vertexColors: true })
  // Visibility compacts these batches every frame. A slot is not an animal ID.
  const history = temporalAA ? previousPoses(geometry, limit) : undefined
  if (history) temporalSurface(material, { previousPosition: '(priorPose * vec4(priorVertex,1.)).xyz' })
  material.customProgramCacheKey = () => (bird(s) ? 'wing' : 'hoof')
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec2 phase; attribute float motion;\n' + shader.vertexShader
    if (history) shader.vertexShader = 'attribute mat4 priorPose; attribute vec2 priorPhase;\n' + shader.vertexShader
    if (bird(s)) {
      shader.vertexShader = `
        vec3 wingOffset(float side, float span, float wrist, float flap, float bend) {
          return vec3(side*((span-wrist)*(cos(flap)-1.) + wrist*(cos(flap-bend)-1.)),
                      (span-wrist)*sin(flap) + wrist*sin(flap-bend), -wrist*max(bend,0.)*.41);
        }
      ` + shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `
        #include <beginnormal_vertex>
        // The wrist lags the shoulder on the recovery stroke. Rotate the
        // shading frame too, so highlights travel across the primary vanes.
        float side = sign(position.x);
        float span = max(0., abs(position.x)-.19);
        float wrist = max(0., span-1.32);
        float bend = motion * phase.y;
        float flap = motion * phase.x;
        float tilt = side * (flap - bend * smoothstep(1.15,1.67,span));
        objectNormal.xy = mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt)) * objectNormal.xy;
      `,
        )
        .replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        transformed += wingOffset(side,span,wrist,flap,bend);
        ${history ? 'vec3 priorVertex = position + wingOffset(side,span,wrist,motion*priorPhase.x,motion*priorPhase.y);' : ''}
      `,
        )
    } else {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n transformed.z += motion * phase.x;' +
          (history ? 'vec3 priorVertex = position + vec3(0.,0.,motion*priorPhase.x);' : ''),
      )
    }
  }
  const mesh = new T.InstancedMesh(geometry, material, limit)
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.count = 0
  mesh.castShadow = !bird(s)
  if (mesh.castShadow) mesh.customDepthMaterial = wildlifeDepthMaterial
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
      history?.record(i, identity, pose.matrix, cycle, bend)
    },
    finish() {
      history?.finish(mesh.count)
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
