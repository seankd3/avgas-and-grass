// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it } from 'vitest'
import { lake, nearest, sea, stream } from '../../../tests/spots'
import { altitude, bank } from '../../land'
import survey from '../../survey.json'
import { chart, type Chart } from '../../worldsim'
import { openWater } from './fetch'
import { breakAmount, foamAfter, portableField, seaField } from './seaField'
import {
  bandEnergy, bands, energy, energyScale, focus, focusScale, peakRate, seaSeeds, tiles, waves, type SeaState,
} from './seaSpectrum'
import { seaSwell, seaWaves, waveAt, waveHeight, waveShare } from './seaWaves'
import { spatialFrequency } from './sierraSpectrum'

const n = 64, tau = 2 * Math.PI
const gale: SeaState = { wind: 10, fetch: 34000, depth: 200 }

function renderer(device = 'SwiftShader') {
  let target: unknown = null
  const draws: { material: T.ShaderMaterial; target: T.WebGLRenderTarget; uniforms: Record<string, unknown> }[] = []
  return {
    draws,
    renderer: {
      autoClear: true,
      extensions: { has: () => true },
      capabilities: { getMaxAnisotropy: () => 4 },
      getContext: () => ({ getExtension: () => null, getParameter: () => device }),
      getRenderTarget: () => target,
      setRenderTarget(next: unknown) { target = next },
      render(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
        const uniforms = Object.fromEntries(Object.entries(mesh.material.uniforms).map(([k, u]) =>
          [k, u.value instanceof T.Vector2 ? u.value.clone() : u.value]))
        draws.push({ material: mesh.material, target: target as T.WebGLRenderTarget, uniforms })
      },
    } as unknown as T.WebGLRenderer,
  }
}
const texels = (map: T.Texture) =>
  Float32Array.from((map as T.DataTexture).image.data as Uint16Array, v => T.DataUtils.fromHalfFloat(v))

it('matches the published TMA and Hasselmann figures for a 20 m/s wind over 550 km', () => {
  const s = { wind: 20, fetch: 550000, depth: 20 }, peak = peakRate(s)
  expect(energyScale(s)).toBeCloseTo(0.00938, 6)
  expect(peak).toBeCloseTo(0.4533, 4)
  expect(energy(peak, s)).toBeCloseTo(9.339, 2)
  expect(focus(peak, s)).toBeCloseTo(6.97, 10)
  expect(focusScale(6.97)).toBeCloseTo(0.758, 3)
  // The spread adds up to one around the circle at every width.
  for (const width of [0, 0.3, 2, 6.97, 12]) {
    let sum = 0
    for (let i = 0; i < 720; i++) sum += Math.abs(Math.cos((i / 720 - 0.5) * Math.PI)) ** (2 * width) * tau / 720
    expect(sum * focusScale(width)).toBeCloseTo(1, 2)
  }
})

it('raises long waves at sea and short ones on a lake', () => {
  const height = (s: SeaState) => {
    let total = 0
    for (let rate = 0.2; rate < 12; rate += 0.002) total += energy(rate, s) * 0.002
    return 4 * Math.sqrt(total)
  }
  const length = (s: SeaState) => tau * 9.81 / peakRate(s) ** 2
  expect(length(gale)).toBeGreaterThan(26)
  expect(length(gale)).toBeLessThan(31)
  expect(height(gale)).toBeGreaterThan(0.95)
  expect(height(gale)).toBeLessThan(1.25)
  const tarn = { wind: 10, fetch: 3000, depth: 20 }
  expect(length(tarn)).toBeGreaterThan(4)
  expect(length(tarn)).toBeLessThan(7)
  expect(height(tarn)).toBeGreaterThan(0.2)
  expect(height(tarn)).toBeLessThan(0.42)
  // The bed holds waves down in the shallows.
  expect(height({ ...gale, depth: 2 })).toBeLessThan(0.6 * height(gale))
})

it('draws one wave as a cosine with the matching slope and squeeze', () => {
  // The guide's wave, a = 1 m at k = pi/4. Ours has the nearest length the
  // short tile holds, scaled to the same steepness.
  const steep = Math.PI / 4, mode = 8, k = tau * mode / tiles[1], a = steep / k
  const seeds = new Float32Array(4 * n * n)
  seeds[4 * mode + 2] = a
  const field = portableField(seeds)
  field.update(0, 0, [0, 1])
  const map = texels(field.short), calm = texels(field.long)
  expect(calm.some(v => v !== 0)).toBe(false)
  for (const z of [0, 17]) for (let x = 0; x < n; x++) {
    const at = 4 * (z * n + x), phase = tau * mode * x / n
    expect(map[at] / a).toBeCloseTo(Math.cos(phase), 2)
    expect(map[at + 1]).toBeCloseTo(-0.785398 * Math.sin(phase), 3)
    expect(map[at + 2]).toBeCloseTo(0, 6)
    expect(1 + map[at + 3]).toBeCloseTo(1 - 0.785398 * Math.cos(phase), 3)
  }
  expect(1 + map[3]).toBeCloseTo(0.214602, 3)
  field.dispose()
})

