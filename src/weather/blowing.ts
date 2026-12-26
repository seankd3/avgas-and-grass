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
 * moving layer is, m. It starts with a few low streamers at 6 m/s. By 14 m/s the whole surface
 * runs, and past that the snow climbs off the ground.
 */
export function blowing({ conditions: { temp, wx, wz }, lying, lain }: Air, y = 0) {
  const wind = Math.hypot(wx, wz), loose = smooth(0.004, 0.02, lying.x) * loosened(lain)
  // Snow near freezing sticks to itself.
  const dry = 1 - smooth(-1.5, 0, temp - 0.0065 * Math.max(0, y))
  return {
    amount: loose * dry * clamp((wind - 6) / 8) ** 0.7,
    depth: 0.16 + 0.34 * smooth(6, 14, wind) + 0.9 * smooth(14, 21, wind),
  }
}

/** Metres of ground around the eye that show it. */
const reach = 850
const side = 64
// Two squares of ground heights around the eye: a fine one for what is at your feet, a coarse one
// for the rest of the strip. Texels stay with their patch of ground and are read again only when
// the square moves off it.
const squares = [{ cell: 2, ceiling: 40 }, { cell: 28, ceiling: Infinity }] as const
const perFrame = 72

/** Snow lies on the ground and on ice, not on open water. */
export type Bare = (x: number, z: number, ground: number) => boolean

