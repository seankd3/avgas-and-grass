import * as T from 'three'

// Fixed radii bound the Cub's 10.8 m span even at a knife-edge bank. The
// near grid moves with the airframe. Snapping that grid to terrain instead
// would slide the shadow of a 20 mm tube across the panel every few mm.
export function configureShadow(sun: T.DirectionalLight, size: number, aircraft: boolean) {
  const shadow = sun.shadow
  const radius = aircraft ? 6.25 : 43
  const texel = (2 * radius) / size
  sun.castShadow = true
  shadow.mapSize.setScalar(size)
  Object.assign(shadow.camera, {
    left: -radius, right: radius, bottom: -radius, top: radius, near: 1, far: 230,
  })
  shadow.camera.updateProjectionMatrix()
  shadow.radius = aircraft ? 1.35 : 1
  // Bias is a fraction of the light's depth range. Normal bias is in metres.
  shadow.bias = -(texel * (aircraft ? 0.22 : 0.5)) / 229
  shadow.normalBias = texel * (aircraft ? 0.36 : 0.44)
  return texel
}

const right = new T.Vector3(), up = new T.Vector3()

// Quantize in the light's image plane. Preserve the distance along the
// light axis so translation never changes the direction or caster range.
export function snapSun(sun: T.DirectionalLight, direction: T.Vector3, texel: number) {
  const focus = sun.target.position
  right.crossVectors(sun.shadow.camera.up, direction).normalize()
  up.crossVectors(direction, right)
  for (const axis of [right, up]) {
    const d = focus.dot(axis)
    focus.addScaledVector(axis, Math.round(d / texel) * texel - d)
  }
  sun.position.copy(focus).addScaledVector(direction, 115)
}
