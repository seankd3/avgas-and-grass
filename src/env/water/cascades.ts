import * as T from 'three'
import { altitude, feeder, headwaters, smooth, type Source } from '../../land'
import { sunlight } from '../weather'

const gravity = 9.8
// The fall leaves the crest 48 m above the mapped lip and lands 77 m out,
// in the plunge pool beyond the foot of the headwall.
const crest = 48,
  reach = 77

// Each lip shapes its own fall. A rock-fed hanging valley funnels into one
// notch and leaves as a rope that frays into veils. Glacial meltwater spills
// over a broad lip and breaks around rock ribs into separate streams.
export function fallForm(source: Source) {
  const rope = source.kind === 'falls'
  const height = source.rise + 3
  const seconds = Math.sqrt((2 * height) / gravity)
  return {
    rope,
    // Half width of the water at the crest, metres.
    lip: rope ? 6 : source.radius * 0.17,
    // Horizontal speed over the crest, m/s.
    speed: reach / seconds,
    height,
    seconds,
    // Offsets the lateral noise, so no two lips break the same way.
    seed: (Math.abs(source.x * 0.000731 + source.z * 0.000413) % 1) * 0.83,
  }
}

// A quiet stream above the lip accelerates into free fall and lands in the
// pool. The existing channel shader still owns the entire pool.
export function cascadeGeometry(source: Source) {
  const form = fallForm(source)
  const positions: number[] = [],
    uv: number[] = [],
    span: number[] = [],
    indices: number[] = []
  const lip = source.z - source.radius
  const columns = 18
  function row(z: number, half: number, y: (bed: number) => number, distance: number, wave: number) {
    const start = positions.length / 3
    const center = feeder(source, lip - z)
    for (let j = 0; j <= columns; j++) {
      const u = j / columns
      const x = center + (2 * u - 1) * half
      const v = z + Math.sin(u * 17 + source.z) * 3.1 * wave
      positions.push(x, y(altitude(x, v)), v)
      uv.push(u, distance)
      span.push(half)
      if (start && j) {
        const a = start + j - 1,
          b = a - columns - 1
        indices.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
  }
  const stream = (bed: number) => bed + 1.45
  for (let i = 0; i <= 64; i++) {
    const t = i / 64
    const above = crest + 342 * (1 - t)
    // The rope's feeder gathers in a short run above the notch, then pinches
    // into it. A cataract's feeder spreads out to meet its broad lip.
    const half = form.rope
      ? 5.5 + 4.5 * smooth(0.55, 0.82, t) * smooth(0.99, 0.84, t) + 0.5 * smooth(0.86, 1, t)
      : 3.45 + (form.lip - 3.45) * t ** 5
    row(lip - above, half, stream, -(above - crest), 0)
  }
  // Equal steps in time: horizontal travel is uniform, the drop grows as t².
  for (let i = 1; i <= 44; i++) {
    const t = i / 44
    const drop = form.height * t * t
    // The rope narrows as it accelerates off the notch, then its veils
    // spread. Cataract streams widen only a little before the pool.
    const half = form.rope
      ? form.lip * (0.78 + 0.22 * Math.exp(-drop / 8)) + 0.12 * drop
      : form.lip * (1 + 0.1 * t + 0.3 * t ** 4)
    row(lip - crest + t * reach, half, (bed) => Math.max(bed + 0.65, form.height - drop), drop, t)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('span', new T.Float32BufferAttribute(span, 1))
  geometry.setIndex(indices)
  return geometry
}

// Water and mist are lit like the terrain around them: the scene's sun and
// sky, darkened low in the gorge where the walls hide most of both.
const lighting = /* glsl */ `
  uniform vec3 sun, direct, skyLight, groundLight;
  float gorge(float y){ return mix(.42,1.,smoothstep(0.,110.,y)); }
  vec3 ambient(float up, float y){
    return mix(groundLight,skyLight,.5+.5*up)*gorge(y)*1.3;
  }`

export function cascades(scene: T.Scene, field: T.Texture, time: T.IUniform<number>) {
  const sun = scene.children.find((o) => o instanceof T.DirectionalLight) as
    | T.DirectionalLight
    | undefined
  const sky = scene.children.find((o) => o instanceof T.HemisphereLight) as
    | T.HemisphereLight
    | undefined
  const shared = {
    field: { value: field },
    time,
    sun: { value: sunlight },
    direct: { value: new T.Color() },
    skyLight: { value: new T.Color() },
    groundLight: { value: new T.Color() },
    ...T.UniformsUtils.clone(T.UniformsLib.fog),
  }
  // Irradiance over π, matching the Lambert response of the terrain.
  function light() {
    if (sun) shared.direct.value.copy(sun.color).multiplyScalar(sun.intensity / Math.PI)
    if (!sky) return
    shared.skyLight.value.copy(sky.color).multiplyScalar(sky.intensity / Math.PI)
    shared.groundLight.value.copy(sky.groundColor).multiplyScalar(sky.intensity / Math.PI)
  }
  light()
  const vertexShader = `
      #include <fog_pars_vertex>
      attribute float span;
      varying vec2 along;
      varying float width;
      varying vec3 world;
      void main(){
        along=uv;
        width=span;
        world=(modelMatrix*vec4(position,1.)).xyz;
        vec4 mvPosition=viewMatrix*vec4(world,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`
  const fragmentShader = `
      #include <fog_pars_fragment>
      uniform sampler2D field;
      uniform float time;
      uniform vec4 form;
      ${lighting}
      varying vec2 along;
      varying float width;
      varying vec3 world;
      void main(){
        float rope=form.x, lip=form.y, v0=form.w;
        float d=along.y;
        float side=abs(2.*along.x-1.);
        float across=(2.*along.x-1.)*width;
        // Seconds since this water crossed the crest: a slow horizontal approach
        // into the notch, then free fall from zero initial vertical speed so the
        // texture stays locked to the ballistic curtain geometry.
        float tau=d<0.?d/mix(1.3,v0,smoothstep(-40.,0.,d)):sqrt(2.*d/${gravity});
        float phase=time-tau;
        float profile=texture2D(field,vec2(across/110.+form.z,d*.0008)).b;
        float streak=texture2D(field,vec2(across/23.+form.z,phase*.31)).b;
        float grain=texture2D(field,vec2(across/7.5-form.z,phase*1.13)).b;
        float air=smoothstep(0.,6.,d);
        // The rope stays dense for its first tens of metres, then breaks
        // into comets and translucent veils that spread to the mesh edge.
        float frays=smoothstep(14.,80.,d);
        float core=lip*(.78+.22*exp(-max(d,0.)/8.))*(1.+.5*frays);
        float rod=1.-smoothstep(.55*core,1.2*core,abs(across)+1.6*(streak-.5)*frays*core);
        rod*=1.-.6*frays*smoothstep(.48,.66,grain);
        float veil=frays*smoothstep(.42,.58,profile+.5*(streak-.5))*(1.-smoothstep(.55,1.,side));
        float ropeBody=d<0.?1.-smoothstep(.7,1.,side):max(rod,.9*veil);
        // Cataract: rock ribs open irregular gaps from the crest down; the
        // streams spread and almost close again just above the pool.
        float ribs=smoothstep(.5,.55,profile+.05*(streak-.5)+.03*smoothstep(20.,120.,d));
        float streams=mix(1.,ribs,smoothstep(-9.,1.,d))*(1.-smoothstep(.72,1.,side+.15*(grain-.5)));
        float body=mix(streams,ropeBody,rope);
        // Upstream the feeder is dark and quiet. Foam starts where it quickens
        // over the lip, then the glassy tongue breaks to white below it.
        float quick=smoothstep(-34.,0.,d);
        float stir=mix(.3*smoothstep(.6,.76,grain),smoothstep(.42,.7,grain+.5*(streak-.5)),quick);
        float white=mix(stir,clamp(.55+.9*(streak-.5)+.7*(grain-.5),0.,1.),air)*mix(1.,.3,smoothstep(-6.,0.,d)*(1.-air));
        white=max(white,rope*air*max(.75*rod,.7*veil));
        vec3 albedo=mix(vec3(.05,.1,.11),vec3(.64,.68,.69),white);
        vec3 n=normalize(cross(dFdx(world),dFdy(world)));
        n*=sign(dot(n,cameraPosition-world)+1e-6);
        // Foam scatters light through itself; the dark water only reflects.
        float facing=mix(max(dot(n,sun),0.),.3+.7*abs(dot(n,sun)),white);
        vec3 lit=albedo*(direct*facing*mix(.6,1.,gorge(world.y))+ambient(n.y,world.y))+.15*(1.-white)*skyLight;
        float alpha=body*mix(.86,.3+.65*white,air)*smoothstep(-342.,-305.,d)*smoothstep(1.,24.,world.y+30.*(1.-air));
        gl_FragColor=vec4(lit,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`
  // Cylindrical billboard: the card turns only about the vertical, so it
  // cannot spin with the view, and every edge fades out before the rim.
  const mist = new T.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    fog: true,
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec2 plume;
      varying vec3 world;
      void main(){
        plume=uv;
        vec3 centre=(modelMatrix*vec4(0.,0.,0.,1.)).xyz;
        vec2 eye=cameraPosition.xz-centre.xz;
        vec2 right=normalize(vec2(eye.y,-eye.x)+1e-4);
        world=centre+vec3(right.x*position.x,position.y,right.y*position.x);
        vec4 mvPosition=viewMatrix*vec4(world,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform sampler2D field;
      uniform float time;
      ${lighting}
      varying vec2 plume;
      varying vec3 world;
      void main(){
        vec2 p=vec2(plume.x*2.-1.,plume.y*1.2);
        float eddy=texture2D(field,plume*vec2(1.21,.61)-vec2(.023,.056)*time).b;
        float foam=texture2D(field,plume*vec2(3.,1.)+vec2(.041,-.132)*time).b;
        float cloud=1.-smoothstep(.1,.95,length(p)+.58*(eddy-.5));
        float rim=smoothstep(0.,.12,plume.y)*(1.-smoothstep(.5,.92,plume.y))*(1.-smoothstep(.72,.97,abs(p.x)));
        vec3 lit=vec3(.8)*(direct*(.25+.35*sun.y)*gorge(world.y)+ambient(.6,world.y));
        gl_FragColor=vec4(lit,min(1.,1.4*cloud*rim*(.42+.58*foam)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
  mist.userData.sceneLit = true
  mist.onBeforeRender = light
  for (const source of headwaters) {
    if (!source.rise) continue
    const form = fallForm(source)
    const material = new T.ShaderMaterial({
      uniforms: {
        ...shared,
        form: { value: new T.Vector4(+form.rope, form.lip, form.seed, form.speed) },
      },
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
      fog: true,
      vertexShader,
      fragmentShader,
    })
    material.userData.sceneLit = true
    material.onBeforeRender = light
    const mesh = new T.Mesh(cascadeGeometry(source), material)
    mesh.renderOrder = 4
    scene.add(mesh)
    // The mist gathers low over the impact, as wide as the falling water.
    const r = form.rope ? 0.42 * source.rise : 2.2 * form.lip
    const spray = new T.Mesh(new T.PlaneGeometry(2 * r, r * 0.66), mist)
    spray.position.set(source.x, r * 0.33 - 0.5, source.z - source.radius - crest + reach + 6)
    spray.renderOrder = 5
    scene.add(spray)
  }
}
