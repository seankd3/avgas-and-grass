import * as T from 'three'
import { clamp, smooth } from '../../land'
import survey from '../../survey.json'
import { contact } from '../../wilderness/water'
import { baseline, type Season } from '../../wilderness/seasons'
import { chart, freshwaterKind } from '../../worldsim'
import { openWater, wet } from './fetch'
import { halfWaves, motion, seaField, shortStart, type SeaField } from './seaField'
import { breakingShare, peakRate, seaSeeds, seaTable, tiles, type SeaState } from './seaSpectrum'
import { fftSize as n, packer } from './sierraSpectrum'

// Wind waves on the sea and the lakes. One set of amplitudes drives the drawn
// water and the heights that floating things ride on. Each place takes its own
// share of the two bands from the open water upwind of it.
const { cell, west, north } = survey.map
const grid = 96
const span = grid * cell
// Hand over to the surrounding sea before the grid repeats.
const inner = span / 2 - 12 * cell, outer = span / 2 - 6 * cell
// The sea answers a change of wind slowly. Fronts then blend in unseen.
const response = 60, settling = 3
const tau = 2 * Math.PI

export type Wave = { height: number; slopeX: number; slopeZ: number }

const blank = () => {
  const map = new T.DataTexture(new Uint8Array(4), 1, 1)
  map.needsUpdate = true
  return map
}

