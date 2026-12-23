import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Soft darkness where a machine meets the floor. Look up through the floor at
// the parts, keep how close each one is, and blur that into a shadow.
const size = 512
export const contactLayer = 2

export function contactShadow(renderer: T.WebGLRenderer) {
  const options = { depthBuffer: true, generateMipmaps: false }
  const near = new T.WebGLRenderTarget(size, size, options)
  const spare = new T.WebGLRenderTarget(size, size, { ...options, depthBuffer: false })
  const camera = new T.OrthographicCamera()
  camera.rotation.x = Math.PI / 2
  camera.layers.set(contactLayer)
  const height = new T.MeshDepthMaterial({ side: T.DoubleSide })
  height.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(/}\s*$/, 'gl_FragColor = vec4(0., 0., 0., pow(1. - gl_FragCoord.z, 2.2)); }')
  }
  const blur = new T.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { source: { value: near.texture }, axis: { value: new T.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D source;
      uniform vec2 axis;
      void main() {
        float sum = 0., total = 0.;
        for (int i = -8; i <= 8; i++) {
          float w = exp(-float(i * i) / 26.);
          sum += w * texture2D(source, vUv + axis * float(i)).a;
          total += w;
        }
        gl_FragColor = vec4(0., 0., 0., sum / total);
      }`,
  })
  const quad = new FullScreenQuad(blur)
  const plane = new T.Mesh(
    new T.PlaneGeometry(1, 1).rotateX(Math.PI / 2),
    new T.MeshBasicMaterial({ map: near.texture, transparent: true, opacity: 0.82, depthWrite: false, side: T.DoubleSide, toneMapped: false }),
  )
  plane.renderOrder = 1
  /** Cover a machine of this radius standing at (x, floor, z). */
  function place(x: number, floor: number, z: number, radius: number) {
    const span = radius * 3
    Object.assign(camera, { left: -span / 2, right: span / 2, top: span / 2, bottom: -span / 2, near: 0, far: radius * 0.8 })
    camera.position.set(x, floor, z)
    camera.updateProjectionMatrix()
    plane.position.set(x, floor, z)
    plane.scale.set(span, 1, span)
  }
  function update(scene: T.Scene) {
    const target = renderer.getRenderTarget(), alpha = renderer.getClearAlpha()
    const background = scene.background, auto = renderer.shadowMap.autoUpdate
    renderer.shadowMap.autoUpdate = false
    scene.background = null
    scene.overrideMaterial = height
    renderer.setClearAlpha(0)
    renderer.setRenderTarget(near)
    renderer.render(scene, camera)
    scene.overrideMaterial = null
    // A tight pass keeps the contact line, a wide one feathers it out.
    for (const step of [1, 2.4]) {
      blur.uniforms.source.value = near.texture
      blur.uniforms.axis.value.set(step / size, 0)
      renderer.setRenderTarget(spare)
      quad.render(renderer)
      blur.uniforms.source.value = spare.texture
      blur.uniforms.axis.value.set(0, step / size)
      renderer.setRenderTarget(near)
      quad.render(renderer)
    }
    renderer.setRenderTarget(target)
    renderer.setClearAlpha(alpha)
    scene.background = background
    renderer.shadowMap.autoUpdate = auto
  }
  return { plane, place, update }
}
