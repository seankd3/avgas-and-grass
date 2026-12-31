import * as T from 'three'
import { airLights } from './air'
import { attributes, pool } from './particles'
import { clamp, localPoint, random, smooth, type Strip } from '../land'
import { canopyAt } from '../worldsim'
import { wakeAngle } from './stream'

const track = 0,
  wake = 1,
  vortex = 2,
  ripple = 4,
  skate = 5
// What each sends back of the light on it, linear.
const packed = new T.Color(0x75899b),
  scratch = new T.Color(0xdce9ef)
const foam = new T.Color(0xdce6e8),
  cloud = new T.Color(0xf2f6fa)
/** What a tyre marks on lake ice. Ground keeps its own marks (./tracks). */
export type Tread = 'snow' | 'ice'

function ribbons(scene: T.Scene, field: T.Texture, capacity: number) {
  return pool(
    scene,
    capacity,
    new T.ShaderMaterial({
      fog: true,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      uniforms: { now: { value: 0 }, field: { value: field }, foam: { value: foam }, ...airLights },
      vertexShader:
        attributes +
        /* glsl */ `
      uniform vec3 foam;
      varying vec2 groundUV;
      varying vec3 where;
      varying float sheen, way;
      flat varying float ends;
      void main() {
        float t = max(0.,now-birth.w);
        float f = t/motion.w;
        if (f >= 1.) { gl_Position=vec4(2.,2.,2.,1.); return; }
        vec3 axis = motion.xyz;
        // A part mark in the kind says which end of a ribbon this piece is.
        kind = floor(shape.z);
        ends = shape.z-kind;
        float along = position.y*.5+.5;
        color = tint;
        way = along;
        sheen = 0.;
        // Water marks share one foam colour. Their tint carries the surface
        // current (m/s, world x/z) and, for ripples, the agitated sheen.
        if (kind == 1. || kind == 4.) {
          color.rgb = foam;
          sheen = tint.b;
        }
        color.a *= 1.-smoothstep(kind<.5||kind>4.5?.68:.04,1.,f);
        vec3 p = birth.xyz + along*axis;
        vec3 side = dot(axis.xz,axis.xz)>.000001 ? normalize(vec3(-axis.z,0.,axis.x)) : vec3(1.,0.,0.);
        float width = shape.x;
        if (kind == 4.) {
          // A flat ring from shape.x, running outward at shape.y and slowing.
          float radius = shape.x + shape.y*(1.-exp(-.7*t))/.7;
          p = birth.xyz + vec3(position.x,0.,position.y)*radius;
          p.xz += tint.rg*t;
          groundUV = p.xz;
          where = p;
          uvFx = position.xy;
          gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.);
          return;
        }
        if (kind == 1.) {
          // shape.y is the arm's lateral run (m/s); zero for the foam track.
          float age = t+(1.-along)*shape.w;
          float spread = (1.-exp(-.6*age))/.6;
          p += side*shape.y*spread;
          p.xz += tint.rg*age;
          width += spread*(.32+.08*abs(shape.y));
          color.a *= 1.-.25*spread;
        } else if (kind == 2.) {
          float age = t+(1.-along)*shape.w;
          float spin = 10.*age+1.4*p.z+.7*p.x;
          p += side*shape.y*age*(.4+.15*sin(spin));
          p.y += age*(.12*cos(spin)-.52);
          vec3 face = cross(axis,cameraPosition-p);
          if(dot(face,face)>.000001) side = normalize(face);
          width += age*.23;
        }
        p += side * position.x * width;
        groundUV = p.xz;
        where = p;
        uvFx = position.xy;
        vec4 mvPosition = modelViewMatrix * vec4(p,1.);
        gl_Position = projectionMatrix * mvPosition;
      }`,
      fragmentShader: /* glsl */ `
      varying vec4 color;
      varying vec2 uvFx, groundUV;
      varying vec3 where;
      varying float sheen, way;
      flat varying float kind, ends;
      uniform sampler2D field;
      uniform vec3 airSun, airSky, airDir;
      void main() {
        float grit = texture2D(field,groundUV*.93).r;
        float lateral = abs(uvFx.x);
        float a = 1.-smoothstep(.53,1.,lateral);
        if (kind < .5) {
          a *= (.45+.87*grit)*(.75+.25*smoothstep(.34,.62,lateral));
        } else if (kind == 1.) {
          float bubbles = texture2D(field,groundUV*.23).r;
          float ridge = lateral+.54*(bubbles-.5);
          float crest = 1.-smoothstep(.04,.31,abs(ridge-.37));
          float froth = smoothstep(.33,.72,bubbles*.63+grit*.53);
          a = (1.-smoothstep(.52,1.,lateral))*(.14+.86*froth)*(.58+.42*crest);
          // It breaks up into froth where the tyre met the water and where it left.
          if (ends > 0.) a *= smoothstep(0.,.55,(ends < .4 ? way : 1.-way)*1.35-.35*bubbles-.2*lateral);
        } else if (kind == 2.) {
          a = (1.-smoothstep(.0,1.,lateral))*(.64+.65*grit);
        } else if (kind == 4.) {
          float r = length(uvFx);
          float bubbles = texture2D(field,groundUV*.31).r;
          float crest = 1.-smoothstep(.0,.07+.08*bubbles,abs(r-.84+.1*(bubbles-.5)));
          float chop = sheen*(1.-smoothstep(.45,.86,r))*smoothstep(.42,.78,grit);
          a = (crest*(.5+.6*grit)+.45*chop)*(1.-smoothstep(.94,1.,r));
        } else {
          // Polished centre with chipped white edges.
          a *= (.45+.55*smoothstep(.28,.74,lateral))*(.78+.36*grit);
        }
        float sun = kind == 2. ? .7 : max(0.,airDir.y);
        #ifdef WX_CLOUD_LIGHT
          sun *= wxDirect(where);
        #endif
        gl_FragColor = vec4(color.rgb*(airSun*sun+airSky),color.a*a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
}

// Two separate lifetimes so high-rate spray cannot erase a tire print.
// Slots 0-1 are tyre prints or Kelvin wake arms, 2-3 wingtip vortices,
// 4-5 the whitewater track each tyre leaves on water.
export function trails(scene: T.Scene, field: T.Texture) {
  const tires = ribbons(scene, field, 1536),
    air = ribbons(scene, field, 1024)
  const last = Array.from({ length: 6 }, () => ({
    pt: new T.Vector3(), kind: -1, time: 0,
    /** The last piece of water laid, to run it out from when the ribbon ends. */
    way: new T.Vector3(), took: 0, shade: new T.Color(), life: 0, alpha: 0, width: 0, lateral: 0,
  }))
  const delta = new T.Vector3()
  const carry = new T.Color()
  function segment(
    i: number,
    mode: number,
    point: T.Vector3,
    time: number,
    width: number,
    alpha: number,
    shade: T.Color,
    life: number,
    step = 0.14,
    lateral = i % 2 ? 1 : -1,
  ) {
    const prev = last[i]
    delta.subVectors(point, prev.pt)
    const length = delta.length()
    if (!(length < Infinity) || !Number.isFinite(time)) return breakTrail(i)
    const ground = mode === track || mode === skate
    if (prev.kind === mode && length < 8 && time - prev.time < 0.5) {
      if (length < (ground ? 0.48 : step)) return
      const buffer = ground ? tires : air
      buffer.add(
        prev.pt,
        time,
        delta.x,
        delta.y,
        delta.z,
        life,
        shade,
        alpha,
        width,
        lateral,
        mode === wake && !prev.took ? mode + 0.25 : mode,
        time - prev.time,
      )
      if (mode === wake) {
        prev.way.copy(delta)
        prev.shade.copy(shade)
        Object.assign(prev, { took: time - prev.time, life, alpha, width, lateral })
      }
    } else prev.took = 0
    prev.kind = mode
    prev.pt.copy(point)
    prev.time = time
  }
  // A tyre that leaves the water ends both of its wake ribbons.
  function breakTrail(i: number) {
    finish(last[i])
    if (i < 2) finish(last[i + 4])
  }
  function finish(end: (typeof last)[number]) {
    const { pt, way, took, life, alpha, width, lateral, shade } = end
    if (end.kind === wake && took) air.add(pt, end.time + took, way.x, way.y, way.z, life, shade, alpha, width, lateral, wake + 0.5, took)
    end.kind = -1
    end.took = 0
  }
  function reset() {
    last.forEach((_, i) => breakTrail(i))
    tires.reset()
    air.reset()
  }
  return {
    breakTrail,
    reset,
    tire(i: number, point: T.Vector3, time: number, width: number, skid: number, tread: Tread) {
      finish(last[i + 4])
      if (tread === 'ice') segment(i, skate, point, time, width * 0.55, 0.36 + 0.42 * skid, scratch, 86)
      else segment(i, track, point, time, width, 0.28 + 0.47 * skid, packed, 86)
    },
    // One spreading Kelvin arm outboard of each tyre and a narrower
    // whitewater track behind it, both drifting with the current.
    wake(i: number, point: T.Vector3, time: number, speed: number, depth: number, flowX: number, flowZ: number) {
      const pace = clamp(speed / 24)
      const body = 0.35 + 0.65 * smooth(0.01, 0.4, depth)
      const run = speed * Math.min(1.2, Math.tan(wakeAngle(speed, depth)))
      const step = 0.2 + 0.03 * Math.min(40, speed)
      carry.setRGB(flowX, flowZ, 0, T.LinearSRGBColorSpace)
      const sign = i % 2 ? 1 : -1
      segment(i, wake, point, time, 0.13 + 0.22 * pace, (0.2 + 0.6 * pace) * body, carry, 3.2, step, sign * run)
      segment(i + 4, wake, point, time, 0.09 + 0.12 * pace, (0.3 + 0.5 * pace) * body, carry, 5.5, step, 0)
    },
    ripple(point: T.Vector3, time: number, radius: number, growth: number, life: number, alpha: number, flowX: number, flowZ: number, chop: number) {
      carry.setRGB(flowX, flowZ, chop, T.LinearSRGBColorSpace)
      air.add(point, time, 0, 0, 0, life, carry, alpha, radius, growth, ripple, 0)
    },
    tip(i: number, point: T.Vector3, time: number, strength: number) {
      segment(i + 2, vortex, point, time, 0.065, 0.48 * strength, cloud, 1.05)
    },
    update(time: number) {
      tires.update(time)
      air.update(time)
    },
    dispose() {
      tires.dispose()
      air.dispose()
    },
  }
}

// Standing rainwater in the ruts and low spots of a strip. A pool's outline is a sum of a few
// waves in metres, so the shader that draws it and the wheel that splashes in it read one shape.
const waves = [
  [0.21, 2.3, 1.1, 1],
  [0.15, -4.1, 3.2, 2.1],
  [0.1, 9.3, 6.1, 3.7],
] as const
/** How far (u, v) lies inside a pool with half sizes a and b, brim full. Negative is dry. */
function lies(u: number, v: number, a: number, b: number, phase: number) {
  let depth = 1 - Math.hypot(u / a, v / b)
  for (const [high, along, across, turn] of waves) depth += high * Math.sin(along * u + across * v + turn * phase)
  return depth
}
const liesLib = /* glsl */ `
  float lies(vec2 p,vec2 size,float phase){
    return 1.-length(p/size)${waves.map(([high, along, across, turn]) =>
      `+${high.toFixed(3)}*sin(${along.toFixed(2)}*p.x+${across.toFixed(2)}*p.y+${turn.toFixed(2)}*phase)`).join('')};
  }
`
const most = 72, brim = 1.45

export function puddles(scene: T.Scene, field: T.Texture) {
  const place = new T.BufferAttribute(new Float32Array(most * 16), 4)
  const size = new T.BufferAttribute(new Float32Array(most * 16), 4)
  const corners = new T.BufferAttribute(new Float32Array(most * 12), 3)
  const index: number[] = []
  for (let i = 0; i < most; i++) {
    for (const [k, [x, z]] of [[-1, -1], [1, -1], [1, 1], [-1, 1]].entries()) corners.setXYZ(4 * i + k, x, 0, z)
    index.push(...[0, 2, 1, 0, 3, 2].map(k => 4 * i + k))
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', corners)
  geometry.setAttribute('place', place)
  geometry.setAttribute('size', size)
  geometry.setIndex(index)
  const uniforms = {
    field: { value: field },
    /** How much of each low spot is under water. */
    amount: { value: 0 },
    /** Whether drops are still falling on it. */
    falling: { value: 0 },
    seconds: { value: 0 },
    /** Which way is across the strip, and how high the trees stand along its sides, m. */
    side: { value: new T.Vector3(1, 0, 0) },
  }
  const material = new T.ShaderMaterial({
    fog: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 place, size;
      varying vec2 low, flat2, ground;
      varying vec3 sight;
      varying float phase;
      void main(){
        flat2=size.xy;
        phase=place.w;
        low=position.xz*(size.xy*${brim.toFixed(2)}+.25);
        vec3 p=vec3(place.x+low.x*size.z-low.y*size.w,place.y,place.z+low.x*size.w+low.y*size.z);
        ground=p.xz;
        vec4 world=modelMatrix*vec4(p,1.);
        sight=world.xyz-cameraPosition;
        vec4 mvPosition=viewMatrix*world;
        // The coarse ground of the distance cuts through a sheet of water a finger above it.
        float away=length(mvPosition.xyz);
        gl_Position=projectionMatrix*vec4(mvPosition.xyz*(1.-min(.03,.04/max(away,.01)+min(.002,away*.000002))),1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D field;
      uniform vec3 side;
      uniform float amount, falling, seconds;
      varying vec2 low, flat2, ground;
      varying vec3 sight;
      varying float phase;
      ${liesLib}
      float dropHash(vec2 c){ return fract(sin(dot(c,vec2(127.1,311.7)))*43758.5453); }
      // Rings opening from drops, one to a cell and turn. Slope of the water, not its height.
      vec2 rings(vec2 p,float rate,float turn){
        vec2 cell=floor(p);
        float t=seconds*rate+dropHash(cell+turn)*7.;
        float cycle=floor(t), life=t-cycle;
        vec2 at=cell+.25+.5*vec2(dropHash(cell+cycle*.37+turn),dropHash(cell+cycle*.71+turn+9.));
        vec2 d=p-at;
        float r=length(d), front=r-life*.5;
        return d/max(r,.001)*sin(front*52.)*exp(-front*front*340.)*(1.-life)*(1.-life);
      }
      void main(){
        float away=length(sight);
        vec3 look=sight/max(away,.001);
        // Stones break the shallow rim, and the wet runs a hand past it.
        vec4 grit=texture2D(field,ground*.93), broad=texture2D(field,ground*.21);
        float near=1.-smoothstep(14.,45.,away);
        float depth=lies(low,flat2,phase)-1.12*(1.-amount)+.1*(broad.r-.5)+.24*near*(grit.r-.55);
        float soft=.02+min(.3,fwidth(depth));
        float water=smoothstep(-soft,soft,depth);
        float damp=smoothstep(-.34,-.02,depth)*(1.-water);
        if(water+damp<.004) discard;
        vec2 slope=.012*(vec2(texture2D(field,ground*.6+seconds*.021).r,texture2D(field,ground*.6-seconds*.017).r)-.5);
        float fine=1.-smoothstep(8.,26.,away);
        if(falling>0. && fine>0.) slope+=.55*fine*falling*(rings(ground*3.1,1.5,0.)+rings(ground*3.1+.5,1.3,5.)+.8*rings(ground*5.3,1.9,11.));
        vec3 n=normalize(vec3(-slope.x,1.,-slope.y)), mirror=reflect(look,n);
        mirror.y=max(mirror.y,.012);
        mirror=normalize(mirror);
        float graze=1.-clamp(-dot(look,n),0.,1.);
        float fresnel=.021+.979*graze*graze*graze*graze*graze;
        vec3 light=vec3(1.), above=vec3(.5,.56,.62), haze=above;
        float thick=0.;
        #ifdef WX_CLOUD_LIGHT
          light=max(wxLight,vec3(.004));
          haze=wxAirColor(0.);
          // Broken cloud stands in it too, softened by the wind.
          // A grey sky is three times as bright overhead as at its foot.
          above=mix(skyScatter(mirror)*gain/light,haze*(1.+2.*mirror.y*wxHaze.w),max(wxHaze.w,wxDeck.z*smoothstep(.36,.62,texture2D(field,mirror.xz/(.25+mirror.y)*.3).r)));
          thick=wxHaze.w;
        #endif
        // The clearing's own walls of trees stand in the water wherever the glance meets them.
        float across=abs(dot(mirror.xz,side.xy));
        float top=side.z*(.55+.9*texture2D(field,vec2(atan(mirror.z,mirror.x)*3.1,.37)).r)*across/58.;
        float wall=(1.-smoothstep(top*.86,top*1.06+.004,mirror.y/max(.05,length(mirror.xz))))*smoothstep(.02,.1,top);
        vec3 trees=mix(vec3(.034,.046,.03),haze,(1.-exp(-58./max(across,.12)*mix(.0007,.0045,thick))));
        above=mix(above,trees,wall);
        // Through it, the silt and the drowned stones.
        // Rings gather and spread the light that reaches it.
        vec3 bed=mix(vec3(.024,.021,.016),vec3(.052,.046,.036),grit.r)*(1.-.45*smoothstep(0.,.5,depth))*clamp(1.+2.*(slope.x+slope.y),.4,2.2);
        float cover=mix(.2,.6,smoothstep(0.,.6,depth));
        float a=1.-(1.-fresnel)*(1.-cover);
        vec3 tone=(above*fresnel+bed*cover*(1.-fresnel))/a;
        float shown=water*a, rim=damp*.42;
        float total=shown+rim*(1.-shown);
        gl_FragColor=vec4((tone*shown+vec3(.018,.015,.012)*rim*(1.-shown))/max(total,.001),total);
        #ifdef WX_CLOUD_LIGHT
          gl_FragColor.a*=1.-smoothstep(.005,.03,wxLying.x);
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'rain puddles'
  mesh.frustumCulled = false
  mesh.visible = false
  scene.add(mesh)
  type Pool = { x: number; z: number; a: number; b: number; sin: number; cos: number; phase: number }
  const pools: Pool[] = []
  let strip: Strip | undefined, last = 0
  function lay(s: Strip) {
    const rng = random(Math.round(s.z) + 7)
    const spread = () => rng() + rng() - 1
    pools.length = 0
    const count = Math.min(most, Math.round(s.length / 10))
    for (let i = 0; i < count; i++) {
      // Wheels dig the long ones. The rest gather where the grader left a low spot, mostly to the sides.
      const rut = i % 5 < 2
      const across = rut ? (rng() < 0.5 ? -1 : 1) * 1.07 + 0.12 * spread() : (rng() - 0.5) * (s.width - 5)
      const { x, z } = localPoint(s, across, (rng() - 0.5) * (s.length - 8))
      const a = rut ? 0.2 + 0.2 * rng() : 0.3 + 1.7 * rng() ** 2.6
      const b = rut ? 0.7 + 2.3 * rng() ** 1.6 : a * (1 + 1.6 * rng())
      const turn = s.heading + spread() * (rut ? 0.05 : 0.6)
      const pool = { x, z, a, b, sin: Math.sin(turn), cos: Math.cos(turn), phase: rng() * 40 }
      pools.push(pool)
      for (let k = 4 * i; k < 4 * i + 4; k++) {
        place.setXYZW(k, x - s.x, 0, z - s.z, pool.phase)
        size.setXYZW(k, a, b, pool.cos, pool.sin)
      }
    }
    place.needsUpdate = size.needsUpdate = true
    geometry.setDrawRange(0, 6 * count)
    mesh.position.set(s.x, s.y + 0.007, s.z)
    mesh.updateMatrixWorld()
    let canopy = 0
    for (const across of [-75, 75]) for (const along of [-0.3, 0, 0.3]) {
      const p = localPoint(s, across, along * s.length)
      canopy += canopyAt(p.x, p.z) / 6
    }
    uniforms.side.value.set(s.cos, s.sin, 17 * smooth(0.1, 0.5, canopy))
  }
  function update(next: Strip | undefined, wet: number) {
    const amount = next && next.surface !== 'ice' && next.surface !== 'grass' ? clamp((wet - 0.18) * 1.5) : 0
    mesh.visible = amount > 0
    uniforms.falling.value = wet >= last ? 1 : 0
    uniforms.seconds.value = (performance.now() / 1000) % 3600
    uniforms.amount.value = amount
    last = wet
    if (!amount) {
      strip = undefined
      return
    }
    if (next !== strip) lay(next!)
    strip = next
  }
  function touches(p: T.Vector3) {
    if (!strip) return false
    const dry = 1.12 * (1 - uniforms.amount.value)
    return pools.some(({ x, z, a, b, sin, cos, phase }) => {
      const dx = p.x - x, dz = p.z - z, u = dx * cos + dz * sin, v = dz * cos - dx * sin
      return Math.abs(u) < a * brim + 0.25 && Math.abs(v) < b * brim + 0.25 && lies(u, v, a, b, phase) > dry
    })
  }
  return {
    update,
    touches,
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
