// Sierra Water v1.2.0, Rehan and contributors (MIT, see CREDITS.md).
import * as T from 'three'
import { smooth } from '../../land'

function rand(seed: number) {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let v = Math.imul(s ^ (s >>> 15), 1 | s)
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v)
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296
  }
}
// Two independent finite-fetch wave bands. World wavelengths are in metres.
// The spectrum follows a directional k^-4 tail, a soft low-k cutoff and a
// short-wave cap. The variance parameter is RMS surface slope (dimensionless).
// These are art-directed inland wind conditions, not measured wind speeds.
export const periods = [26.4, 5.82]
export const waveBands = [
  { length: periods[0], peak: 4.6, heading: 0.48, spread: 3.9, rms: 0.081 },
  { length: periods[1], peak: 0.96, heading: 0.26, spread: 2.25, rms: 0.051 },
]
const tau = 2 * Math.PI,
  cutoff = 0.45
export const dispersion = (k: number) => Math.sqrt(9.81 * k + 0.000074 * k ** 3)
export const spatialFrequency = (i: number, n: number) => (i < n / 2 ? i : i - n)

// Both bands use the long sea's peak for direction. The second band
// resolves the short tail while keeping its own radial energy spectrum.
const peakK = tau / waveBands[0].peak,
  peakRate = dispersion(peakK)
// Match the integrated power of max(cos(theta),0)^spread. Integrate one
// quadrant once at startup. Divide by sqrt(2*pi) for each Gaussian.
const branchMass = waveBands.map(({ spread }) => {
  const step = Math.PI / 1024
  let sum = 0
  for (let i = 0; i < 512; i++) sum += Math.cos((i + 0.5) * step) ** spread
  return (sum * step) / Math.sqrt(tau)
})

// Directional density relative to the band heading. The existing peak and
// return lobe survive. Shorter waves turn either side of the wind, using
// the wrapped pair in Grainger et al. (2023), Eq. 2.4 and Appendix A.
// The crossfade, finite split and widths are art-directed for this lake.
export function windSpread(ca: number, k: number, band: number) {
  const { spread } = waveBands[band]
  let forward = Math.max(0, ca) ** spread
  const weight = smooth(1.15, 2.75, k / peakK)
  if (weight > 0) {
    const inv = peakRate / dispersion(k)
    // At 45 degrees the pair contributes equal along- and crosswind
    // slope variance. Wider angles would make crosswind slopes dominate.
    const angle = Math.min(Math.PI / 4, 2 * Math.exp(-2.12 * inv))
    const width = 0.43 - (0.145 / 3) * (4 * inv * inv - inv ** 8)
    const theta = Math.acos(Math.min(1, Math.max(-1, ca)))
    const a = (theta - angle) / width,
      b = (theta + angle) / width
    const c = (theta + angle - tau) / width // nearest wrap on [0,pi]
    const pair =
      ((Math.exp(-0.5 * a * a) + Math.exp(-0.5 * b * b) + Math.exp(-0.5 * c * c)) * branchMass[band]) / width
    forward += weight * (pair - forward)
  }
  return 0.012 + 0.96 * forward + 0.08 * Math.max(0, -ca) ** (spread * 0.53)
}

export function waveSeeds(n: number, fromLake = false) {
  const data = new Float32Array(4 * n * n),
    random = rand(3847103)
  const sign = fromLake ? -1 : 1
  waveBands.forEach(({ length, peak, heading, rms }, band) => {
    const step = length / n,
      frequency = tau / length,
      kp = tau / peak
    let slopeVariance = 0
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = spatialFrequency(i, n),
          z = spatialFrequency(j, n)
        const m = Math.hypot(x, z)
        if (!m || m >= n * cutoff) continue
        const k = frequency * m,
          ca = (sign * (Math.cos(heading) * z + Math.sin(heading) * x)) / m
        const directional = windSpread(ca, k, band)
        // The two bands overlap gently. Suppress the high-frequency edge
        // before the Nyquist limit, where differences underresolve the slope.
        const taper = 1 - smooth(0.24, cutoff, m / n)
        const density = (directional * taper * taper * Math.exp(-1.28 * (kp / k) ** 2)) / k ** 4
        const amp = Math.sqrt(-2 * Math.log(Math.max(1e-7, random())) * density)
        const phase = tau * random(),
          idx = 4 * (i + j * n) + 2 * band
        data[idx] = amp * Math.cos(phase)
        data[idx + 1] = amp * Math.sin(phase)
        const dx = Math.sin((tau * x) / n) / step,
          dz = Math.sin((tau * z) / n) / step
        slopeVariance += 0.5 * amp * amp * (dx * dx + dz * dz)
      }
    const factor = rms / Math.sqrt(slopeVariance)
    for (let i = band * 2; i < data.length; i += 4) {
      data[i] *= factor
      data[i + 1] *= factor
    }
  })
  return data
}

