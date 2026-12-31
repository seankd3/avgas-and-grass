import * as T from 'three'
import { altitude, blend, smooth } from '../land'
import { visibility as viewVisibility } from '../render/post/occlusion'
import { reflectLayer } from '../render/reflection'
import type { SkyClock } from '../sky/clock'
import { daylight } from '../sky/lighting'
import { dome } from '../sky/dome'
import { opticsTable } from '../sky/optics'
import { shadowSampling } from './cloudShadow'
import { cloudVolume } from './clouds'
import { cloudCellTexture, sheetWeight } from './cloudField'
import { groundDusting, groundRipples, groundRain } from './groundResponse'
import { air, airSurface, sunReached } from './fog'
import { scattering } from '../sky/dome'
import { sunlight } from '../sky/scattering'
import { lightningSky, skyFlash } from './lightning'
import { RainMap } from './rainMap'
import { createVolumetricClouds } from './volumetric'
import { wetFilm, wetSurface } from './wetSurface'
import { curtain, lowHaze, WeatherMap } from './weatherMap'
import type { Atmosphere } from './atmosphere'
import { foliageSnow } from '../env/crowns'
import { capLib, capSurface } from '../env/snowCover'
import { mudLib, mudOnto } from '../fx/mud'

// Under a solid deck snow throws the light back at the cloud and the cloud throws it down again, from
// everywhere at once. Slopes and shadows go, and the ground takes the colour of the air in front of it.
// Bare ground, trees, rock and markers keep their own dark.
const flatLight = /* glsl */ `
  if(wxFlat.x>0.){
    float even=max(max(snow,land.w),wxDust)*(1.-crownWeight)*(1.-pool);
    // What is at your feet keeps some of its grain.
    even*=wxFlat.x*mix(.5,1.,smoothstep(5.,60.,length(wxRay)));
    gl_FragColor.rgb=mix(gl_FragColor.rgb,wxLight*wxAirColor(0.),even);
  }
`

// Replacing a material on a retained mesh does not fire childadded. The
// first weather update handles initial construction, swaps bind immediately.
const active = new WeakMap<T.Scene, (o: T.Object3D) => void>()
export function setSurfaceMaterial(mesh: T.Mesh, material: T.Material | T.Material[]) {
  mesh.material = material
  let root: T.Object3D = mesh
  while (root.parent) root = root.parent
  if (root instanceof T.Scene) active.get(root)?.(mesh)
}

