import * as T from 'three'
import { breaking, cycle, tiles, waves } from './seaSpectrum'
import { drawsFloats, fftSize as n, mipWriter, reverse, stockham, transform } from './sierraSpectrum'

// Turns the wave amplitudes into maps of height, slope and squeeze, and keeps
// the foam that breaking crests leave behind. The GPU does the work where it
// can. The portable path makes the same maps in script.
const size = n * n, mask = n - 1, tau = 2 * Math.PI

// Foam gathers in a third of a second on a breaking crest and then fades with
// this lifetime. Both rates are per second, so frame rate does not matter.
const gather = 3, lifetime = 4
/** Foam after `dt` seconds under a crest breaking by `amount`, 0 to 1. */
export function foamAfter(foam: number, amount: number, dt: number) {
  const rate = amount * gather + 1 / lifetime
  const settled = amount * gather / rate
  return settled + (foam - settled) * Math.exp(-rate * dt)
}
const softness = 0.2
/** How hard water breaks, from the area left by the horizontal motion. */
export const breakAmount = (area: number) => Math.max(0, Math.min(1, (breaking - area) / softness))

// Waves k and -k share a rate and combine into one spectrum that is the
// mirrored conjugate of itself, so half of them describe the whole field.
const half = waves.filter(w => w.index < (-w.x & mask) + (-w.z & mask) * n)
const own = Uint32Array.from(half, w => 4 * w.index + 2 * w.band)
const other = Uint32Array.from(half, w => 4 * ((-w.x & mask) + (-w.z & mask) * n) + 2 * w.band)
export const shortStart = half.findIndex(w => w.band === 1)
export { half as halfWaves }

/** The spectrum of the moving surface at one time, a complex pair per half wave. */
export function motion(seeds: Float32Array, time: number, out = new Float64Array(2 * half.length)) {
  const clock = time % cycle
  for (let i = 0; i < half.length; i++) {
    const a = own[i], b = other[i], phase = half[i].rate * clock
    const c = Math.cos(phase), s = Math.sin(phase)
    out[2 * i] = 0.5 * ((seeds[a] + seeds[b]) * c + (seeds[a + 1] + seeds[b + 1]) * s)
    out[2 * i + 1] = 0.5 * ((seeds[a + 1] - seeds[b + 1]) * c - (seeds[a] - seeds[b]) * s)
  }
  return out
}

export type SeaField = {
  /** Height and slope in x and z, for a metre RMS. Foam rides in alpha. */
  long: T.Texture
  /** The same, with the squeeze along x in alpha. */
  short: T.Texture
  /** `reach` is the RMS height of each band where the foam is judged. */
  update(time: number, dt: number, reach: readonly [number, number]): void
  reseed(): void
  dispose(): void
}