// The two directional distributions share the same random phases at k.
// Their cross term therefore survives time averaging. Use the same centred
// differences as waveSeeds. The common 1/(2 step²) cancels in the ratio.
function slopeCorrelation(a: Float32Array, b: Float32Array, n: number, band: number) {
  let aa = 0,
    ab = 0,
    bb = 0
  const d = Float64Array.from({ length: n }, (_, i) => Math.sin((tau * spatialFrequency(i, n)) / n) ** 2)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = 4 * (i + j * n) + 2 * band,
        w = d[i] + d[j]
      aa += w * (a[k] * a[k] + a[k + 1] * a[k + 1])
      ab += w * (a[k] * b[k] + a[k + 1] * b[k + 1])
      bb += w * (b[k] * b[k] + b[k + 1] * b[k + 1])
    }
  return ab / Math.sqrt(aa * bb)
}
const gain = (back: number, rho: number) => 1 / Math.sqrt(1 - 2 * back * (1 - back) * (1 - rho))

export const fftSize = 64
const n = fftSize,
  size = n * n,
  mask = n - 1

function directions() {
  const seeds = waveSeeds(n),
    lake = waveSeeds(n, true)
  const rho = periods.map((_, band) => slopeCorrelation(seeds, lake, n, band))
  return { seeds, lake, rho }
}

// Fuse two radix-2 Stockham stages. In the second stage the two source
// indices are n/2 apart, so their first-stage twiddles coincide. Fetch
// four quarter-spaced entries and calculate the shared rotation once.
export const stockham = /* glsl */ `
    uniform int subsize;
    uniform bool vertical;
    vec2 turn(vec2 x, vec2 w){
      return x*w.x+vec2(-x.y,x.x)*w.y;
    }
    // Set the first fetch and the step to the next. Return the rotation.
    vec2 stage(out ivec2 a, out ivec2 d){
      ivec2 p=ivec2(gl_FragCoord.xy);
      int i=vertical?p.y:p.x;
      ivec2 axis=vertical?ivec2(0,1):ivec2(1,0);
      // Every Stockham span is a power of two. Removing the two
      // quadrant bits leaves the index of the first fetch.
      int mask=(subsize>>2)-1;
      int j=((i>>2)&~mask)|(i&mask);
      a=vertical?ivec2(p.x,j):ivec2(j,p.y);
      d=axis*${n / 4};
      float phase=6.283185307179586*float(i&(subsize-1))/float(subsize);
      return vec2(cos(phase),sin(phase));
    }`

