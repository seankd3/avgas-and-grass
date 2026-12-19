import * as T from 'three'

// Fixed radii bound the Cub's 10.8 m span even at a knife-edge bank. The
// near grid moves with the airframe. Snapping that grid to terrain instead
// would slide the shadow of a 20 mm tube across the panel every few mm.
export function configureShadow(sun: T.DirectionalLight, size: number, aircraft: boolean) {
  const shadow = sun.shadow
  const radius = aircraft ? 5.8 : 36
  const texel = (2 * radius) / size
  sun.castShadow = true
  shadow.mapSize.setScalar(size)
  Object.assign(shadow.camera, {
    left: -radius, right: radius, bottom: -radius, top: radius, near: 1, far: 230,
  })
  shadow.camera.updateProjectionMatrix()
  shadow.radius = aircraft ? 1.55 : 1.4
  // Bias is a fraction of the light's depth range. Normal bias is in metres.
  shadow.bias = -(texel * (aircraft ? 0.18 : 0.36)) / 229
  shadow.normalBias = texel * (aircraft ? 0.32 : 0.42)
  return texel
}

const right = new T.Vector3(), up = new T.Vector3()

// Quantize in the light's image plane. Preserve the distance along the
// light axis so translation never changes the direction or caster range.
export function snapSun(sun: T.DirectionalLight, direction: T.Vector3, texel: number) {
  const focus = sun.target.position
  right.crossVectors(sun.shadow.camera.up, direction).normalize()
  up.crossVectors(direction, right)
  const x = focus.dot(right), y = focus.dot(up)
  focus.addScaledVector(right, Math.round(x / texel) * texel - x)
  focus.addScaledVector(up, Math.round(y / texel) * texel - y)
  sun.position.copy(focus).addScaledVector(direction, 115)
}

// Static parts are batched by paint for the colour pass. Depth only needs
// position and winding, so the same parts can cast in at most two draws.
export const casterLayer = 2
export function batchCasters(body: T.Group) {
  const groups = new Map<T.Side, T.Mesh[]>()
  for (const mesh of body.children) {
    if (!(mesh instanceof T.Mesh) || !mesh.castShadow ||
        mesh.material.alphaTest || mesh.material.transparent || mesh.material.shadowSide !== null) continue
    const side = mesh.material.side as T.Side
    if (!groups.has(side)) groups.set(side, [])
    groups.get(side)!.push(mesh)
  }
  for (const [side, meshes] of groups) {
    if (meshes.length < 2) continue
    const anyIndexed = meshes.some((m) => m.geometry.index !== null)
    const vertCount = meshes.reduce((sum, m) => sum + m.geometry.attributes.position.count, 0)
    const xyz = new Float32Array(3 * vertCount)
    let indexArr: Uint16Array | Uint32Array | null = null
    if (anyIndexed) {
      const idxCount = meshes.reduce((sum, m) => sum + (m.geometry.index?.count ?? m.geometry.attributes.position.count), 0)
      indexArr = vertCount > 65535 ? new Uint32Array(idxCount) : new Uint16Array(idxCount)
    }
    let vertBase = 0
    let idxOffset = 0
    for (const mesh of meshes) {
      const position = mesh.geometry.attributes.position
      xyz.set(position.array, vertBase * 3)
      if (indexArr) {
        const srcIdx = mesh.geometry.index
        if (srcIdx) {
          for (let i = 0; i < srcIdx.count; i++) indexArr[idxOffset++] = srcIdx.getX(i) + vertBase
        } else {
          for (let i = 0; i < position.count; i++) indexArr[idxOffset++] = vertBase + i
        }
      }
      vertBase += position.count
      mesh.castShadow = false
    }
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(xyz, 3))
    if (indexArr) geometry.setIndex(new T.BufferAttribute(indexArr, 1))
    geometry.computeBoundingSphere()
    const caster = new T.Mesh(geometry, new T.MeshBasicMaterial({ side }))
    caster.castShadow = true
    caster.layers.set(casterLayer)
    body.add(caster)
  }
}
