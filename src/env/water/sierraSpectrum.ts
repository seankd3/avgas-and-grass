// Sierra Water v1.2.0, Rehan and contributors (MIT, see CREDITS.md).
// WebGPU Compute Shader Stockham Radix-4 FFT wave spectrum (zero CPU fallback on WebGPU).
import * as T from 'three'
import { StorageBufferAttribute, StorageTexture, type WebGPURenderer } from 'three/webgpu'
import {
  cos,
  dot,
  float,
  Fn,
  If,
  instanceIndex,
  int,
  length,
  mix,
  sin,
  sqrt,
  storage,
  textureStore,
  uniform,
  uvec2,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { smooth } from '../../land'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any

function rand(seed: number) {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let v = Math.imul(s ^ (s >>> 15), 1 | s)
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v)
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296
  }
}

export const periods = [26.4, 5.82]
export const waveBands = [
  { length: periods[0], peak: 4.6, heading: 0.48, spread: 3.9, rms: 0.081 },
  { length: periods[1], peak: 0.96, heading: 0.26, spread: 2.25, rms: 0.051 },
]
const tau = 2 * Math.PI
const cutoff = 0.45
export const dispersion = (k: number) => Math.sqrt(9.81 * k + 0.000074 * k ** 3)
export const spatialFrequency = (i: number, n: number) => (i < n / 2 ? i : i - n)

const peakK = tau / waveBands[0].peak
const peakRate = dispersion(peakK)
const branchMass = waveBands.map(({ spread }) => {
  const step = Math.PI / 1024
  let sum = 0
  for (let i = 0; i < 512; i++) sum += Math.cos((i + 0.5) * step) ** spread
  return (sum * step) / Math.sqrt(tau)
})

export function windSpread(ca: number, k: number, band: number) {
  const { spread } = waveBands[band]
  let forward = Math.max(0, ca) ** spread
  const weight = smooth(1.15, 2.75, k / peakK)
  if (weight > 0) {
    const inv = peakRate / dispersion(k)
    const angle = Math.min(Math.PI / 4, 2 * Math.exp(-2.12 * inv))
    const width = 0.43 - (0.145 / 3) * (4 * inv * inv - inv ** 8)
    const theta = Math.acos(Math.min(1, Math.max(-1, ca)))
    const a = (theta - angle) / width
    const b = (theta + angle) / width
    const c = (theta + angle - tau) / width
    const pair =
      ((Math.exp(-0.5 * a * a) + Math.exp(-0.5 * b * b) + Math.exp(-0.5 * c * c)) * branchMass[band]) / width
    forward += weight * (pair - forward)
  }
  return 0.012 + 0.96 * forward + 0.08 * Math.max(0, -ca) ** (spread * 0.53)
}

export function waveSeeds(n: number, fromLake = false) {
  const data = new Float32Array(4 * n * n)
  const random = rand(3847103)
  const sign = fromLake ? -1 : 1
  waveBands.forEach(({ length: bandLen, peak, heading, rms }, band) => {
    const step = bandLen / n
    const frequency = tau / bandLen
    const kp = tau / peak
    let slopeVariance = 0
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = spatialFrequency(i, n)
        const z = spatialFrequency(j, n)
        const m = Math.hypot(x, z)
        if (!m || m >= n * cutoff) continue
        const k = frequency * m
        const ca = (sign * (Math.cos(heading) * z + Math.sin(heading) * x)) / m
        const directional = windSpread(ca, k, band)
        const taper = 1 - smooth(0.24, cutoff, m / n)
        const density = (directional * taper * taper * Math.exp(-1.28 * (kp / k) ** 2)) / k ** 4
        const amp = Math.sqrt(-2 * Math.log(Math.max(1e-7, random())) * density)
        const phase = tau * random()
        const idx = 4 * (i + j * n) + 2 * band
        data[idx] = amp * Math.cos(phase)
        data[idx + 1] = amp * Math.sin(phase)
        const dx = Math.sin((tau * x) / n) / step
        const dz = Math.sin((tau * z) / n) / step
        slopeVariance += 0.5 * amp * amp * (dx * dx + dz * dz)
      }
    }
    const factor = rms / Math.sqrt(slopeVariance)
    for (let i = band * 2; i < data.length; i += 4) {
      data[i] *= factor
      data[i + 1] *= factor
    }
  })
  return data
}

