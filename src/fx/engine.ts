import * as T from 'three'
import { clamp, smooth } from '../land'

// Outlet of the curved pipe in airframe/engine.ts.
export const outlet = new T.Vector3(0.343, -0.56, -1.012)

// Refraction is local to the exhaust jet. Copy only its neighbourhood,
// never the reflection target or the second (camera-relative) cabin pass.
export function heat(root: T.Group, field: T.Texture) {
  const size = 192
  let image: T.FramebufferTexture | null = null
  const origin = new T.Vector2(),
    viewport = new T.Vector4(),
    eye = new T.Vector3()
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    uniforms: {
      source: { value: null },
      offsetPx: { value: origin },
      field: { value: field },
      seconds: { value: 0 },
      intensity: { value: 0 },
    },
    vertexShader: `
      varying vec2 point;
      void main(){
        point = uv;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform sampler2D source, field;
      uniform vec2 offsetPx;
      uniform float seconds, intensity;
      varying vec2 point;
      void main(){
        if (intensity <= 0.001) discard;
        vec2 st = (gl_FragCoord.xy-offsetPx)/${size}.;
        float edge = max(abs(st.x-.5),abs(st.y-.5));
        float heat = (1.-smoothstep(.36,.48,edge))*(1.-smoothstep(.05,.5,abs(point.y-.5)))
          *smoothstep(0.,.17,point.x)*(1.-smoothstep(.18,1.,point.x));
        vec2 flow = vec2(point.x*1.45-seconds*1.8,point.y*.63+seconds*.41);
        vec2 bend = vec2(texture2D(field,flow).r,texture2D(field,flow.yx+.31).r)-.5;
        gl_FragColor = vec4(texture2D(source,st+.029*bend).rgb,heat*intensity);
      }`,
  })
  const geometry = new T.PlaneGeometry(1.52, 0.58)
  const mesh = new T.Mesh(geometry, material)
  mesh.position.copy(outlet).add(new T.Vector3(0.13, -0.16, 0.72))
  mesh.rotation.set(0.2, -1.4, 0, 'YXZ')
  mesh.raycast = () => {}
  mesh.visible = false
  root.add(mesh)
  let power = 0
  mesh.onBeforeRender = (renderer, _, camera) => {
    material.uniforms.intensity.value = 0
    if (renderer.getRenderTarget()) return
    renderer.getCurrentViewport(viewport)
    if (viewport.z < size || viewport.w < size) return
    if (!image) {
      image = new T.FramebufferTexture(size, size)
      image.magFilter = image.minFilter = T.LinearFilter
      material.uniforms.source.value = image
    }
    eye.setFromMatrixPosition(mesh.matrixWorld).project(camera)
    origin.set(
      Math.floor(clamp((eye.x + 1) * viewport.z * 0.5 - size / 2, 0, viewport.z - size)),
      Math.floor(clamp((eye.y + 1) * viewport.w * 0.5 - size / 2, 0, viewport.w - size)),
    )
    renderer.copyFramebufferToTexture(image, origin)
    material.uniforms.intensity.value = power
  }
  return {
    update(time: number, rpm: number, seated: boolean) {
      power = smooth(340, 1800, rpm)
      material.uniforms.seconds.value = time
      mesh.visible = !seated && power > 0.01
    },
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      image?.dispose()
    },
  }
}
