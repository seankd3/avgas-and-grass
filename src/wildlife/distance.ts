import * as T from 'three'
import { temporalAA, temporalSurface } from '../render/post/surface'
import { mammalOutline } from './outline'
import { primaries, tailEdge } from './wing'
import { bird, stature, type Species } from './behavior'
import { limb, limbs } from './limbs'

// Volumetric impostors keep their silhouettes when seen vertically from a plane.
// Geometry is in units of animal height. Two per-instance numbers drive the wings (flap, wrist) or the
// legs (place in the stride, speed).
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
  ) {
    const p = new T.IcosahedronGeometry(1, move ? 0 : 1)
      .scale(w, h, l)
      .rotateX(pitch)
      .translate(x, y, z).attributes.position
    const c = new T.Color(color)
    for (let i = 0; i < p.count; i++) {
      xyz.push(p.getX(i), p.getY(i), p.getZ(i))
      rgb.push(c.r, c.g, c.b)
      motion.push(move)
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
  } else return mammalOutline(s)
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
  const reach = bird(s) ? undefined : limb(s)
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec2 phase; attribute float motion;\n' + shader.vertexShader
    if (history) shader.vertexShader = 'attribute mat4 priorPose; attribute vec2 priorPhase;\n' + shader.vertexShader
    if (bird(s)) {
      shader.vertexShader = `
        vec3 wingOffset(float side, float span, float wrist, float flap, float bend) {
          float hand = flap - bend;
          float sweep = max(bend,0.) * .41;
          float reach = wrist * cos(sweep);
          return vec3(side*((span-wrist)*cos(flap) + reach*cos(hand) - span),
                      (span-wrist)*sin(flap) + reach*sin(hand), -wrist*sin(sweep));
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
        // Integrate a linear bend over the joint to avoid a hard crease.
        float joint = clamp((span-1.12)/.4,0.,1.);
        float wrist = .2*joint*joint + max(0.,span-1.52);
        float bend = motion * phase.y;
        float flap = motion * phase.x;
        float tilt = side * (flap - bend * joint);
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
      Object.assign(shader.uniforms, { limb: { value: reach![0] }, joint: { value: reach![1] } })
      shader.vertexShader = limbs + shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n transformed.yz += limbOffset(position, motion, phase);' +
          (history ? 'vec3 priorVertex = position + vec3(0.,limbOffset(position, motion, priorPhase));' : ''),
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