function slopeCorrelation(a: Float32Array, b: Float32Array, n: number, band: number) {
  let aa = 0
  let ab = 0
  let bb = 0
  const d = Float64Array.from({ length: n }, (_, i) => Math.sin((tau * spatialFrequency(i, n)) / n) ** 2)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = 4 * (i + j * n) + 2 * band
      const w = d[i] + d[j]
      aa += w * (a[k] * a[k] + a[k + 1] * a[k + 1])
      ab += w * (a[k] * b[k] + a[k + 1] * b[k + 1])
      bb += w * (b[k] * b[k] + b[k + 1] * b[k + 1])
    }
  }
  return ab / Math.sqrt(aa * bb)
}

const gain = (back: number, rho: number) => 1 / Math.sqrt(1 - 2 * back * (1 - back) * (1 - rho))

const N = 64
const SIZE = N * N
const HALF = N / 2
const CUTOFF_SQ = (N * cutoff) ** 2

function directions() {
  const seeds = waveSeeds(N)
  const lake = waveSeeds(N, true)
  const rho = periods.map((_, band) => slopeCorrelation(seeds, lake, N, band))
  return { seeds, lake, rho }
}

/**
 * Pure WebGPU Compute Shader Stockham Radix-4 FFT wave spectrum.
 * Advances both wave bands in parallel in float32 storage buffers and publishes
 * analytical wave gradients directly into a filterable RGBA16F StorageTexture.
 */
