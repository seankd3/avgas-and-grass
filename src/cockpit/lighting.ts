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
  inside = cabinBeam.w * (1.-smoothstep(.0,.065,max(edge.x,max(edge.y,edge.z))));
  float windowLight = smoothstep(-.28,.76,at.y);
  float panel = 1.-smoothstep(.0,.85,abs(at.z+.55));
  // Sky solid angle falls off below the sill. Yellow fabric and the
  // dark instrument panel return different amounts of indirect light.
  vec3 bounce = vec3(.26,.14,.036) * (.36+.64*abs(at.x)*2.) +
                vec3(.055,.044,.034)*panel;
  cabinFill = mix(vec3(1.), cabinSky * (.29+.51*windowLight) + bounce*cabinBeam.y, inside);
  // Baked occlusion (shade.ts) takes only the light that comes from all round.
  cabinFill *= 1. - .85*shade*inside;
  cabinDirect = mix(1.,cabinBeam.x,inside);
  // The lamps sit under the coaming. Keep their return off the header,
  // roof, footwell and back seat even when the electrical bus is on.
  lampSpill = inside * (1.-smoothstep(.10,.33,abs(at.z+.55)))
                    * (1.-smoothstep(.07,.30,abs(at.y-.45)));
  // What leaves the panel falls off with distance over the hands, knees and floor.
  vec3 toLamp = vec3(clamp(at.x,-.3,.3),.5,-.52) - at;
  lampRay = vec4(transpose(mat3(toCabin))*normalize(toLamp), inside*.045/(dot(toLamp,toLamp)+.05));
`

// Integrate the sunlit portion of the ray to the glass using the very same
// depth comparisons as the frame shadows. Jitter avoids parallel ghost bars.
// This replaces the full PBR evaluation on the nearly transparent acrylic.
const acrylic = /* glsl */ `
  vec3 outgoingLight = diffuseColor.rgb * cabinSky * cabinBeam.z;
  #if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF) && NUM_DIR_LIGHT_SHADOWS > 0
    if(cabinBeam.w > .5 && cabinBeam.x * directionalLights[0].color.g > .015){
      vec3 stepRay = (vDirectionalShadowCoord[0].xyz-cabinEyeShadow)/6.;
      vec3 sampleAt = cabinEyeShadow + stepRay*interleavedGradientNoise(gl_FragCoord.xy);
      float path = 0.;
      for(int i=0; i<6; ++i){
        path += texture(directionalShadowMap[0],sampleAt);
        sampleAt += stepRay;
      }
      float forward = max(0.,dot(-normalize(vViewPosition),directionalLights[0].direction));
      float haze = path * min(.95,length(vViewPosition)) * (.002+.009*pow(forward,8.))
                 * cabinBeam.x * directionalLights[0].color.g;
      // The film and its sunlit haze hide what is behind them, but nothing so bright as the sun itself
      // and the sky about it, whose own glare the camera draws.
      float blaze = 1. - .9*min(1.,directionalLights[0].color.g)*pow(forward,90.);
      diffuseColor.a *= blaze;
      haze *= blaze;
      float alpha = diffuseColor.a + haze;
      outgoingLight = (outgoingLight*diffuseColor.a + vec3(1.,.91,.74)*haze)/max(.001,alpha);
      diffuseColor.a = min(1.,alpha);
    }
  #endif
`

// The prefiltered environment supplies broad colour. Project the bright
// panes in aircraft space for the moving glints on glass and turned metal.
const windows = /* glsl */ `
  float cabinWindows(vec3 viewPosition, vec3 ray, float blur) {
    vec3 at = (toCabin*vec4(-viewPosition,1.)).xyz;
    vec3 pane = at + ray*((.397-sign(ray.x)*at.x)/max(.001,abs(ray.x)));
    float side = smoothstep(.3-blur,.35+blur,pane.y)*(1.-smoothstep(.97-blur,1.03+blur,pane.y))
               * (1.-smoothstep(.79-blur,.86+blur,pane.z))*smoothstep(.012-blur,.037+blur,abs(pane.z-.36))
               * smoothstep(-.92-blur,-.86+blur,pane.z+.51*(.33-pane.y));
    vec3 roof = at + ray*((1.036-at.y)/max(.001,ray.y));
    float top = (1.-smoothstep(.28-blur,.32+blur,abs(roof.x)))
              * (1.-smoothstep(.58-blur,.64+blur,abs(roof.z-.05))) * step(.001,ray.y);
    return max(top,side);
  }
`

const dial = /* glsl */ `
  vec3 eye = normalize(vViewPosition);
  vec3 curved = normalize(normal + transpose(mat3(toCabin))*vec3((vUv-.5)*.32,0.));
  vec3 ray = mat3(toCabin)*reflect(-eye,curved);
  float f = .04+.96*pow(1.-clamp(dot(eye,curved),0.,1.),5.);
  // Anti-reflection coating keeps the centre clear of window glare.
  // Limit the sun glint separately, before the transparent pass blends it.
  float rim = smoothstep(.27,.50,length(vUv-.5));
  diffuseColor.a = min(.26,f*(.2+cabinWindows(vViewPosition,ray,.02)*(1.5+2.6*rim)));
  outgoingLight = cabinSky * cabinBeam.z * vec3(.58,.76,1.)
                + min(reflectedLight.directSpecular, vec3(.85)) * cabinDirect;