function gpuField(renderer: T.WebGLRenderer, seeds: Float32Array): SeaField {
  const seed = new T.DataTexture(seeds, n, n, T.RGBAFormat, T.FloatType)
  const turning = new Float32Array(2 * size)
  for (const w of waves) turning[2 * w.index + w.band] = w.rate
  const rates = new T.DataTexture(turning, n, n, T.RGFormat, T.FloatType)
  seed.needsUpdate = rates.needsUpdate = true
  const scratch = () => new T.WebGLRenderTarget(n, n, {
    count: 3, depthBuffer: false, type: T.FloatType, format: T.RGBAFormat,
    minFilter: T.NearestFilter, magFilter: T.NearestFilter,
  })
  const a = scratch(), b = scratch()
  const smoothed = {
    depthBuffer: false, type: T.HalfFloatType, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping,
    minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, generateMipmaps: true,
  } as const
  const result = new T.WebGLRenderTarget(n, n, { ...smoothed, count: 3, format: T.RGBAFormat })
  const [far, short, squeeze] = result.textures
  // Only the last pass reads these two, at full size.
  for (const map of [far, squeeze]) {
    map.generateMipmaps = false
    map.minFilter = T.LinearFilter
  }
  // The world reads one of these while the next is drawn from it. Every
  // fourth texel meets a wave texel, so the finer map holds the same surface.
  const drift = [0, 1].map(() => new T.WebGLRenderTarget(4 * n, 4 * n, { ...smoothed, format: T.RGBAFormat }))
  for (const map of [short, ...drift.map(d => d.texture)])
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
  const camera = new T.Camera(), quad = new T.PlaneGeometry(2, 2)
  const u = {
    seed: { value: seed }, rates: { value: rates }, clock: { value: 0 },
    in0: { value: null as T.Texture | null }, in1: { value: null as T.Texture | null }, in2: { value: null as T.Texture | null },
    vertical: { value: false }, subsize: { value: 4 },
    before: { value: drift[0].texture }, reach: { value: new T.Vector2() }, dt: { value: 0 },
  }
  function pass(outputs: string, code: string) {
    const mesh = new T.Mesh(quad, new T.ShaderMaterial({
      uniforms: u, toneMapped: false, depthTest: false, depthWrite: false, glslVersion: T.GLSL3,
      vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `
        ${outputs.split(' ').map((name, i) => `layout(location=${i}) out highp vec4 ${name};`).join('\n        ')}
        uniform highp sampler2D in0, in1, in2;
        ${code}`,
    }))
    mesh.frustumCulled = false
    return mesh
  }
  const three = 'out0 out1 out2'
  const advance = pass(three, `
    uniform highp sampler2D seed, rates;
    uniform float clock;
    void main(){
      ivec2 at=ivec2(gl_FragCoord.xy);
      vec2 rate=texelFetch(rates,at,0).rg;
      out0=out1=out2=vec4(0.);
      if(rate.x+rate.y<=0.) return;
      vec4 a=texelFetch(seed,at,0),b=texelFetch(seed,(${n}-at)%${n},0);
      vec2 c=cos(rate*clock),s=sin(rate*clock);
      vec2 re=.5*((a.xz+b.xz)*c+(a.yw+b.yw)*s);
      vec2 im=.5*((a.yw-b.yw)*c-(a.xz-b.xz)*s);
      vec2 mode=vec2((at+${n / 2})%${n}-${n / 2})*${tau};
      vec2 kx=mode.x/vec2(${tiles.join(',')}),kz=mode.y/vec2(${tiles.join(',')});
      vec2 inv=inversesqrt(kx*kx+kz*kz);
      // Two real fields F and G travel as F + iG. Crests lean on the water
      // ahead and behind, so the sideways motion is -i k/|k| times height.
      vec2 lift=1.-kx,push=kz-kx*kx*inv,pull=-kz*inv;
      out0=vec4(lift.x*vec2(re.x,im.x),push.x*vec2(-im.x,re.x));
      out1=vec4(lift.y*vec2(re.y,im.y),push.y*vec2(-im.y,re.y));
      out2=vec4(pull.x*vec2(kz.x*re.x-kx.x*im.x,kz.x*im.x+kx.x*re.x),
                pull.y*vec2(kz.y*re.y-kx.y*im.y,kz.y*im.y+kx.y*re.y));
    }`)
  const butterfly = pass(three, `
    ${stockham}
    vec4 turn2(vec4 v, vec2 w){return vec4(turn(v.xy,w),turn(v.zw,w));}
    vec4 merge(highp sampler2D map, ivec2 a, ivec2 d, vec2 w, vec2 w2){
      vec4 even=texelFetch(map,a,0)+turn2(texelFetch(map,a+2*d,0),w2);
      vec4 odd=texelFetch(map,a+d,0)+turn2(texelFetch(map,a+3*d,0),w2);
      return even+turn2(odd,w);
    }
    void main(){
      ivec2 a,d;
      vec2 w=stage(a,d);
      vec2 w2=vec2(w.x*w.x-w.y*w.y,2.*w.x*w.y);
      out0=merge(in0,a,d,w,w2);
      out1=merge(in1,a,d,w,w2);
      out2=merge(in2,a,d,w,w2);
    }`)
  const settle = pass('left', `
    uniform highp sampler2D before;
    uniform vec2 reach;
    uniform float dt;
    void main(){
      vec2 p=(gl_FragCoord.xy-.5)*${tiles[0] / (4 * n)};
      vec2 far=p/${tiles[0].toFixed(1)}+${0.5 / n},near=p/${tiles[1].toFixed(1)}+${0.5 / n};
      vec4 swell=textureLod(in0,far,0.);
      vec3 bend=reach.x*vec3(swell.a,textureLod(in2,far,0.).rg)
               +reach.y*vec3(textureLod(in1,near,0.).a,textureLod(in2,near,0.).ba);
      float area=(1.+bend.x)*(1.+bend.y)-bend.z*bend.z;
      float amount=clamp((${breaking}-area)/${softness},0.,1.);
      float rate=amount*${gather.toFixed(1)}+${1 / lifetime};
      float settled=amount*${gather.toFixed(1)}/rate;
      left=vec4(swell.rgb,mix(settled,texelFetch(before,ivec2(gl_FragCoord.xy),0).a,exp(-rate*dt)));
    }`)
  const draw = (mesh: T.Mesh, target: T.WebGLRenderTarget) => {
    renderer.setRenderTarget(target)
    renderer.render(mesh, camera)
  }
  const feed = (target: T.WebGLRenderTarget) => {
    u.in0.value = target.textures[0]
    u.in1.value = target.textures[1]
    u.in2.value = target.textures[2]
  }
  const field: SeaField = {
    long: drift[0].texture, short,
    reseed() { seed.needsUpdate = true },
    update(time, dt, reach) {
      const old = renderer.getRenderTarget(), clear = renderer.autoClear
      u.clock.value = time % cycle
      try {
        renderer.autoClear = false
        draw(advance, a)
        let source = a
        for (let axis = 0; axis < 2; axis++) {
          u.vertical.value = axis !== 0
          for (let stride = 4; stride <= n; stride *= 4) {
            u.subsize.value = stride
            feed(source)
            const next = stride === n && axis === 1 ? result : source === a ? b : a
            draw(butterfly, next)
            source = next
          }
        }
        feed(result)
        u.before.value = drift[0].texture
        u.reach.value.set(reach[0], reach[1])
        u.dt.value = dt
        draw(settle, drift[1])
        drift.reverse()
        field.long = drift[0].texture
      } finally {
        renderer.autoClear = clear
        renderer.setRenderTarget(old)
      }
    },
    dispose() {
      for (const mesh of [advance, butterfly, settle]) (mesh.material as T.Material).dispose()
      for (const owned of [quad, seed, rates, a, b, result, ...drift]) owned.dispose()
    },
  }
  return field
}