it('gives each wavelength to one tile and keeps the total slope within a tenth of the design', () => {
  const [long, short] = [0, 1].map(b => waves.filter(w => w.band === b).map(w => w.k))
  expect(Math.max(...long)).toBeLessThan(Math.min(...short))
  expect(bands[0].to).toBe(bands[1].from)
  for (const s of [gale, { ...gale, wind: 16 }, { wind: 10, fetch: 3000, depth: 20 }, { wind: 7, fetch: 90000, depth: 9 }]) {
    const design = bandEnergy(s)
    const field = portableField(seaSeeds([s, s], 0.7))
    field.update(12.3, 0, [0, 0])
    let slope = 0, height = 0
    for (const [b, map] of [field.long, field.short].entries()) {
      const v = texels(map), share = design.height[b] / (v.length / 4)
      for (let i = 0; i < v.length; i += 4) {
        height += share * v[i] ** 2
        slope += share * (v[i + 1] ** 2 + v[i + 2] ** 2)
      }
    }
    expect(Math.abs(Math.sqrt(height / (design.height[0] + design.height[1])) - 1), JSON.stringify(s)).toBeLessThan(0.1)
    expect(Math.abs(Math.sqrt(slope / design.slope) - 1), JSON.stringify(s)).toBeLessThan(0.1)
    field.dispose()
  }
})

it('sends the waves the way the wind blows', () => {
  const s = seaSeeds([gale, gale], 0)
  let x = 0, z = 0, total = 0
  for (let i = 0; i < n * n; i++) {
    const u = spatialFrequency(i % n, n), v = spatialFrequency(Math.floor(i / n), n), e = s[4 * i] ** 2 + s[4 * i + 1] ** 2
    if (!e) continue
    x += e * u / Math.hypot(u, v)
    z += e * v / Math.hypot(u, v)
    total += e
  }
  expect(x / total).toBeGreaterThan(0.6)
  expect(Math.abs(z / total)).toBeLessThan(0.3)
})

it('measures open water upwind in every direction, once', () => {
  // A square sea, 21 cells across, inside a rim of land.
  const cols = 25, rows = 25
  const map = { cols, rows, lake: new Uint8Array(cols * rows), height: new Float32Array(cols * rows) } as unknown as Chart
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++)
    map.height[j * cols + i] = i > 1 && i < 23 && j > 1 && j < 23 ? -30 : 4
  const at = (x: number, z: number) => z * cols + x
  const east = openWater(map, 0, 200)
  expect(east(at(22, 12))).toBeGreaterThan(3 * east(at(2, 12)))
  expect(east(at(1, 12))).toBe(0)
  for (let k = 0; k < 8; k++) {
    const angle = k * Math.PI / 4, open = openWater(map, angle, 200)
    const ahead = at(12 + Math.round(9 * Math.cos(angle)), 12 + Math.round(9 * Math.sin(angle)))
    const behind = at(12 - Math.round(9 * Math.cos(angle)), 12 - Math.round(9 * Math.sin(angle)))
    expect(open(ahead)).toBeGreaterThan(1.8 * open(behind))
  }
  // A slightly different wind sees nearly the same water.
  expect(openWater(map, 0.02, 200)(at(12, 12)) / east(at(12, 12))).toBeCloseTo(1, 1)
  // The map is walked once. Later calls reuse it, whatever it now holds.
  map.height.fill(4)
  expect(openWater(map, 0, 200)(at(12, 12))).toBe(east(at(12, 12)))
})

