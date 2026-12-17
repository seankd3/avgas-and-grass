import * as T from 'three'
import { setSurfaceMaterial } from '../weather/sky'
import { clamp, smooth } from '../land'
import { propeller } from '../sim/gear'

// Outlet of the curved pipe in airframe/engine.ts.
export const outlet = new T.Vector3(0.343, -0.56, -1.012)

// Reuse the disc and hub authored by the airframe. Keep the original
// material alive for the pose callback and restore it on a hot swap.
export function rotation(root: T.Group) {
  const disc = root.children.find(
    (o): o is T.Mesh =>
      o instanceof T.Mesh &&
      o.geometry instanceof T.CircleGeometry &&
      o.geometry.parameters.radius === propeller.radius,
  )
  const hub = disc && root.children.find((o) => o instanceof T.Group && o.position.equals(disc.position))
  const blades = hub?.children[0]
  if (!disc || !hub || !blades) return
  const original = disc.material
  const material = new T.ShaderMaterial({
    fog: true,
    side: T.DoubleSide,
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
    uniforms: { cabin: { value: 0 }, phase: { value: 0 }, speed: { value: 0 }, strength: { value: 0 }, glint: { value: 0 } },
    vertexShader: `
      varying vec2 disk;
      void main(){
        disk = uv*2.-1.;
        vec4 mvPosition = modelViewMatrix*vec4(position,1.);
        gl_Position = projectionMatrix*mvPosition;
      }`,
    fragmentShader: `
      varying vec2 disk;
      uniform float cabin, phase, speed, strength, glint;
      void main(){
        float r = length(disk);
        float theta = atan(disk.y,disk.x)-phase+.075*r;
        float passage = pow(abs(sin(theta)),mix(8.,2.,speed));
        float chord = smoothstep(.06,.38,r)*(1.-smoothstep(.58,1.,r)*.47);
        float exposure = mix(.06+.72*passage,.16+.11*passage,speed);
        float opacity = exposure*(.16+.54*chord)/max(.34,r);
        float tip = smoothstep(.908,.921,r);
        float stripe = 1.-smoothstep(.003,.009,abs(r-.902));
        vec3 paint = mix(vec3(.043,.047,.048),vec3(.89,.51,.046),tip);
        paint = mix(paint,vec3(.76),stripe);
        float shimmer = glint*pow(abs(cos(theta+.34)),24.)*r;
        // From the seat, average the tip and stripe over the exposure.
        // A hard disc silhouette reads as a halo against bright fog.
        float edge = 1.-smoothstep(mix(.986,.34,cabin),1.,r);
        gl_FragColor = vec4(paint+shimmer, strength*(opacity+.06*shimmer)*edge);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  setSurfaceMaterial(disc, material)
  let phase = hub.rotation.z
  function update(dt: number, rpm: number, seated: boolean, walking: boolean, starting: number) {
    if (walking) hub!.rotation.z -= (dt * rpm * Math.PI) / 30
    // Two passes per revolution. Limit apparent angular travel under
    // undersampling, including the exact aliases at 30 and 60 fps.
    if (rpm < 380) phase = hub!.rotation.z
    else phase -= Math.min(1.04, dt * (12 + rpm * 0.009))
    const speed = smooth(430, 1120, rpm)
    const u = material.uniforms
    u.speed.value = speed
    u.phase.value = phase
    u.cabin.value = seated ? speed : 0
    u.strength.value = (seated ? 0.31 - 0.19 * speed : 1) * smooth(220, 470, rpm)
    u.glint.value = Math.max(starting, 0.5 * (1 - speed))
    disc!.visible = rpm > 220
    blades!.visible = rpm < 455
  }
  function dispose() {
    setSurfaceMaterial(disc!, original)
    material.dispose()
  }
  return { update, dispose }
}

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