// The two independent travelling-wave fields are real after projection.
// Pack them as the real and imaginary parts of one complex Stockham FFT.
function gpuSpectrum(renderer: T.WebGLRenderer) {
  const { seeds, lake, rho } = directions()
  const init = new T.DataTexture(seeds, n, n, T.RGBAFormat, T.FloatType)
  const reverse = new T.DataTexture(lake, n, n, T.RGBAFormat, T.FloatType)
  init.needsUpdate = reverse.needsUpdate = true
  // Accumulating every butterfly in half precision introduced a small
  // systematic loss in low waves. Keep the two tiny scratch targets in
  // float32 and round just once to a filterable half-float height field.
  const scratch = (type: T.TextureDataType = T.FloatType) =>
    new T.WebGLRenderTarget(n, n, {
      depthBuffer: false,
      type,
      format: T.RGFormat,
      minFilter: T.NearestFilter,
      magFilter: T.NearestFilter,
      wrapS: T.RepeatWrapping,
      wrapT: T.RepeatWrapping,
    })
  const result = scratch(T.HalfFloatType),
    a = scratch(),
    b = scratch()
  result.texture.magFilter = T.LinearFilter
  result.texture.minFilter = T.LinearFilter
  const gradients = new T.WebGLRenderTarget(n, n, {
    depthBuffer: false,
    type: T.HalfFloatType,
    wrapS: T.RepeatWrapping,
    wrapT: T.RepeatWrapping,
    minFilter: T.LinearMipmapLinearFilter,
    generateMipmaps: true,
  })
  gradients.texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
  const camera = new T.Camera(),
    quad = new T.PlaneGeometry(2, 2)
  const u = {
    seed: { value: init },
    lake: { value: reverse },
    blend: { value: new T.Vector3(0, 1, 1) },
    clock: { value: 0 },
    inputMap: { value: null as T.Texture | null },
    vertical: { value: false },
    lengthPair: { value: new T.Vector2(...periods) },
    subsize: { value: 2 },
  }
  function pass(code: string) {
    const material = new T.ShaderMaterial({
      uniforms: u,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `const int n=${n};
        const float tau=6.283185307179586;
        uniform highp sampler2D seed, inputMap;
        uniform float clock;
        uniform vec2 lengthPair;
        ${code}`,
    })
    const mesh = new T.Mesh(quad, material)
    mesh.frustumCulled = false
    return mesh
  }
  const advance = pass(`
    uniform highp sampler2D lake;
    uniform vec3 blend;
    vec4 amplitude(ivec2 k){
      vec4 a=texelFetch(seed,k,0);
      if(blend.x>0.)a=mix(a,texelFetch(lake,k,0),blend.x)*blend.yyzz;
      return a;
    }
    void main(){
      ivec2 uv0=ivec2(gl_FragCoord.xy);
      vec2 modes=vec2((uv0+ivec2(n/2))%n-ivec2(n/2));
      // The same circular support as waveSeeds. Skip the seed
      // lookups and phase rotation where both amplitudes are zero.
      if(dot(modes,modes)>=${(n * cutoff) ** 2}){
        gl_FragColor=vec4(0.,0.,0.,1.);
        return;
      }
      vec2 k=(tau*length(modes))/lengthPair;
      vec2 omega=sqrt(9.81*k+.000074*k*k*k);
      // For each band H(k)=.5*(A(k,t)+conj(A(-k,t))). Each pair
      // shares a dispersion rate but the two directions keep independent
      // seeds. Packing after projection preserves both real wave fields.
      vec4 a=amplitude(uv0),b=amplitude((ivec2(n)-uv0)%n);
      vec2 c=cos(omega*clock),s=sin(omega*clock);
      vec2 re=.5*((a.xz+b.xz)*c+(a.yw+b.yw)*s);
      vec2 im=.5*((a.yw-b.yw)*c-(a.xz-b.xz)*s);
      gl_FragColor=vec4(re.x-im.y,im.x+re.y,0.,1.);
    }`)
  const butterfly = pass(`
    ${stockham}
    void main(){
      ivec2 a,d;
      vec2 w=stage(a,d);
      vec2 w2=vec2(w.x*w.x-w.y*w.y,2.*w.x*w.y);
      vec2 even=texelFetch(inputMap,a,0).rg+turn(texelFetch(inputMap,a+2*d,0).rg,w2);
      vec2 odd=texelFetch(inputMap,a+d,0).rg+turn(texelFetch(inputMap,a+3*d,0).rg,w2);
      gl_FragColor=vec4(even+turn(odd,w),0.,1.);
    }`)
  const derivatives = pass(`
    vec2 h(ivec2 q){return texelFetch(inputMap,(q+ivec2(n))%n,0).rg;}
    void main(){
      ivec2 p=ivec2(gl_FragCoord.xy),d=ivec2(1,0);
      vec2 dx=h(p-d)-h(p+d);
      vec2 dz=h(p-d.yx)-h(p+d.yx);
      vec2 k=1.1*float(n)/lengthPair;
      gl_FragColor=.5+vec4(dx.x,dz.x,dx.y,dz.y)*k.xxyy;
    }`)
  const draw = (mesh: T.Mesh, target: T.WebGLRenderTarget) => {
    renderer.setRenderTarget(target)
    renderer.render(mesh, camera)
  }
  let last = NaN,
    lastBack = 0
  function update(time: number, back = 0) {
    if (back === lastBack && time - last < 0.006 && time >= last) return

    const old = renderer.getRenderTarget(),
      clear = renderer.autoClear
    u.clock.value = time
    // Either settled direction costs just the original two seed reads.
    u.seed.value = back === 1 ? reverse : init
    u.blend.value.set(back === 1 ? 0 : back, gain(back, rho[0]), gain(back, rho[1]))
    try {
      // Every pass overwrites the entire attachment.
      renderer.autoClear = false
      draw(advance, a)
      let source = a
      for (let axis = 0; axis < 2; axis++) {
        u.vertical.value = axis !== 0
        for (let stride = 4; stride <= n; stride *= 4) {
          u.subsize.value = stride
          u.inputMap.value = source.texture
          const dest = stride === n && axis === 1 ? result : source === a ? b : a
          draw(butterfly, dest)
          source = dest
        }
      }
      u.inputMap.value = result.texture
      draw(derivatives, gradients)
      last = time
      lastBack = back
    } finally {
      renderer.autoClear = clear
      renderer.setRenderTarget(old)
    }
  }

  function dispose() {
    for (const pass of [advance, butterfly, derivatives]) pass.material.dispose()
    for (const resource of [quad, init, reverse, a, b, result, gradients]) resource.dispose()
  }
  return { texture: gradients.texture, update, dispose }
}

