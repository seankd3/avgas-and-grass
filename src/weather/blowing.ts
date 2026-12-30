import * as T from 'three'
import { gustSpan, lattice } from '../env/flora/wind'
import { altitude, clamp, smooth } from '../land'
import type { Atmosphere } from './atmosphere'
import { weatherBlend } from './glass'
import { roofed } from './shelter'
import { depthUniforms, sceneZ, type SoftLayers } from './soft'

type Air = { conditions: Pick<Atmosphere['conditions'], 'temp' | 'wx' | 'wz'>; lying: { x: number }; lain: { x: number; y: number } }

/** The share of the snow still free to move, given how crusted and wet it is. */
export const loosened = ({ x: crust, y: damp }: { x: number; y: number }) => (1 - 0.7 * clamp(crust)) * (1 - clamp(damp))

/**
 * How hard the wind drives loose snow over the ground at height `y`, 0 to 1, and how deep the
 * moving layer is, m. It starts with a few low streamers at 6 m/s. By 14 m/s they run everywhere,
 * thick at the ankle and gone by the knee. `storm` is how far a real gale has closed the gaps
 * between them and lifted the snow off the ground.
 */
export function blowing({ conditions: { temp, wx, wz }, lying, lain }: Air, y = 0) {
  const wind = Math.hypot(wx, wz), loose = smooth(0.004, 0.02, lying.x) * loosened(lain)
  // Snow near freezing sticks to itself.
  const dry = 1 - smooth(-1.5, 0, temp - 0.0065 * Math.max(0, y)), storm = smooth(16, 22, wind)
  return { amount: loose * dry * clamp((wind - 6) / 8) ** 0.7, depth: 0.16 + 0.26 * smooth(6, 14, wind) + 0.9 * storm, storm }
}

/** Metres of ground around the eye that show it. */
const reach = 850
const side = 64
// Two squares of ground heights around the eye: a fine one for what is at your feet, a coarse one
// for the rest of the strip. Texels stay with their patch of ground and are read again only when
// the square moves off it.
const squares = [{ cell: 2, ceiling: 40 }, { cell: 28, ceiling: Infinity }] as const
const perFrame = 160

/** Snow lies on the ground and on ice, not on open water. */
export type Bare = (x: number, z: number, ground: number) => boolean

function heights() {
  const data = new Float32Array(side * side * squares.length * 2)
  const nowhere = 0x7fffffff, held = new Int32Array(side * side * squares.length * 2).fill(nowhere)
  const map = new T.DataTexture(data, side, side * squares.length, T.RGFormat, T.FloatType)
  map.needsUpdate = true
  const total = side * side * squares.length
  // The coarse square first, so there is ground to blow over at once. Fine texels never read yet are counted.
  let cursor = total / 2, blank = total / 2
  function update({ x, z }: T.Vector3, above: number, bare: Bare) {
    let left = perFrame
    for (let n = 0; n < 2048 && left; n++) {
      const i = cursor
      cursor = (cursor + 1) % total
      const s = Math.floor(i / (side * side)), { cell, ceiling } = squares[s]
      if (above > ceiling) continue
      const u = i % side, v = Math.floor(i / side) % side
      const ox = Math.round(x / cell) - side / 2, oz = Math.round(z / cell) - side / 2
      const cx = ox + ((((u - ox) % side) + side) % side), cz = oz + ((((v - oz) % side) + side) % side)
      if (held[2 * i] === cx && held[2 * i + 1] === cz) continue
      if (!s && held[2 * i] === nowhere) blank--
      held[2 * i] = cx
      held[2 * i + 1] = cz
      const ground = altitude(cx * cell, cz * cell)
      data[2 * i] = Math.max(0, ground)
      data[2 * i + 1] = bare(cx * cell, cz * cell, ground) ? 0 : 1
      left--
    }
    if (left < perFrame) map.needsUpdate = true
  }
  return { map, update, /** Whether the fine square can be used yet. */ fine: () => !blank }
}

