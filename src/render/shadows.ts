import * as T from 'three'
import type { Node } from 'three/webgpu'
import { Fn, float, fract, mix, PCFShadowFilter, renderGroup, texture, uniform, vec2 } from 'three/tsl'

type ShadowSample = { depthTexture: T.DepthTexture; shadowCoord: Node<'vec3'> }

// Anchor the filter to the light's texels so camera motion cannot rotate
// a different sample pattern onto each leaf, wing strut or gravel edge.
// One bilinear comparison per quadrant reconstructs a separable 4×4 filter.
function stableShadow(size: number, side: number) {
  const kernel = uniform(new T.Vector3(size, 1 - 2 * side, side / size)).setGroup(renderGroup)
  const filtered = ({ depthTexture, shadowCoord }: ShadowSample) => Fn(() => {
    const uv = shadowCoord.xy
    const phase = fract(uv.mul(kernel.x).sub(0.5)).sub(0.5)
    // Each axis has weights [side, 1−2*side, side] at a texel centre.
    // Vary the footprint quadratically between centres, keeping the
    // weighted position exactly at uv even across a texel boundary.
    const weight = phase.mul(kernel.y).add(0.5)
    const span = vec2(1.25).sub(phase.mul(phase)).mul(kernel.z).div(weight.mul(weight.oneMinus()))
    const lo = uv.sub(span.mul(weight))
    const hi = lo.add(span)
    const tap = (p: Node<'vec2'>) => texture(depthTexture, p).compare(shadowCoord.z)
    const top = mix(tap(lo), tap(vec2(hi.x, lo.y)), weight.x)
    const bottom = mix(tap(vec2(lo.x, hi.y)), tap(hi), weight.x)
    return mix(top, bottom, weight.y)
  })()
  // Three uses nearest depth taps on devices without linear comparison.
  // Its type declarations still describe a positional callback.
  const fallback = PCFShadowFilter as unknown as typeof filtered
  return (sample: ShadowSample) => {
    const light = sample.depthTexture.magFilter === T.LinearFilter ? filtered(sample) : fallback(sample)
    // Three r187 clips shadow receivers at z <= 1. With reversed depth
    // that's the near plane, so also stop the projection at the far plane.
    return sample.depthTexture.compareFunction === T.GreaterEqualCompare
      ? sample.shadowCoord.z.lessThan(0).select(float(1), light)
      : light
  }
}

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
  // Match the average one-texel shadow of Three's rotating PCF disk at
  // these radii. Its WebGPU filterNode hook is missing from @types/three.
  Object.assign(shadow, { filterNode: stableShadow(size, aircraft ? 0.305 : 0.285) })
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
export const earlyZLayer = 5
export function batchCasters(body: T.Group) {
  const groups = new Map<T.Side, T.Mesh[]>()
  for (const mesh of body.children) {
    if (!(mesh instanceof T.Mesh) || !mesh.castShadow || mesh.geometry.index ||
        mesh.material.alphaTest || mesh.material.transparent || mesh.material.shadowSide !== null) continue
    const side = mesh.material.side as T.Side
    if (!groups.has(side)) groups.set(side, [])
    groups.get(side)!.push(mesh)
  }
  for (const [side, meshes] of groups) {
    if (meshes.length < 2) continue
    const count = meshes.reduce((sum, m) => sum + m.geometry.attributes.position.count, 0)
    const xyz = new Float32Array(3 * count)
    const nrm = new Float32Array(3 * count)
    let start = 0
    for (const mesh of meshes) {
      const position = mesh.geometry.attributes.position
      if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals()
      const normal = mesh.geometry.attributes.normal
      xyz.set(position.array, start)
      if (normal) nrm.set(normal.array, start)
      start += position.count * 3
      mesh.castShadow = false
    }
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(xyz, 3))
    geometry.setAttribute('normal', new T.BufferAttribute(nrm, 3))
    geometry.computeBoundingSphere()
    const caster = new T.Mesh(geometry, new T.MeshBasicMaterial({ side }))
    caster.castShadow = true
    caster.layers.set(casterLayer)
    caster.layers.enable(earlyZLayer)
    body.add(caster)
  }
}
