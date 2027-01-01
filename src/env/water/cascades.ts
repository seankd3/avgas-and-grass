import * as T from 'three'
import { altitude, falls, smooth, type Fall } from '../../land'
import { sunlight } from '../weather'

const gravity = 9.8
const columns = 18

// The survey gives the lip, the pool and the drop between them. Each fall is
// built in its own frame: +z runs out from the foot of the cliff, and the
// origin is the middle of the lip.
export function fallForm(fall: Fall) {
  const seconds = Math.sqrt((2 * fall.rise) / gravity)
  const seed = (Math.abs(fall.x * 0.000731 + fall.z * 0.000413) % 1) * 0.83
  return {
    rope: fall.rope,
    // Half width of the water at the crest, metres.
    lip: fall.width / 2,
    // Horizontal speed over the crest, m/s.
    speed: fall.reach / seconds,
    height: fall.rise,
    seconds,
    seed,
    // Rock divides in mesh columns, shared by the sheet and its impacts.
    divides: fall.rope ? [] : [4 + seed, 11 - 2 * seed, 15],
  }
}

/** From a fall's own frame to the world. */
export function place(fall: Fall, x: number, z: number) {
  const c = Math.cos(fall.heading), s = Math.sin(fall.heading)
  return { x: fall.lip.x + x * c - z * s, z: fall.lip.z + x * s + z * c }
}

// Follow the landing row of each curtain, including the extra spread
// of a broad sheet. The water shader uses these fixed ellipses in metres.
export function impact(fall: Fall) {
  const form = fallForm(fall)
  const width = form.rope ? 4 + .12 * form.height : 1.4 * form.lip
  return { ...place(fall, 0, fall.reach), width, length: width * .64 }
}