it('foams on squeezed crests alike at any frame rate and fades over seconds', () => {
  expect(breakAmount(1)).toBe(0)
  expect(breakAmount(0.214602)).toBe(1)
  const run = (rate: number, seconds: number, from: number, amount: (t: number) => number) => {
    let foam = from
    for (let i = 0; i < rate * seconds; i++) foam = foamAfter(foam, amount((i + 0.5) / rate), 1 / rate)
    return foam
  }
  const crest = (t: number) => Math.max(0, Math.sin(2 * t))
  const smooth = run(960, 5, 0, crest)
  expect(smooth).toBeGreaterThan(0.2)
  for (const rate of [24, 60, 144]) expect(run(rate, 5, 0, crest)).toBeCloseTo(smooth, 2)
  for (const rate of [24, 60, 144]) expect(run(rate, 2, 0.8, () => 0)).toBeCloseTo(0.8 * Math.exp(-2 / 4), 6)
  // The same holds for the maps themselves.
  const seeds = seaSeeds([gale, gale], 0), size = bandEnergy(gale).height.map(Math.sqrt) as [number, number]
  const cover = [10, 40].map(rate => {
    const field = portableField(seeds)
    for (let i = 0; i <= 2.5 * rate; i++) field.update(100 + i / rate, i ? 1 / rate : 0, size)
    const v = texels(field.long)
    field.dispose()
    let sum = 0
    for (let i = 3; i < v.length; i += 4) sum += v[i]
    return sum / (v.length / 4)
  })
  expect(cover[0]).toBeGreaterThan(0.002)
  expect(cover[0]).toBeLessThan(0.08)
  expect(Math.abs(cover[1] / cover[0] - 1)).toBeLessThan(0.1)
}, 120000)

// Water with this much of it upwind, for a wind blowing along `angle`.
const run = (angle: number, x: number, z: number) => {
  const { cell, west, north } = survey.map
  return openWater(chart!, angle, cell)(Math.floor((z - north) / cell) * chart!.cols + Math.floor((x - west) / cell))
}
const exposed = (angle: number) => nearest((x, z) => bank(x, z) < -250 && run(angle, x, z) > 9000, 200)
// The lakes near home are all tarns. This one lies beyond the detailed land.
function openLake(angle: number) {
  const { cell, west, north } = survey.map, { lake, cols } = chart!, open = openWater(chart!, angle, cell)
  const i = lake.findIndex((deep, i) => deep > 60 && [-1, 1, -cols, cols].every(d => lake[i + d] > 60) &&
    open(i) > 2500 && open(i) < 5000)
  return { x: west + (i % cols + 0.5) * cell, z: north + (Math.floor(i / cols) + 0.5) * cell }
}

function world(at: { x: number; z: number }, wind: T.Vector2) {
  const water = seaWaves(), eye = new T.Vector3(at.x, 2, at.z)
  water.update(100, eye, wind)
  return { water, eye }
}
// The same sum the vertex shader makes, read back from the drawn maps.
function drawn(water: ReturnType<typeof seaWaves>, x: number, z: number) {
  const { seaLong, seaShort, seaGain } = water.uniforms
  const read = (map: T.Texture, u: number, v: number) => {
    const data = texels(map), width = (map as T.DataTexture).image.width as number
    const i = Math.floor(u * width - 0.5), j = Math.floor(v * width - 0.5), s = u * width - 0.5 - i, t = v * width - 0.5 - j
    const at = (a: number, b: number) => 4 * ((((b % width) + width) % width) * width + ((a % width) + width) % width)
    return [0, 1, 2].map(c => (1 - t) * ((1 - s) * data[at(i, j) + c] + s * data[at(i + 1, j) + c]) +
      t * ((1 - s) * data[at(i, j + 1) + c] + s * data[at(i + 1, j + 1) + c]))
  }
  const place = water.origin
  const gain = read(seaGain.value, (x - place.west) / place.span, (z - place.north) / place.span)
  const fine = 0.5 / ((seaLong.value as T.DataTexture).image.width as number)
  const long = read(seaLong.value, x / tiles[0] + fine, z / tiles[0] + fine)
  const short = read(seaShort.value, x / tiles[1] + 0.5 / n, z / tiles[1] + 0.5 / n)
  return [0, 1, 2].map(c => gain[0] * long[c] + gain[1] * short[c])
}

// Evaluate the actual GLSL envelope separately from the float sampler.
const depthBody = seaSwell.match(/float seaDepth\([^)]+\)\{([^}]+)\}/)![1]
const renderedShare = new Function('depth', 'rms', 'smoothstep', 'max', depthBody.replace('length(sea.xy)', 'rms'))
const surfaceShare = (depth: number, rms: number) =>
  renderedShare(depth, rms, (a: number, b: number, t: number) => T.MathUtils.smoothstep(t, a, b), Math.max)