export function createSpectrum(renderer: WebGPURenderer) {
  const { seeds, lake, rho } = directions()

  const seedBufAttr = new StorageBufferAttribute(seeds, 4)
  const lakeBufAttr = new StorageBufferAttribute(lake, 4)
  const pingAttr = new StorageBufferAttribute(new Float32Array(SIZE * 2), 2)
  const pongAttr = new StorageBufferAttribute(new Float32Array(SIZE * 2), 2)

  const seedStorage = storage(seedBufAttr, 'vec4', SIZE).toReadOnly()
  const lakeStorage = storage(lakeBufAttr, 'vec4', SIZE).toReadOnly()
  const pingStorage = storage(pingAttr, 'vec2', SIZE)
  const pongStorage = storage(pongAttr, 'vec2', SIZE)

  const gradients = new StorageTexture(N, N)
  gradients.type = T.HalfFloatType
  gradients.format = T.RGBAFormat
  gradients.wrapS = T.RepeatWrapping
  gradients.wrapT = T.RepeatWrapping
  gradients.minFilter = T.LinearMipmapLinearFilter
  gradients.magFilter = T.LinearFilter

  const uClock = uniform(0)
  const uBlend = uniform(new T.Vector3(0, 1, 1))
  const uLengthPair = uniform(new T.Vector2(...periods))

  const cmul = Fn(([x, w]: [Vec2Node, Vec2Node]) => {
    return vec2(x.x.mul(w.x).sub(x.y.mul(w.y)), x.x.mul(w.y).add(x.y.mul(w.x)))
  })

  // Stage 1: Advance dispersion phases in k-space and pack both real bands as complex (re0 - im1, im0 + re1)
  const advanceCompute = Fn(() => {
    const idx = instanceIndex
    const x = idx.mod(N)
    const y = idx.div(N)
    const mx = x.add(HALF).mod(N).toInt().sub(HALF).toFloat()
    const my = y.add(HALF).mod(N).toInt().sub(HALF).toFloat()
    const modes = vec2(mx, my)
    const out = vec2(0, 0).toVar()

    If(dot(modes, modes).lessThan(float(CUTOFF_SQ)), () => {
      const k = vec2(length(modes).mul(float(tau))).div(uLengthPair)
      const omega = sqrt(k.mul(9.81).add(k.mul(k).mul(k).mul(0.000074)))
      const oppX = int(N).sub(x.toInt()).mod(N).toUint()
      const oppY = int(N).sub(y.toInt()).mod(N).toUint()
      const oppIdx = oppY.mul(N).add(oppX)

      const a = seedStorage.element(idx).toVar()
      const b = seedStorage.element(oppIdx).toVar()
      If(uBlend.x.greaterThan(float(0)), () => {
        const scale = vec4(uBlend.y, uBlend.y, uBlend.z, uBlend.z)
        a.assign(mix(a, lakeStorage.element(idx), uBlend.x).mul(scale))
        b.assign(mix(b, lakeStorage.element(oppIdx), uBlend.x).mul(scale))
      })

      const c = cos(omega.mul(uClock))
      const s = sin(omega.mul(uClock))
      const aXZ = vec2(a.x, a.z)
      const bXZ = vec2(b.x, b.z)
      const aYW = vec2(a.y, a.w)
      const bYW = vec2(b.y, b.w)
      const re = aXZ.add(bXZ).mul(c).add(aYW.add(bYW).mul(s)).mul(0.5)
      const im = aYW.sub(bYW).mul(c).sub(aXZ.sub(bXZ).mul(s)).mul(0.5)
      out.assign(vec2(re.x.sub(im.y), im.x.add(re.y)))
    })
    pingStorage.element(idx).assign(out)
  })().compute(SIZE)

  // Stage 2: Fused Radix-4 Stockham butterfly passes (3 horizontal + 3 vertical for N=64)
  function makeButterfly(
    src: typeof pingStorage,
    dst: typeof pingStorage,
    subsize: number,
    vertical: boolean,
  ) {
    const maskVal = (subsize >> 2) - 1
    const quarter = N >> 2
    return Fn(() => {
      const idx = instanceIndex
      const px = idx.mod(N).toInt()
      const py = idx.div(N).toInt()
      const i = vertical ? py : px
      const high = i.shiftRight(2).bitAnd(int(~maskVal))
      const low = i.bitAnd(int(maskVal))
      const j = high.bitOr(low)

      const fetch = (step: number) => {
        const ax = vertical ? px : j.add(step * quarter)
        const ay = vertical ? j.add(step * quarter) : py
        return src.element(ay.mul(N).add(ax).toUint())
      }

      const phase = float(tau).mul(i.bitAnd(int(subsize - 1)).toFloat()).div(float(subsize))
      const w = vec2(cos(phase), sin(phase))
      const w2 = vec2(w.x.mul(w.x).sub(w.y.mul(w.y)), w.x.mul(w.y).mul(2))
      const even = fetch(0).add(cmul(fetch(2), w2))
      const odd = fetch(1).add(cmul(fetch(3), w2))
      dst.element(idx).assign(even.add(cmul(odd, w)))
    })().compute(SIZE)
  }

  // 6 fused radix-4 stages alternating ping <-> pong (ends in ping!)
  const butterflies = [
    makeButterfly(pingStorage, pongStorage, 4, false),
    makeButterfly(pongStorage, pingStorage, 16, false),
    makeButterfly(pingStorage, pongStorage, 64, false),
    makeButterfly(pongStorage, pingStorage, 4, true),
    makeButterfly(pingStorage, pongStorage, 16, true),
    makeButterfly(pongStorage, pingStorage, 64, true),
  ]

  // Stage 3: Centered surface slope gradients -> RGBA16F StorageTexture
  const derivativesCompute = Fn(() => {
    const idx = instanceIndex
    const px = idx.mod(N).toInt()
    const py = idx.div(N).toInt()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sampleH = (qx: any, qy: any) => {
      const wx = qx.add(N).mod(N).toUint()
      const wy = qy.add(N).mod(N).toUint()
      return pingStorage.element(wy.mul(N).add(wx))
    }
    const dx = sampleH(px.sub(1), py).sub(sampleH(px.add(1), py))
    const dz = sampleH(px, py.sub(1)).sub(sampleH(px, py.add(1)))
    const k = vec2(float(1.1 * N)).div(uLengthPair)
    const out = vec4(dx.x.mul(k.x), dz.x.mul(k.x), dx.y.mul(k.y), dz.y.mul(k.y)).add(0.5)
    textureStore(gradients, uvec2(px.toUint(), py.toUint()), out).toWriteOnly()
  })().compute(SIZE)

  // WebGPU orders the dispatches within a pass. Keep the same ping/pong
  // barriers without eight independent command submissions per frame.
  const stages = [advanceCompute, ...butterflies, derivativesCompute]
  let last = NaN
  let lastBack = 0

  function update(time: number, back = 0) {
    if (back === lastBack && time - last < 0.006 && time >= last) return
    uClock.value = time
    uBlend.value.set(back, gain(back, rho[0]), gain(back, rho[1]))
    renderer.compute(stages)
    last = time
    lastBack = back
  }

  function dispose() {
    for (const node of stages) node.dispose()
    gradients.dispose()
  }

  return { texture: gradients, update, dispose }
}