// Use Three's final view-space vertex after skinning, instance transforms,
// tree billboarding and terrain displacement. Projecting back as a vector
// also works for the reflected view without subtracting large world offsets.
function surfaces(scene: T.Scene, uniforms: Record<string, T.IUniform>, debug: boolean) {
  const bindings = new Map<T.Material, () => void>()
  const baked = new Map<T.MeshStandardMaterial, number>()
  function patch(m: T.Material, ground: boolean, water: boolean, skipFog: boolean, aircraft?: T.Object3D) {
    if (bindings.has(m)) return
    // World ShaderMaterials opt in with fog, the final mvPosition and
    // the tone mapping chunk. Screen copies and cockpit overlays stay local.
    const noFog = skipFog || (!water && (!('fog' in m) || !m.fog))
    if (noFog && !(aircraft && m instanceof T.MeshStandardMaterial)) {
      if (m instanceof T.MeshStandardMaterial && m.envMap) {
        baked.set(m, m.envMapIntensity)
        function restoreEnv() {
          m.removeEventListener('dispose', restoreEnv)
          bindings.delete(m)
          if (m instanceof T.MeshStandardMaterial && baked.has(m)) {
            m.envMapIntensity = baked.get(m)!
            baked.delete(m)
          }
        }
        bindings.set(m, restoreEnv)
        m.addEventListener('dispose', restoreEnv)
      }
      return
    }
    // Foliage uses alpha for MSAA coverage, water for shoreline blending.
    // Writing it back to the canvas reveals bright outlines through fog.
    const blend = (m.alphaToCoverage || water) && !m.transparent
      ? {
          blending: m.blending,
          blendSrc: m.blendSrc,
          blendDst: m.blendDst,
          blendSrcAlpha: m.blendSrcAlpha,
          blendDstAlpha: m.blendDstAlpha,
        }
      : null
    if (blend) {
      m.blending = T.CustomBlending
      if (m.alphaToCoverage) {
        m.blendSrc = T.OneFactor
        m.blendDst = T.ZeroFactor
      }
      m.blendSrcAlpha = T.ZeroFactor
      m.blendDstAlpha = T.OneFactor
    }
    if (m instanceof T.MeshStandardMaterial && m.envMap) baked.set(m, m.envMapIntensity)
    const prepare = m.onBeforeCompile, getKey = m.customProgramCacheKey
    const additive = m.blending === T.AdditiveBlending
    const sceneLit = !!m.userData?.sceneLit
    const unlit = (m instanceof T.ShaderMaterial && !sceneLit) || (m instanceof T.PointsMaterial && m.alphaToCoverage) ||
      (m instanceof T.MeshBasicMaterial && (m.vertexColors || m.alphaToCoverage))
    // Rain wets everything solid. Ground, leaves and water have their own response.
    const wets = !ground && !water && !noFog && !m.alphaToCoverage &&
      (m instanceof T.MeshStandardMaterial || m instanceof T.MeshLambertMaterial)
    // Roofs, timber and stone catch the snow on top (src/env/snowCover.ts).
    const solid: string | undefined = noFog ? undefined : m.userData?.snowCap
    const key = (solid ? 'cap-' + solid + '-' : '') + (wets ? 'wet-' : '') + getKey.call(m) + (ground ? '-wet-land' : water ? '-mist-water' : '-mist') +
      (unlit ? '-sky-fill' : '') + (m.userData?.snowLoad ? '-load-' + m.userData.snowLoad : '') + (additive ? '-additive' : '') + (debug ? '-transmission' : '')
    m.customProgramCacheKey = () => key + (aircraft ? noFog ? '-cabin' : '-airframe' : '')
    m.onBeforeCompile = function (shader, renderer) {
      prepare.call(this, shader, renderer)
      Object.assign(shader.uniforms, uniforms)
      if (wets) shader.fragmentShader = wetSurface(shader.fragmentShader, aircraft ? 'wxAircraft' : 'cameraPosition+wxRay',
        m instanceof T.MeshStandardMaterial)
      if (solid && !(m instanceof T.MeshBasicMaterial)) shader.fragmentShader = capSurface(shader.fragmentShader, solid,
        'cameraPosition+wxRay', wets, m instanceof T.MeshStandardMaterial)
      // Attenuate only the solar directional light before accumulation so
      // artificial spotlights keep full intensity and clearcoat follows suit.
      // Mud goes on under the rain's film, over the paint and its clear coat.
      const muddy = wets && aircraft && m instanceof T.MeshStandardMaterial && !m.transparent
      if (muddy) {
        shader.uniforms.wxMudFrame = { value: aircraft.matrixWorld }
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${mudOnto}`)
          .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
            #ifdef USE_CLEARCOAT
              material.clearcoat*=1.-wxCaked;
            #endif`)
      }
      const point = aircraft ? 'wxAircraft' : 'cameraPosition+wxRay'
      if (shader.fragmentShader.includes('#include <lights_fragment_begin>')) {
        // The near draw rebases matrixWorld but leaves the aircraft's
        // simulation position intact. Use it for the entire airframe.
        if (aircraft) {
          shader.uniforms.wxAircraft = { value: aircraft.position }
          shader.fragmentShader = 'uniform vec3 wxAircraft;\n' + shader.fragmentShader
        }
        const dirHook = 'getDirectionalLightInfo( directionalLight, directLight );'
        const lightsBegin = T.ShaderChunk.lights_fragment_begin.replace(
          dirHook,
          `${dirHook}\n\t\tdirectLight.color *= wxDirect(${point});`,
        )
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', lightsBegin)
      } else if (aircraft && shader.fragmentShader.includes('directionalLights[0].color.g')) {
        // Cabin acrylic replaces the standard light loop with direct sun-haze scattering.
        shader.uniforms.wxAircraft = { value: aircraft.position }
        shader.fragmentShader =
          'uniform vec3 wxAircraft;\n' +
          shader.fragmentShader.replaceAll('directionalLights[0].color.g', '(directionalLights[0].color.g*wxDirect(wxAircraft))')
      } else if (m instanceof T.MeshBasicMaterial && m.alphaToCoverage) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
          float cloud = wxDirect(cameraPosition+wxRay);
          #ifdef LEAF_TRANSMISSION
            diffuseColor.rgb *= 1. + leafGlow * wxSolar * cloud;
          #endif
          #include <color_fragment>
          // A complete deck already removed the beam from wxLight.
          // Broken cloud still casts moving shadows across the leaves.
          diffuseColor.rgb *= mix(.45,1.,mix(cloud,1.,wxDeck.w));`)
      }
      if (noFog) {
        shader.fragmentShader = 'uniform vec4 wxDeck; uniform vec3 wxSun;\n' + shadowSampling + shader.fragmentShader
        return
      }
      const vars = 'varying vec3 wxRay;\n'
      const ray = water
        ? '(modelMatrix*vec4(position,1.)).xyz-cameraPosition'
        : '(vec4(mvPosition.xyz,0.)*viewMatrix).xyz'
      shader.vertexShader = vars + shader.vertexShader.replace(/}\s*$/, `wxRay=${ray}; }`)
      // Dust the surface before lighting. Keep the atlas shading, bark,
      // instance tint and sample coverage through every vegetation LOD.
      if (m.alphaToCoverage) {
        shader.fragmentShader = foliageSnow + shader.fragmentShader.replace('#include <color_fragment>', `
          #include <color_fragment>
          float wxLoad=max(wxSnow,.85*smoothstep(0.,.12,wxLying.x${m.userData.snowLoad ? '*' + m.userData.snowLoad : ''}));
          ${solid ? `if(${solid}) wxLoad=0.;` : ''}
          if(wxLoad>0.) diffuseColor.rgb=foliageSnow(diffuseColor.rgb,wxLoad);`)
      }
      // Puddles and river sediment use a fixed daylight palette.
      if (ground) shader.fragmentShader = shader.fragmentShader
        .replace('pool*vec3(', 'pool*wxLight*vec3(')
        .replace('#include <normal_fragment_begin>', `
          ${groundDusting}
          ${groundRipples}
          #include <normal_fragment_begin>`)
      // Reflections already carry the sky's radiance.
      const waterRefl = water && shader.fragmentShader.includes('wxReflW')
      if (water) {
        shader.fragmentShader = shader.fragmentShader.replace(
          'mix(body,sky,fresnel)', 'mix(body,sky/wxLight,fresnel)')
      }
      const wet = ground ? groundRain + (debug ? '' : flatLight) : ''
      // The ground's noise is the weather's own. Reading it once leaves room for the other maps.
      const shared = ground && shader.uniforms.field?.value === uniforms.wxField.value
      if (shared) shader.fragmentShader = shader.fragmentShader.replace('uniform sampler2D field, ', '#define field wxField\nuniform sampler2D ')
      // The first few metres include the shifted cockpit and instruments.
      shader.fragmentShader =
        vars + (ground ? '#define WX_TERRAIN 1\n' : '') + (debug ? air + (ground ? scattering : '') : airSurface) + shadowSampling + (debug ? '' : sunReached) + (wets ? wetFilm : '') + (solid ? capLib : '') + (muddy ? mudLib : '') + '#define WX_CLOUD_LIGHT 1\n' +
        shader.fragmentShader
          .replace('#include <fog_fragment>', '')
          .replace('#include <tonemapping_fragment>', `
            ${wet}
            ${unlit ? 'gl_FragColor.rgb *= wxLight;' : ''}
            float wxDistance=length(wxRay);
            ${debug ? 'gl_FragColor.rgb=vec3(1.);' : ''}
            if(wxDistance>4.){
              vec4 fogged=wxIntegrate(gl_FragColor.rgb,wxRay/wxDistance,wxDistance);
              // Additive light has no background to replace. Adding the air
              // again would turn the entire sprite into a luminous square.
              // Planar water reflections already integrate the full path fog in
              // the mirror render; avoid double-fogging the reflected radiance.
              vec3 result=${debug ? 'vec3(fogged.a)' : additive ? 'gl_FragColor.rgb*fogged.a' : waterRefl ? '(fogged.rgb+wxReflW*(wxReflCol*(1.-fogged.a)-(fogged.rgb-gl_FragColor.rgb*fogged.a)))' : 'fogged.rgb'};
              gl_FragColor.rgb=mix(gl_FragColor.rgb,result,smoothstep(4.,9.,wxDistance));
            }
            #include <tonemapping_fragment>`)
    }
    m.needsUpdate = true
    function restore() {
      m.removeEventListener('dispose', restore)
      bindings.delete(m)
      if (m instanceof T.MeshStandardMaterial && baked.has(m)) {
        m.envMapIntensity = baked.get(m)!
        baked.delete(m)
      }
      if (blend) Object.assign(m, blend)
      m.onBeforeCompile = prepare
      m.customProgramCacheKey = getKey
      m.needsUpdate = true
    }
    bindings.set(m, restore)
    m.addEventListener('dispose', restore)
  }
  function bind(o: T.Object3D) {
    if (o instanceof T.Group || o instanceof T.Mesh) o.addEventListener('childadded', added)
    if (!(o instanceof T.Mesh || o instanceof T.Points || o instanceof T.Line || o instanceof T.Sprite)) return
    const ground = !!o.geometry.getAttribute('biome')
    let aircraft: T.Object3D | undefined, pilotOnly = false
    for (let p: T.Object3D | null = o; p; p = p.parent) {
      if (p.userData.pilot) pilotOnly = true
      if (p.userData.aircraft) aircraft = p
    }
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      const water = !m.userData?.sceneLit && m instanceof T.ShaderMaterial && (
        !!o.geometry.getAttribute('flow') ||
        (o.geometry instanceof T.PlaneGeometry && m.uniforms.field?.value === uniforms.wxField.value &&
          !!m.uniforms.sun && !!m.uniforms.time)
      )
      patch(m, ground, water, pilotOnly, pilotOnly ? undefined : aircraft)
    }
  }
  const added = ({ child }: { child: T.Object3D }) => child?.traverse(bind)
  scene.traverse(bind)
  active.set(scene, bind)
  scene.addEventListener('childadded', added)
  function update() {
    for (const [m, level] of baked) m.envMapIntensity = level * uniforms.wxLight.value.g
  }
  function dispose() {
    active.delete(scene)
    scene.traverse((o) => o.removeEventListener('childadded', added))
    for (const restore of bindings.values()) restore()
  }
  return { update, dispose }
}