function heights() {
  const data = new Float32Array(side * side * squares.length * 2)
  const held = new Int32Array(side * side * squares.length * 2).fill(0x7fffffff)
  const map = new T.DataTexture(data, side, side * squares.length, T.RGFormat, T.FloatType)
  map.needsUpdate = true
  let cursor = 0
  const total = side * side * squares.length
  function update({ x, z }: T.Vector3, above: number, bare: Bare) {
    let left = perFrame
    for (let n = 0; n < 1536 && left; n++) {
      const i = cursor
      cursor = (cursor + 1) % total
      const s = Math.floor(i / (side * side)), { cell, ceiling } = squares[s]
      if (above > ceiling) continue
      const u = i % side, v = Math.floor(i / side) % side
      const ox = Math.round(x / cell) - side / 2, oz = Math.round(z / cell) - side / 2
      const cx = ox + ((((u - ox) % side) + side) % side), cz = oz + ((((v - oz) % side) + side) % side)
      if (held[2 * i] === cx && held[2 * i + 1] === cz) continue
      held[2 * i] = cx
      held[2 * i + 1] = cz
      const ground = altitude(cx * cell, cz * cell)
      data[2 * i] = Math.max(0, ground)
      data[2 * i + 1] = bare(cx * cell, cz * cell, ground) ? 0 : 1
      left--
    }
    if (left < perFrame) map.needsUpdate = true
  }
  return { map, update, forget: () => void held.fill(0x7fffffff) }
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

// Metres that one tile of the noise covers along and across the wind: the streamers themselves, the
// sway that makes them snake, and the broad bands that still show from the air.
const grain = [15, 2.6], sway = [70, 52], bands = [190, 27]
// Snow near the ground slides at about half the speed of the wind over it, a little faster higher up.
const pace = [0.46, 0.55, 0.64, 0.72]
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
    turning: { value: 0 },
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
      uniform float turning;
      uniform vec3 light;
      varying vec3 ray;
      varying vec4 land;
      ${sceneZ}
      ${roofed}
      float tap(vec2 p,vec2 span,vec2 start,float foot){
        return textureLod(field,p/span+start,max(0.,log2(foot*512./span.y))).b;
      }
      // How thick the snow runs along the line of sight, and over the ground at the end of it.
      vec2 stream(int k,vec3 from,vec3 to,float base,float foot){
        vec4 a=lanes[k], b=lanes[k+1], c=lanes[k+2];
        mat2 turn=mat2(a.x,-a.y,a.y,a.x);
        vec2 end=turn*to.xz;
        float broad=tap(end,vec2(${bands.join('.,')}.),b.zw,foot)-.5;
        float shift=9.*(tap(end,vec2(${sway.join('.,')}.),b.xy,foot)-.5);
        float cover=drift.x*(1.+.5*land.z+1.7*broad);
        // Finer than a pixel, the streaks blur into an even sheet.
        float blur=.05+.1*smoothstep(.02,.5,foot);
        float edge=.69-.35*cover;
        float thick=0., last=0.;
        for(int i=0;i<4;i++){
          vec3 p=mix(from,to,(float(i)+.6)*.25);
          vec2 q=turn*p.xz;
          float n=tap(vec2(q.x,q.y+shift),vec2(${grain[0]}.,${grain[1]}),vec2(c[i],a[2]),foot);
          last=smoothstep(edge-blur,edge+blur,n+.35*broad);
          float high=clamp((p.y-base)/drift.y,0.,1.);
          thick+=last*exp(-2.6*high)*(1.-smoothstep(.6,1.,high));
        }
        return vec2(.25*thick,last)*smoothstep(0.,.12,cover);
      }
      void main(){
        float r=land.w;
        vec3 d=normalize(ray), ahead=-vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z);
        // Everything here is measured from the eye. Whatever is drawn at this pixel ends the line.
        float end=useSceneDepth>.5 ? sceneZ()/max(.01,dot(d,ahead)) : land.x/min(d.y,-.001);
        // Something standing in the snow does not carry the layer up with it.
        float base=min(d.y*end,land.x+.3+.012*r), top=base+drift.y;
        if(top<0. && d.y>=0.) discard;
        float start=top<0. ? top/min(d.y,-.0001) : 0.;
        if(end<=start) discard;
        start=max(start,end-40.);
        float seen=land.y*smoothstep(.3,1.3,end)*(1.-smoothstep(${0.5 * reach}.,${0.97 * reach},r))*exp(-3.9*end/drift.z);
        if(seen<.004 || wxRoofed(cameraPosition+d*end)>.5) discard;
        float foot=end*drift.w*(useSceneDepth>.5 ? invRes.y : .001)/sqrt(max(.04,-d.y));
        vec2 snow=stream(0,d*start,d*end,base,foot);
        if(turning>0.) snow=mix(snow,stream(3,d*start,d*end,base,foot),turning);
        float cover=1.-(1.-.36*snow.y)*exp(-1.2*snow.x*(end-start));
        // Lit like the falling snow. The thin edges let the blue shade of the ground through.
        vec3 shade=sqrt(clamp(light,vec3(0.),vec3(1.)))*mix(vec3(.8,.88,.98),vec3(.94,.97,1.),snow.y);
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
    lanes[first].set(dx, dz, v(pace[0], grain[1]), 0)
    lanes[first + 1].set(u(pace[0], sway[0]), v(pace[0], sway[1]), u(pace[0], bands[0]), v(pace[0], bands[1]))
    lanes[first + 2].set(u(pace[3], grain[0]), u(pace[2], grain[0]), u(pace[1], grain[0]), u(pace[0], grain[0]))
  }
  const never: Bare = () => false
  function update(camera: T.Camera, bare: Bare = never) {
    const eye = camera.position, c = weather.conditions
    const { amount, depth } = blowing(weather, eye.y)
    const above = eye.y - Math.max(0, altitude(eye.x, eye.z))
    mesh.visible = amount > 0.01 && above < 600
    if (!mesh.visible) return
    floor.update(eye, above, bare)
    const bearing = (Math.atan2(c.wz, c.wx) / (2 * Math.PI)) * bearings, first = Math.floor(bearing)
    const turning = smooth(0.35, 0.65, bearing - first)
    lay(0, turning < 1 ? first : first + 1, eye)
    uniforms.turning.value = turning < 1 ? turning : 0
    if (uniforms.turning.value > 0) lay(3, first + 1, eye)
    uniforms.gusts.value.set((eye.x - weather.advectionX) / gustSpan, (eye.z - weather.advectionZ) / gustSpan,
      clamp((2 * c.gust) / Math.max(1, Math.hypot(c.wx, c.wz))))
    // Seen from a low eye the layer stays under it, so the view never sinks into a flat sheet.
    uniforms.drift.value.set(amount, Math.min(depth, Math.max(0.12, 0.75 * above)), weather.sample(eye, air).visibility, 2 / camera.projectionMatrix.elements[5])
    uniforms.close.value = 1 - smooth(25, 38, above)
  }
  function dispose() {
    geometry.dispose()
    material.dispose()
    floor.map.dispose()
  }
  return Object.assign(update, { mesh, forget: floor.forget, dispose })
}