// Keep deterministic CPU spectrum helper ONLY for Node/Vitest unit tests that validate
// spectral slope variance and dispersion math without a GPU context.
export function createPortableSpectrum() {
  const { seeds, lake, rho } = directions()
  const mipmaps: { data: Uint16Array; width: number; height: number }[] = []
  for (let dim = N; dim >= 1; dim >>= 1) {
    mipmaps.push({ data: new Uint16Array(dim * dim * 4), width: dim, height: dim })
  }
  const texture = new T.DataTexture(mipmaps[0].data, N, N, T.RGBAFormat, T.HalfFloatType)
  texture.mipmaps = mipmaps as unknown as T.DataTexture['mipmaps']
  texture.generateMipmaps = false
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearMipmapLinearFilter
  const k = periods.map((p) => (1.1 * N) / p)
  const buf = new Float64Array(SIZE * 2)
  const omega = new Float64Array(SIZE * 2)
  const mipFloat = mipmaps.map((m) => new Float32Array(m.width * m.height * 4))
  let last = NaN
  let lastBack = 0
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const m = Math.hypot(spatialFrequency(i, N), spatialFrequency(j, N))
      const idx = 2 * (i + j * N)
      omega[idx] = dispersion((tau * m) / periods[0])
      omega[idx + 1] = dispersion((tau * m) / periods[1])
    }
  }
  const bitrev = Uint16Array.from({ length: N }, (_, i) => {
    let r = 0
    for (let b = 1; b < N; b <<= 1) {
      r = (r << 1) | (i & 1)
      i >>= 1
    }
    return r
  })
  function fft1d(data: Float64Array, stride: number, lineStride: number) {
    for (let line = 0; line < N; line++) {
      const base = line * lineStride
      for (let i = 0; i < N; i++) {
        const j = bitrev[i]
        if (j <= i) continue
        const a = base + i * stride
        const b = base + j * stride
        const tr = data[a], ti = data[a + 1]
        data[a] = data[b]; data[a + 1] = data[b + 1]
        data[b] = tr; data[b + 1] = ti
      }
      for (let size = 2; size <= N; size <<= 1) {
        const half = size >> 1
        const step = tau / size
        for (let start = 0; start < N; start += size) {
          for (let m = 0; m < half; m++) {
            const c = Math.cos(m * step), s = Math.sin(m * step)
            const u = base + (start + m) * stride
            const v = u + half * stride
            const vr = data[v] * c - data[v + 1] * s
            const vi = data[v] * s + data[v + 1] * c
            data[v] = data[u] - vr
            data[v + 1] = data[u + 1] - vi
            data[u] += vr
            data[u + 1] += vi
          }
        }
      }
    }
  }
  function update(time: number, back = 0) {
    if (back === lastBack && time - last < 0.006 && time >= last) return
    last = time
    lastBack = back
    const g0 = gain(back, rho[0]), g1 = gain(back, rho[1])
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const idx = i + j * N
        const oi = ((N - i) & (N - 1)) + ((N - j) & (N - 1)) * N
        const p = idx * 4, q = oi * 4
        const a0r = (seeds[p] + (lake[p] - seeds[p]) * back) * g0
        const a0i = (seeds[p + 1] + (lake[p + 1] - seeds[p + 1]) * back) * g0
        const a1r = (seeds[p + 2] + (lake[p + 2] - seeds[p + 2]) * back) * g1
        const a1i = (seeds[p + 3] + (lake[p + 3] - seeds[p + 3]) * back) * g1
        const b0r = (seeds[q] + (lake[q] - seeds[q]) * back) * g0
        const b0i = (seeds[q + 1] + (lake[q + 1] - seeds[q + 1]) * back) * g0
        const b1r = (seeds[q + 2] + (lake[q + 2] - seeds[q + 2]) * back) * g1
        const b1i = (seeds[q + 3] + (lake[q + 3] - seeds[q + 3]) * back) * g1
        const c0 = Math.cos(omega[2 * idx] * time), s0 = Math.sin(omega[2 * idx] * time)
        const c1 = Math.cos(omega[2 * idx + 1] * time), s1 = Math.sin(omega[2 * idx + 1] * time)
        const re0 = 0.5 * ((a0r + b0r) * c0 + (a0i + b0i) * s0)
        const im0 = 0.5 * ((a0i - b0i) * c0 - (a0r - b0r) * s0)
        const re1 = 0.5 * ((a1r + b1r) * c1 + (a1i + b1i) * s1)
        const im1 = 0.5 * ((a1i - b1i) * c1 - (a1r - b1r) * s1)
        buf[2 * idx] = re0 - im1
        buf[2 * idx + 1] = im0 + re1
      }
    }
    fft1d(buf, 2, 2 * N)
    fft1d(buf, 2 * N, 2)
    const dst = mipmaps[0].data
    const f0 = mipFloat[0]
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const xm = ((x - 1) & (N - 1)) + y * N
        const xp = ((x + 1) & (N - 1)) + y * N
        const ym = x + ((y - 1) & (N - 1)) * N
        const yp = x + ((y + 1) & (N - 1)) * N
        const o = 4 * (x + y * N)
        const v0 = 0.5 + (buf[2 * xm] - buf[2 * xp]) * k[0]
        const v1 = 0.5 + (buf[2 * ym] - buf[2 * yp]) * k[0]
        const v2 = 0.5 + (buf[2 * xm + 1] - buf[2 * xp + 1]) * k[1]
        const v3 = 0.5 + (buf[2 * ym + 1] - buf[2 * yp + 1]) * k[1]
        f0[o] = v0; f0[o + 1] = v1; f0[o + 2] = v2; f0[o + 3] = v3
        dst[o] = T.DataUtils.toHalfFloat(v0)
        dst[o + 1] = T.DataUtils.toHalfFloat(v1)
        dst[o + 2] = T.DataUtils.toHalfFloat(v2)
        dst[o + 3] = T.DataUtils.toHalfFloat(v3)
      }
    }
    for (let level = 1; level < mipmaps.length; level++) {
      const prevF = mipFloat[level - 1]
      const prevW = mipmaps[level - 1].width
      const currF = mipFloat[level]
      const currD = mipmaps[level].data
      const w = mipmaps[level].width
      for (let y = 0; y < w; y++) {
        for (let x = 0; x < w; x++) {
          const o = 4 * (x + y * w)
          const p00 = 4 * (2 * x + 2 * y * prevW)
          const p10 = 4 * (2 * x + 1 + 2 * y * prevW)
          const p01 = 4 * (2 * x + (2 * y + 1) * prevW)
          const p11 = 4 * (2 * x + 1 + (2 * y + 1) * prevW)
          for (let c = 0; c < 4; c++) {
            const avg = 0.25 * (prevF[p00 + c] + prevF[p10 + c] + prevF[p01 + c] + prevF[p11 + c])
            currF[o + c] = avg
            currD[o + c] = T.DataUtils.toHalfFloat(avg)
          }
        }
      }
    }
    texture.needsUpdate = true
  }
  return { texture, update, dispose: () => texture.dispose() }
}