// The alternate 64² spectral path uses ordinary sampled textures. WebGL 2
// can filter binary16 even when the device cannot draw into a float target.
// Reverse the three base-four digits while scattering frequency pairs.
// Each axis then needs three in-place radix-four stages in natural order.
export const reverse = (i: number) => ((i & 3) << 4) | (i & 12) | ((i >> 4) & 3)

function twiddles() {
  const w = new Float64Array((n / 4) * 6)
  for (let k = 0; k < n / 4; k++)
    for (let p = 1; p <= 3; p++) {
      const a = (tau * k * p) / n,
        i = 6 * k + 2 * (p - 1)
      w[i] = Math.cos(a)
      w[i + 1] = Math.sin(a)
    }
  return w
}
const turns = twiddles()

// Positive-exponent transform. Keep the sum unscaled as in the shader.
export function transform(f: Float64Array, step: number, line: number) {
  for (let row = 0; row < n; row++) {
    const start = row * line,
      end = start + n * step
    // A length-four butterfly needs three complex twiddle factors.
    // The 16- and 4-point stages use a subset of the 64-point table.
    for (let group = 1; group < n; group *= 4) {
      const stride = group * step,
        delta = turns.length / group
      for (let base = start; base < end; base += 4 * stride) {
        for (let k = 0, a = base; k < turns.length; k += delta, a += step) {
          const b = a + stride,
            c = b + stride,
            d = c + stride
          const br = f[b] * turns[k] - f[b + 1] * turns[k + 1],
            bi = f[b] * turns[k + 1] + f[b + 1] * turns[k]
          const cr = f[c] * turns[k + 2] - f[c + 1] * turns[k + 3],
            ci = f[c] * turns[k + 3] + f[c + 1] * turns[k + 2]
          const dr = f[d] * turns[k + 4] - f[d + 1] * turns[k + 5],
            di = f[d] * turns[k + 5] + f[d + 1] * turns[k + 4]
          const er = f[a] + cr,
            ei = f[a + 1] + ci,
            fr = f[a] - cr,
            fi = f[a + 1] - ci
          const or = br + dr,
            oi = bi + di,
            gr = br - dr,
            gi = bi - di
          f[a] = er + or
          f[a + 1] = ei + oi
          f[c] = er - or
          f[c + 1] = ei - oi
          f[b] = fr - gi
          f[b + 1] = fi + gr
          f[d] = fr + gi
          f[d + 1] = fi - gr
        }
      }
    }
  }
}

