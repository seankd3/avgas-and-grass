import * as T from 'three'
import type { Reflector } from 'three/addons/objects/Reflector.js'

// The mirror uses an oblique near plane. Its depth cannot be decoded with
// the main camera's near/far values. The last row of the inverse projection
// gives 1 / clip.w directly from normalized device coordinates.
const inverse = new T.Matrix4()
export function depthRow(projection: T.Matrix4, out: T.Vector4) {
  const e = inverse.copy(projection).invert().elements
  return out.set(e[3], e[7], e[11], e[15])
}

export const reflectionUV = /* glsl */ `
  vec2 reproject(vec4 ray, out float shift) {
    vec2 uv = ray.xy / max(.001, ray.w);
    float depth = textureLod(mirrorDepth, clamp(uv, .001, .999), 0.).r;
    vec4 ndc = vec4(vec3(uv, depth) * 2. - 1., 1.);
    // A point on the water stays fixed. A point at infinity follows the
    // eye completely. Reconstruct the parallax of intermediate features.
    shift = depth >= .999999 ? 1. : clamp(1. - ray.w * dot(inverseRow, ndc), 0., 1.);
    ray += shift * eyeOffset;
    return ray.xy / max(.001, ray.w);
  }`

export const reflectLayer = 3

export function reflection(water: Reflector, useReflectLayer = false) {
  const target = water.getRenderTarget()
  target.depthTexture = new T.DepthTexture(target.width, target.height)
  const material = water.material as T.ShaderMaterial
  const inverseRow = new T.Vector4(), eyeOffset = new T.Vector4()
  Object.assign(material.uniforms, {
    mirrorDepth: { value: target.depthTexture },
    inverseRow: { value: inverseRow },
    eyeOffset: { value: eyeOffset },
  })
  const last = new T.Vector3(), rotation = new T.Quaternion()
  let age = Infinity, projectionScale = 0, visited = false
  function run(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.Camera,
    geometry: T.BufferGeometry,
    group: T.Group | null,
    filterLayer: boolean,
  ) {
    if (visited) return
    visited = true
    const eye = camera.position
    // Parallax error depends on the angle subtended by a translation.
    // The river is at sea level. At cruise use its minimum range to allow
    // a longer baseline, while keeping the near-shore limit on foot.
    const travel = Math.max(1.5, Math.min(12, eye.y * 0.065))
    if (
      age < (eye.y > 45 ? 7 : 3) &&
      last.distanceToSquared(eye) < travel * travel &&
      Math.abs(rotation.dot(camera.quaternion)) > 0.9995 &&
      Math.abs(projectionScale - camera.projectionMatrix.elements[5]) < 0.02
    ) {
      // Old minus new virtual camera, expressed in Reflector's XY plane.
      eyeOffset.set(last.x - eye.x, eye.z - last.z, eye.y - last.y, 0)
        .applyMatrix4(material.uniforms.textureMatrix.value)
      return
    }
    // One source image for all the river tiles. Their world transforms
    // are already current, so skip a second full walk of the scene graph.
    const update = scene.matrixWorldAutoUpdate
    scene.matrixWorldAutoUpdate = false
    material.visible = false
    try {
      const mirrorCamera = water.getReflectionCamera(camera)
      if (filterLayer) mirrorCamera.layers.set(reflectLayer)
      water.onBeforeRender(renderer, scene, camera, geometry, material, group!)
      depthRow(mirrorCamera.projectionMatrix, inverseRow)
      eyeOffset.set(0, 0, 0, 0)
      last.copy(eye)
      rotation.copy(camera.quaternion)
      projectionScale = camera.projectionMatrix.elements[5]
      age = 0
    } finally {
      material.visible = true
      scene.matrixWorldAutoUpdate = update
    }
  }
  const reflect: T.Mesh['onBeforeRender'] = (renderer, scene, camera, geometry, _, group) => {
    run(renderer, scene, camera, geometry, group, false)
  }
  function prepare(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.Camera) {
    run(renderer, scene, camera, water.geometry, null, useReflectLayer)
  }
  return { reflect, prepare, advance() { visited = false; age++ } }
}