// A quiet stream above the lip accelerates into free fall and lands in the
// pool. The existing channel shader still owns the entire pool.
export function cascadeGeometry(source: Fall) {
  const form = fallForm(source)
  const positions: number[] = [],
    uv: number[] = [],
    span: number[] = [],
    curtain: number[] = [],
    indices: number[] = []
  // Resolve the rock ribs on the existing columns. A mip-filtered noise
  // threshold alone collapses to one solid sheet from across the valley.
  const ribs = Array.from({ length: columns + 1 }, (_, j) => {
    if (form.rope) return 1
    const gap = Math.min(...form.divides.map(divide => Math.abs(j - divide)))
    return smooth(.35, 1.65, gap)
  })
  // A short leap has less air to sway in, so no strand folds back on itself.
  const sway = Math.min(1, source.reach / 30)
  const launch: number[] = []
  // The shallow feeder hugs its bed and gathers a little toward the lip. Any deeper,
  // and from the pool its open end would stand up over the edge of the rock.
  const deep = (z: number) => .48 + .27 * smooth(-24, 0, z)
  function row(z: number, half: number, distance: number, wave: number, level = 0) {
    const start = positions.length / 3
    const split = smooth(-12, 1, distance) * (1 - .45 * smooth(.75, 1, wave))
    const free = 4 * wave * (1 - wave)
    for (let j = 0; j <= columns; j++) {
      const u = j / columns
      const drift = Math.sin(8 * wave + form.seed * 17 + 3 * u)
      // Adjacent chutes project different distances from the wall. Fold
      // the curtain in depth without moving either the lip or the impacts.
      const fold = Math.sin(19 * u + 7 * form.seed + 2.2 * wave)
      const across = half * (2 * u - 1 + .09 * wave * drift + .042 * free * fold)
      const out = z + sway * (Math.sin(u * 17 + source.z) * 3.1 * wave + free * (4.1 * fold + 2.3 * drift))
      const { x, z: v } = place(source, across, out)
      const bed = altitude(x, v)
      // The surveyed lip can be tens of metres below the authored rise.
      // Launch each strand from the final feeder vertex on its own lane.
      if (!wave) launch[j] = level
      const drop = launch[j] * wave * wave
      const y = wave ? Math.max(bed + 0.3, launch[j] - drop) : launch[j]
      positions.push(x, y, v)
      uv.push(u, wave ? drop : distance)
      span.push(half)
      curtain.push(1 - split * (1 - ribs[j]), wave)
      if (start && j) {
        const a = start + j - 1,
          b = a - columns - 1
        indices.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }
  // The rope's feeder gathers in a short run above the notch, then pinches
  // into it. A cataract's feeder spreads out to meet its broad lip.
  const run = 40
  // Water only ever runs down to the lip. Where its bed dips it stands level with what lies ahead.
  const level: number[] = []
  for (let i = 16, y = -Infinity; i >= 0; i--) {
    const z = (-run * (16 - i)) / 16
    for (const u of [-1.05, -0.5, 0, 0.5, 1.05]) {
      const at = place(source, u * form.lip, z)
      y = Math.max(y, altitude(at.x, at.z) + deep(z))
    }
    level[i] = y
  }
  for (let i = 0; i <= 16; i++) {
    const t = i / 16
    const half = form.rope
      ? form.lip * (0.9 + 0.5 * smooth(0.3, 0.7, t) * smooth(0.99, 0.8, t) + 0.1 * smooth(0.86, 1, t))
      : form.lip * (0.6 + 0.4 * t ** 5)
    row(-run * (1 - t), half, -run * (1 - t), 0, level[i])
  }
  // Equal steps in time. The authored drop sets the spread so the
  // landing positions remain registered to the pool shader.
  for (let i = 1; i <= 44; i++) {
    const t = i / 44
    const drop = form.height * t * t
    // The rope narrows as it accelerates off the notch, then its veils
    // spread. Cataract streams widen only a little before the pool.
    const half = form.rope
      ? form.lip * (0.78 + 0.22 * Math.exp(-drop / 8)) + 0.12 * drop
      : form.lip * (1 + 0.1 * t + 0.3 * t ** 4)
    row(t * source.reach, half, drop, t)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('span', new T.Float32BufferAttribute(span, 1))
  geometry.setAttribute('curtain', new T.Float32BufferAttribute(curtain, 2))
  geometry.setIndex(indices)
  // Upstream faces point up. Average across each shared edge so the
  // lighting follows a fold instead of tracing its triangle diagonals.
  geometry.computeVertexNormals()
  return geometry
}

// Take the spray origins from the actual landing row, including the lateral
// drift and the stagger in depth. One batch per pool keeps the same draw count.
function impactSpray(source: Fall, sheet: T.BufferGeometry, mist: T.ShaderMaterial) {
  const { rope, divides } = fallForm(source)
  const edges = [0, ...divides.map(Math.round), columns]
  // A few rows let the foot curl outward over the water. The upper mist
  // stays upright while the low apron remains visible from overhead.
  const spray = new T.InstancedMesh(new T.PlaneGeometry(1, 1, 2, 5), mist, edges.length - 1)
  const position = sheet.getAttribute('position')
  const last = position.count - columns - 1
  const matrix = new T.Matrix4()
  const pool = impact(source)
  spray.position.set(pool.x, source.y, pool.z)
  for (let i = 0; i < spray.count; i++) {
    const mid = last + Math.floor((edges[i] + edges[i + 1]) / 2)
    const a = last + edges[i], b = last + edges[i + 1]
    const span = Math.hypot(position.getX(b) - position.getX(a), position.getZ(b) - position.getZ(a))
    const width = rope ? .84 * source.rise : 2 * span
    const height = rope ? .33 * width : .24 * source.rise + .4 * span
    matrix.makeScale(width, height, 1)
    matrix.setPosition(
      position.getX(mid) - spray.position.x,
      .5 * height - .5,
      position.getZ(mid) - spray.position.z,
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

export function cascades(scene: T.Scene, field: T.Texture, time: T.IUniform<number>, stageM: T.IUniform<number> = { value: 0 }) {
  const sun = scene.children.find((o) => o instanceof T.DirectionalLight) as
    | T.DirectionalLight
    | undefined
  const sky = scene.children.find((o) => o instanceof T.HemisphereLight) as
    | T.HemisphereLight
    | undefined
  const shared = {
    field: { value: field },
    time,
    stageM,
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
      uniform float time;
      attribute float span;
      attribute vec2 curtain;
      varying vec2 along, veilProfile;
      varying float width;
      varying vec3 world, sheetNormal;
      varying float above;
      uniform float foot;
      void main(){
        above=position.y-foot;
        sheetNormal=normal;
        along=uv;
        veilProfile=curtain;
        width=span;
        world=(modelMatrix*vec4(position,1.)).xyz;
        if(curtain.y>0.){
          // A pulse travelling with the water lifts a loose fold. Pin
          // both ends and leave the shallow flow on the crest alone.
          float age=sqrt(2.*uv.y/${gravity});
          float billow=smoothstep(.28,.64,curtain.y)*(1.-smoothstep(.77,1.,curtain.y));
          float pulse=2.9*(time-age)+13.*uv.x;
          world.xz+=billow*vec2(.52*sin(pulse),1.04*cos(pulse+5.*uv.x));
        }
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
      varying vec3 world, sheetNormal;
      varying float above;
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
        float profile=texture2D(field,vec2(lane/86.+form.z,phase*.039)).b;
        // Broad surges pull finer filaments sideways as they accelerate.
        float sheet=air*(1.-rope);
        float strand=lane+air*(1.7+6.8*fall)*(profile-.5);
        // A rope is a few metres wide, too narrow for broad lanes to show in it.
        // Finer ones keep it from falling as a flat slab.
        float streak=texture2D(field,vec2(strand/mix(26.,2.4,rope)+form.z,phase*mix(.12,.47,rope))).b;
        // The last sample resolves individual white threads and the
        // gradient across them. Its mips soften the fine spray in flight.
        vec4 fibres=texture2D(field,vec2((strand+1.8*air*(streak-.5))/8.6-form.z,phase*.36));
        float grain=fibres.b;
        float lace=mix(1.,smoothstep(.34,.68,.62*streak+.38*grain),rope*air);
        // Falling water comes apart into comets a hand wide, each drawn out by its
        // speed, with the dark of the rock between them.
        float comet=smoothstep(.27,.73,texture2D(field,vec2((strand+.9*(fibres.r-.5))/2.3+form.z,phase*1.25)).b);
        // The rope stays dense for its first tens of metres, then breaks
        // into comets and translucent veils that spread to the mesh edge.
        float frays=smoothstep(14.,80.,d);
        float core=lip*(.78+.22*exp(-max(d,0.)/8.))*(1.+.5*frays);
        float rod=1.-smoothstep(.55*core,1.2*core,abs(across)+(1.6*(streak-.5)*frays+.42*(1.-lace))*core);
        rod*=1.-.6*frays*smoothstep(.48,.66,grain);
        float veil=frays*smoothstep(.42,.58,profile+.5*(streak-.5))*(1.-smoothstep(.55,1.,side));
        float ropeBody=d<0.?1.-smoothstep(.7,1.,side):max(rod,.9*veil);
        float threads=smoothstep(.37,.62,.39*profile+.61*streak+.51*(grain-.5)+.13*(fibres.r-.5));
        float ribs=smoothstep(.08,.91,veilProfile.x+.69*(streak-.5)+.34*fall*(grain-.5));
        float streams=ribs*mix(1.,.32+.68*threads,air);
        float body=mix(streams,ropeBody,rope)*veilEdge(side,streak,grain,fall);
        // Short, steep steps aerate the upstream feeder too. The water
        // clears over flatter shelves and gathers again before the lip.
        vec3 n=normalize(sheetNormal);
        // A sheet of spray has no thickness. Seen along itself it thins to nothing,
        // where its folds would show as a flat pale board.
        body*=mix(1.,smoothstep(.06,.62,abs(dot(n,normalize(cameraPosition-world)))),rope*air);
        body=mix(body,smoothstep(.12,.80,body+.62*(comet-.5)),air*(.4+.6*fall));
        float rapid=(1.-smoothstep(.79,.94,n.y))*(1.-smoothstep(-20.,0.,d));
        body*=mix(1.,(.46+.54*threads)*(1.-smoothstep(.36,.95,side+.61*(grain-.5))),rapid);
        float quick=smoothstep(-34.,0.,d);
        float stir=mix(.3*smoothstep(.6,.76,grain),smoothstep(.42,.7,grain+.5*(streak-.5)),quick);
        stir=mix(stir,.23+.68*threads,rapid);
        float white=mix(stir,clamp(.55+.9*(streak-.5)+.7*(grain-.5),0.,1.),air)*mix(1.,.3,smoothstep(-6.,0.,d)*(1.-air));
        white=max(white,rope*air*max(.75*rod,.7*veil)*(.38+.62*lace));
        // Entrained air whitens the dense cores even at a distance where
        // the individual moving strands average out to the same midtone.
        float bubbles=sheet*ribs*(.48+.38*fall);
        float aerated=clamp(.62+.43*threads+.25*(grain-.5),0.,1.);
        white=mix(white,aerated,bubbles);
        // Each strand shades the ones behind it.
        vec3 albedo=mix(vec3(.05,.1,.11),vec3(.54,.64,.71),white)*mix(1.,.44+.52*comet+.2*grain,air);
        n=normalize(n+vec3(.72*(fibres.r-.5),.21*(fibres.g-.5),0.)*(air+rapid));
        // Foam scatters light through itself; the dark water only reflects.
        float facing=mix(max(dot(n,sun),0.),.3+.7*abs(dot(n,sun)),white);
        // Nor does it matter which way foam faces: it stands clear of the wall and takes in the
        // whole sky, so that under cloud a fall is the brightest thing in its gorge.
        vec3 around=mix(ambient(n.y,above),1.3*skyLight*mix(.8,1.,gorge(above)),white*air);
        vec3 lit=albedo*(direct*facing*mix(.6,1.,gorge(above))+around*(1.+.25*white*air))+.15*(1.-white)*skyLight;
        // As the falling sheet accelerates its optical thickness drops.
        // The thinnest strands dissolve into spray above the impact.
        body*=mix(1.,.42+.58*lace,rope*(.35+.65*smoothstep(.3,1.,abs(across)/max(.1,core))));
        float thickness=mix(.86,(.47+.44*white)*(1.-.37*fall),air);
        thickness=mix(thickness,.68+.31*threads,bubbles);
        float alpha=body*thickness*smoothstep(-40.,-30.,d)*(1.-smoothstep(.87+.08*sheet,1.,fall));
        gl_FragColor=vec4(lit,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`
  // Bend the low spray outward, then taper it into rising billows.
  const mist = new T.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    fog: true,
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec2 plume, offset;
      varying vec3 world;
      varying float above;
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
        vec2 right=vec2(eye.y,-eye.x);
        // Retain a useful footprint when the eye passes over the source.
        if(dot(right,right)<.01) right=vec2(viewMatrix[0].x,viewMatrix[2].x);
        right=normalize(right+1e-5);
        float foot=1.-plume.y;
        float curl=.55*foot*foot-.16;
        vec2 spread=right*position.x*(.75+.25*foot)+vec2(-right.y,right.x)*curl;
        float lift=plume.y*(.19+.81*plume.y);
        world=centre+vec3(spread.x*size.x,(lift-.5)*size.y,spread.y*size.x);
        above=world.y-modelMatrix[3].y;
        vec4 mvPosition=viewMatrix*vec4(world,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform sampler2D field;
      uniform float time, stageM;
      ${lighting}
      varying vec2 plume, offset;
      varying vec3 world;
      varying float above;
      // The water clips the foot of the plume. Fade from the current
      // waterline in metres so it never slices a straight line in plan view.
      float mistBase(float height, float foam, float eddy){
        float toe=1.25+1.8*smoothstep(.31,.67,foam+.55*(eddy-.5));
        return smoothstep(0.,toe,height);
      }
      void main(){
        vec2 p=vec2(plume.x*2.-1.,plume.y);
        // A dense rebound at the foot fans out into slower rising billows.
        float eddy=texture2D(field,offset+plume*vec2(.67,.44)-vec2(.015,.066)*time).b;
        vec2 fan=vec2(p.x*(1.3-.55*p.y),p.y+.23*(eddy-.5));
        vec4 foamField=texture2D(field,offset+fan*vec2(.74,1.15)+vec2(.024,-.25)*time);
        float foam=foamField.b;
        float cloud=1.-smoothstep(.06,.93,length(p-vec2(.1*(eddy-.5),.27))+1.25*(eddy-.5)+.68*(foam-.5));
        float splash=1.-smoothstep(.06,.84,length((p-vec2(0.,.31))*vec2(1.56,2.3))+.88*(foam-.5));
        float rim=mistBase(above-stageM,foam,eddy)*(1.-smoothstep(.58,.98,plume.y))*(1.-smoothstep(.7,.99,abs(p.x)));
        vec3 lit=vec3(.82,.87,.9)*(direct*(.3+.35*sun.y)*gorge(above)+ambient(.6,above));
        lit*=.89+.22*foam+.27*(foamField.g-.5);
        gl_FragColor=vec4(lit,rim*mix(.59*cloud,.92,splash));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
  mist.userData.sceneLit = true
  mist.onBeforeRender = light
  for (const source of falls) {
    const form = fallForm(source)
    const material = new T.ShaderMaterial({
      uniforms: {
        ...shared,
        form: { value: new T.Vector4(+form.rope, form.lip, form.seed, form.speed) },
        foot: { value: source.y },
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
