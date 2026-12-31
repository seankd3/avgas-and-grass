import * as T from 'three'
import { temporalAA, temporalSurface } from '../render/post/surface'
import { plumage, type Bird } from './flight'
import { wingUnit } from './behavior'

/** A bird too far off to count its feathers. Its span, colours and beat are those of the close one. */
export const silhouette = (kind: Bird) => plumage(kind, false)

/** One draw for every bird of a kind, each with its own flap and bend of the wrist. */
export function batch(parent: T.Object3D, s: Bird, limit: number, geometry: T.BufferGeometry) {
  const phase = new T.InstancedBufferAttribute(new Float32Array(limit * 2), 2).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('phase', phase)
  const material = new T.MeshPhongMaterial({ vertexColors: true, ...(s === 'raven' ? { specular: 0x4a5160, shininess: 34 } : { specular: 0x1c1f24, shininess: 22 }) })
  // Visibility compacts these batches every frame. A slot is not an animal ID.
  const history = temporalAA ? previousPoses(geometry, limit) : undefined
  if (history) temporalSurface(material, { previousPosition: '(priorPose * vec4(priorVertex,1.)).xyz' })
  material.customProgramCacheKey = () => 'wing'
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec2 phase; attribute float motion;\n' + shader.vertexShader
    if (history) shader.vertexShader = 'attribute mat4 priorPose; attribute vec2 priorPhase;\n' + shader.vertexShader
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
  }
  const mesh = new T.InstancedMesh(geometry, material, limit)
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.count = 0
  mesh.frustumCulled = false // Individual animals have already passed the camera frustum.
  parent.add(mesh)
  const pose = new T.Object3D()
  return {
    mesh,
    add(position: T.Vector3, yaw: number, size: number, cycle: number, dead: boolean, bend = 0, identity: object = position, bank = 0, pitch = 0) {
      const i = mesh.count++
      pose.position.copy(position)
      pose.scale.setScalar(wingUnit[s] * size)
      pose.rotation.set(dead ? 0 : pitch, yaw, dead ? 1.54 : bank, 'YXZ')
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
