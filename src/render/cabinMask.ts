import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { contactRadius } from './post/occlusion'
import { fullscreen } from './upscale'
import { casterLayer } from './shadows'

export const cabinNear = .012, cabinFar = 8

// Align with 16x16 GPU Hi-Z tiles. Eroding by 5 low-res texels (80 full-res px)
// leaves at least 64 full-res pixels of margin after 16 px raster quantization,
// covering contactRadius (64 px), bloom (~36 px), bilateral clouds and 4x MSAA.
export const maskDivisor = 16
export const maskErodeRadius = Math.ceil(contactRadius / maskDivisor) + 1
const sunClearRadius = 3

const erodeHFrag = /* glsl */ `
  uniform sampler2D maskDepth;
  uniform vec2 sunCell;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    if (sunCell.x >= 0. && abs(float(p.x) - sunCell.x) <= ${sunClearRadius}. && abs(float(p.y) - sunCell.y) <= ${sunClearRadius}.) {
      gl_FragColor = vec4(0.);
      return;
    }
    ivec2 hi = textureSize(maskDepth, 0) - 1;
    for (int k = -${maskErodeRadius}; k <= ${maskErodeRadius}; ++k) {
      if (texelFetch(maskDepth, clamp(p + ivec2(k, 0), ivec2(0), hi), 0).r >= 1.) {
        gl_FragColor = vec4(0.);
        return;
      }
    }
    gl_FragColor = vec4(1.);
  }`

const erodeVFrag = /* glsl */ `
  uniform sampler2D maskSrc;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 hi = textureSize(maskSrc, 0) - 1;
    for (int k = -${maskErodeRadius}; k <= ${maskErodeRadius}; ++k) {
      if (texelFetch(maskSrc, clamp(p + ivec2(0, k), ivec2(0), hi), 0).r < .5) {
        gl_FragColor = vec4(0.);
        return;
      }
    }
    gl_FragColor = vec4(1.);
  }`

const applyVert = /* glsl */ `
  uniform sampler2D maskTex;
  uniform vec2 maskTileNdc;
  uniform int maskCols;
  void main() {
    int tx = gl_InstanceID % maskCols;
    int ty = gl_InstanceID / maskCols;
    if (texelFetch(maskTex, ivec2(tx, ty), 0).r < .5) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }
    vec2 ndc = (vec2(float(tx), float(ty)) + position.xy) * maskTileNdc - 1.;
    gl_Position = vec4(ndc, -1., 1.);
  }`

const applyFrag = /* glsl */ `
  void main() {
    gl_FragColor = vec4(0.);
  }`

