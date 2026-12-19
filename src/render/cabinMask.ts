import * as T from 'three'
import { contactRadius } from './post/occlusion'
import { canBatchDepth } from './shadows'

export const cabinNear = .012, cabinFar = 8

// Only closed, convex, opaque faces authored in the cabin's XY plane opt in.
// The airframe bake keeps their material and expands the face into triangles.
// Use the actual baked vertices so the mask follows the pilot's view and zoom.
export function cabinMask(aircraft: T.Object3D) {
  let face: T.Mesh<T.BufferGeometry, T.Material> | undefined
  aircraft.traverse(o => {
    if (o instanceof T.Mesh && o.material.userData?.convexOccluder) face = o
  })
  if (!face || face instanceof T.BatchedMesh || face instanceof T.InstancedMesh) return
  const panel = face
  const position = panel.geometry.attributes.position as T.BufferAttribute
  const vertices: T.Vector3[] = []
  for (let i = 0; i < position.count; i++) {
    const v = new T.Vector3().fromBufferAttribute(position, i)
    if (!vertices.some(p => p.equals(v))) vertices.push(v)
  }
  if (vertices.length < 3) return
  const middle = new T.Vector3()
  for (const v of vertices) middle.add(v)
  middle.divideScalar(vertices.length)
  const angle = (v: T.Vector3) => Math.atan2(v.y - middle.y, v.x - middle.x)
  vertices.sort((a, b) => angle(a) - angle(b))
  const projected = vertices.map(() => new T.Vector3())
  const points = new T.BufferAttribute(new Float32Array(vertices.length * 3), 3)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', points)
  const indices: number[] = []
  for (let i = 2; i < vertices.length; i++) indices.push(0, i - 1, i)
  geometry.setIndex(indices)
  const material = new T.ShaderMaterial({
    colorWrite: false,
    vertexShader: 'void main(){ gl_Position=vec4(position.xy,-1.,1.); }',
    fragmentShader: 'void main(){ gl_FragColor=vec4(0.); }',
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.renderOrder = -1
  mesh.visible = false
  mesh.raycast = () => {}
  const view = new T.Matrix4(), center = new T.Vector3(), light = new T.Vector3()

  function update(camera: T.PerspectiveCamera, sun: T.Vector3, width: number, height: number) {
    // A dent can change the triangulation's silhouette. Fall back to full
    // shading after any position edit, and when the panel is clipped.
    if (position.version || panel.geometry.attributes.position !== position || !canBatchDepth(panel.material)) return false
    if (('wireframe' in panel.material && panel.material.wireframe) || panel.material.side !== T.FrontSide) return false
    for (let node: T.Object3D | null = panel; node; node = node.parent) if (!node.visible) return false
    view.multiplyMatrices(camera.matrixWorldInverse, panel.matrixWorld)
    center.setScalar(0)
    const w = width * .5, h = height * .5
    for (let i = 0; i < vertices.length; i++) {
      const p = projected[i].copy(vertices[i]).applyMatrix4(view)
      if (p.z >= -cabinNear || p.z <= -cabinFar) return false
      p.applyMatrix4(camera.projectionMatrix)
      p.x *= w
      p.y *= h
      center.add(p)
    }
    center.divideScalar(vertices.length)
    // AO reaches farther than bloom, cloud reconstruction and motion blur.
    // Leave extra room for half-resolution filtering and MSAA boundaries.
    const projection = camera.projectionMatrix.elements
    const margin = contactRadius * Math.max(1, (width * projection[0]) / (height * projection[5])) + 8
    let radius = Infinity
    // Glare samples the sun's bloom globally. Keep its source unobstructed.
    light.copy(sun).transformDirection(camera.matrixWorldInverse)
    let coversSun = light.z < 0
    if (coversSun) {
      light.applyMatrix4(camera.projectionMatrix)
      light.x *= w
      light.y *= h
    }
    let a = projected[projected.length - 1]
    for (const b of projected) {
      const dx = b.x - a.x, dy = b.y - a.y
      const length = Math.hypot(dx, dy)
      const distance = (dx * (center.y - a.y) - dy * (center.x - a.x)) / length
      if (!(distance > margin)) return false
      radius = Math.min(radius, distance)
      if (dx * (light.y - a.y) - dy * (light.x - a.x) < 0) coversSun = false
      a = b
    }
    if (coversSun) return false
    // Shrinking toward an interior point moves every edge in by at least margin.
    const inset = margin / radius
    for (let i = 0; i < projected.length; i++) {
      const p = projected[i].lerp(center, inset)
      points.setXYZ(i, p.x / w, p.y / h, 0)
    }
    points.needsUpdate = true
    return true
  }

  function dispose() {
    mesh.removeFromParent()
    geometry.dispose()
    material.dispose()
  }
  return { mesh, update, dispose }
}