const glslHeights = /* glsl */ `
  uniform highp sampler2D ground;
  vec2 texelOf(vec2 cell,float s){
    vec2 t=mod(cell,${side}.);
    return texelFetch(ground,ivec2(t.x,t.y+s*${side}.),0).rg;
  }
  vec2 square(vec2 p,float size,float s){
    vec2 at=p/size, c=floor(at), f=at-c;
    return mix(mix(texelOf(c,s),texelOf(c+vec2(1.,0.),s),f.x),mix(texelOf(c+vec2(0.,1.),s),texelOf(c+1.,s),f.x),f.y);
  }
  // Ground height and whether snow can lie there.
  vec2 groundAt(vec2 p,vec2 fromEye,float close){
    float near=close*(1.-smoothstep(40.,54.,max(abs(fromEye.x),abs(fromEye.y))));
    vec2 far=square(p,${squares[1].cell}.,1.);
    return near>0. ? mix(far,square(p,${squares[0].cell}.,0.),near) : far;
  }
`

// Metres that one tile of the noise covers along and across the wind: the streamers, the finer
// threads in them, the sway that makes them snake, and the broad bands that still show from the air.
const grain = [46, 2.9], threads = [17, 0.97], sway = [90, 64], bands = [190, 31]
// Snow near the ground slides at about half the speed of the wind over it, a little faster higher up.
const pace = [0.46, 0.55, 0.64]
/** The streaks lie along one of this many fixed bearings, so a veering wind never swings the whole pattern. */
const bearings = 24
const wrapped = (n: number) => n - Math.floor(n)

/**
 * One drawing of all the snow blowing over the ground. A disc a little above the land only says
 * which pixels to look at. Each pixel then walks its own line of sight through the moving layer,
 * from the top of it to whatever is drawn there.
 */
