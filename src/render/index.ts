import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { configureShadow, snapSun } from './shadows'

export const quality = {
  low: { world: 768, cockpit: 1024, reflection: 320 },
  medium: { world: 1024, cockpit: 1536, reflection: 448 },
  high: { world: 1536, cockpit: 2048, reflection: 576 },
  ultra: { world: 2048, cockpit: 3072, reflection: 768 },
} as const
export const defaultQuality = quality.medium

// Use a separate view layer only during rendering. Camera picking, external
// views and reflections keep their normal world-space depth and layers.
const cabin = 1

export function createPipeline(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  aircraft: T.Object3D,
  sun: T.DirectionalLight,
  settings: (typeof quality)[keyof typeof quality] = defaultQuality,
) {
  renderer.outputColorSpace = T.SRGBColorSpace
  renderer.toneMapping = T.NeutralToneMapping
  renderer.toneMappingExposure = 1.12
  const nearSun = new T.DirectionalLight()
  const texel = configureShadow(sun, settings.world, false)
  configureShadow(nearSun, settings.cockpit, true)
  // Both lights need the Cub and nearby trees even when drawing one layer.
  sun.shadow.camera.layers.enable(cabin)
  nearSun.shadow.camera.layers.enable(cabin)
  nearSun.layers.set(cabin)
  const ambient = scene.children.filter((o) => o instanceof T.HemisphereLight)
  for (const light of ambient) light.layers.enable(cabin)
  scene.add(nearSun, nearSun.target)
  const direction = new T.Vector3()
  const viewport = new T.Vector4()
  const buffer = new T.Vector2()
  let frame: T.FramebufferTexture | undefined

  // Keep hardware MSAA, sRGB, and the same shader programs at every scale.
  // Reuse the canvas depth and sample storage. Only a resolved RGBA8 copy
  // is needed when scaling, with no history to ghost on rapid head turns.
  const material = new T.ShaderMaterial({
    uniforms: { frame: { value: null } },
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `
      uniform sampler2D frame;
      varying vec2 vUv;
      void main() { gl_FragColor = vec4(texture2D(frame, vUv).rgb, 1.); }`,
  })
  const output = new FullScreenQuad(material)
  function resize(scale: number) {
    renderer.getDrawingBufferSize(buffer)
    const width = Math.max(1, Math.round(buffer.x * scale))
    const height = Math.max(1, Math.round(buffer.y * scale))
    if (frame && frame.image.width === width && frame.image.height === height) return
    frame?.dispose()
    frame = undefined
    if (scale < 1) {
      frame = new T.FramebufferTexture(width, height)
      frame.minFilter = frame.magFilter = T.LinearFilter
    }
    material.uniforms.frame.value = frame
  }

  const nodes: T.Object3D[] = [], masks: number[] = []
  function moveToCabin(o: T.Object3D) {
    masks.push(o.layers.mask)
    nodes.push(o)
    o.layers.set(cabin)
  }

  function render(camera: T.PerspectiveCamera, cockpit: boolean) {
    direction.subVectors(sun.position, sun.target.position).normalize()
    snapSun(sun, direction, texel)
    const mask = camera.layers.mask, background = scene.background
    const near = camera.near, far = camera.far
    const clear = renderer.autoClearColor, update = scene.matrixWorldAutoUpdate
    if (frame) renderer.getViewport(viewport)
    try {
      nearSun.visible = cockpit
      if (cockpit) {
        // Includes instruments and weather glass attached after construction.
        aircraft.traverse(moveToCabin)
        camera.layers.disable(cabin)
        camera.near = 0.45
        camera.updateProjectionMatrix()
        nearSun.color.copy(sun.color)
        nearSun.intensity = sun.intensity
        nearSun.target.position.copy(aircraft.position)
        nearSun.position.copy(aircraft.position).addScaledVector(direction, 115)
      }
      if (frame) {
        const ratio = renderer.getPixelRatio()
        renderer.setViewport(0, 0, frame.image.width / ratio, frame.image.height / ratio)
      }
      renderer.render(scene, camera)
      if (frame) {
        renderer.copyFramebufferToTexture(frame)
        renderer.setViewport(viewport)
        output.render(renderer)
      }
      if (!cockpit) return
      // Clear depth only. The 17 km landscape never shares quantization
      // with the pilot's 12 mm near plane. Instruments stay at native size.
      camera.layers.set(cabin)
      camera.near = 0.012
      camera.far = 8
      camera.updateProjectionMatrix()
      renderer.autoClearColor = false
      scene.background = null
      scene.matrixWorldAutoUpdate = false
      renderer.render(scene, camera)
    } finally {
      if (frame) renderer.setViewport(viewport)
      if (cockpit) {
        for (let i = 0; i < nodes.length; i++) nodes[i].layers.mask = masks[i]
        nodes.length = masks.length = 0
        nearSun.visible = false
        renderer.autoClearColor = clear
        scene.background = background
        scene.matrixWorldAutoUpdate = update
        camera.layers.mask = mask
        camera.near = near
        camera.far = far
        camera.updateProjectionMatrix()
      }
    }
  }
  function dispose() {
    for (const light of ambient) light.layers.disable(cabin)
    sun.shadow.camera.layers.disable(cabin)
    scene.remove(nearSun, nearSun.target)
    nearSun.dispose()
    frame?.dispose()
    material.dispose()
    output.dispose()
  }
  return { render, resize, dispose }
}
