import * as T from 'three'
import { noise } from '../land'
import { sceneZ } from '../weather/soft'
import { air, airLib, airMaterial, airUniforms, developed } from './air'

// A tile of curled, broken edges shared by dust, steam, spray and foam.
export function turbulence() {
  const size = 128
  const pixels = new Uint8Array(size * size)
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i / size,
        y = j / size
      let value = 0
      for (let n = 4; n <= 64; n *= 2) {
        const row = (v: number) => noise(x * n, v) * (1 - x) + noise((x - 1) * n, v) * x
        value += ((1 - y) * row(y * n) + y * row((y - 1) * n) - 0.5) * (4 / n) ** 0.65
      }
      pixels[j * size + i] = T.MathUtils.clamp(128 + 226 * value, 0, 255)
    }
  }
  const texture = new T.DataTexture(pixels, size, size, T.RedFormat)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.generateMipmaps = texture.needsUpdate = true
  return texture
}

// Only births cross the bus. Each instance keeps four vec4s, including
// its birth time and the local receiver height, and a fifth if `extra` names one. The GPU retires old quads.
export function pool(parent: T.Object3D, count: number, material: T.ShaderMaterial, extra?: string) {
  const keys = ['birth', 'motion', 'tint', 'shape', ...(extra ? [extra] : [])], stride = 4 * keys.length
  const geometry = new T.InstancedBufferGeometry()
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  const data = new T.InstancedInterleavedBuffer(new Float32Array(count * stride), stride)
  data.setUsage(T.DynamicDrawUsage)
  for (const [i, key] of keys.entries())
    geometry.setAttribute(key, new T.InterleavedBufferAttribute(data, 4, i * 4))
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.raycast = () => {}
  parent.add(mesh)
  // Three clears updateRanges after upload. Reuse both halves of the
  // ring and retain all births if several simulation ticks precede a draw.
  const first = { start: 0, count: 0 }, second = { start: 0, count: 0 }
  let pending = 0
  data.onUpload(() => { pending = 0 })
  let cursor = 0,
    dirty = 0,
    expires = 0
  geometry.instanceCount = 0
  function add(
    at: T.Vector3,
    time: number,
    x: number,
    y: number,
    z: number,
    life: number,
    rgb: T.Color,
    opacity: number,
    width: number,
    growth: number,
    kind: number,
    ground: number,
    more?: ArrayLike<number>,
  ) {
    const offset = cursor * stride
    const a = data.array
    at.toArray(a, offset)
    a[offset + 3] = time
    a[offset + 4] = x
    a[offset + 5] = y
    a[offset + 6] = z
    a[offset + 7] = life
    rgb.toArray(a, offset + 8)
    a[offset + 11] = opacity
    a[offset + 12] = width
    a[offset + 13] = growth
    a[offset + 14] = kind
    a[offset + 15] = ground
    if (more) for (let k = 0; k < 4; k++) a[offset + 16 + k] = more[k]
    cursor = (cursor + 1) % count
    dirty++
    expires = Math.max(expires, time + life)
  }
  function reset() {
    cursor = dirty = pending = expires = geometry.instanceCount = 0
    data.clearUpdateRanges()
    mesh.visible = false
  }
  function update(time: number) {
    if (time >= expires) return reset()
    if (dirty) {
      geometry.instanceCount = Math.min(count, geometry.instanceCount + dirty)
      pending = Math.min(count, pending + dirty)
      const start = (cursor + count - pending) % count
      first.start = start * stride
      first.count = Math.min(pending, count - start) * stride
      second.count = pending * stride - first.count
      data.clearUpdateRanges()
      data.updateRanges.push(first)
      if (second.count) data.updateRanges.push(second)
      data.needsUpdate = true
      dirty = 0
    }
    material.uniforms.now.value = time
    mesh.visible = true
  }
  function dispose() {
    mesh.removeFromParent()
    geometry.dispose()
    material.dispose()
  }
  return { add, update, reset, dispose, mesh }
}

export const attributes = /* glsl */ `
  attribute vec4 birth, motion, tint, shape;
  uniform float now;
  varying vec4 color;
  varying vec2 uvFx;
  flat varying float kind;
`

// Negative kinds share the soft edges of vapor.
export const smoulder = -6,
  whirl = -5,
  rollDust = -4,
  exhaust = -3,
  sprayMist = -2,
  washDust = -1,
  vapor = 0,
  chip = 1,
  drop = 2
