import * as T from 'three'
import { noise } from '../land'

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
// its birth time and the local receiver height. The GPU retires old quads.
export function pool(parent: T.Object3D, count: number, material: T.ShaderMaterial) {
  const geometry = new T.InstancedBufferGeometry()
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  const data = new T.InstancedInterleavedBuffer(new Float32Array(count * 16), 16)
  data.setUsage(T.DynamicDrawUsage)
  for (const [i, key] of ['birth', 'motion', 'tint', 'shape'].entries())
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
  ) {
    const offset = cursor * 16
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
      first.start = start * 16
      first.count = Math.min(pending, count - start) * 16
      second.count = pending * 16 - first.count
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
export const whirl = -5,
  rollDust = -4,
  exhaust = -3,
  sprayMist = -2,
  washDust = -1,
  vapor = 0,
  chip = 1,
  drop = 2
// Linear relaxation to the local air velocity. The size response is
// approximate. Integrate the same arc for both positions and streaks.
export const waterFlight = /* glsl */ `
  float sprayDrag(bool fine,float radius){
    return fine ? 5.8 : mix(1.65,.28,smoothstep(.004,.021,radius));
  }
  float sprayTravel(float drag,float t){ return (1.-exp(-drag*t))/drag; }
  float sprayFall(float wind,float drag){ return clamp(wind,-1.5,1.5)*.72-9.81/drag; }
  float sprayArc(float speed,float terminal,float t,float travel){
    return speed*travel+terminal*(t-travel);
  }
`

export function particles(parent: T.Object3D, count: number, field: T.Texture, drift = new T.Vector3()) {
  return pool(
    parent,
    count,
    new T.ShaderMaterial({
      fog: true,
      transparent: true,
      depthWrite: false,
      uniforms: { now: { value: 0 }, field: { value: field }, drift: { value: drift } },
      vertexShader:
        attributes +
        /* glsl */ `
      ${waterFlight}
      varying vec2 sampleAt;
      varying float clearance;
      uniform vec3 drift;
      void main() {
        float t = max(0., now - birth.w);
        float age = t / motion.w;
        if (age >= 1.) { gl_Position = vec4(2.,2.,2.,1.); return; }
        kind = shape.z;
        bool mist = kind < .5;
        float seed = fract(float(gl_InstanceID)*.618034);
        bool dust = kind == ${rollDust}. || kind == ${washDust}.;
        bool water = kind == ${drop}. || kind == ${sprayMist}.;
        // Integrate horizontal drag toward the surface wind. The smallest
        // droplets turn downwind first; launch velocity still sets the arc.
        float drag = water ? sprayDrag(mist,shape.x) : 1.;
        float travel = sprayTravel(drag,t);
        float fall = water ? sprayFall(drift.y,drag) : 0.;
        vec2 wind = (dust || water) ? drift.xz*.72 : vec2(0.);
        vec3 p = birth.xyz + motion.xyz*travel;
        p.xz += wind*(t-travel);
        if (kind == ${whirl}.) {
          // Round a column that travels with the wind and flares as it climbs. Here motion holds
          // the radius, the climb and the turning rate.
          float high = motion.y*t;
          float turn = 6.283*seed + motion.z*t;
          float lean = .03*high*sin(birth.w*.7);
          p = birth.xyz + vec3(lean,high,lean*.6);
          p.xz += drift.xz*.72*t + motion.x*(1.+.07*high)*vec2(cos(turn),sin(turn));
        }
        if (water) p.y = birth.y + sprayArc(motion.y,fall,t,travel);
        else if (!mist) p.y = birth.y + t*(motion.y-4.905*t);
        if (kind == ${chip}.) {
          // One inelastic skip, losing speed at the point of impact.
          float hitSpeed = sqrt(motion.y*motion.y + 19.62*max(0.,birth.y-shape.w));
          float hit = (motion.y+hitSpeed)/9.81;
          float after = max(0.,t-hit);
          p.xz = birth.xz + motion.xz*(t-.48*after);
          if (after > 0.) p.y = shape.w + after*(.32*hitSpeed-4.905*after);
        }
        if (kind == ${washDust}.) {
          // A widening roll about the slipstream, fading as drag takes over.
          vec2 across = vec2(motion.z,-motion.x) * inversesqrt(max(.01,dot(motion.xz,motion.xz)));
          float spin = seed*6.283 + 7.*(1.-exp(-1.6*t));
          float radius = min(.72,.052*length(motion.xz))*age*(4.-4.*age);
          p.xz += across*radius*sin(spin);
          p.y += radius*(.58+.58*cos(spin));
        } else if (kind == ${rollDust}.) {
          // Short eddies fold the sides of the wheel plume before settling.
          float turn = 6.283*seed + 5.*travel;
          float curl = age*(1.-age)*shape.y;
          p.xz += curl*vec2(cos(turn),sin(turn));
          p.y += .6*curl*sin(turn) - .17*t*t;
        } else if (kind == ${exhaust}.) {
          p.y += .53*t*t;
        }
        float size = shape.x + shape.y * sqrt(age);
        vec4 mvPosition = modelViewMatrix * vec4(p,1.);
        vec2 delta = position.xy*size;
        if (kind > 1.5) {
          float decay = 1.-drag*travel;
          vec3 velocity = mix(vec3(wind.x,fall,wind.y),motion.xyz,decay);
          vec2 v = (mat3(modelViewMatrix)*velocity).xy;
          vec2 along = dot(v,v)>.000001 ? normalize(v) : vec2(0.,1.);
          delta = vec2(along.y,-along.x)*position.x*size + along*position.y*(size+.0045*length(v));
        }
        mvPosition.xy += delta;
        uvFx = position.xy;
        float a = 6.283*seed + (seed-.5)*age*2.;
        sampleAt = vec2(seed,seed*7.) + .32*mat2(cos(a),sin(a),-sin(a),cos(a))*uvFx;
        // The canvas has MSAA and no sampleable depth. Intersect the eye
        // ray with the local land/water plane, in the same units as size.
        vec3 ray = mvPosition.xyz * mat3(modelViewMatrix);
        float height = p.y - shape.w + dot(delta,vec2(modelViewMatrix[1]));
        float depthGap = height*length(ray)/max(.0001,max(.25*length(ray),abs(ray.y)));
        clearance = depthGap / max(.015,size*.58);
        color = tint;
        color.a *= (1.-smoothstep(.28,1.,age)) * smoothstep(.06,.24,-mvPosition.z);
        if (mist) color.a *= smoothstep(0.,.021,age);
        if (kind == ${exhaust}.) color.a *= 1.-smoothstep(.08,.81,age);
        gl_Position = projectionMatrix * mvPosition;
      }`,
      fragmentShader: /* glsl */ `
      uniform sampler2D field;
      varying vec4 color;
      varying vec2 uvFx, sampleAt;
      flat varying float kind;
      varying float clearance;
      void main(){
        float d = dot(uvFx,uvFx);
        float a = smoothstep(0.,1.,clearance);
        if (kind < .5) {
          float f = texture2D(field,sampleAt).r;
          if (kind == ${sprayMist}.) {
            a *= (1.-smoothstep(.05,.94,d)) * smoothstep(.24,.84,f);
          } else if (kind == ${exhaust}.) {
            a *= 1.-smoothstep(.06,.54+.42*f,d+.29*(.5-f));
          } else a *= (1.-smoothstep(.0,.56+.44*f,d)) * (.18+1.14*f);
        } else if (kind == ${drop}.) {
          // A transparent streak with a narrow highlight and a soft rim.
          float streak = 1.-smoothstep(.0,.48,abs(uvFx.x+.24));
          a *= (.43+.57*streak)*(1.-smoothstep(.09,1.,d));
        } else a *= 1.-smoothstep(.4,1.,d);
        gl_FragColor = vec4(color.rgb,color.a*a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
}