// General hardware-exact eroded occluder for the entire opaque airframe
// (panel, cowling, firewall, floorboards, sidewalls, seats, closed doors).
// Uses the live casterLayer meshes, so dents, open doors, zoom and tilt
// stay automatically conservative with zero manual hull lists.
export function cabinMask(aircraft: T.Object3D) {
  let hasCasters = false
  aircraft.traverse(o => {
    if (o.layers.isEnabled(casterLayer)) hasCasters = true
  })
  if (!hasCasters) return

  const raw = new T.WebGLRenderTarget(1, 1, {
    format: T.RedFormat,
    depthBuffer: true,
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  })
  const temp = new T.WebGLRenderTarget(1, 1, {
    format: T.RedFormat,
    depthBuffer: false,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  })
  const eroded = new T.WebGLRenderTarget(1, 1, {
    format: T.RedFormat,
    depthBuffer: false,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  })

  const sunCell = new T.Vector2(-100, -100)
  const screen = { vertexShader: fullscreen, depthTest: false, depthWrite: false, toneMapped: false }
  const erodeH = new T.ShaderMaterial({
    ...screen,
    fragmentShader: erodeHFrag,
    uniforms: { maskDepth: { value: raw.depthTexture }, sunCell: { value: sunCell } },
  })
  const erodeV = new T.ShaderMaterial({
    ...screen,
    fragmentShader: erodeVFrag,
    uniforms: { maskSrc: { value: temp.texture } },
  })
  const quad = new FullScreenQuad()

  const maskTileNdc = new T.Vector2()
  const geometry = new T.InstancedBufferGeometry()
  geometry.setAttribute(
    'position',
    new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0], 3),
  )
  geometry.instanceCount = 0
  const material = new T.ShaderMaterial({
    colorWrite: false,
    // WebGL2 disables depth writes whenever GL_DEPTH_TEST is off; AlwaysDepth
    // writes z = -1 unconditionally while keeping hardware Hi-Z compression.
    depthTest: true,
    depthFunc: T.AlwaysDepth,
    depthWrite: true,
    toneMapped: false,
    uniforms: {
      maskTex: { value: eroded.texture },
      maskTileNdc: { value: maskTileNdc },
      maskCols: { value: 1 },
    },
    vertexShader: applyVert,
    fragmentShader: applyFrag,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.renderOrder = -1
  mesh.visible = false
  mesh.raycast = () => {}

  const maskCam = new T.PerspectiveCamera()
  maskCam.layers.set(casterLayer)
  const light = new T.Vector3()
  let maskW = 0, maskH = 0

  function ensureSize(width: number, height: number) {
    const mw = Math.ceil(width / maskDivisor)
    const mh = Math.ceil(height / maskDivisor)
    maskTileNdc.set((2 * maskDivisor) / width, (2 * maskDivisor) / height)
    if (mw === maskW && mh === maskH) return
    maskW = mw
    maskH = mh
    geometry.instanceCount = mw * mh
    material.uniforms.maskCols.value = mw
    raw.setSize(mw, mh)
    temp.setSize(mw, mh)
    eroded.setSize(mw, mh)
  }

  function prepare(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.PerspectiveCamera,
    sun: T.Vector3,
    width: number,
    height: number,
  ) {
    if (width < maskDivisor * (maskErodeRadius * 2 + 2) || height < maskDivisor * (maskErodeRadius * 2 + 2))
      return false
    ensureSize(width, height)
    maskCam.position.copy(camera.position)
    maskCam.quaternion.copy(camera.quaternion)
    maskCam.fov = camera.fov
    maskCam.aspect = camera.aspect
    maskCam.zoom = camera.zoom
    if (camera.view?.enabled) {
      maskCam.view = { ...camera.view }
    } else {
      maskCam.view = null
    }
    maskCam.near = cabinNear
    maskCam.far = cabinFar
    maskCam.updateProjectionMatrix()
    maskCam.updateMatrixWorld()

    // Keep the solar disc's bloom footprint clear so windshield glare stays exact.
    light.copy(sun).transformDirection(camera.matrixWorldInverse)
    if (light.z < 0) {
      light.applyMatrix4(camera.projectionMatrix)
      const sx = (light.x * .5 + .5) * maskW
      const sy = (light.y * .5 + .5) * maskH
      if (sx >= -sunClearRadius && sx <= maskW + sunClearRadius && sy >= -sunClearRadius && sy <= maskH + sunClearRadius) {
        sunCell.set(sx, sy)
      } else {
        sunCell.set(-100, -100)
      }
    } else {
      sunCell.set(-100, -100)
    }

    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.autoClear
    const prevBg = scene.background
    const prevUpdate = scene.matrixWorldAutoUpdate
    const shadowMap = renderer.shadowMap
    const prevShadow = shadowMap?.autoUpdate
    try {
      scene.matrixWorldAutoUpdate = false
      scene.background = null
      if (shadowMap) shadowMap.autoUpdate = false
      renderer.autoClear = false
      renderer.setRenderTarget(raw)
      renderer.clearDepth()
      renderer.render(scene, maskCam)

      quad.material = erodeH
      renderer.setRenderTarget(temp)
      quad.render(renderer)

      quad.material = erodeV
      renderer.setRenderTarget(eroded)
      quad.render(renderer)
    } finally {
      if (shadowMap && prevShadow !== undefined) shadowMap.autoUpdate = prevShadow
      scene.matrixWorldAutoUpdate = prevUpdate
      scene.background = prevBg
      renderer.autoClear = prevClear
      renderer.setRenderTarget(prevTarget)
    }
    return true
  }

  async function precompile(renderer: T.WebGLRenderer) {
    if (!renderer.compileAsync) return
    const prevTarget = renderer.getRenderTarget?.() ?? null
    const plane = new T.PlaneGeometry(2, 2)
    const q = new T.Mesh(plane, erodeH)
    const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    try {
      renderer.setRenderTarget(temp)
      await renderer.compileAsync(q, ortho)
      q.material = erodeV
      renderer.setRenderTarget(eroded)
      await renderer.compileAsync(q, ortho)
    } finally {
      renderer.setRenderTarget(prevTarget)
      plane.dispose()
    }
  }

  function dispose() {
    mesh.removeFromParent()
    for (const r of [raw, temp, eroded, erodeH, erodeV, quad, geometry, material]) r.dispose()
  }

  return { mesh, prepare, precompile, dispose }
}
