import * as T from 'three'
import { clamp, smooth } from '../land'
import type { Atmosphere } from '../weather/atmosphere'

// Area-averaged transmission through the side panes, skylight and screen.
// Frost spreads inwards from the seals. A thin film mostly scatters the beam.
export function transmission(w: Pick<Atmosphere, 'icing' | 'slush' | 'film' | 'condensation'>) {
  const frost = Math.sqrt(w.icing) * (0.35 + 0.65 * w.icing)
  const scatter = frost + 0.55 * w.slush + 0.26 * w.condensation + 0.08 * w.film
  return {
    direct: 0.91 * Math.exp(-3.9 * scatter),
    diffuse: Math.exp(-1.22 * scatter),
    cold: clamp(frost + 0.62 * w.slush + 0.4 * w.condensation),
  }
}

// The cabin draw can be translated back to the origin at altitude. Work in
// view space so the same calculation also works on batched, moving hardware.
const vertex = /* glsl */ `
  vec3 at = (toCabin * mvPosition).xyz;
  // Some paints are shared with the gear, struts and tail.
  vec3 edge = abs(at - vec3(0.,.33,.04)) - vec3(.41,.71,.96);
  float inside = cabinBeam.w * (1.-smoothstep(.0,.065,max(edge.x,max(edge.y,edge.z))));
  float windowLight = smoothstep(-.28,.76,at.y);
  float panel = 1.-smoothstep(.0,.85,abs(at.z+.55));
  // Sky solid angle falls off below the sill. Yellow fabric and the
  // dark instrument panel return different amounts of indirect light.
  vec3 bounce = vec3(.26,.14,.036) * (.36+.64*abs(at.x)*2.) +
                vec3(.055,.044,.034)*panel;
  cabinFill = mix(vec3(1.), cabinSky * (.29+.51*windowLight) + bounce*cabinBeam.y, inside);
  cabinDirect = mix(1.,cabinBeam.x,inside);
  lampSpill = panel*inside;
`

// Integrate the sunlit portion of the ray to the glass using the very same
// depth comparisons as the frame shadows. Jitter avoids parallel ghost bars.
// This replaces the full PBR evaluation on the nearly transparent acrylic.
const acrylic = /* glsl */ `
  vec3 outgoingLight = diffuseColor.rgb * cabinSky * cabinBeam.z;
  #if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF) && NUM_DIR_LIGHT_SHADOWS > 0
    if(cabinBeam.w > .5 && cabinBeam.x * directionalLights[0].color.g > .015){
      float viewDist = length(vViewPosition);
      float forward = max(0.,dot(-vViewPosition/max(viewDist,1e-4),directionalLights[0].direction));
      float f2 = forward*forward;
      float f4 = f2*f2;
      float coeff = min(.95,viewDist) * (.002+.009*(f4*f4)) * cabinBeam.x * directionalLights[0].color.g;
      if(coeff > .00016){
        float taps = forward >= .5 ? 6. : 4.;
        vec3 stepRay = (vDirectionalShadowCoord[0].xyz-cabinEyeShadow)/taps;
        vec3 sampleAt = cabinEyeShadow + stepRay*interleavedGradientNoise(gl_FragCoord.xy);
        float path = 0.;
        for(int i=0; i<6; ++i){
          if(float(i) >= taps) break;
          path += texture(directionalShadowMap[0],sampleAt);
          sampleAt += stepRay;
        }
        float haze = path * (6./taps) * coeff;
        float alpha = diffuseColor.a + haze;
        outgoingLight = (outgoingLight*diffuseColor.a + vec3(1.,.91,.74)*haze)/max(.001,alpha);
        diffuseColor.a = min(1.,alpha);
      }
    }
  #endif
`

// Convex instrument covers reflect the bright side windows and roof rails.
// Project into aircraft space so the highlight follows the pilot's head.
const dial = /* glsl */ `
  vec3 eye = normalize(vViewPosition);
  vec3 curved = normalize(normal + transpose(mat3(toCabin))*vec3((vUv-.5)*.32,0.));
  vec3 ray = mat3(toCabin)*reflect(-eye,curved);
  vec3 at = (toCabin*vec4(-vViewPosition,1.)).xyz;
  vec3 pane = at + ray*((.397-sign(ray.x)*at.x)/max(.001,abs(ray.x)));
  float side = smoothstep(.3,.35,pane.y)*(1.-smoothstep(.97,1.03,pane.y))
             * (1.-smoothstep(.79,.86,pane.z))*smoothstep(.012,.037,abs(pane.z-.36));
  vec3 roof = at + ray*((1.036-at.y)/max(.001,ray.y));
  float top = (1.-smoothstep(.28,.32,abs(roof.x)))*(1.-smoothstep(.62,.68,roof.z));
  float f = .04+.96*pow(1.-clamp(dot(eye,curved),0.,1.),5.);
  // Anti-reflection coating keeps the centre clear of window glare.
  // Limit the sun glint separately, before the transparent pass blends it.
  float rim = smoothstep(.27,.50,length(vUv-.5));
  diffuseColor.a = min(.16,f*(.19+max(top,side)*(.64+1.35*rim)));
  outgoingLight = cabinSky * cabinBeam.z * vec3(.58,.76,1.)
                + min(reflectedLight.directSpecular, vec3(.85)) * cabinDirect;
`