export function skyDome(
  scene: T.Scene,
  field: T.Texture,
  sun: T.DirectionalLight,
  hemi: T.HemisphereLight,
  clock: SkyClock,
  atmosphere: Atmosphere,
) {
  const debug = new URLSearchParams(globalThis.location?.search).get('debug') === 'fog'
  const tint = new T.Color(0xa5bbcd)
  scene.background = tint
  const volume = cloudVolume(), optics = opticsTable(), cells = cloudCellTexture(), map = new WeatherMap()
  const { base, depth, cover } = atmosphere.conditions
  const lighting = daylight(scene, clock, sun, hemi)
  const uniforms = {
    ...lighting.uniforms,
    wxVolume: { value: volume },
    wxField: { value: field },
    wxOptics: { value: optics },
    wxIce: { value: new T.Vector3() },
    wxCells: { value: cells },
    wxMap: { value: map.texture },
    wxMapFrame: { value: map.frame },
    wxSpan: { value: map.bounds },
    wxThick: { value: map.deck },
    wxSun: { value: clock.sun },
    wxSolar: { value: 0 },
    wxBeam: { value: new T.Vector4() },
    wxGlow: { value: new T.Color() },
    wxFill: { value: 1 },
    wxAir: { value: tint },
    wxDeck: { value: new T.Vector4(base, depth, cover, 0) },
    wxHaze: { value: new T.Vector4(0, atmosphere.conditions.mist, 0, 0) },
    wxDrift: { value: new T.Vector2() },
    wxSnow: { value: 0 },
    wxLying: { value: atmosphere.lying },
    wxFlat: { value: new T.Vector2() },
    wxMud: { value: new T.Vector2() },
    wxLain: { value: atmosphere.lain },
    wxFall: { value: new T.Vector4() },
    wxCloudShadow: { value: null as T.Texture | null },
    wxLandShade: { value: null as T.Texture | null },
    wxLandMiddle: { value: new T.Vector2() },
    wxShadowOrigin: { value: new T.Vector4() },
    wxJitter: { value: 0 },
    wxPostCloud: { value: 0 },
    wxUseCloudMap: { value: 0 },
    wxSkyCloud: { value: null as T.Texture | null },
    wxInvRes: { value: new T.Vector2(1, 1) },
  }
  const surfaceUniforms = {
    skyView: uniforms.skyView,
    solar: uniforms.solar,
    gain: uniforms.gain,
    wxCloudShadow: uniforms.wxCloudShadow,
    wxLandShade: uniforms.wxLandShade,
    wxLandMiddle: uniforms.wxLandMiddle,
    wxShadowOrigin: uniforms.wxShadowOrigin,
    wxVolume: uniforms.wxVolume,
    wxField: uniforms.wxField,
    wxSun: uniforms.wxSun,
    wxSolar: uniforms.wxSolar,
    wxAir: uniforms.wxAir,
    wxDeck: uniforms.wxDeck,
    wxHaze: uniforms.wxHaze,
    wxDrift: uniforms.wxDrift,
    wxLight: uniforms.wxLight,
    wxSnow: uniforms.wxSnow,
    wxLying: uniforms.wxLying,
    wxFlat: uniforms.wxFlat,
    wxMud: uniforms.wxMud,
    wxLain: uniforms.wxLain,
    wxPostCloud: uniforms.wxPostCloud,
    wxMap: uniforms.wxMap,
    wxMapFrame: uniforms.wxMapFrame,
    wxSpan: uniforms.wxSpan,
    wxThick: uniforms.wxThick,
    wxFall: uniforms.wxFall,
    ...atmosphere.shelters.uniforms,
  }
  const rainMap = new RainMap(scene)
  atmosphere.landing = rainMap.uniforms
  const storm = lightningSky(scene, atmosphere.lightning, (x, z) => Math.max(0, altitude(x, z)), (x, z) => {
    // What the rain and haze on the way leave of the channel's own light.
    const { x: u, z: w } = atmosphere.lightning.viewer, far = Math.hypot(x - u, z - w)
    const haze = lowHaze(atmosphere.conditions.range)
    let tau = 0.00006 * far
    for (let i = 0; i < 8; i++) {
      const t = (i + 0.5) / 8
      tau += (far / 8) * Math.max(haze, map.frame.w ? map.at(u + (x - u) * t, w + (z - w) * t).haze : 0)
    }
    return Math.exp(-tau)
  })
  const volumetric = createVolumetricClouds(uniforms, debug, () => clock.source, (renderer, camera) => {
    const { x, y, z } = camera.position
    rainMap.update(renderer, camera.position, atmosphere.time, atmosphere.conditions.rain + atmosphere.conditions.snow > 0.002,
      y - Math.max(0, altitude(x, z)))
  })
  const sky = new T.Mesh(
    new T.SphereGeometry(26000, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      defines: { WX_SKY: 1 },
      depthWrite: false,
      uniforms: { ...uniforms, ...storm.uniforms },
      vertexShader: `
      varying vec3 ray;
      void main(){
        ray=position;
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z=gl_Position.w;
      }`,
      fragmentShader:
        air + dome + skyFlash +
        `
      uniform float wxUseCloudMap;
      uniform sampler2D wxSkyCloud;
      uniform vec2 wxInvRes;
      void main(){
        vec3 d=normalize(ray);
        vec3 sky=radiance(d);
        vec3 outCol;
        float cloudy;
        if(wxUseCloudMap>.5){
          vec4 c=texture2D(wxSkyCloud,gl_FragCoord.xy*wxInvRes);
          outCol=sky*c.a+c.rgb;
          cloudy=1.-c.a;
        }else{
          vec4 fogged=wxIntegrate(sky,d,wxReach);
          outCol=${debug ? 'vec3(fogged.a)' : 'fogged.rgb'};
          cloudy=1.-fogged.a;
        }
        // Over snow the foot of the sky and the ground take one light, and the line between them goes.
        if(wxFlat.y>0.) outCol=mix(outCol,wxLight*wxAirColor(pow(max(0.,dot(d,wxSun)),5.)),.9*wxFlat.y*(1.-smoothstep(0.,.2,abs(d.y))));
        outCol+=wxFlashOn(d,cloudy);
        gl_FragColor=vec4(outCol,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // The picture keeps six bits of each colour's fraction, five of blue. Hide the steps between them.
        gl_FragColor.rgb*=1.+(grain(gl_FragCoord.yx)-.5)*vec3(1./64.,1./64.,1./32.);
      }`,
    }),
  )
  sky.material.addEventListener('dispose', () => {
    volumetric.dispose()
    volume.dispose()
    optics.dispose()
    cells.dispose()
    map.dispose()
    rainMap.dispose()
    storm.dispose()
    lighting.dispose()
  })
  sky.frustumCulled = false
  sky.renderOrder = 5
  sky.matrixAutoUpdate = false
  sky.matrixWorldAutoUpdate = false
  sky.layers.enable(reflectLayer)
  scene.add(sky)
  const clear = tint.clone(),
    grey = new T.Color(0xb4bcc2),
    dark = new T.Color(0x979fa6)
  const white = new T.Color(0xe3e9e9)
  let bound: ReturnType<typeof surfaces> | undefined
  // Sunlight as it reaches the clouds, white at noon and red at dusk. After dark the moon's stands in.
  function glow(sunUp: number, setting: number) {
    const c = uniforms.wxGlow.value, light = uniforms.wxLight.value
    let gain = uniforms.gain.value
    if (sunUp <= 0) return void c.setRGB(1.42, 1.22, 1.01)
    sunlight(3, clock.sun.y, c)
    gain *= 1 + 0.9 * setting
    const pale = blend(0.3, 0.13, setting), grey = pale * (0.3 * c.r + 0.6 * c.g + 0.1 * c.b)
    c.setRGB(((1 - pale) * c.r + grey) * 1.55 * gain / light.r, ((1 - pale) * c.g + grey) * 1.72 * gain / light.g, ((1 - pale) * c.b + grey) * 2 * gain / light.b)
  }
  function update(camera: T.Camera) {
    if (!bound) {
      bound = surfaces(scene, debug ? uniforms : surfaceUniforms, debug)
      sky.material.addEventListener('dispose', bound.dispose)
    }
    const c = atmosphere.conditions
    const { above, visibility, rain, snow } = atmosphere.sample(camera.position)
    const overcast = smooth(0.35, 0.99, c.cover)
    const shade = overcast * (1 - above)
    tint
      .copy(clear)
      .lerp(grey, overcast)
      .lerp(dark, c.rain)
      .lerp(white, Math.max(c.snow, c.mist ** 5))
    // How far shape and shadow are lost on snow: a little under a solid deck, most of it in a snowstorm.
    const deck = smooth(0.8, 0.99, c.cover) * (1 - above), thick = Math.max(snow, smooth(3000, 400, visibility))
    const flat = uniforms.wxFlat.value.set(deck * (0.26 + 0.66 * thick), 0)
    flat.y = flat.x * smooth(0.008, 0.04, atmosphere.lying.x)
    if (flat.y > 0) tint.lerp(white, 0.5 * flat.y)
    uniforms.wxMud.value.set(atmosphere.mudWheels, atmosphere.mudBody)
    lighting.update(camera, atmosphere.time, shade, atmosphere.wetness, rain, snow, visibility)
    storm.update(camera, hemi)
    // Basic foliage has no Three light uniforms. Normalize the warm direct
    // channel to a clear afternoon beam, independently of diffuse wxLight.
    // Clouds outlast the ground's sunset by a little. After dark the moon lights them, if it is up.
    const sunUp = smooth(-0.06, 0.01, clock.sun.y), night = smooth(-0.04, -0.16, clock.sun.y)
    const moonlit = night * smooth(0, 0.28, clock.moon.y) * (0.5 - 0.5 * clock.moon.dot(clock.sun)) ** 2
    const { x, y, z } = sunUp > 0 ? clock.sun : clock.moon
    // A setting sun reaches the clouds from below their own horizon, and so does the glow along the
    // foot of the sky around it, which is what sets their undersides alight.
    const setting = sunUp > 0 ? smooth(0.12, -0.01, y) : 0
    uniforms.wxBeam.value.set(x, y - 0.16 * setting, z, Math.max(sunUp, moonlit))
    glow(sunUp, setting)
    uniforms.wxFill.value = 1 - night * (0.72 - 0.4 * moonlit)
    uniforms.wxSolar.value = Math.min(1, sun.intensity * sun.color.r / 3)
    bound.update()
    uniforms.wxDeck.value.set(c.base, c.depth, c.cover, sheetWeight(c.cover))
    uniforms.wxHaze.value.set(lowHaze(c.range), c.mist, atmosphere.wetness, overcast)
    uniforms.wxDrift.value.set(atmosphere.driftX, atmosphere.driftZ)
    uniforms.wxSnow.value = c.snow
    // Cold still air grows its own ice, which lies flat. The high veil is mostly tumbling, partly flat,
    // and rings the sun once it has closed up.
    const dust = smooth(-9, -17, c.temp - 0.0065 * Math.max(0, camera.position.y)) * (1 - smooth(0.35, 0.8, c.cover)) * smooth(9, 3, Math.hypot(c.wx, c.wz))
    const ring = smooth(0.35, 0.95, c.cirrus)
    uniforms.wxIce.value.set(Math.max(ring, 0.35 * dust), Math.max(0.55 * ring, dust), c.cirrus)
    const shafts = smooth(.04, .16, clock.sun.y) * smooth(.18, .35, c.cover) * (1 - smooth(.62, .84, c.cover))
    uniforms.wxFall.value.set(c.wx / 12, c.wz / 12, curtain(c.rain, c.snow, c.cover), shafts)
    map.update(camera.position, atmosphere)
    viewVisibility.set(camera, debug ? 0 : visibility)
    return visibility
  }
  async function precompile(renderer: T.WebGLRenderer) {
    await rainMap.precompile(renderer)
    await volumetric.precompile(renderer)
  }
  return { sky, update, volumetric, precompile, incident: uniforms.wxLight.value }
}