it('lets small chop through the shallows and limits significant height over bars', () => {
  for (const rms of [0, .005, .045, .13, .6, 1.2]) {
    let last = 0
    for (let i = 0; i <= 400; i++) {
      const depth = i / 40, share = waveShare(depth, rms)
      expect(surfaceShare(depth, rms)).toBeCloseTo(share, 10)
      expect(share).toBeGreaterThanOrEqual(last)
      expect(4 * rms * share).toBeLessThanOrEqual(.75 * Math.max(0, depth - .25) + 1e-9)
      last = share
    }
    expect(last).toBe(1)
  }
  expect(waveShare(.5, .035)).toBe(1)
  expect(waveShare(.5, .2)).toBeLessThan(.15)
})

it('answers physics with the surface on screen', () => {
  const at = exposed(Math.atan2(4, 9)), { water } = world(at, new T.Vector2(9, 4))
  const { renderer: r } = renderer()
  const wave = { height: 0, slopeX: 0, slopeZ: 0 }
  let tallest = 0
  for (const time of [100, 100.35, 2150.4]) {
    water.render(r, time)
    for (let i = 0; i < 25; i++) {
      const x = at.x + 7.3 * (i % 5) - 13, z = at.z + 6.1 * Math.floor(i / 5) - 11
      waveAt(x, z, time, wave)
      const deep = surfaceShare(-altitude(x, z), Math.hypot(...gains(water, x, z)))
      const [h, sx, sz] = drawn(water, x, z).map(v => v * deep)
      expect(wave.height).toBeCloseTo(h, 2)
      expect(wave.slopeX).toBeCloseTo(sx, 2)
      expect(wave.slopeZ).toBeCloseTo(sz, 2)
      expect(waveHeight(x, z, time)).toBe(wave.height)
      tallest = Math.max(tallest, Math.abs(h))
    }
  }
  expect(tallest).toBeGreaterThan(0.1)
  water.dispose()
  expect(waveHeight(at.x, at.z, 100)).toBe(0)
})
const gains = (water: ReturnType<typeof seaWaves>, x: number, z: number) => water.gain(x, z).slice(0, 2)

it('starts with local wind after a long jump and keeps the tidal bar waterline still', () => {
  const x = 788, z = 364, depth = -altitude(x, z)
  const { water } = world({ x: 6700, z: 5450 }, new T.Vector2())
  const { renderer: r } = renderer()
  try {
    water.update(100.1, new T.Vector3(x, 3, z), new T.Vector2(-10, -6))
    const share = surfaceShare(depth, Math.hypot(...gains(water, x, z)))
    expect(share).toBeGreaterThan(0)
    expect(share).toBeLessThan(1)
    const heights = []
    for (let i = 0; i < 12; i++) {
      const time = 100 + i * .3
      water.render(r, time)
      const wave = waveAt(x, z, time)
      const expected = drawn(water, x, z).map(v => v * share)
      expect(wave.height).toBeCloseTo(expected[0], 2)
      expect(wave.slopeX).toBeCloseTo(expected[1], 2)
      expect(wave.slopeZ).toBeCloseTo(expected[2], 2)
      expect(wave.height).toBeGreaterThan(-depth)
      expect(waveHeight(x, z - 4, time)).toBe(0)
      heights.push(wave.height)
    }
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(.10)
  } finally {
    water.dispose()
  }
})

it('keeps rivers flat and gives open water more than sheltered water', () => {
  const wind = new T.Vector2(10, 0)
  const salt = exposed(0), still = openLake(0), creek = stream(), cove = lake(3)
  const peak = (p: { x: number; z: number }) => {
    let top = 0
    for (let i = 0; i < 40; i++) top = Math.max(top, Math.abs(waveHeight(p.x, p.z, 100 + i * 0.7)))
    return top
  }
  let at = world(salt, wind)
  const open = peak(salt)
  at.water.dispose()
  at = world(still, wind)
  const sheltered = peak(still)
  expect(sheltered).toBeGreaterThan(0.03)
  expect(open).toBeGreaterThan(2 * sheltered)
  at.water.dispose()
  at = world(creek, wind)
  expect(peak(creek)).toBe(0)
  at.water.dispose()
  // A tarn too small for the map keeps its ripples and nothing more.
  at = world(cove, wind)
  expect(peak(cove)).toBeLessThan(sheltered)
  at.water.dispose()
})

it('grows a new sea without a jump when the wind changes', () => {
  const at = exposed(Math.atan2(14, 4)), { water, eye } = world(at, new T.Vector2(1.4, 4.9))
  const wind = new T.Vector2(4, 14)
  const top = () => Math.hypot(...gains(water, at.x, at.z))
  const before = top()
  let last = waveHeight(at.x, at.z, 100), jump = 0
  for (let t = 100; t < 400; t += 0.25) {
    water.update(t, eye, wind)
    // Hold the clock still to see only the change of sea state.
    const h = waveHeight(at.x, at.z, 100)
    jump = Math.max(jump, Math.abs(h - last))
    last = h
  }
  expect(top()).toBeGreaterThan(1.5 * before)
  expect(jump).toBeLessThan(0.02)
  water.dispose()
}, 120000)