export function cabinLighting(root: T.Group, glass: T.MeshStandardMaterial) {
  const toCabin = new T.Matrix4(), sky = new T.Vector3(1, 1, 1)
  const beam = new T.Vector4(1, 0, 1, 0)
  const lamps = new T.Vector3()
  const materials = new Set<T.MeshStandardMaterial>()
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const m = o.material
    if (m instanceof T.MeshStandardMaterial && (m.envMap === glass.envMap || m.emissive.getHex()))
      materials.add(m)
  })
  for (const m of materials) {
    const lens = m.name === 'Instrument cover'
    const pane = m === glass
    const key = pane ? 'acrylic' : lens ? 'dial' : 'lining'
    const prepare = m.onBeforeCompile
    const previous = m.customProgramCacheKey()
    m.customProgramCacheKey = () => previous + '-' + key
    m.onBeforeCompile = (shader, renderer) => {
      prepare.call(m, shader, renderer)
      Object.assign(shader.uniforms, {
        toCabin: { value: toCabin }, cabinSky: { value: sky }, cabinBeam: { value: beam }, panelLamps: { value: lamps },
      })
      const common = `
        uniform mat4 toCabin;
        uniform vec3 cabinSky, panelLamps;
        uniform vec4 cabinBeam;
        varying vec3 cabinFill;
        varying float cabinDirect, lampSpill;
      `
      shader.vertexShader = common + shader.vertexShader.replace(
        '#include <project_vertex>', '#include <project_vertex>\n' + vertex)
      shader.fragmentShader = common + shader.fragmentShader
      if (pane) {
        shader.vertexShader = `
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
            varying vec3 cabinEyeShadow;
          #endif
        ` + shader.vertexShader.replace(
          '#include <shadowmap_vertex>',
          `#include <shadowmap_vertex>
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
            cabinEyeShadow = (directionalShadowMatrix[0]*vec4(cameraPosition,1.)).xyz;
          #endif`,
        )
        shader.fragmentShader = `
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
            varying vec3 cabinEyeShadow;
          #endif
        ` + shader.fragmentShader.replace(/#include <roughnessmap_fragment>[\s\S]*?#include <opaque_fragment>/,
          acrylic + '\n#include <opaque_fragment>')
      } else if (lens) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
          dial + '\n#include <opaque_fragment>')
      } else {
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          reflectedLight.indirectDiffuse *= cabinFill;
          reflectedLight.indirectSpecular *= cabinFill;
          reflectedLight.directDiffuse *= cabinDirect;
          reflectedLight.directSpecular *= cabinDirect;
          // The printed markings follow available daylight. Only their
          // low-level instrument lighting survives a powered night flight.
          totalEmissiveRadiance *= min(1.,cabinBeam.z)*cabinFill + panelLamps;
          reflectedLight.indirectDiffuse += .032 * panelLamps * diffuseColor.rgb * lampSpill;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularDirect *= cabinDirect;
            clearcoatSpecularIndirect *= cabinFill;
          #endif
        `)
      }
    }
  }
  let gain = 1, last = 0
  const direction = new T.Vector3()
  return (
    camera: T.Camera,
    weather: Atmosphere & { sun: T.DirectionalLight; incident: T.Color },
    seated: boolean,
    powered: boolean,
  ) => {
    beam.w = seated ? 1 : 0
    const dt = clamp(weather.time - last, 0, .2)
    last = weather.time
    const ambient = weather.incident.g
    lamps.set(.31, .19, .09).multiplyScalar(powered ? 1 - .76 * smooth(.05, .85, ambient) : 0)
    root.updateMatrix()
    camera.updateMatrix()
    toCabin.copy(root.matrix).invert().multiply(camera.matrix)
    if (!seated) {
      sky.setScalar(1)
      beam.z = ambient
      gain = 1
      return
    }
    const { direct, diffuse, cold } = transmission(weather)
    direction.set(0, 0, -1).transformDirection(toCabin)
    const panel = smooth(.12, .76, -direction.y)
    const target = 1 + panel * (.53 + .3 * cold)
    gain += (target - gain) * (1 - Math.exp(-dt * (target < gain ? 4 : 1.35)))
    const sun = weather.sun.intensity
    const grey = 1 - smooth(.08, 1.8, sun)
    sky.set(1 - .32 * cold - .13 * grey, 1 - .12 * cold, 1 + .35 * cold + .06 * grey)
      .multiplyScalar(diffuse * gain)
    beam.set(direct * gain, direct * gain * Math.min(1, sun / 3), ambient, 1)
  }
}