/** Lit by the sky, the sun and any fire, and softened by whatever it meets (air.ts). Colours are what it reflects. */
export function particles(parent: T.Object3D, count: number, field: T.Texture, drift = new T.Vector3()) {
  const material = new T.ShaderMaterial({
    ...airMaterial,
    uniforms: { ...airUniforms(), now: { value: 0 }, field: { value: field }, drift: { value: drift } },
    vertexShader:
      attributes +
      airLib +
      /* glsl */ `
      varying vec4 sampleAt;
      varying vec3 toward;
      varying float vDepth, vSize, vAge;
      uniform vec3 drift;
      uniform vec2 invRes;
      uniform float useSceneDepth;
      mat2 turned(float a){ return mat2(cos(a),sin(a),-sin(a),cos(a)); }
      void main() {
        vec4 mvPosition = vec4(0.,0.,1.,1.);
        gl_Position = vec4(2.,2.,2.,1.);
        float t = max(0., now - birth.w);
        float age = t / motion.w;
        if (age >= 1.) return;
        kind = shape.z;
        bool mist = kind < .5;
        float seed = fract(float(gl_InstanceID)*.618034);
        bool dust = kind == ${rollDust}. || kind == ${washDust}.;
        bool water = kind == ${drop}. || kind == ${sprayMist}.;
        // Integrate horizontal drag toward the surface wind. The smallest
        // droplets turn downwind first; launch velocity still sets the arc.
        float drag = mist ? 1. : mix(1.4,.24,smoothstep(.0008,.02,shape.x));
        float decay = exp(-drag*t);
        float travel = (1.-decay)/drag;
        vec2 wind = (dust || water) ? drift.xz*.72 : vec2(0.);
        vec3 p = birth.xyz + motion.xyz*travel;
        vec3 velocity = motion.xyz*decay;
        p.xz += wind*(t-travel);
        if (kind == ${smoulder}.) {
          // Whoever keeps the plume says where each puff is now, and which way it is going.
          p = birth.xyz;
          velocity = motion.xyz;
        } else if (kind == ${whirl}.) {
          // Round a column that travels with the wind and flares as it climbs. Here motion holds
          // the radius, the climb and the turning rate.
          float high = motion.y*t;
          float turn = 6.283*seed + motion.z*t;
          float lean = .03*high*sin(birth.w*.7);
          p = birth.xyz + vec3(lean,high,lean*.6);
          p.xz += drift.xz*.72*t + motion.x*(1.+.07*high)*vec2(cos(turn),sin(turn));
          velocity = motion.x*motion.z*vec3(-sin(turn),0.,cos(turn));
        }
        if (!mist) p.y = birth.y + t*(motion.y-4.905*t);
        if (kind == ${chip}.) {
          // One inelastic skip, losing speed at the point of impact.
          float hitSpeed = sqrt(motion.y*motion.y + 19.62*max(0.,birth.y-shape.w));
          float hit = (motion.y+hitSpeed)/9.81;
          float after = max(0.,t-hit);
          p.xz = birth.xz + motion.xz*(t-.48*after);
          if (after > 0.) p.y = max(shape.w, shape.w + after*(.32*hitSpeed-4.905*after));
        }
        if (kind == ${washDust}.) {
          // A widening roll about the slipstream, fading as drag takes over.
          vec2 across = vec2(motion.z,-motion.x) * inversesqrt(max(.01,dot(motion.xz,motion.xz)));
          float spin = seed*6.283 + 7.*(1.-exp(-1.6*t));
          float radius = min(.72,.052*length(motion.xz))*age*(4.-4.*age);
          p.xz += across*radius*sin(spin);
          p.y += radius*(.58+.58*cos(spin));
        } else if (kind == ${rollDust}.) {
          // Eddies fold the sides of the wheel plume, and the heavier dust sinks back.
          float turn = 6.283*seed + 3.*travel;
          float curl = age*(1.-.6*age)*shape.y;
          p.xz += .8*curl*vec2(cos(turn),sin(turn));
          p.y += .45*curl*sin(turn*1.3);
          p.y = max(p.y,shape.w) - .03*t*t;
        } else if (kind == ${exhaust}.) {
          p.y += .53*t*t;
        } else if (kind == ${sprayMist}.) {
          p.y -= 1.85*t*t;
        }
        float size = shape.x + shape.y * sqrt(age);
        mvPosition = modelViewMatrix * vec4(p,1.);
        float own = 1., lengthen = 1.;
        vec2 along = vec2(0.,1.);
        if (!mist && kind > 1.5) {
          velocity = vec3(mix(wind,motion.xz,decay),motion.y-9.81*t).xzy;
          vec2 v = (mat3(modelViewMatrix)*velocity).xy;
          if (dot(v,v) > .000001) along = normalize(v);
          // The camera's shutter draws a drop out into a streak, and never thinner than it can see.
          float pixel = useSceneDepth > .5 ? 2.*invRes.y/projectionMatrix[1][1] : .0018;
          float thick = max(size,.55*pixel*-mvPosition.z);
          float streak = thick+.5*length(v)/90.;
          own = size/thick*(.5+.5*min(1.,3.*size/streak));
          size = thick;
          lengthen = streak/thick;
        } else if (!mist) {
          // A stone or a splinter tumbles, now broad, now edge on.
          float spin = (6.+22.*seed)*min(t,1.2);
          along = turned(6.283*seed+spin)[0];
          lengthen = .3+.9*abs(cos(spin*.7+9.*seed));
        } else if (kind != ${vapor}. && kind != ${exhaust}.) {
          // Young puffs are drawn out along the way they are blown.
          vec2 v = (mat3(modelViewMatrix)*velocity).xy;
          float pace = length(v);
          if (pace > .2) along = v/pace;
          lengthen = 1.+min(1.6,.14*pace);
        }
        vec2 across = vec2(along.y,-along.x);
        mvPosition.xy += across*position.x*size + along*position.y*size*lengthen;
        uvFx = position.xy;
        vDepth = -mvPosition.z;
        vSize = size;
        vAge = age;
        vec3 beam = mat3(viewMatrix)*airDir;
        toward = vec3(dot(beam.xy,across),dot(beam.xy,along),beam.z);
        // Every puff cuts its own piece of the noise, turns it, and lets it slide apart as it ages.
        mat2 spin = turned(6.283*seed+(seed-.5)*t*.7);
        vec2 at = spin*uvFx, from = vec2(seed*3.1+birth.w*.37,seed*7.3);
        sampleAt = vec4(from+.21*at,from.yx+.55*at+vec2(.05,.09)*t);
        color = tint;
        color.a *= own*smoothstep(.06,.24,vDepth);
        if (mist) {
          color.a *= smoothstep(0.,.03,age)*(1.-smoothstep(.3,1.,age));
          // One that would fill the view hands over to those behind it.
          if (sheltered < .5) color.a *= smoothstep(.2,.9,vDepth/size);
        } else color.a *= 1.-smoothstep(.75,1.,age);
        if (kind == ${exhaust}.) color.a *= 1.-smoothstep(.08,.81,age);
        if (color.a < .003) return;
        airLight((modelMatrix*vec4(p,1.)).xyz,kind == ${drop}. || kind == ${sprayMist}. ? 2.5 : mist ? .9 : 0.);
        gl_Position = projectionMatrix * mvPosition;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D field;
      varying vec4 color, sampleAt, vHaze;
      varying vec3 vSun, vAbove, vBelow, toward;
      varying vec2 uvFx;
      varying float vDepth, vSize, vAge;
      flat varying float kind;
      ${sceneZ}
      ${developed}
      void main(){
        float d = dot(uvFx,uvFx), a, sun, high;
        float gap = useSceneDepth > .5 ? sceneZ()-vDepth : 100.;
        if (kind < .5) {
          if (d > 1.) discard;
          float broad = texture2D(field,sampleAt.xy).r, fine = texture2D(field,sampleAt.zw).r;
          // Billows, eaten away from the thin edges in as the puff grows old.
          float ragged = .7+.9*min(1.,2.*vAge);
          float body = 1.05*(1.-d)+ragged*(1.25*(broad-.5)+.6*(fine-.5))-.55*vAge;
          a = smoothstep(.02,.95,body)*(1.-smoothstep(.62,1.,d));
          a *= smoothstep(0.,.55*vSize,gap);
          // Light comes through the thin side facing the sun, and dies in the thick of it.
          float ahead = texture2D(field,sampleAt.xy+.05*toward.xy).r;
          sun = clamp(.52+.3*dot(uvFx,toward.xy)+.14*toward.z+1.5*(broad-ahead)-.12*a,.12,1.);
          high = .5+.32*uvFx.y+.5*(fine-.5);
        } else if (kind < 1.5) {
          float turn = atan(uvFx.y,uvFx.x);
          a = 1.-smoothstep(.0,.2,sqrt(d)-.68-.16*sin(3.*turn+sampleAt.x*40.)-.1*sin(5.*turn+sampleAt.y*70.));
          a *= smoothstep(-.02,.0,gap);
          sun = .55+.4*uvFx.y;
          high = .5+.4*uvFx.y;
        } else {
          a = (1.-smoothstep(.3,1.,d))*smoothstep(-.02,.02,gap);
          sun = .5;
          high = .6;
        }
        a *= color.a;
        if (a < .003) discard;
        vec3 lit = color.rgb*(vSun*sun+mix(vBelow,vAbove,high));
        gl_FragColor = develop(lit*vHaze.a+vHaze.rgb,min(a,1.));
        #include <colorspace_fragment>
      }`,
  })
  const puffs = pool(parent, count, material)
  const leave = parent instanceof T.Scene ? air.join(puffs.mesh) : undefined
  if (!(parent instanceof T.Scene)) material.uniforms.sheltered.value = 1
  return {
    ...puffs,
    dispose() {
      leave?.()
      puffs.dispose()
    },
  }
}