// Frequencies k and -k share a dispersion rate. Store half the lattice
// grouped by squared radius, with a single rotation per shell and band.
function plan(seeds: Float32Array, lake: Float32Array, rho: number[]) {
  const layers: number[][] = []
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const index = i + j * n,
        other = (-i & mask) + (-j & mask) * n
      // Both bands and directions use the same radial support.
      if (other <= index || !(seeds[4 * index] || seeds[4 * index + 1])) continue
      const r = spatialFrequency(i, n) ** 2 + spatialFrequency(j, n) ** 2
      ;(layers[r] ??= []).push(index)
    }
  const shells: { end: number; long: number; short: number }[] = [],
    coords: number[] = [],
    pairs: number[] = []
  for (let r = 1; r < layers.length; r++) {
    if (!layers[r]) continue
    for (const index of layers[r]) {
      const x = index & mask,
        z = Math.floor(index / n)
      coords.push(2 * (reverse(x) + n * reverse(z)), 2 * (reverse(-x) + n * reverse(-z)))
      const i = 4 * index,
        j = 4 * ((-x & mask) + n * (-z & mask))
      // Project the two independent travelling directions onto one
      // Hermitian pair with H(k)=.5*(A(k,t)+conj(A(-k,t))).
      for (const seed of [seeds, lake])
        for (let b = 0; b < 4; b += 2) {
          const p = i + b,
            q = j + b
          pairs.push(
            0.5 * (seed[p] + seed[q]),
            0.5 * (seed[p + 1] + seed[q + 1]),
            0.5 * (seed[p + 1] - seed[q + 1]),
            0.5 * (seed[q] - seed[p]),
          )
        }
    }
    const k = tau * Math.sqrt(r)
    shells.push({ end: coords.length, long: dispersion(k / periods[0]), short: dispersion(k / periods[1]) })
  }
  const indices = new Uint16Array(coords),
    modes = new Float64Array(pairs)
  return function project(f: Float64Array, t: number, back: number) {
    f.fill(0)
    const g = gain(back, rho[0]),
      h = gain(back, rho[1])
    let index = 0,
      p = 0
    for (let i = 0; i < shells.length; i++) {
      const { end, long, short } = shells[i]
      const c = Math.cos(t * long) * g,
        s = Math.sin(t * long) * g
      const u = Math.cos(t * short) * h,
        v = Math.sin(t * short) * h
      for (; index < end; p += 16) {
        const a = indices[index++],
          b = indices[index++]
        const x = c * modes[p] + s * modes[p + 1],
          y = c * modes[p + 2] + s * modes[p + 3]
        const z = u * modes[p + 4] + v * modes[p + 5],
          w = u * modes[p + 6] + v * modes[p + 7]
        const h0 = x + back * (c * modes[p + 8] + s * modes[p + 9] - x)
        const h1 = y + back * (c * modes[p + 10] + s * modes[p + 11] - y)
        const h2 = z + back * (u * modes[p + 12] + v * modes[p + 13] - z)
        const h3 = w + back * (u * modes[p + 14] + v * modes[p + 15] - w)
        // H_long + i H_short. One complex inverse FFT yields two heights.
        f[a] = h0 - h3
        f[a + 1] = h1 + h2
        f[b] = h0 + h3
        f[b + 1] = h2 - h1
      }
    }
  }
}

// Use native binary16 conversion when available, including in software WebGL.
type HalfArrayCtor = new (buffer: ArrayBufferLike) => {
  set(values: ArrayLike<number>): void
  readonly length: number
  [i: number]: number
}
const halfArrayCtor = () => (globalThis as { Float16Array?: HalfArrayCtor }).Float16Array
type Samples = Float32Array | Float64Array
export function packer(data: Uint16Array) {
  const HalfArray = halfArrayCtor()
  if (HalfArray) {
    const half = new HalfArray(data.buffer)
    return (f: Samples) => half.set(f)
  }
  return (f: Samples) => {
    for (let i = 0; i < f.length; i++) data[i] = T.DataUtils.toHalfFloat(f[i])
  }
}

