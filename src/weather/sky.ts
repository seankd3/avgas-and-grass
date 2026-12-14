import * as T from 'three'
import { blend, smooth } from '../land'
import { cloudVolume } from './clouds'
import { air } from './fog'
import type { Atmosphere } from './atmosphere'

// Use Three's final view-space vertex after skinning, instance transforms,
// tree billboarding and terrain displacement. Projecting back as a vector
// also works for the reflected view without subtracting large world offsets.
function surfaces(scene: T.Scene, uniforms: Record<string, T.IUniform>) {
  const bindings = new Map<T.Material, () => void>()
  function patch(m: T.Material, ground: boolean, water: boolean) {
    if (bindings.has(m)) return
    if (!water && (m instanceof T.ShaderMaterial || !('fog' in m) || !m.fog)) return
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
    const prepare = m.onBeforeCompile, getKey = m.customProgramCacheKey
    const key = getKey.call(m) + (ground ? '-wet-land' : water ? '-mist-water' : '-mist')
    m.customProgramCacheKey = () => key
    m.onBeforeCompile = function (shader, renderer) {
      prepare.call(this, shader, renderer)
      Object.assign(shader.uniforms, uniforms)
      const vars = 'varying vec3 wxRay;\n'
      const ray = water
        ? '(modelMatrix*vec4(position,1.)).xyz-cameraPosition'
        : '(vec4(mvPosition.xyz,0.)*viewMatrix).xyz'
      shader.vertexShader = vars + shader.vertexShader.replace(/}\s*$/, `wxRay=${ray}; }`)
      const wet = ground
        ? `
          vec2 wxUV=(cameraPosition.xz+wxRay.xz-wxDrift)*.00058;
          gl_FragColor.rgb*=1.-wxHaze.z*(.21+.19*(texture2D(wxField,wxUV).b-.5));`
        : ''
      // The first few metres include the shifted cockpit and instruments.
      shader.fragmentShader =
        vars + air +
        shader.fragmentShader
          .replace('#include <fog_fragment>', '')
          .replace('#include <tonemapping_fragment>', `
            ${wet}
            float wxDistance=length(wxRay);
            if(wxDistance>4.){
              vec3 fogged=wxIntegrate(gl_FragColor.rgb,wxRay/wxDistance,wxDistance);
              gl_FragColor.rgb=mix(gl_FragColor.rgb,fogged,smoothstep(4.,9.,wxDistance));
            }
            #include <tonemapping_fragment>`)
    }
    m.needsUpdate = true
    function restore() {
      m.removeEventListener('dispose', restore)
      bindings.delete(m)
      if (blend) Object.assign(m, blend)
      m.onBeforeCompile = prepare
      m.customProgramCacheKey = getKey
      m.needsUpdate = true
    }
    bindings.set(m, restore)
    m.addEventListener('dispose', restore)
  }
  function bind(o: T.Object3D) {
    if (o instanceof T.Group) o.addEventListener('childadded', added)
    if (!(o instanceof T.Mesh || o instanceof T.Points || o instanceof T.Line)) return
    const ground = !!o.geometry.getAttribute('biome')
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      const water = m instanceof T.ShaderMaterial && (
        !!o.geometry.getAttribute('flow') ||
        (o.geometry instanceof T.PlaneGeometry && m.uniforms.field?.value === uniforms.wxField.value &&
          !!m.uniforms.sun && !!m.uniforms.time)
      )
      patch(m, ground, water)
    }
  }
  const added = ({ child }: { child: T.Object3D }) => child?.traverse(bind)
  scene.traverse(bind)
  scene.addEventListener('childadded', added)
  return () => {
    scene.traverse((o) => o.removeEventListener('childadded', added))
    for (const restore of bindings.values()) restore()
  }
}

