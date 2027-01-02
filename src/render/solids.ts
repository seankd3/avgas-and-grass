import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from './upscale'

/**
 * Height above the eye of a point one metre ahead of the camera, as
 * dot(row, vec3(ndc.xy, 1)). Heights at other depths are in proportion.
 */
export function heightRow(camera: T.Camera, out: T.Vector3) {
  const p = camera.projectionMatrix.elements, w = camera.matrixWorld.elements
  const x = w[1] / p[0], y = w[5] / p[5]
  return out.set(x, y, x * p[8] + y * p[9] - w[9])
}

/** Screen position of a point given from the eye, in world axes. Keeps float32 exact far from the origin. */
export function eyeClip(camera: T.Camera, out: T.Matrix4) {
  return out.copy(camera.matrixWorldInverse).setPosition(0, 0, 0).premultiply(camera.projectionMatrix)
}

// A half float keeps eleven bits, so a height is always finer than the pixel
// it belongs to: the error grows with distance just as the pixel does.
const pack = /* glsl */ `
  uniform sampler2D colour;
  uniform highp sampler2D depth;
  uniform vec3 row;
  uniform vec2 clip;
  varying vec2 vUv;
  void main(){
    ivec2 p = ivec2(gl_FragCoord.xy);
    float ahead = clip.x*clip.y/(clip.y-texelFetch(depth,p,0).r*(clip.y-clip.x));
    gl_FragColor = vec4(texelFetch(colour,p,0).rgb,clamp(ahead*dot(row,vec3(vUv*2.-1.,1.)),-6.e4,6.e4));
  }`

type Framebuffers = { __webglFramebuffer: WebGLFramebuffer; __webglMultisampledFramebuffer: WebGLFramebuffer }

/**
 * A copy of what the world pass has drawn so far: its colour, and in alpha its
 * height above the eye. Taken from inside the pass, once everything opaque is in.
 */
export function solidScene() {
  let copy: T.WebGLRenderTarget | undefined
  const row = new T.Vector3(), clip = new T.Vector2()
  const material = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: pack, depthTest: false, depthWrite: false, toneMapped: false,
    blending: T.NoBlending,
    uniforms: { colour: { value: null }, depth: { value: null }, row: { value: row }, clip: { value: clip } },
  })
  const quad = new FullScreenQuad(material)
  /** The copy, or nothing when the picture is drawn straight to the canvas and has no depth to read. */
  function take(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera): T.Texture | undefined {
    if (renderer.xr?.isPresenting) return
    const world = renderer.getRenderTarget() as (T.WebGLRenderTarget & { isXRRenderTarget?: boolean }) | null
    if (!world?.depthTexture || world.isXRRenderTarget) return
    if (world.samples > 0) {
      // The resolve three.js makes at the end of the pass, made early. The
      // pass goes on in the multisampled buffers and is resolved again.
      const gl = renderer.getContext() as WebGL2RenderingContext
      const buffers = renderer.properties.get(world) as Framebuffers
      renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, buffers.__webglMultisampledFramebuffer)
      renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, buffers.__webglFramebuffer)
      gl.blitFramebuffer(0, 0, world.width, world.height, 0, 0, world.width, world.height,
        gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST)
      renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    }
    copy ??= new T.WebGLRenderTarget(1, 1, {
      type: T.HalfFloatType, depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter,
    })
    copy.setSize(world.width, world.height)
    heightRow(camera, row)
    clip.set(camera.near, camera.far)
    material.uniforms.colour.value = world.texture
    material.uniforms.depth.value = world.depthTexture
    const clear = renderer.autoClear
    renderer.autoClear = false
    try {
      renderer.setRenderTarget(copy)
      quad.render(renderer)
    } finally {
      renderer.autoClear = clear
      renderer.setRenderTarget(world)
    }
    return copy.texture
  }
  return {
    take,
    dispose() {
      copy?.dispose()
      material.dispose()
      quad.dispose()
    },
  }
}
