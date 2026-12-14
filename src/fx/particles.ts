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
    cursor = dirty = expires = geometry.instanceCount = 0
    mesh.visible = false
  }
  function update(time: number) {
    if (time >= expires) return reset()
    if (dirty) {
      geometry.instanceCount = Math.min(count, geometry.instanceCount + dirty)
      const start = cursor - dirty
      if (dirty >= count) data.addUpdateRange(0, count * 16)
      else if (start >= 0) data.addUpdateRange(start * 16, dirty * 16)
      else {
        data.addUpdateRange((count + start) * 16, -start * 16)
        if (cursor) data.addUpdateRange(0, cursor * 16)
      }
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

export const vapor = 0,
  chip = 1,
  drop = 2
export function particles(parent: T.Object3D, count: number, field: T.Texture) {
  return pool(
    parent,
    count,
    new T.ShaderMaterial({
      fog: true,
      transparent: true,
      depthWrite: false,
      uniforms: { now: { value: 0 }, field: { value: field } },
      vertexShader:
        attributes +
        /* glsl */ `
      varying vec2 sampleAt;
      varying float clearance;
      void main() {
        float t = now - birth.w;
        float age = t / motion.w;
        if (age >= 1.) { gl_Position = vec4(2.,2.,2.,1.); return; }
        kind = shape.z;
        bool mist = kind < .5;
        float seed = fract(float(gl_InstanceID)*.618034);
        vec3 p = birth.xyz + motion.xyz * (mist ? 1.-exp(-t) : t);
        if (!mist) p.y -= 4.905*t*t;
        float size = shape.x + shape.y * sqrt(age);
        vec4 mvPosition = modelViewMatrix * vec4(p,1.);
        vec2 delta = position.xy*size;
        if (kind > 1.5) {
          vec2 v = (mat3(modelViewMatrix)*(motion.xyz-vec3(0.,9.81*t,0.))).xy;
          vec2 along = normalize(v+vec2(.0001,0.));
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
        float depthGap = height*length(ray)/max(.25*length(ray),abs(ray.y));
        clearance = depthGap / max(.015,size*.58);
        color = tint;
        color.a *= (1.-smoothstep(.28,1.,age)) * smoothstep(.06,.24,-mvPosition.z);
        if (mist) color.a *= smoothstep(0.,.021,age);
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
          a *= (1.-smoothstep(.0,.56+.44*f,d)) * (.18+1.14*f);
        } else a *= 1.-smoothstep(.4,1.,d);
        gl_FragColor = vec4(color.rgb,color.a*a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
}