// Supply each mip explicitly, so filtering a half-float map never requires
// float renderability.
export function mipWriter(texture: T.DataTexture, base: Float32Array) {
  const n = texture.image.width
  const mips: { width: number; values: Float32Array; write: (values: Samples) => void }[] = []
  const levels: T.CompressedTextureMipmap[] = []
  for (let width = n; width >= 1; width >>= 1) {
    const data = width === n ? (texture.image.data as Uint16Array) : new Uint16Array(width * width * 4)
    levels.push({ width, height: width, data })
    mips.push({ width, values: width === n ? base : new Float32Array(data.length), write: packer(data) })
  }
  texture.mipmaps = levels
  texture.minFilter = T.LinearMipmapLinearFilter
  return () => {
    mips[0].write(base)
    for (let i = 1; i < mips.length; i++) {
      const src = mips[i - 1].values,
        { width, values, write } = mips[i]
      const step = 8 * width
      let k = 0
      for (let y = 0; y < width; y++)
        for (let x = 0; x < width; x++) {
          const a = 2 * y * step + 8 * x
          for (let j = a; j < a + 4; j++)
            values[k++] = 0.25 * (src[j] + src[j + 4] + src[j + step] + src[j + step + 4])
        }
      write(values)
    }
    texture.needsUpdate = true
  }
}

// Mirror the centred differences and channel order of the GPU.
function writeSurface(texture: T.DataTexture) {
  // The GPU rounds both heights to RG16F before differentiating.
  const HalfArray = halfArrayCtor()
  const heights = new Uint16Array(2 * size),
    packHeights = packer(heights)
  const rounded = HalfArray ? new HalfArray(heights.buffer) : null
  const slope = new Float32Array(4 * size)
  const write = mipWriter(texture, slope)
  const long = (1.1 * n) / periods[0],
    short = (1.1 * n) / periods[1]
  return (f: Float64Array) => {
    packHeights(f)
    if (rounded) f.set(rounded)
    else for (let i = 0; i < f.length; i++) f[i] = T.DataUtils.fromHalfFloat(heights[i])
    for (let index = 0; index < size; index++) {
      const x = index & mask,
        p = index * 2
      const a = x === 0 ? p + 2 * mask : p - 2,
        b = x === mask ? p - 2 * mask : p + 2
      const c = (p - 2 * n) & (2 * size - 1),
        d = (p + 2 * n) & (2 * size - 1)
      slope[2 * p] = 0.5 + long * (f[a] - f[b])
      slope[2 * p + 1] = 0.5 + long * (f[c] - f[d])
      slope[2 * p + 2] = 0.5 + short * (f[a + 1] - f[b + 1])
      slope[2 * p + 3] = 0.5 + short * (f[c + 1] - f[d + 1])
    }
    write()
  }
}

export function createPortableSpectrum(renderer?: Pick<T.WebGLRenderer, 'capabilities'>) {
  const { seeds, lake, rho } = directions()
  const project = plan(seeds, lake, rho)
  const f = new Float64Array(size * 2)
  const texture = new T.DataTexture(new Uint16Array(size * 4), n, n, T.RGBAFormat, T.HalfFloatType)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.magFilter = T.LinearFilter
  texture.anisotropy = Math.min(4, renderer?.capabilities.getMaxAnisotropy() ?? 1)
  const publish = writeSurface(texture)
  let last = NaN,
    lastBack = 0
  function update(time: number, back = 0) {
    if (back === lastBack && time - last < 0.006 && time >= last) return
    project(f, time, back)
    transform(f, 2, 2 * n)
    transform(f, 2 * n, 2)
    publish(f)
    last = time
    lastBack = back
  }
  return { texture, update, dispose: () => texture.dispose() }
}

export function drawsFloats(renderer: T.WebGLRenderer) {
  if (
    renderer.extensions.has('EXT_color_buffer_float') &&
    !/HeadlessChrome/i.test(globalThis.navigator?.userAgent ?? '')
  ) {
    const gl = renderer.getContext()
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    const device = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
    if (!/swiftshader|llvmpipe|softpipe|software|headless/i.test(device)) return true
  }
  return false
}

export const createSpectrum = (renderer: T.WebGLRenderer) =>
  drawsFloats(renderer) ? gpuSpectrum(renderer) : createPortableSpectrum(renderer)
