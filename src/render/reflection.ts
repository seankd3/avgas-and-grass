import * as T from 'three'
import { RenderTarget, type WebGPURenderer } from 'three/webgpu'
import { configureCamera } from './depth'

// The mirror uses an oblique near plane. Its depth cannot be decoded with
// the main camera's near/far values. The last row of the inverse projection
// gives 1 / clip.w directly from normalized device coordinates.
const inverse = new T.Matrix4()
export function depthRow(projection: T.Matrix4, out: T.Vector4) {
  const e = inverse.copy(projection).invert().elements
  return out.set(e[3], e[7], e[11], e[15])
}

export const reflectLayer = 3

/**
 * Clean, WebGPU-native planar water mirror reflection on y = 0.
 * Replaces legacy WebGL2 `Reflector` addon with a lightweight RenderTarget +
 * oblique-clipped reflection camera and parallax-reprojection caching.
 */
export function createPlanarReflection(width: number, height: number, useReflectLayer = false, internalFormat: T.PixelFormatGPU | null = null) {
  const depthTexture = new T.DepthTexture(width, height, T.FloatType)
  depthTexture.minFilter = T.NearestFilter
  depthTexture.magFilter = T.NearestFilter

  const target = new RenderTarget(width, height, {
    format: T.RGBAFormat,
    type: T.HalfFloatType,
    internalFormat,
    // Three keys shaders on this raw value. Match the single-sample world
    // so the first reflected tree can reuse its prepared branch shader.
    samples: 1,
    minFilter: T.LinearMipmapLinearFilter,
    magFilter: T.LinearFilter,
    generateMipmaps: true,
    depthTexture,
  })

  const textureMatrix = new T.Matrix4()
  const inverseRow = new T.Vector4()
  const eyeOffset = new T.Vector4()

  const virtualCamera = new T.PerspectiveCamera()
  const mirrorPlane = new T.Plane()
  const camPos = new T.Vector3()
  const lookAtPosition = new T.Vector3()
  const rotationMatrix = new T.Matrix4()
  const view = new T.Vector3()
  const targetVec = new T.Vector3()
  const clipPlane = new T.Vector4()
  const q = new T.Vector4()

  const last = new T.Vector3()
  const rotation = new T.Quaternion()
  let age = Infinity
  let projectionScale = 0
  let visited = false

  function updateMirrorCamera(camera: T.Camera) {
    camPos.setFromMatrixPosition(camera.matrixWorld)
    // Mirror across horizontal plane y = 0
    view.set(camPos.x, -camPos.y, camPos.z)
    rotationMatrix.extractRotation(camera.matrixWorld)
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(camPos)
    targetVec.set(lookAtPosition.x, -lookAtPosition.y, lookAtPosition.z)

    const up = virtualCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix)
    // Preserve right-handed horizontal orientation while reflecting across y = 0
    up.set(-up.x, up.y, -up.z)

    virtualCamera.position.copy(view)
    virtualCamera.lookAt(targetVec)
    virtualCamera.near = (camera as T.PerspectiveCamera).near ?? 0.45
    virtualCamera.far = (camera as T.PerspectiveCamera).far ?? 30000
    virtualCamera.updateMatrixWorld()
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix)

    // Texture projection matrix for world-space point (x, y, z, 1) -> WebGPU reflection UVZ
    // (WebGPU RenderTarget v = 0 at top / +NDC Y, v = 1 at bottom / -NDC Y, z in [0, 1]).
    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, -0.5, 0.0, 0.5,
      0.0, 0.0, 1.0, 0.0,
      0.0, 0.0, 0.0, 1.0,
    )
    textureMatrix.multiply(virtualCamera.projectionMatrix)
    textureMatrix.multiply(virtualCamera.matrixWorldInverse)

    // Oblique near-plane clipping (Lengyel) at y = 0 in WebGPU [0, 1] clip space
    // Plane.applyMatrix4 mutates its normal. Start from the world water
    // plane every time, or each reflection rotates the previous clip plane.
    mirrorPlane.setComponents(0, 1, 0, 0).applyMatrix4(virtualCamera.matrixWorldInverse)
    clipPlane.set(mirrorPlane.normal.x, mirrorPlane.normal.y, mirrorPlane.normal.z, mirrorPlane.constant)
    const proj = virtualCamera.projectionMatrix
    q.x = (Math.sign(clipPlane.x) + proj.elements[8]) / proj.elements[0]
    q.y = (Math.sign(clipPlane.y) + proj.elements[9]) / proj.elements[5]
    q.z = -1.0
    // The far corner with view z = -1 has w = 1 / far in either depth
    // convention, even before Three has configured the source camera.
    q.w = 1 / virtualCamera.far
    clipPlane.multiplyScalar(1 / clipPlane.dot(q))
    clipPlane.z -= 0.003
    if (virtualCamera.reversedDepth) {
      // Reverse the complete biased clip row: z' = w - z, with w = -view.z.
      clipPlane.multiplyScalar(-1)
      clipPlane.z -= 1
    }
    proj.elements[2] = clipPlane.x
    proj.elements[6] = clipPlane.y
    proj.elements[10] = clipPlane.z
    proj.elements[14] = clipPlane.w
    virtualCamera.projectionMatrixInverse.copy(proj).invert()
  }

  function prepare(renderer: WebGPURenderer, scene: T.Scene, camera: T.Camera, hideWater?: () => void, showWater?: () => void) {
    if (visited) return
    visited = true
    const eye = camera.position
    const travel = Math.max(1.5, Math.min(12, eye.y * 0.065))
    if (
      age < (eye.y > 45 ? 7 : 3) &&
      virtualCamera.reversedDepth === !!renderer.reversedDepthBuffer &&
      last.distanceToSquared(eye) < travel * travel &&
      Math.abs(rotation.dot(camera.quaternion)) > 0.9995 &&
      Math.abs(projectionScale - camera.projectionMatrix.elements[5]) < 0.02
    ) {
      eyeOffset.set(last.x - eye.x, eye.y - last.y, last.z - eye.z, 0).applyMatrix4(textureMatrix)
      return
    }

    // Sync both flags first, or Three replaces the oblique clip on its first draw.
    configureCamera(virtualCamera, renderer)
    updateMirrorCamera(camera)
    if (useReflectLayer) virtualCamera.layers.set(reflectLayer)
    else virtualCamera.layers.mask = camera.layers.mask

    const prevTarget = renderer.getRenderTarget()
    const prevUpdate = scene.matrixWorldAutoUpdate
    scene.matrixWorldAutoUpdate = false
    hideWater?.()
    try {
      renderer.setRenderTarget(target)
      renderer.render(scene, virtualCamera)
      depthRow(virtualCamera.projectionMatrix, inverseRow)
      eyeOffset.set(0, 0, 0, 0)
      last.copy(eye)
      rotation.copy(camera.quaternion)
      projectionScale = camera.projectionMatrix.elements[5]
      age = 0
    } finally {
      showWater?.()
      renderer.setRenderTarget(prevTarget)
      scene.matrixWorldAutoUpdate = prevUpdate
    }
  }

  return {
    target,
    texture: target.texture,
    depthTexture,
    textureMatrix,
    inverseRow,
    eyeOffset,
    prepare,
    advance() {
      visited = false
      age++
    },
    dispose() {
      target.dispose()
      depthTexture.dispose()
    },
  }
}