export function skyDome(
  scene: T.Scene,
  field: T.Texture,
  sun: T.DirectionalLight,
  hemi: T.HemisphereLight,
  sunlight: T.Vector3,
  atmosphere: Atmosphere,
) {
  const tint = new T.Color(0xa5bbcd)
  scene.background = tint
  const volume = cloudVolume()
  const { base, depth, cover } = atmosphere.conditions
  const uniforms = {
    wxVolume: { value: volume },
    wxField: { value: field },
    wxSun: { value: sunlight },
    wxAir: { value: tint },
    wxDeck: { value: new T.Vector4(base, depth, cover, 0) },
    wxHaze: { value: new T.Vector4(0, atmosphere.conditions.mist, 0, 0) },
    wxDrift: { value: new T.Vector2() },
  }
  const sky = new T.Mesh(
    new T.SphereGeometry(14000, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms,
      vertexShader: `
      varying vec3 ray;
      void main(){
        ray=position;
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z=gl_Position.w;
      }`,
      fragmentShader:
        air +
        `

      varying vec3 ray;
      void main(){
        vec3 d=normalize(ray);
        float h=max(0.,d.y), mu=max(0.,dot(d,wxSun));
        vec3 horizon=mix(vec3(.68,.72,.76),vec3(1.,.66,.37),.35+.65*mu);
        vec3 sky=mix(vec3(.036,.145,.34),vec3(.29,.54,.79),exp(-2.9*h));
        sky=mix(sky,horizon,exp(-7.2*h));
        sky+=vec3(1.,.65,.32)*(.34*pow(mu,7.)+.64*pow(mu,80.));
        sky+=vec3(1.,.77,.46)*(.8*pow(mu,800.)+2.*smoothstep(.999955,.999981,mu));

        gl_FragColor=vec4(wxIntegrate(sky,d,17000.),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb+=(grain(gl_FragCoord.yx)-.5)/255.;
      }`,
    }),
  )
  sky.material.addEventListener('dispose', () => volume.dispose())
  sky.frustumCulled = false
  sky.renderOrder = 5
  scene.add(sky)
  const clear = tint.clone(),
    grey = new T.Color(0xafbdc6),
    dark = new T.Color(0x687987)
  const blueSky = hemi.color.clone(), dryGround = hemi.groundColor.clone()
  const cloudLight = new T.Color(0xd3d9de), wetGround = new T.Color(0x786f65)
  const white = new T.Color(0xe3e9e9),
    warm = sun.color.clone(),
    cool = new T.Color(0xc7ddfa)
  let bound = false
  function update(camera: T.Camera) {
    if (!bound) {
      sky.material.addEventListener('dispose', surfaces(scene, uniforms))
      bound = true
    }
    const c = atmosphere.conditions
    const { above, cloud, visibility, rain, snow } = atmosphere.sample(camera.position)
    const overcast = smooth(0.35, 0.99, c.cover)
    const shade = overcast * (1 - above)
    tint
      .copy(clear)
      .lerp(grey, overcast)
      .lerp(dark, c.rain)
      .lerp(white, Math.max(c.snow, c.mist ** 5))
    sun.color.copy(warm).lerp(cool, shade)
    sun.intensity = blend(4.1, 0.29, shade)
    // The cabin sees cool diffuse sky through the windows and warm bounce
    // from the gravel. Overcast, wet ground and snow change both fills.
    hemi.color.copy(blueSky).lerp(cloudLight, shade).lerp(tint, cloud * 0.65)
    hemi.groundColor.copy(dryGround).lerp(wetGround, atmosphere.wetness).lerp(white, snow * 0.8)
    hemi.intensity = blend(1.45, 1.68 - 0.77 * rain + 0.47 * snow, shade)
    uniforms.wxDeck.value.set(c.base, c.depth, c.cover, smooth(0.56, 0.91, c.cover))
    uniforms.wxHaze.value.set(Math.max(0, 2.3 / c.range - 0.00039), c.mist, atmosphere.wetness, overcast)
    uniforms.wxDrift.value.set(atmosphere.driftX, atmosphere.driftZ)
    return visibility
  }
  return { sky, update }
}