export function seaWaves() {
  const seeds = new Float32Array(4 * n * n), goal = new Float32Array(seeds.length)
  const gains = new Float32Array(4 * grid * grid), aim = new Float32Array(gains.length)
  const next = new Float32Array(gains.length)
  const owner = new Int32Array(grid * grid).fill(-1), ids = new Int32Array(grid * grid)
  const packed = new Uint16Array(gains.length), pack = packer(packed)
  const gainMap = new T.DataTexture(packed, grid, grid, T.RGBAFormat, T.HalfFloatType)
  gainMap.wrapS = gainMap.wrapT = T.RepeatWrapping
  gainMap.magFilter = gainMap.minFilter = T.LinearFilter
  gainMap.needsUpdate = true
  const empty = blank(), far = new T.Vector4(), farAim = new T.Vector4()
  const uniforms = {
    seaLong: { value: empty as T.Texture }, seaShort: { value: empty as T.Texture },
    seaGain: { value: gainMap }, seaFar: { value: far },
  }
  const reach: [number, number] = [0, 0]
  const wind = new T.Vector2(), eye = new T.Vector2(), built = { wind: new T.Vector2(NaN, NaN), col: NaN, row: NaN }
  let shape: [number, number, number] | undefined
  let season: Season = baseline
  let last = NaN, drawn = NaN, left = 0, pending = 0, version = 0, sent = 0
  let field: SeaField | undefined
  let job: Generator<void, void> | undefined

  // Measure the open water around the eye and size the waves on it. The work
  // is spread over some thirty frames, and nothing shows until it is done.
  function* measure(col: number, row: number) {
    built.wind.copy(wind)
    built.col = col
    built.row = row
    const map = chart!, speed = Math.max(0.5, wind.length()), towards = Math.atan2(wind.y, wind.x)
    const open = openWater(map, towards, cell), size = yield* seaTable(speed)
    const best: { score: number; state: SeaState; at: number }[] = [0, 1].map(() =>
      ({ score: 0, state: { wind: Math.max(2, speed), fetch: 500, depth: 100 }, at: -1 }))
    const out = [0, 0, 0, 0], start = [col - grid / 2, row - grid / 2]
    for (let j = 0; j < grid; j++) {
      if (j % 6 === 0) yield
      for (let i = 0; i < grid; i++) {
        const c = start[0] + i, r = start[1] + j
        const slot = ((r % grid + grid) % grid) * grid + (c % grid + grid) % grid
        const x = clamp(c, 0, map.cols - 1), z = clamp(r, 0, map.rows - 1), at = z * map.cols + x
        const deep = (k: number) => map.lake[k] ? map.lake[k] * 0.1 : -map.height[k]
        let fetch = 0, depth = 1
        if (wet(map, at)) {
          fetch = open(at)
          depth = deep(at)
        } else {
          // Carry the waves up to the shore, which cuts across this cell.
          let count = 0, total = 0
          for (let v = Math.max(0, z - 1); v <= Math.min(map.rows - 1, z + 1); v++)
            for (let u = Math.max(0, x - 1); u <= Math.min(map.cols - 1, x + 1); u++) {
              const k = v * map.cols + u
              if (!wet(map, k)) continue
              count++
              fetch += open(k)
              total += deep(k)
            }
          if (count) {
            fetch /= count
            depth = total / count
          }
        }
        if (fetch) size(fetch, depth, out)
        else out.fill(0)
        next.set(out, 4 * slot)
        ids[slot] = r * 65536 + c
        const away = (i - grid / 2) ** 2 + (j - grid / 2) ** 2
        for (const b of [0, 1]) {
          const score = out[b] ** 2 / (1 + away * (cell / (b ? 1000 : 3000)) ** 2)
          if (score > best[b].score) best[b] = { score, state: { wind: Math.max(2, speed), fetch, depth }, at: slot }
        }
      }
    }
    yield
    // Foam is judged for the most exposed water and thinned elsewhere.
    const at = 4 * best[0].at, exposed = at >= 0
    const steepest = exposed ? next[at + 2] : 0
    reach[0] = exposed ? next[at] : 0
    reach[1] = exposed ? next[at + 1] : 0
    for (let k = 0; k < next.length; k += 4) {
      next[k + 2] = breakingShare(next[k + 2], steepest)
      next[k] *= next[k + 3]
      next[k + 1] *= next[k + 3]
    }
    farAim.set(0, 0, 0, 0)
    if (exposed) farAim.fromArray(next, at)
    aim.set(next)
    // New ground has no earlier waves to blend from.
    for (let slot = 0; slot < ids.length; slot++) if (owner[slot] !== ids[slot]) {
      owner[slot] = ids[slot]
      for (let c = 4 * slot; c < 4 * slot + 4; c++) gains[c] = aim[c]
    }
    yield
    const peaks: [number, number, number] = [peakRate(best[0].state), peakRate(best[1].state), towards]
    if (!shape || Math.abs(peaks[0] / shape[0] - 1) > 0.04 || Math.abs(peaks[1] / shape[1] - 1) > 0.04 ||
      Math.abs(Math.sin((towards - shape[2]) / 2)) > 0.03) {
      seaSeeds([best[0].state, best[1].state], towards, goal)
      shape = peaks
    }
  }

  // Ease everything toward its new size. Amplitudes keep their random
  // phases, so one sea grows into the next without a jump.
  function ease(dt: number) {
    const done = left <= 0, k = done ? 1 : 1 - Math.exp(-dt / settling)
    for (let i = 0; i < seeds.length; i++) seeds[i] += (goal[i] - seeds[i]) * k
    for (let i = 0; i < gains.length; i++) gains[i] += (aim[i] - gains[i]) * k
    far.lerp(farAim, k)
    pack(gains)
    gainMap.needsUpdate = true
    version++
  }

  /** `breeze` is the ten-metre wind around the eye, in m/s. */
  function update(time: number, at: T.Vector3, breeze: T.Vector2) {
    if (!chart) return
    const first = Number.isNaN(last), dt = first ? 0 : clamp(time - last, 0, 1)
    last = time
    eye.set(at.x, at.z)
    const col = Math.floor((at.x - west) / cell), row = Math.floor((at.z - north) / cell)
    const gone = Math.max(Math.abs(col - built.col), Math.abs(row - built.row))
    // A new world or a jump across the map starts with its sea full grown.
    const fresh = first || gone > 20
    if (fresh) wind.copy(breeze)
    else wind.lerp(breeze, 1 - Math.exp(-dt / response))
    if (fresh || !job && (gone > 3 || wind.distanceTo(built.wind) > 0.04 * Math.max(2, built.wind.length())))
      job = measure(col, row)
    if (job) {
      let done = job.next().done
      while (fresh && !done) done = job.next().done
      if (done) {
        job = undefined
        left = fresh ? 0 : 5 * settling
        ease(0)
      }
    }
    if (left <= 0) return
    pending += dt
    if (pending < 0.1) return
    left -= pending
    ease(pending)
    pending = 0
  }

  function render(renderer: T.WebGLRenderer, time: number) {
    // Nothing within sight is open enough to raise a wave.
    if (time === drawn || left <= 0 && reach[0] + reach[1] < 1e-3) return
    field ??= seaField(renderer, seeds)
    if (sent !== version) field.reseed()
    sent = version
    field.update(time, Number.isNaN(drawn) ? 0 : clamp(time - drawn, 0, 0.25), reach)
    drawn = time
    uniforms.seaLong.value = field.long
    uniforms.seaShort.value = field.short
  }

  function gainAt(x: number, z: number, out: number[]) {
    const u = (x - west) / cell - 0.5, v = (z - north) / cell - 0.5
    const a = Math.floor(u), b = Math.floor(v), s = u - a, t = v - b
    const slot = (i: number, j: number) => 4 * (((j % grid + grid) % grid) * grid + (i % grid + grid) % grid)
    const edge = smooth(inner, outer, Math.max(Math.abs(x - eye.x), Math.abs(z - eye.y)))
    const nw = slot(a, b), ne = slot(a + 1, b), sw = slot(a, b + 1), se = slot(a + 1, b + 1)
    for (let c = 0; c < 4; c++) {
      const near = (1 - t) * ((1 - s) * gains[nw + c] + s * gains[ne + c]) + t * ((1 - s) * gains[sw + c] + s * gains[se + c])
      out[c] = near + (far.getComponent(c) - near) * edge
    }
  }

  const spectrum = new Float64Array(2 * halfWaves.length), local = [0, 0, 0, 0]
  let moment = NaN, moved = -1
  const across = new Float64Array(66), down = new Float64Array(66)
  // Blend the two nearest texels as the texture unit does, for every wave
  // number along one axis at once.
  function axis(out: Float64Array, p: number) {
    const u = p * n, i = Math.floor(u), f = u - i
    for (let m = 0; m <= 16; m++) {
      const c = (1 - f) * cosines[m * i & n - 1] + f * cosines[m * (i + 1) & n - 1]
      const s = (1 - f) * cosines[m * i - n / 4 & n - 1] + f * cosines[m * (i + 1) - n / 4 & n - 1]
      out[2 * (16 + m)] = out[2 * (16 - m)] = c
      out[2 * (16 + m) + 1] = s
      out[2 * (16 - m) + 1] = -s
    }
  }
  /** The drawn surface at one point: metres above still water, and its slope. */
  function sample(x: number, z: number, time: number, out: Wave) {
    out.height = out.slopeX = out.slopeZ = 0
    if (!shape || freshwaterKind(x, z) === 'stream') return out
    gainAt(x, z, local)
    if (local[0] + local[1] < 1e-4) return out
    const { top, bed, ice } = contact(x, z, season)
    const share = ice ? 0 : waveShare(top - bed, Math.hypot(local[0], local[1]))
    if (share <= 0) return out
    if (time !== moment || moved !== version) {
      motion(seeds, time, spectrum)
      moment = time
      moved = version
    }
    let gain = 0
    for (let i = 0; i < halfWaves.length; i++) {
      if (i === 0 || i === shortStart) {
        const band = i ? 1 : 0
        gain = 2 * share * local[band]
        axis(across, x / tiles[band])
        axis(down, z / tiles[band])
      }
      const a = column[i], b = line[i]
      const c = across[a] * down[b] - across[a + 1] * down[b + 1], s = across[a] * down[b + 1] + across[a + 1] * down[b]
      const re = spectrum[2 * i], im = spectrum[2 * i + 1], turn = -gain * (re * s + im * c)
      out.height += gain * (re * c - im * s)
      out.slopeX += alongX[i] * turn
      out.slopeZ += alongZ[i] * turn
    }
    return out
  }

  const self = {
    uniforms, update, render, sample,
    origin: { west, north, span },
    /** Height of the long and the short band, whitecaps, and openness. */
    gain(x: number, z: number) {
      const out = [0, 0, 0, 0]
      gainAt(x, z, out)
      return out
    },
    season(next: Season) { season = next },
    dispose() {
      if (current === self) current = undefined
      field?.dispose()
      gainMap.dispose()
      empty.dispose()
    },
  }
  current = self
  return self
}

