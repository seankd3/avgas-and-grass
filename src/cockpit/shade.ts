// Soft shade in the cabin's corners, under the panel and round its tubes: one occlusion byte a
// vertex, multiplied into the cabin's indirect light (lighting.ts). Only fixed parts cast or
// receive it; a lever that moves would leave its shade behind.

import * as T from 'three'
import { type ShadeJob } from './shadeBake'

/** The cabin with its lining, back to the wall of the package tray, in the airframe's own frame, m. */
const cabin = new T.Box3(new T.Vector3(-0.45, -0.37, -0.95), new T.Vector3(0.45, 1.08, 1.3))

/** What a fixed mesh gives the bake: opaque triangles in the cabin, and where its vertices start in the job. */
export function shadeJob(fixed: T.Object3D) {
  const targets: { mesh: T.Mesh; start: number; triangles: Uint32Array }[] = []
  const at: number[] = [], facing: number[] = [], box = new T.Box3(), v = new T.Vector3()
  for (const mesh of fixed.children) {
    if (!(mesh instanceof T.Mesh) || !(mesh.material instanceof T.MeshStandardMaterial)) continue
    // Glass and netting let the light by.
    if (mesh.material.transparent || mesh.material.alphaTest || mesh.geometry.index) continue
    const { position, normal } = mesh.geometry.attributes
    const inside: number[] = []
    for (let i = 0; i < position.count; i += 3) {
      box.makeEmpty()
      for (let k = 0; k < 3; k++) box.expandByPoint(v.fromBufferAttribute(position, i + k))
      if (!box.intersectsBox(cabin)) continue
      inside.push(i)
      for (let k = i; k < i + 3; k++) {
        at.push(position.getX(k), position.getY(k), position.getZ(k))
        facing.push(normal.getX(k), normal.getY(k), normal.getZ(k))
      }
    }
    if (inside.length) targets.push({ mesh, start: at.length / 3 - 3 * inside.length, triangles: Uint32Array.from(inside) })
  }
  const position = new Float32Array(at)
  const job: ShadeJob = { casters: position.slice(), position, normal: new Float32Array(facing) }
  return { job, targets }
}

/**
 * Give every mesh of the airplane its shade byte, all open, and start the bake. Call it before the
 * moving parts are batched, which needs their attributes to match; `done` gets each fixed mesh
 * whose shade has arrived.
 */
export function cabinShade(root: T.Object3D, fixed: T.Object3D, done: (mesh: T.Mesh) => void) {
  root.traverse((o) => {
    if (!(o instanceof T.Mesh) || o.geometry.attributes.shade || !o.geometry.attributes.position) return
    o.geometry.setAttribute('shade', new T.BufferAttribute(new Uint8Array(o.geometry.attributes.position.count), 1, true))
  })
  if (typeof Worker === 'undefined') return
  const { job, targets } = shadeJob(fixed)
  const worker = new Worker(new URL('./shade.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
    worker.terminate()
    for (const { mesh, start, triangles } of targets) {
      const shade = mesh.geometry.attributes.shade as T.BufferAttribute
      triangles.forEach((first, t) => {
        for (let k = 0; k < 3; k++) shade.array[first + k] = data[start + 3 * t + k]
      })
      shade.needsUpdate = true
      done(mesh)
    }
  }
  // Without it the cabin is only as flat as it was.
  worker.onerror = () => worker.terminate()
  worker.postMessage(job, [job.casters.buffer, job.position.buffer, job.normal.buffer])
}