const patch = 128
export function portableField(seeds: Float32Array, anisotropy = 1): SeaField {
  const map = (width: number) => {
    const texture = new T.DataTexture(new Uint16Array(4 * width * width), width, width, T.RGBAFormat, T.HalfFloatType)
    texture.wrapS = texture.wrapT = T.RepeatWrapping
    texture.magFilter = T.LinearFilter
    texture.anisotropy = anisotropy
    const base = new Float32Array(4 * width * width)
    return { texture, base, write: mipWriter(texture, base) }
  }
  const long = map(patch), short = map(n)
  const grids = [0, 1].map(() => [0, 1, 2].map(() => new Float64Array(2 * size)))
  const spectrum = new Float64Array(2 * half.length)
  const spots = half.map(w => [2 * (reverse(w.x) + n * reverse(w.z)), 2 * (reverse(-w.x) + n * reverse(-w.z))])
  function put(band: number, at: number, kx: number, kz: number, k: number, re: number, im: number) {
    const [f, g, h] = grids[band]
    const lift = 1 - kx, push = kz - kx * kx / k, pull = -kz / k
    f[at] = lift * re
    f[at + 1] = lift * im
    g[at] = -push * im
    g[at + 1] = push * re
    h[at] = pull * (kz * re - kx * im)
    h[at + 1] = pull * (kz * im + kx * re)
  }
  // Where each texel of the long map falls between the texels of either tile, on one axis.
  const taps = tiles.map(length => Array.from({ length: patch }, (_, i) => {
    const u = i * (tiles[0] / patch) * n / length, a = Math.floor(u)
    return { a: a & mask, b: (a + 1) & mask, t: u - a }
  }))
  let nw = 0, ne = 0, sw = 0, se = 0, a = 0, b = 0, c = 0, d = 0
  type Tap = { a: number; b: number; t: number }
  function tap(p: Tap, q: Tap) {
    nw = 2 * (q.a * n + p.a)
    ne = 2 * (q.a * n + p.b)
    sw = 2 * (q.b * n + p.a)
    se = 2 * (q.b * n + p.b)
    a = (1 - p.t) * (1 - q.t)
    b = p.t * (1 - q.t)
    c = (1 - p.t) * q.t
    d = p.t * q.t
  }
  const read = (f: Float64Array, part: number) => a * f[nw + part] + b * f[ne + part] + c * f[sw + part] + d * f[se + part]
  return {
    long: long.texture, short: short.texture,
    reseed() {},
    update(time, dt, reach) {
      motion(seeds, time, spectrum)
      for (const band of grids) for (const f of band) f.fill(0)
      half.forEach((w, i) => {
        const re = spectrum[2 * i], im = spectrum[2 * i + 1]
        put(w.band, spots[i][0], w.kx, w.kz, w.k, re, im)
        put(w.band, spots[i][1], -w.kx, -w.kz, w.k, re, -im)
      })
      for (const band of grids) for (const f of band) {
        transform(f, 2, 2 * n)
        transform(f, 2 * n, 2)
      }
      const [[f, g, h], [fine]] = grids
      for (let i = 0; i < size; i++) {
        short.base[4 * i] = fine[2 * i]
        short.base[4 * i + 1] = fine[2 * i + 1]
        short.base[4 * i + 2] = grids[1][1][2 * i]
        short.base[4 * i + 3] = grids[1][1][2 * i + 1]
      }
      short.write()
      for (let j = 0, k = 0; j < patch; j++)
        for (let i = 0; i < patch; i++, k += 4) {
          tap(taps[0][i], taps[0][j])
          long.base[k] = read(f, 0)
          long.base[k + 1] = read(f, 1)
          long.base[k + 2] = read(g, 0)
          let x = reach[0] * read(g, 1), z = reach[0] * read(h, 0), cross = reach[0] * read(h, 1)
          tap(taps[1][i], taps[1][j])
          x += reach[1] * read(grids[1][1], 1)
          z += reach[1] * read(grids[1][2], 0)
          cross += reach[1] * read(grids[1][2], 1)
          long.base[k + 3] = foamAfter(long.base[k + 3], breakAmount((1 + x) * (1 + z) - cross * cross), dt)
        }
      long.write()
    },
    dispose() {
      long.texture.dispose()
      short.texture.dispose()
    },
  }
}

export const seaField = (renderer: T.WebGLRenderer, seeds: Float32Array) =>
  drawsFloats(renderer) ? gpuField(renderer, seeds)
    : portableField(seeds, Math.min(4, renderer.capabilities.getMaxAnisotropy()))