// The half waves in flat arrays, with the place of each in an axis table.
const column = Uint8Array.from(halfWaves, w => 2 * (16 + w.x)), line = Uint8Array.from(halfWaves, w => 2 * (16 + w.z))
const alongX = Float64Array.from(halfWaves, w => w.kx), alongZ = Float64Array.from(halfWaves, w => w.kz)
const cosines = Float64Array.from({ length: n }, (_, i) => Math.cos(tau * i / n))
// Keep the contact strip still. Outside it, let small chop reach farther
// in than big swells. For t in [0,1], smoothstep(t) <= 1.125 t, so the
// significant wave height (4 RMS) stays within 3/4 of the remaining depth.
const pinned = 0.25, transition = 0.16, depthPerRms = 6
export const waveShare = (depth: number, rms: number) =>
  smooth(pinned, pinned + Math.max(transition, depthPerRms * rms), depth)

let current: ReturnType<typeof seaWaves> | undefined
const scratch: Wave = { height: 0, slopeX: 0, slopeZ: 0 }
/**
 * The drawn waves at one point of the world being shown. `time` is the clock
 * the water is drawn with, `performance.now() / 1000`. Rivers and ice are flat.
 */
export function waveAt(x: number, z: number, time: number, out: Wave = { height: 0, slopeX: 0, slopeZ: 0 }) {
  if (current) return current.sample(x, z, time, out)
  out.height = out.slopeX = out.slopeZ = 0
  return out
}
/** Metres the surface stands above still water. */
export const waveHeight = (x: number, z: number, time: number) => waveAt(x, z, time, scratch).height

