import * as T from 'three'
import { setSurfaceMaterial } from '../weather/sky'
import { clamp, smooth } from '../land'
import { propeller } from '../sim/gear'
import { depthUniforms, sceneZ } from '../weather/soft'
import { air } from './air'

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
    uniforms: { cabin: { value: 0 }, phase: { value: 0 }, sweep: { value: 0 }, strength: { value: 0 } },
    vertexShader: `
      varying vec2 disk;
      void main(){
        disk = uv*2.-1.;
        vec4 mvPosition = modelViewMatrix*vec4(position,1.);
        gl_Position = projectionMatrix*mvPosition;
      }`,
    fragmentShader: `
      varying vec2 disk;
      uniform float cabin, phase, sweep, strength;
      void main(){
        float r = length(disk);
        // How long a blade hides this point while the shutter is open: the part of its sweep, laid
        // out behind the blade, that lies within half a chord. It can never be more than all of it.
        float chord = mix(.105,.15,smoothstep(.12,.45,r))*(1.-.42*smoothstep(.55,1.,r));
        float half_ = .5*chord/(${propeller.radius.toFixed(3)}*max(r,.1));
        float behind = mod(atan(disk.y,disk.x)-phase,3.14159265);
        float hidden = 0.;
        for (int i=0;i<2;i++) {
          float at = behind-3.14159265*float(i);
          hidden += max(0.,min(sweep,at+half_)-max(0.,at-half_));
        }
        hidden = min(1.,hidden/sweep);
        // The painted tip runs into the dark blade over the width of its own wobble.
        vec3 paint = mix(vec3(.046,.05,.052),vec3(.74,.43,.05),smoothstep(.885,.925,r));
        // In cruise the eye looks straight through the outer disc from the seat.
        float edge = 1.-smoothstep(mix(.975,.34,cabin),1.,r);
        gl_FragColor = vec4(paint,strength*hidden*edge*smoothstep(.06,.12,r));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  setSurfaceMaterial(disc, material)
  let phase = hub.rotation.z
  function update(dt: number, rpm: number, seated: boolean, walking: boolean) {
    const turn = (rpm * Math.PI) / 30
    if (walking) hub!.rotation.z -= dt * turn
    // Two blades pass each turn. Never carry one so far between pictures that it seems to go backwards.
    if (rpm < 380) phase = hub!.rotation.z
    else phase -= Math.min(1.04, dt * turn)
    const cruise = smooth(900, 1700, rpm), u = material.uniforms
    // A shutter of a ninetieth of a second, which is about what the eye holds.
    u.sweep.value = Math.min(Math.PI, Math.max(0.05, turn / 90))
    u.phase.value = phase
    u.cabin.value = seated ? cruise : 0
    u.strength.value = (seated ? 1 - 0.72 * cruise : 1) * smooth(220, 470, rpm)
    disc!.visible = rpm > 220
    blades!.visible = rpm < 455
  }
  function dispose() {
    setSurfaceMaterial(disc!, original)
    material.dispose()
  }
  return { update, dispose }
}

/**
 * Hot air bends the picture behind it. The finished picture round it is copied and drawn again,
 * wavering. `place` stands a sheet of it in the world: hot air enters at its low x and streams along it.
 */
export function shimmer(scene: T.Object3D, field: T.Texture, width: number, height: number, size: number, draft: number) {
  let image: T.FramebufferTexture | null = null, power = 0
  const origin = new T.Vector2(), viewport = new T.Vector4(), eye = new T.Vector3(), place = new T.Matrix4()
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    uniforms: {
      ...depthUniforms(),
      source: { value: null },
      offsetPx: { value: origin },
      field: { value: field },
      seconds: { value: 0 },
      intensity: { value: 0 },
      place: { value: place },
    },
    vertexShader: `
      uniform mat4 place;
      varying vec2 point;
      varying float vDepth;
      void main(){
        point = uv;
        vec4 mvPosition = viewMatrix*place*vec4(position,1.);
        vDepth = -mvPosition.z;
        gl_Position = projectionMatrix*mvPosition;
      }`,
    fragmentShader: `
      uniform sampler2D source, field;
      uniform vec2 offsetPx;
      uniform float seconds, intensity;
      varying vec2 point;
      varying float vDepth;
      ${sceneZ}
      void main(){
        if (intensity <= .001 || (useSceneDepth > .5 && vDepth > sceneZ()+.03)) discard;
        vec2 st = (gl_FragCoord.xy-offsetPx)/${size}.;
        float edge = max(abs(st.x-.5),abs(st.y-.5));
        float hot = (1.-smoothstep(.4,.48,edge))*(1.-smoothstep(.1,.5,abs(point.y-.5)))
          *smoothstep(0.,.1,point.x)*(1.-smoothstep(.3,1.,point.x));
        vec2 flow = vec2(point.x*${(0.9 * width).toFixed(2)}-seconds*${draft.toFixed(2)},point.y*${(1.1 * height).toFixed(2)}+seconds*.21);
        vec2 bend = vec2(texture2D(field,flow).r,texture2D(field,flow.yx+.31).r)-.5;
        gl_FragColor = vec4(texture2D(source,st+bend*hot*intensity*9./(${size}.*max(.5,.25*vDepth))).rgb,smoothstep(0.,.15,hot));
      }`,
  })
  const geometry = new T.PlaneGeometry(width, height), mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.raycast = () => {}
  mesh.visible = false
  scene.add(mesh)
  const leave = air.join(mesh)
  material.onBeforeRender = (renderer, _, camera) => {
    material.uniforms.intensity.value = 0
    // There is nothing finished to copy until the last layers are drawn.
    if (renderer.getRenderTarget() || material.uniforms.useSceneDepth.value < 0.5) return
    renderer.getCurrentViewport(viewport)
    // The hottest of it is near where it comes in.
    eye.set(-0.25 * width, 0, 0).applyMatrix4(place)
    const away = eye.distanceTo((camera as T.PerspectiveCamera).position)
    eye.project(camera)
    if (viewport.z < size || viewport.w < size || away > 14 || eye.z > 1 || Math.abs(eye.x) > 1.1 || Math.abs(eye.y) > 1.1) return
    if (!image) {
      image = new T.FramebufferTexture(size, size)
      image.magFilter = image.minFilter = T.LinearFilter
      material.uniforms.source.value = image
    }
    origin.set(
      Math.floor(clamp((eye.x + 1) * viewport.z * 0.5 - size / 2, 0, viewport.z - size)),
      Math.floor(clamp((eye.y + 1) * viewport.w * 0.5 - size / 2, 0, viewport.w - size)),
    )
    renderer.copyFramebufferToTexture(image, origin)
    material.uniforms.intensity.value = power * (1 - smooth(9, 14, away))
  }
  return {
    place,
    update(time: number, strength: number) {
      power = strength
      material.uniforms.seconds.value = time % 1000
      mesh.visible = power > 0.01
    },
    dispose() {
      leave?.()
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      image?.dispose()
    },
  }
}

/** The exhaust's jet, seen from outside. */
export function heat(scene: T.Object3D, field: T.Texture) {
  const hot = shimmer(scene, field, 1.7, 0.62, 512, 1.8)
  const local = new T.Matrix4().compose(
    new T.Vector3(0.16, -0.14, 0.78).add(outlet), new T.Quaternion().setFromEuler(new T.Euler(0.2, -1.4, 0, 'YXZ')), new T.Vector3(1, 1, 1),
  )
  return {
    update(root: T.Object3D, time: number, rpm: number, seated: boolean) {
      hot.place.multiplyMatrices(root.matrixWorld, local)
      hot.update(time, seated ? 0 : smooth(250, 900, rpm))
    },
    dispose: hot.dispose,
  }
}
