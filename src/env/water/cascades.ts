import * as T from 'three'
import { altitude, feeder, headwaters, smooth, type Source } from '../../land'
import { sunlight } from '../weather'

const gravity = 9.8
// The fall leaves the crest 48 m above the mapped lip and lands 77 m out,
// in the plunge pool beyond the foot of the headwall.
const crest = 48,
  reach = 77,
  columns = 18

// Each lip shapes its own fall. A rock-fed hanging valley funnels into one
// notch and leaves as a rope that frays into veils. Glacial meltwater spills
// over a broad lip and breaks around rock ribs into separate streams.
export function fallForm(source: Source) {
  const rope = source.kind === 'falls'
  const height = source.rise + 3
  const seconds = Math.sqrt((2 * height) / gravity)
  const seed = (Math.abs(source.x * 0.000731 + source.z * 0.000413) % 1) * 0.83
  return {
    rope,
    // Half width of the water at the crest, metres.
    lip: rope ? 6 : source.radius * 0.17,
    // Horizontal speed over the crest, m/s.
    speed: reach / seconds,
    height,
    seconds,
    seed,
    // Rock divides in mesh columns, shared by the sheet and its impacts.
    divides: rope ? [] : [4 + seed, 11 - 2 * seed, 15],
  }
}

// Follow the landing row of each curtain, including the extra spread
// of a broad sheet. The water shader uses these fixed ellipses in metres.
export function impact(source: Source) {
  const form = fallForm(source)
  const z = source.z - source.radius - crest + reach
  const width = form.rope ? 10 + .12 * form.height : 1.4 * form.lip
  return { x: feeder(source, crest - reach), z, width, length: width * .64 }
}