export const seaSwell = /* glsl */ `
  uniform sampler2D seaLong, seaShort;
  vec2 longAt(vec2 p){return p/${tiles[0].toFixed(1)}+.5/float(textureSize(seaLong,0).x);}
  vec2 shortAt(vec2 p){return p/${tiles[1].toFixed(1)}+${0.5 / n};}
  // Same shoaling envelope as waveShare on the floats.
  float seaDepth(float depth, vec4 sea){
    return smoothstep(${pinned},${pinned}+max(${transition},${depthPerRms.toFixed(1)}*length(sea.xy)),depth);
  }
`
export const seaVertex = /* glsl */ `
  uniform sampler2D seaGain;
  uniform vec4 seaFar;
  ${seaSwell}
  // Height of the long and the short waves, whitecaps, and how far real waves
  // replace the inland ripples.
  vec4 seaAt(vec2 p){
    vec2 away = abs(p-cameraPosition.xz);
    vec4 sea = textureLod(seaGain,(p-vec2(${west.toFixed(1)},${north.toFixed(1)}))/${span.toFixed(1)},0.);
    return mix(sea,seaFar,smoothstep(${inner.toFixed(1)},${outer.toFixed(1)},max(away.x,away.y)));
  }
  float seaHeight(vec2 p, vec4 sea){
    return sea.x*textureLod(seaLong,longAt(p),0.).r+sea.y*textureLod(seaShort,shortAt(p),0.).r;
  }
`
export const seaFragment = /* glsl */ `
  ${seaSwell}
  // Also keep the incoming height before the bed damps the wave. The
  // shallows and exposed stones use that same crest for foam and run-up.
  vec4 seaFace(vec2 p, vec2 dx, vec2 dy, vec4 sea){
    vec4 swell = textureGrad(seaLong,longAt(p),dx/${tiles[0].toFixed(1)},dy/${tiles[0].toFixed(1)});
    vec3 chop = textureGrad(seaShort,shortAt(p),dx/${tiles[1].toFixed(1)},dy/${tiles[1].toFixed(1)}).rgb;
    vec3 wave = sea.x*swell.rgb+sea.y*chop;
    return vec4(wave.yz,sea.z*sea.w*swell.a,wave.x);
  }
`