`

const hardware = /* glsl */ `
  vec3 reflected = mat3(toCabin)*reflect(-geometryViewDir,normal);
  float gloss = 1.-material.roughness;
  float opening = cabinWindows(vViewPosition,reflected,.24*material.roughness*material.roughness);
  vec3 glint = cabinFill * cabinBeam.z * vec3(.61,.81,1.) * opening * cabinBeam.w;
  // Warm reflected light favours the upward-facing edges of each fitting.
  // Its diffuse component also lights the screened legends in bad weather.
  float up = clamp((mat3(toCabin)*normal).y,0.,1.);
  vec3 spill = panelLamps * lampSpill;
  reflectedLight.indirectDiffuse += spill * material.diffuseContribution * (.15+.44*up);
  reflectedLight.indirectDiffuse += panelLamps * lampRay.w * material.diffuseContribution
                                  * (.2+.8*max(0.,dot(normal,normalize(lampRay.xyz))));
  reflectedLight.indirectSpecular += material.specularColorBlended * gloss * gloss
                                   * (glint + spill * (.11+.85*up));
`

// Clothes, luggage and gadgets are finished for the open air. In the cabin the
// blue overhead is roof cloth, and what reaches them has crossed the lining.
const indoors = /* glsl */ `
  #if defined(RE_IndirectDiffuse)
    irradiance = cabinTone(irradiance);
    iblIrradiance = cabinTone(iblIrradiance);
  #endif
  #if defined(RE_IndirectSpecular)
    radiance = cabinTone(radiance);
  #endif
`
const tone = /* glsl */ `
  vec3 cabinTone(vec3 light) {
    return mix(light, dot(light,vec3(.2126,.7152,.0722))*vec3(1.05,1.,.9), .8*inside);
  }
`

export function cabinLighting(root: T.Group, glass: T.MeshStandardMaterial) {
  const toCabin = new T.Matrix4(), sky = new T.Vector3(1, 1, 1)
  const beam = new T.Vector4(1, 0, 1, 0)
  const lamps = new T.Vector3()
  const known = new WeakSet<T.Material>()
  const reflections: T.Euler[] = []
  function each(visit: (m: T.MeshStandardMaterial) => void) {
    root.traverse((o) => {
      if (!(o instanceof T.Mesh)) return
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!(m instanceof T.MeshStandardMaterial) || known.has(m)) continue
        known.add(m)
        visit(m)
      }
    })
  }
  each((m) => {
    if (m.envMap === glass.envMap || m.emissive.getHex()) light(m, false)
  })
  // Whatever is brought aboard after the airplane is built: the pilot, the radio
  // gear, the chart, the load. Each takes the light of wherever it is.
  const board = () => each((m) => {
    light(m, true)
    m.needsUpdate = true
  })
  function light(m: T.MeshStandardMaterial, guest: boolean) {
    const lens = m.name === 'Instrument cover'
    const pane = m === glass
    // Exterior finishes clone some of the same paints with fog enabled.
    // Their reflections belong to the landscape, never the aircraft.
    const trim = !pane && !lens && !m.fog && m.envMap === glass.envMap && !!m.envMap
    if (trim) reflections.push(m.envMapRotation)
    const key = pane ? 'acrylic' : lens ? 'dial' : guest ? 'guest' : trim ? 'hardware' : 'lining'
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
        varying float cabinDirect, lampSpill, inside;
        varying vec4 lampRay;
      `
      shader.vertexShader = common + 'attribute float shade;\n' + shader.vertexShader.replace(
        '#include <project_vertex>', '#include <project_vertex>\n' + vertex)
      shader.fragmentShader = common + (trim || lens || guest ? windows : '') + (guest ? tone : '') + shader.fragmentShader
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
          ${guest ? indoors : ''}
          #include <lights_fragment_end>
          reflectedLight.indirectDiffuse *= cabinFill;
          reflectedLight.indirectSpecular *= cabinFill;
          reflectedLight.directDiffuse *= cabinDirect;
          reflectedLight.directSpecular *= cabinDirect;
          // The printed markings follow available daylight. Only their
          // low-level instrument lighting survives a powered night flight.
          // A gadget brought aboard has a lamp and battery of its own.
          ${guest ? '' : 'totalEmissiveRadiance *= min(1.,cabinBeam.z)*cabinFill + panelLamps;'}
          ${trim || guest ? hardware : 'reflectedLight.indirectDiffuse += panelLamps * diffuseColor.rgb * (.032*lampSpill + .4*lampRay.w);'}
          #ifdef USE_CLEARCOAT
            clearcoatSpecularDirect *= cabinDirect;
            clearcoatSpecularIndirect *= cabinFill;
          #endif
        `)
      }
    }
  }
  let gain = 1, last = 0, aboard = false
  const direction = new T.Vector3()
  return (
    camera: T.Camera,
    weather: Atmosphere & { sun: T.DirectionalLight; incident: T.Color },
    seated: boolean,
    powered: boolean,
  ) => {
    if (seated && !aboard) board()
    aboard = seated
    beam.w = seated ? 1 : 0
    const dt = clamp(weather.time - last, 0, .2)
    last = weather.time
    const ambient = weather.incident.g
    lamps.set(.31, .19, .09).multiplyScalar(powered ? 1 - .76 * smooth(.05, .85, ambient) : 0)
    root.updateMatrix()
    for (const rotation of reflections) rotation.copy(root.rotation)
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