export function blowingSnow(layers: SoftLayers, weather: Atmosphere & { incident?: T.Color }, field: T.Texture) {
  const rings = 34, sectors = 60
  const at: number[] = [0, 0, 0], index: number[] = []
  for (let i = 1; i <= rings; i++) {
    const r = reach * (i / rings) ** 3.4 + 0.4 * i
    for (let j = 0; j < sectors; j++) {
      const a = (2 * Math.PI * (j + 0.5 * (i % 2))) / sectors
      at.push(r * Math.cos(a), 0, r * Math.sin(a))
      const k = 1 + (i - 1) * sectors + j, next = 1 + (i - 1) * sectors + ((j + 1) % sectors)
      if (i === 1) index.push(0, next, k)
      else index.push(k - sectors, next - sectors, k, next - sectors, next, k)
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(at, 3))
  geometry.setIndex(index)
  const floor = heights()
  const lanes = Array.from({ length: 6 }, () => new T.Vector4())
  const air = { cloud: 0, above: 0, rain: 0, snow: 0, liquid: 0, visibility: 0, temp: 0 }
  const uniforms = {
    ...weather.shelters.uniforms,
    ...depthUniforms(),
    field: { value: field },
    ground: { value: floor.map },
    lanes: { value: lanes },
    // How far the streaks have turned to the next bearing, and how close to a full ground blizzard.
    turning: { value: new T.Vector2() },
    gusts: { value: new T.Vector3() },
    // How much, how deep, how far one sees, and how tall the picture is at one metre.
    drift: { value: new T.Vector4() },
    close: { value: 0 },
    light: { value: weather.incident ?? new T.Color(1, 1, 1) },
  }
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    side: T.DoubleSide,
    uniforms,
    vertexShader: /* glsl */ `
      uniform vec3 gusts; // where the eye is among the gusts, and how strong they are
      uniform vec4 drift;
      uniform float close;
      varying vec3 ray;
      varying vec4 land; // ground height from the eye, snow lying, gust, distance
      ${lattice}
      ${glslHeights}
      void main(){
        float r=length(position.xz);
        vec2 here=groundAt(cameraPosition.xz+position.xz,position.xz,close);
        float gust=plantNoise(gusts.xy+position.xz/${gustSpan}.)*2.-1.;
        land=vec4(here.x-cameraPosition.y,here.y,gust*gusts.z,r);
        // Clear of the drawn ground, which is coarser far away.
        ray=vec3(position.x,land.x+drift.y+.25+.012*r,position.z);
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*ray,1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D field;
      uniform vec4 lanes[6], drift;
      uniform vec2 turning;
      uniform vec3 light;
      uniform float close;
      ${glslHeights}
      varying vec3 ray;
      varying vec4 land;
      ${sceneZ}
      ${roofed}
      // The last number leaves out the finest noise, which would fold and vein the streaks.
      float tap(vec2 p,vec2 span,vec2 start,float foot,float least){
        return textureLod(field,p/span+start,max(least,log2(foot*512./span.y))).b;
      }
      // How thick the snow runs along the line of sight, and over the ground at the end of it.
      vec2 stream(int k,vec3 from,vec3 to,float base,float foot){
        vec4 a=lanes[k], b=lanes[k+1], c=lanes[k+2];
        mat2 turn=mat2(a.x,-a.y,a.y,a.x);
        vec2 end=turn*to.xz;
        float broad=tap(end,vec2(${bands.join('.,')}.),b.zw,foot,2.)-.5;
        float shift=10.*(tap(end,vec2(${sway.join('.,')}.),b.xy,foot,4.5)-.5);
        float cover=drift.x*(1.+.5*land.z+1.7*broad);
        // Feathered edges, so there is clear air between one streamer and the next.
        float fuzz=.15+.05*smoothstep(.02,.5,foot);
        float edge=.74-.17*cover-.2*turning.y;
        float thick=0., last=0.;
        for(int i=0;i<4;i++){
          float layer=float(i);
          vec3 p=mix(from,to,(layer+.6)*.25);
          vec2 q=turn*p.xz;
          q.y+=shift;
          float n=.68*tap(q,vec2(${grain[0]}.,${grain[1]}),vec2(c[min(i,2)]+.13*layer,a.z),foot,1.5)
            +.32*tap(q,vec2(${threads[0]}.,${threads[1]}),vec2(c.w+.21*layer,a.w),foot,1.5);
          last=smoothstep(edge-fuzz,edge+fuzz,n+.8*broad);
          // Thickest round the ankles, and gone without an edge at the top.
          float high=clamp((p.y-base)/drift.y,0.,1.);
          thick+=last*last*exp(-mix(3.2,5.6,turning.y)*high)*pow(1.-high,1.5);
        }
        return vec2(.25*thick,last)*smoothstep(0.,.12,cover);
      }
      void main(){
        float r=land.w;
        vec3 d=normalize(ray), ahead=-vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z);
        // Everything here is measured from the eye. Whatever is drawn at this pixel ends the line.
        float end=useSceneDepth>.5 ? sceneZ()/max(.01,dot(d,ahead)) : land.x/min(d.y,-.001);
        // The snow runs over the ground under whatever ends the line, which may be a tree far short of the disc.
        vec2 under=land.xy;
        if(end*length(d.xz)<r){
          r=end*length(d.xz);
          under=groundAt(cameraPosition.xz+d.xz*end,d.xz*end,close);
          under.x-=cameraPosition.y;
        }
        // Something standing in the snow does not carry the layer up with it.
        float hit=d.y*end-under.x-.006*r;
        float base=min(d.y*end,under.x+.05+.006*r), top=base+drift.y;
        if(top<0. && d.y>=0.) discard;
        float start=top<0. ? top/min(d.y,-.0001) : 0.;
        if(end<=start) discard;
        start=max(start,end-14.);
        float seen=under.y*smoothstep(.3,1.3,end)*(1.-smoothstep(${0.4 * reach}.,${0.97 * reach},r))*exp(-3.9*end/drift.z);
        if(seen<.004 || wxRoofed(cameraPosition+d*end)>.5) discard;
        float foot=end*drift.w*(useSceneDepth>.5 ? invRes.y : .001)/sqrt(max(.04,-d.y));
        vec2 blown=stream(0,d*start,d*end,base,foot);
        if(turning.x>0.) blown=mix(blown,stream(3,d*start,d*end,base,foot),turning.x);
        // The skin of snow sliding on the ground itself, which wheels and tails stand clear of.
        float skin=(.55+.25*turning.y)*blown.y*(1.-smoothstep(.03,.25,hit));
        // Far off, the low line of sight runs through a great deal of it. Thinned, it ends without a rim.
        float cover=1.-(1.-skin)*exp(-(2.6+turning.y)*blown.x*(end-start)/(1.+end/90.));
        // Lit like the falling snow. The thin edges let the blue shade of the ground through.
        vec3 shade=sqrt(clamp(light,vec3(0.),vec3(1.)))*mix(vec3(.87,.92,.98),vec3(.95,.975,1.),blown.y);
        gl_FragColor=vec4(shade,.93*seen*cover);
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.renderOrder = 6
  mesh.visible = false
  layers.add(mesh)

  function lay(first: number, bearing: number, { x, z }: T.Vector3) {
    const a = (2 * Math.PI * bearing) / bearings, dx = Math.cos(a), dz = Math.sin(a)
    const along = x * dx + z * dz, across = z * dx - x * dz
    const blown = weather.advectionX * dx + weather.advectionZ * dz, aside = weather.advectionZ * dx - weather.advectionX * dz
    const u = (speed: number, span: number) => wrapped((along - speed * blown) / span)
    const v = (speed: number, span: number) => wrapped((across - speed * aside) / span)
    lanes[first].set(dx, dz, v(pace[0], grain[1]), v(pace[0], threads[1]))
    lanes[first + 1].set(u(pace[0], sway[0]), v(pace[0], sway[1]), u(pace[0], bands[0]), v(pace[0], bands[1]))
    lanes[first + 2].set(u(pace[2], grain[0]), u(pace[1], grain[0]), u(pace[0], grain[0]), u(pace[1], threads[0]))
  }
  const never: Bare = () => false
  function update(camera: T.Camera, bare: Bare = never) {
    const eye = camera.position, c = weather.conditions
    const { amount, depth, storm } = blowing(weather, eye.y)
    const above = eye.y - Math.max(0, altitude(eye.x, eye.z))
    mesh.visible = amount > 0.01 && above < 600
    if (!mesh.visible) return
    floor.update(eye, above, bare)
    const bearing = (Math.atan2(c.wz, c.wx) / (2 * Math.PI)) * bearings, first = Math.floor(bearing)
    const turning = smooth(0.35, 0.65, bearing - first)
    lay(0, turning < 1 ? first : first + 1, eye)
    uniforms.turning.value.set(turning < 1 ? turning : 0, storm)
    if (uniforms.turning.value.x > 0) lay(3, first + 1, eye)
    uniforms.gusts.value.set((eye.x - weather.advectionX) / gustSpan, (eye.z - weather.advectionZ) / gustSpan,
      clamp((2 * c.gust) / Math.max(1, Math.hypot(c.wx, c.wz))))
    // Seen from a low eye the layer stays under it, so the view never sinks into a flat sheet.
    uniforms.drift.value.set(amount, Math.min(depth, Math.max(0.12, 0.75 * above)), weather.sample(eye, air).visibility, 2 / camera.projectionMatrix.elements[5])
    uniforms.close.value = floor.fine() ? 1 - smooth(25, 38, above) : 0
  }
  function dispose() {
    geometry.dispose()
    material.dispose()
    floor.map.dispose()
  }
  return Object.assign(update, { mesh, dispose })
}