const python = spawnSync('python3', ['-c', 'import ctypes'])
it.skipIf(python.error || python.status !== 0)('draws the same surface on a real graphics driver', context => {
  const { renderer: r, draws } = renderer('Intel UHD')
  const seeds = seaSeeds([gale, gale], 0.7), field = seaField(r, seeds), twin = portableField(seeds)
  const size: [number, number] = [0.27, 0.1]
  for (let i = 0; i < 5; i++) {
    field.update(1030.25 + i * 0.1, i ? 0.1 : 0, size)
    twin.update(1030.25 + i * 0.1, i ? 0.1 : 0, size)
  }
  expect(draws).toHaveLength(5 * 8)
  const ids = new Map<T.Texture, number>(), textures: object[] = []
  const id = (t: T.Texture) => {
    if (!ids.has(t)) {
      ids.set(t, ids.size)
      const data = (t as T.DataTexture).isDataTexture ? (t as T.DataTexture).image.data as Float32Array : undefined
      textures.push({
        id: ids.get(t), width: (t as T.DataTexture).image.width, half: t.type === T.HalfFloatType, linear: t.magFilter === T.LinearFilter,
        format: { [T.RGBAFormat]: 'rgba', [T.RGFormat]: 'rg', [T.RedFormat]: 'red' }[t.format as number],
        // @ts-ignore Node typings are omitted from the browser project.
        data: data && Buffer.from(data.buffer).toString('base64'),
      })
    }
    return ids.get(t)!
  }
  const materials = [...new Set(draws.map(d => d.material))]
  const job = {
    programs: materials.map(m => `#version 300 es\nprecision highp float;\nprecision highp int;\n${m.fragmentShader}`),
    draws: draws.map(d => ({
      program: materials.indexOf(d.material), target: d.target.textures.map(id),
      uniforms: Object.fromEntries(Object.entries(d.uniforms).filter(([, v]) => v !== null).map(([k, v]) =>
        [k, v instanceof T.Texture ? { texture: id(v) } : v instanceof T.Vector2 ? { float: v.toArray() }
          : k === 'vertical' || k === 'subsize' ? { int: Number(v) } : { float: [v] }])),
    })),
    reads: [field.long, field.short].map(id), textures,
  }
  const run = spawnSync('python3', ['-I', 'tests/gl/passes.py'], {
    input: JSON.stringify(job), encoding: 'utf8', maxBuffer: 1 << 28,
  })
  field.dispose()
  if (run.status === 77) return context.skip()
  expect(run.status, run.stderr).toBe(0)
  const { pixels, device } = JSON.parse(run.stdout)
  // @ts-ignore Node typings are omitted from the browser project.
  const read = (t: T.Texture) => new Float32Array(new Uint8Array(Buffer.from(pixels[ids.get(t)!], 'base64')).buffer)
  const short = read(field.short), own = texels(twin.short)
  expect(Math.max(...short.map((v, i) => Math.abs(v - own[i]))), device).toBeLessThan(0.006)
  // The card's long map is finer. Every other texel is the same place.
  const long = read(field.long), mine = texels(twin.long)
  let worst = 0, foam = 0, covered = 0
  for (let z = 0; z < 128; z++) for (let x = 0; x < 128; x++) for (let c = 0; c < 4; c++) {
    const a = long[4 * (2 * z * 256 + 2 * x) + c], b = mine[4 * (z * 128 + x) + c]
    if (c < 3) worst = Math.max(worst, Math.abs(a - b))
    else {
      foam = Math.max(foam, Math.abs(a - b))
      covered = Math.max(covered, a)
    }
  }
  expect(worst, device).toBeLessThan(0.02)
  expect(covered, device).toBeGreaterThan(0.2)
  expect(foam, device).toBeLessThan(0.03)
  twin.dispose()
}, 120000)

it('asks for nothing from the graphics card where no water is open', () => {
  const { renderer: r, draws } = renderer('Intel UHD')
  const water = seaWaves()
  water.update(1, new T.Vector3(sea(250).x, 2, sea(250).z), new T.Vector2())
  water.render(r, 1)
  expect(draws).toHaveLength(0)
  water.dispose()
})