// A quiet stream above the lip accelerates into free fall and lands in the
// pool. The existing channel shader still owns the entire pool.
export function cascadeGeometry(source: Source) {
  const form = fallForm(source)
  const positions: number[] = [],
    uv: number[] = [],
    span: number[] = [],
    curtain: number[] = [],
    indices: number[] = []
  const lip = source.z - source.radius
  // Resolve the rock ribs on the existing columns. A mip-filtered noise
  // threshold alone collapses to one solid sheet from across the valley.
  const ribs = Array.from({ length: columns + 1 }, (_, j) => {
    if (form.rope) return 1
    const gap = Math.min(...form.divides.map(divide => Math.abs(j - divide)))
    return smooth(.35, 1.65, gap)
  })
  function row(z: number, half: number, y: (bed: number) => number, distance: number, wave: number) {
    const start = positions.length / 3
    const center = feeder(source, lip - z)
    const split = smooth(-12, 1, distance) * (1 - .45 * smooth(.75, 1, wave))
    for (let j = 0; j <= columns; j++) {
      const u = j / columns
      const drift = Math.sin(8 * wave + form.seed * 17 + 3 * u)
      const x = center + half * (2 * u - 1 + .09 * wave * drift)
      const v = z + Math.sin(u * 17 + source.z) * 3.1 * wave
      positions.push(x, y(altitude(x, v)), v)
      uv.push(u, distance)
      span.push(half)
      curtain.push(1 - split * (1 - ribs[j]), wave)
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
  geometry.setAttribute('curtain', new T.Float32BufferAttribute(curtain, 2))
  geometry.setIndex(indices)
  return geometry
}

// Take the spray origins from the actual landing row, including the lateral
// drift and the stagger in depth. One batch per pool keeps the same draw count.
function impactSpray(source: Source, sheet: T.BufferGeometry, mist: T.ShaderMaterial) {
  const { rope, divides } = fallForm(source)
  const edges = [0, ...divides.map(Math.round), columns]
  const spray = new T.InstancedMesh(new T.PlaneGeometry(), mist, edges.length - 1)
  const position = sheet.getAttribute('position')
  const last = position.count - columns - 1
  const matrix = new T.Matrix4()
  const pool = impact(source)
  spray.position.set(pool.x, 0, pool.z)
  for (let i = 0; i < spray.count; i++) {
    const mid = last + Math.floor((edges[i] + edges[i + 1]) / 2)
    const span = position.getX(last + edges[i + 1]) - position.getX(last + edges[i])
    const width = rope ? .84 * source.rise : 2 * span
    const height = rope ? .33 * width : .24 * source.rise + .4 * span
    matrix.makeScale(width, height, 1)
    matrix.setPosition(
      position.getX(mid) - spray.position.x,
      .5 * height - .5,
      position.getZ(mid) - spray.position.z + 6,
    )
    spray.setMatrixAt(i, matrix)
  }
  return spray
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
      attribute vec2 curtain;
      varying vec2 along, veilProfile;
      varying float width;
      varying vec3 world;
      void main(){
        along=uv;
        veilProfile=curtain;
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
      varying vec2 along, veilProfile;
      varying float width;
      varying vec3 world;
      float veilEdge(float side,float streak,float grain,float fall){
        float fray=fall*(.11+.44*(streak-.5)+.27*(grain-.5));
        return 1.-smoothstep(.56,1.,side+max(0.,fray));
      }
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
        float fall=veilProfile.y;
        // Follow a fixed lip coordinate as the sheet fans out. The
        // broad threads survive minification, finer strands run faster.
        float air=smoothstep(0.,6.,d);
        float lane=mix(across,(2.*along.x-1.)*lip,air);
        float profile=texture2D(field,vec2(lane/86.+form.z,phase*.026)).b;
        // Broad surges pull finer filaments sideways as they accelerate.
        float sheet=air*(1.-rope);
        float strand=lane+sheet*fall*6.*(profile-.5);
        float streak=texture2D(field,vec2(strand/39.+form.z,phase*.105)).b;
        float grain=texture2D(field,vec2(strand/13.-form.z,phase*.44)).b;
        // The rope stays dense for its first tens of metres, then breaks
        // into comets and translucent veils that spread to the mesh edge.
        float frays=smoothstep(14.,80.,d);
        float core=lip*(.78+.22*exp(-max(d,0.)/8.))*(1.+.5*frays);
        float rod=1.-smoothstep(.55*core,1.2*core,abs(across)+1.6*(streak-.5)*frays*core);
        rod*=1.-.6*frays*smoothstep(.48,.66,grain);
        float veil=frays*smoothstep(.42,.58,profile+.5*(streak-.5))*(1.-smoothstep(.55,1.,side));
        float ropeBody=d<0.?1.-smoothstep(.7,1.,side):max(rod,.9*veil);
        float threads=smoothstep(.32,.65,.55*profile+.45*streak+.28*(grain-.5));
        float ribs=smoothstep(.08,.91,veilProfile.x+.36*(streak-.5));
        float streams=ribs*mix(1.,.56+.44*threads,air);
        float body=mix(streams,ropeBody,rope)*veilEdge(side,streak,grain,fall);
        // Upstream the feeder is dark and quiet. Foam starts where it quickens
        // over the lip, then the glassy tongue breaks to white below it.
        float quick=smoothstep(-34.,0.,d);
        float stir=mix(.3*smoothstep(.6,.76,grain),smoothstep(.42,.7,grain+.5*(streak-.5)),quick);
        float white=mix(stir,clamp(.55+.9*(streak-.5)+.7*(grain-.5),0.,1.),air)*mix(1.,.3,smoothstep(-6.,0.,d)*(1.-air));
        white=max(white,rope*air*max(.75*rod,.7*veil));
        // Entrained air whitens the dense cores even at a distance where
        // the individual moving strands average out to the same midtone.
        float bubbles=sheet*ribs*(.48+.38*fall);
        white=mix(white,.94,bubbles);
        vec3 albedo=mix(vec3(.05,.1,.11),vec3(.64,.68,.69),white);
        vec3 n=normalize(cross(dFdx(world),dFdy(world)));
        n*=sign(dot(n,cameraPosition-world)+1e-6);
        // Foam scatters light through itself; the dark water only reflects.
        float facing=mix(max(dot(n,sun),0.),.3+.7*abs(dot(n,sun)),white);
        vec3 lit=albedo*(direct*facing*mix(.6,1.,gorge(world.y))+ambient(n.y,world.y))+.15*(1.-white)*skyLight;
        // As the falling sheet accelerates its optical thickness drops.
        // The thinnest strands dissolve into spray above the impact.
        float thickness=mix(.86,(.47+.44*white)*(1.-.37*fall),air);
        thickness=mix(thickness,.97,bubbles);
        float alpha=body*thickness*smoothstep(-342.,-305.,d)*(1.-smoothstep(.87+.08*sheet,1.,fall));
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
      varying vec2 plume, offset;
      varying vec3 world;
      void main(){
        plume=uv;
        mat4 card=modelMatrix;
        #ifdef USE_INSTANCING
          card*=instanceMatrix;
        #endif
        vec3 centre=card[3].xyz;
        offset=centre.xz*vec2(.037,.061);
        vec2 size=vec2(card[0].x,card[1].y);
        vec2 eye=cameraPosition.xz-centre.xz;
        vec2 right=normalize(vec2(eye.y,-eye.x)+1e-4);
        world=centre+vec3(right.x*position.x*size.x,position.y*size.y,right.y*position.x*size.x);
        vec4 mvPosition=viewMatrix*vec4(world,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform sampler2D field;
      uniform float time;
      ${lighting}
      varying vec2 plume, offset;
      varying vec3 world;
      void main(){
        vec2 p=vec2(plume.x*2.-1.,plume.y*1.2);
        // A dense rebound at the foot fans out into slower rising billows.
        float eddy=texture2D(field,offset+plume*vec2(.52,.38)-vec2(.015,.046)*time).b;
        float foam=texture2D(field,offset+plume*vec2(1.8,1.3)+vec2(.041,-.19)*time).b;
        float cloud=1.-smoothstep(.08,1.,length(p)+1.1*(eddy-.5)+.45*(foam-.5));
        float splash=1.-smoothstep(.06,.89,length(p*vec2(1.55,2.5))+.55*(foam-.5));
        // Break up the contact line. The foam beneath fills the gaps.
        float toe=.028+.085*smoothstep(.31,.67,foam+.55*(eddy-.5));
        float rim=smoothstep(.0,toe,plume.y)*(1.-smoothstep(.58,.98,plume.y))*(1.-smoothstep(.7,.99,abs(p.x)));
        vec3 lit=vec3(.82,.87,.9)*(direct*(.3+.35*sun.y)*gorge(world.y)+ambient(.6,world.y));
        gl_FragColor=vec4(lit,rim*mix(.68*cloud,.95,splash));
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
    const spray = impactSpray(source, mesh.geometry, mist)
    spray.renderOrder = 5
    scene.add(spray)
    // The world release pass snapshots and frees geometry and instance
    // buffers. Detach each batch when its owning material is retired.
    function releaseSheet() {
      material.removeEventListener('dispose', releaseSheet)
      mesh.removeFromParent()
    }
    function releaseSpray() {
      mist.removeEventListener('dispose', releaseSpray)
      spray.removeFromParent()
    }
    material.addEventListener('dispose', releaseSheet)
    mist.addEventListener('dispose', releaseSpray)
  }
}
