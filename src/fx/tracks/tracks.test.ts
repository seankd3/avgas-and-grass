// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { smooth, strips } from '../../land'
import { Plane, neutral, step } from '../../flight'
import { gear } from '../../sim/gear'
import { baseline } from '../../wilderness/seasons'
import { Behavior } from '../../wildlife/behavior'
import { footfalls } from '../../wildlife/rig'
import { createTracks } from '.'
import { Exposure, type Air } from './exposure'
import { press } from '../../sim/soft'
import { corner, maskUv, trackMask } from './mask'
import { fragmentShader, full, rings, size, stamp, trackUniforms, trenches, vertexShader } from './shader'
import { capacity, cellCapacity, moved, shapes, Store, type Press } from './store'
import { wornTrails } from './worn'
import { pack, Trails } from '../../wildlife/trails'

const still: Air = { rain: 0, snow: 0, temp: -5, wx: 0, wz: 0 }
const snowing = { ...still, snow: 1 }, raining = { ...still, rain: 1, temp: 8 }
const rut: Press = { width: 0.33, depth: 0.05, ground: 'snow' }
const gravel: Press = { width: 0.33, depth: 0.02, ground: 'gravel' }
function make(air: Air = still) {
  const exposure = new Exposure()
  exposure.advance(10000, () => air)
  return new Store(exposure)
}
const all = (s: Store) => [...s.cells.values()].flat()

// The stamp is written in scalars so this runs the text that the GPU compiles.
const paint = new Function('u', 'v', 'len', 'width', 'depth', 'shape', 'rim', 'snow', 'tone', 'texel', 'smoothstep', 'east', 'south',
  `const { abs, max, min, sqrt, sin, floor } = Math, clamp = (x, a, b) => min(b, max(a, x)), seed = 0; ${stamp.replace(/\bfloat /g, 'let ')} return [pressed, raised, packed, darker]`)
/** A stand-in for the GPU: clears and blends into one array for each ring. */
function screen() {
  const layers = rings.map(() => new Map<number, number[]>())
  let layer = 0, target: unknown = null, draws = 0, clears = 0
  const renderer = {
    autoClear: true,
    getRenderTarget: () => target,
    getActiveCubeFace: () => 0,
    getClearAlpha: () => 1,
    getClearColor: (c: T.Color) => c,
    setClearColor() {},
    setRenderTarget(t: unknown, l = 0) { target = t; layer = l },
    clear() { clears++; layers[layer].clear() },
    render(mesh: T.Mesh<T.InstancedBufferGeometry, T.RawShaderMaterial>) {
      draws++
      const [place, form, look] = ['place', 'form', 'look'].map(k => mesh.geometry.getAttribute(k))
      const ring = mesh.material.uniforms.ring.value as T.Vector4, texel = ring.w
      const anchor = mesh.material.uniforms.anchor.value as T.Vector2
      for (let n = 0; n < mesh.geometry.instanceCount; n++) {
        const x = place.getX(n) - ring.x, z = place.getY(n) - ring.y, sin = place.getZ(n), cos = place.getW(n)
        const reach = form.getX(n) + form.getY(n) + 4 * texel + 0.9
        for (let j = Math.max(0, Math.floor((z - reach) / texel)); j < Math.min(size, (z + reach) / texel); j++)
          for (let i = Math.max(0, Math.floor((x - reach) / texel)); i < Math.min(size, (x + reach) / texel); i++) {
            const dx = (i + 0.5) * texel - x, dz = (j + 0.5) * texel - z
            const out = paint(dx * sin + dz * cos, dx * cos - dz * sin, form.getX(n), form.getY(n), form.getZ(n),
              form.getW(n), look.getX(n), look.getY(n), look.getZ(n), texel, (a: number, b: number, t: number) => smooth(a, b, t), (i + 0.5) * texel + ring.x + anchor.x, (j + 0.5) * texel + ring.y + anchor.y) as number[]
            if (!out.some(Boolean)) continue
            const at = j * size + i, old = layers[layer].get(at) ?? [0, 0, 0, 0]
            layers[layer].set(at, out.map((c, k) => Math.max(c, old[k])))
          }
      }
    },
  }
  return {
    renderer: renderer as unknown as T.WebGLRenderer, layers,
    get draws() { return draws }, get clears() { return clears },
    /** Depth pressed at a world position, m. */
    depth(ring: number, x: number, z: number) {
      const o = trackUniforms.trackRing.value[ring], texel = rings[ring].texel
      return (layers[ring].get(Math.floor((z - o.y) / texel) * size + Math.floor((x - o.x) / texel))?.[0] ?? 0) ** 2 * full
    },
  }
}

describe('reference behaviour (folio-2025 notes)', () => {
  it('reproduces the worked bake texel through our own projection', () => {
    const width = 40, focus = [7, -3.5], at = [5, -2.5]
    const uv = at.map((p, k) => maskUv(p, focus[k] - width / 2, width))
    expect(uv[0]).toBeCloseTo(0.45, 10)
    expect(uv[1]).toBeCloseTo(0.525, 10)
    // Their formula, kept here because our ground presses to a real depth instead.
    const height = (r: number, g: number) =>
      0.5 * Math.min(1 - r, 0.25 + 0.75 * Math.min(1, Math.max(0, (0.5 - g) / 0.5))) - 2 * 0.125
    expect(height(0.5, 0.375)).toBeCloseTo(-0.03125, 10)
    expect(height(0, 0)).toBeCloseTo(0.25, 10)
  })

  it('keeps a contact only when both limits are passed, not met', () => {
    const from = { t: 0, x: 0, y: 0, z: 0 }
    const to = (t: number, x: number, y = 0) => ({ t, x, y, z: 0 })
    expect(moved(from, to(1 / 30, 1))).toBe(false)
    expect(moved(from, to(0.05, 0.2))).toBe(false)
    expect(moved(from, to(0.02, 1))).toBe(false)
    expect(moved(from, to(0.05, 0.1))).toBe(false)
    expect(moved(from, to(0.05, 0.201))).toBe(true)
    // The distance is taken in all three directions.
    expect(moved(from, to(0.05, 0.15, 0.15))).toBe(true)
  })

  it('moves the reference mask by exactly 16 texels for 1.25 units', () => {
    const texel = 40 / 512
    for (const start of [0, 7, -3.5, 1234.5])
      expect(corner(start + 1.25, texel, 512, 1) - corner(start, texel, 512, 1)).toBe(16)
  })
})

describe('the mask', () => {
  it('keeps a mark still in the world while its texels move in whole steps', () => {
    const store = make(), gpu = screen(), mask = trackMask(gpu.renderer, store)
    store.add(3, 2, 0.6, 1.5, rut, 'strip')
    store.add(4, 5, 2, 0.3, { ...rut, width: 0.11 }, 'boot')
    mask.update({ x: 0.5, z: 0.5 }, 2)
    const before = new Map(gpu.layers[0]), x0 = trackUniforms.trackRing.value[0].x
    expect(before.size).toBeGreaterThan(100)
    mask.update({ x: 2.7, z: 0.5 }, 2)
    const shift = (trackUniforms.trackRing.value[0].x - x0) / rings[0].texel
    expect(shift).toBe(64)
    expect(gpu.layers[0].size).toBe(before.size)
    for (const [at, texel] of before) expect(gpu.layers[0].get(at - shift)).toEqual(texel)
    mask.dispose()
  })

  it('cuts deep marks into the mesh at a walk and while taxiing, and not on a fast roll', () => {
    const store = make(), mask = trackMask(screen().renderer, store), eye = { x: 0.5, z: 0.5 }
    store.add(0, 0, 0, 3, rut, 'strip')
    store.add(30, 0, 0, 3, rut, 'strip')
    mask.update(eye, 2)
    const cells = trenches.cells.map(String).sort()
    expect(cells).toContain('0,1')
    expect(trenches.cells.every(([x]) => x < 5)).toBe(true)
    mask.update(eye, 2, 5)
    expect(trackUniforms.trackCut.value).toBe(1)
    const { version } = trenches
    mask.update(eye, 2, 20)
    expect([trackUniforms.trackCut.value, trenches.cells.length]).toEqual([0, 0])
    // Rolling on over fresh marks leaves the land's mesh alone.
    for (let k = 1; k < 20; k++) {
      store.add(0, 3 * k, 0, 3, rut, 'strip')
      mask.update({ x: 0.5, z: 3 * k }, 2, 20)
    }
    expect(trenches.version).toBe(version + 1)
    mask.update(eye, 2, 0)
    expect(trenches.cells.map(String).sort()).toEqual(expect.arrayContaining(cells))
    mask.dispose()
  })

  it('breaks torn ground without a seam, and over again every 64 m', () => {
    const at = (x: number, z: number) => paint(1, 0.2, 2, 0.6, 0.2, shapes.indexOf('gouge'), 0.3, 1, 0, 1 / 128, (a: number, b: number, t: number) => smooth(a, b, t), x, z) as number[]
    for (let k = 0; k < 400; k++) {
      // Straight across the corners and edges of the noise's own squares.
      const x = Math.round(k * 0.37 * 26) / 26, z = k * 0.113
      at(x - 1e-7, z).forEach((v, c) => expect(Math.abs(v - at(x + 1e-7, z)[c])).toBeLessThan(1e-3))
      at(x, z).forEach((v, c) => expect(at(x + 64, z - 64)[c]).toBeCloseTo(v, 6))
    }
  })

  it('tears ragged ground open the same way however long the furrow grows', () => {
    const torn = (lengths: number[]) => {
      const store = make(), gpu = screen(), mask = trackMask(gpu.renderer, store)
      const m = store.add(2, 1, 0, lengths[0], { width: 0.5, depth: 0.2, ground: 'snow' }, 'gouge')
      mask.update({ x: 0.5, z: 0.5 }, 2)
      for (const length of lengths.slice(1)) {
        m.length = length
        store.fresh.add(m)
        mask.update({ x: 0.5, z: 0.5 }, 2)
      }
      mask.dispose()
      return gpu
    }
    const whole = torn([3]), grown = torn([0.4, 1.3, 3]), widths: number[] = []
    for (let z = 1.5; z < 3.5; z += 1 / 32) {
      let wide = 0
      for (let x = 1.4; x < 2.6; x += 1 / 32) {
        const deep = whole.depth(0, x, z)
        // The rounded end of a shorter run can only have been shallower.
        expect(Math.abs(deep - grown.depth(0, x, z))).toBeLessThan(1e-6)
        if (deep > 0.03) wide += 1 / 32
      }
      widths.push(wide)
    }
    expect(Math.max(...widths) - Math.min(...widths)).toBeGreaterThan(0.09)
  })

  it('stays exact 22 km from the origin', () => {
    for (const { texel } of rings) {
      const at = corner(-21987.3, texel) * texel
      expect(Math.fround(at)).toBe(at)
    }
  })

  it('cuts a mark at the edge and never wraps it to the far side', () => {
    const store = make(), gpu = screen(), mask = trackMask(gpu.renderer, store)
    // Crosses the near square's edge at x = 16.
    store.add(14.5, 0, Math.PI / 2, 3, rut, 'strip')
    mask.update({ x: 0.5, z: 0.5 }, 2)
    const columns = [...gpu.layers[0].keys()].map(k => k % size)
    expect(Math.max(...columns)).toBe(size - 1)
    expect(Math.min(...columns)).toBeGreaterThan(size * 0.9)
    expect(gpu.depth(1, 17, 0)).toBeGreaterThan(0.03)
    expect(mask.target.texture.wrapS).toBe(T.ClampToEdgeWrapping)
    expect(mask.target.texture.wrapT).toBe(T.ClampToEdgeWrapping)
    mask.dispose()
  })

  it('is empty and unread once every mark has gone', () => {
    const store = make(), gpu = screen(), mask = trackMask(gpu.renderer, store)
    store.add(1, 1, 0, 2, rut, 'strip')
    mask.update({ x: 0, z: 0 }, 2)
    // The widest square is for worn ground alone.
    expect(gpu.layers.map(l => l.size > 0)).toEqual([true, true, true, false, true])
    expect(trackUniforms.trackRing.value.map(r => r.w)).toEqual([1, 1, 1, 0, 1])
    store.clear()
    mask.update({ x: 0, z: 0 }, 2)
    expect(gpu.layers.every(l => l.size === 0)).toBe(true)
    expect(trackUniforms.trackRing.value.every(r => r.w === 0)).toBe(true)
    mask.dispose()
  })

  it('draws only for a move, a new mark or weather, and not from high up', () => {
    const store = make(), gpu = screen(), mask = trackMask(gpu.renderer, store)
    mask.update({ x: 0, z: 0 }, 2)
    expect(gpu.draws).toBe(0)
    store.add(1, 1, 0, 2, rut, 'strip')
    mask.update({ x: 0.1, z: 0 }, 2)
    expect([gpu.draws, gpu.clears]).toEqual([4, 0])
    mask.update({ x: 0.3, z: 0 }, 2)
    expect(gpu.draws).toBe(4)
    const deep = gpu.depth(0, 1, 2)
    store.exposure.advance(10060, () => snowing)
    mask.update({ x: 0.3, z: 0 }, 2)
    expect([gpu.draws, gpu.clears]).toEqual([8, 4])
    expect(gpu.depth(0, 1, 2)).toBeCloseTo(deep - 0.03, 3)
    mask.update({ x: 900, z: 0 }, 1000)
    expect(gpu.draws).toBe(8)
    expect(trackUniforms.trackRing.value.every(r => r.w === 0)).toBe(true)
    // Coming back down, the marks are where they were.
    mask.update({ x: 0.3, z: 0 }, 2)
    expect(gpu.depth(0, 1, 2)).toBeCloseTo(deep - 0.03, 3)
    mask.dispose()
  })

  it('presses a floor under its crumbs with a raised rim beside it and no gap where runs join', () => {
    const store = make(), gpu = screen(), mask = trackMask(gpu.renderer, store)
    for (let k = 0; k <= 100; k++) store.roll('left', k / 20, 4 * Math.sin(k / 16), 0, 4 * Math.cos(k / 16), rut)
    expect(all(store).length).toBeGreaterThan(10)
    mask.update({ x: 0, z: 0 }, 2)
    for (let a = 0.1; a < 6; a += 0.02) expect(gpu.depth(0, 4 * Math.sin(a), 4 * Math.cos(a))).toBeGreaterThan(0.04)
    const rims = [...gpu.layers[0].values()].map(t => t[1])
    expect(Math.max(...rims) * full).toBeGreaterThan(0.008)
    mask.dispose()
  })

  it('runs a ski out at its ends, and meets a shallower run without a step', () => {
    const store = make(), gpu = screen(), mask = trackMask(gpu.renderer, store)
    store.add(1, 0, 0, 2, { ...rut, depth: 0.06 }, 'ski')
    store.add(1, 2, 0, 2, { ...rut, depth: 0.02 }, 'ski')
    mask.update({ x: 0.5, z: 0.5 }, 2)
    const along = Array.from({ length: 180 }, (_, k) => gpu.depth(0, 1, -0.9 + k / 32))
    // Crumbs on the floor stand a few millimetres. A cut end was as deep as the ski.
    along.slice(1).forEach((d, k) => expect(Math.abs(d - along[k])).toBeLessThan(0.012))
    expect(gpu.depth(0, 1, 1)).toBeGreaterThan(0.045)
    expect(gpu.depth(0, 1, -0.4)).toBeLessThan(0.045)
    expect(gpu.depth(0, 1, 2.8)).toBeLessThan(0.025)
    expect(gpu.depth(0, 1, 3.5)).toBeGreaterThan(0.012)
    mask.dispose()
  })

  it('draws a game trail with prints up close, as one line from the air, and hides it under snow', () => {
    const trail = new Trails(pack([{ use: 1, points: [-80, -50, -20, 10, 40, 70].map(x => ({ x: x * 4, z: 0 })) }]))
    const store = make(), gpu = screen(), { x, z } = trail.line(0), k = x.length >> 1
    const mask = trackMask(gpu.renderer, store, wornTrails(trail, () => store.exposure.fresh)), eye = { x: x[k], z: z[k] + 1 }
    mask.update(eye, 2)
    expect(gpu.depth(0, x[k], z[k])).toBeGreaterThan(0.03)
    expect(gpu.depth(0, x[k], z[k] + 3)).toBe(0)
    // Somewhere along it a foot went deeper than the tread.
    const deepest = Math.max(...[...gpu.layers[0].values()].map(t => t[0])) ** 2 * full
    expect(deepest).toBeGreaterThan(0.055)
    // High over it only the widest square is left, and the line still darkens it.
    mask.update({ x: x[k] + 40, z: z[k] }, 600)
    expect(trackUniforms.trackRing.value.map(r => r.w)).toEqual([0, 0, 0, 1, 0])
    expect(Math.max(...[...gpu.layers[3].values()].map(t => t[3]))).toBeGreaterThan(0.1)
    store.exposure.advance(10000 + 300, () => snowing)
    mask.update(eye, 2)
    expect(gpu.layers.every(l => l.size === 0)).toBe(true)
    mask.dispose()
  })

  it('compiles both stages', () => {
    if (spawnSync('glslangValidator', ['--version']).error) return
    for (const [stage, source] of [['vert', vertexShader], ['frag', fragmentShader]]) {
      const { status, stdout } = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input: '#version 300 es\n' + source, encoding: 'utf8' })
      expect(status, stdout).toBe(0)
    }
  })
})

describe('what the ground takes', () => {
  const tyre = { width: 0.33, radius: 0.37 }, on = { kind: 'gravel', compaction: 0, moisture: 0 } as const
  const hard = { ...on, compaction: 0.95 }
  const deep = { fresh: 0.5, old: 0 }
  it('follows the load, the footprint and the softness', () => {
    const depth = (...a: Parameters<typeof press>) => press(...a)?.depth ?? 0
    expect(depth(6000, tyre, on)).toBeGreaterThan(depth(3000, tyre, on))
    expect(depth(3000, { ...tyre, width: 0.2 }, on)).toBeGreaterThan(depth(3000, tyre, on))
    expect(depth(3000, tyre, hard)).toBeLessThan(0.1 * depth(3000, tyre, on))
    expect(depth(3000, tyre, { ...on, kind: 'tundra', moisture: 1 })).toBeGreaterThan(depth(3000, tyre, { ...on, kind: 'tundra' }))
    // A ski carries the same load over more snow.
    expect(depth(3000, { width: 0.3, length: 1.8 }, on, deep)).toBeLessThan(depth(3000, tyre, on, deep))
    expect(press(900, { length: 0.3, width: 0.11 }, hard)).toBeUndefined()
    expect(press(3000, tyre, { ...on, kind: 'ice' })).toBeUndefined()
    expect(press(3000, tyre, { ...on, kind: 'ice' }, { fresh: 0.05, old: 0 })?.ground).toBe('snow')
    expect(press(0, tyre, on)).toBeUndefined()
  })
})

describe('the weather', () => {
  it('lets marks stand in calm air for as long as it is calm', () => {
    const s = make(), a = s.add(0, 0, 0, 1, rut, 'strip'), b = s.add(9, 0, 0, 1, gravel, 'strip')
    s.exposure.advance(10000 + 5 * 1440, () => still)
    expect(s.remaining(a)).toBeCloseTo(a.depth, 6)
    expect(s.remaining(b)).toBeCloseTo(b.depth, 6)
  })
  it('fills ruts with snow for good, but only covers marks in gravel until it melts', () => {
    const s = make(), a = s.add(0, 0, 0, 1, rut, 'strip'), b = s.add(9, 0, 0, 1, gravel, 'strip')
    s.exposure.advance(10000 + 240, () => snowing)
    expect(s.remaining(a)).toBe(0)
    expect(s.remaining(b)).toBe(0)
    s.exposure.advance(10000 + 240 + 1440, () => ({ ...still, temp: 6 }))
    expect(s.exposure.fresh).toBe(0)
    expect(s.remaining(a)).toBe(0)
    expect(s.remaining(b)).toBeGreaterThan(0.015)
  })
  it('softens sand sooner than gravel in rain, and gives the same answer however time is cut up', () => {
    const run = (stepMinutes: number) => {
      const s = make(), sand = s.add(0, 0, 0, 1, { ...gravel, ground: 'sand' }, 'strip'), stone = s.add(9, 0, 0, 1, gravel, 'strip')
      for (let m = 10000 + stepMinutes; m <= 10180; m += stepMinutes) s.exposure.advance(m, () => raining)
      return [s.remaining(sand), s.remaining(stone)]
    }
    const [sand, stone] = run(180)
    expect(sand).toBeLessThan(stone)
    expect(stone).toBeLessThan(0.02)
    run(1).forEach((v, k) => expect(v).toBeCloseTo([sand, stone][k], 6))
  })
  it('knows about snow that fell before the pilot arrived', () => {
    expect(make(snowing).exposure.fresh).toBeGreaterThan(0.3)
  })
})

describe('the store', () => {
  it('records a straight roll as few long marks and stops at liftoff', () => {
    const s = make()
    for (let k = 0; k <= 2400; k++) s.roll('left', k * step, k * 0.05, 0, 0, gravel)
    expect(all(s).length).toBeLessThan(32)
    expect(all(s).reduce((sum, m) => sum + m.length, 0)).toBeCloseTo(120, 0)
    s.roll('left', 21, 0, 0, 0)
    s.roll('left', 22, 130, 0, 0, gravel)
    s.roll('left', 22.1, 131, 0, 0, gravel)
    expect(all(s).some(m => m.x > 121 && m.x < 129.9)).toBe(false)
  })

  it('stays inside its memory after a very long taxi, dropping old and faint marks first', () => {
    const s = make()
    const keep = s.add(-5000, 0, 0, 1, { ...rut, depth: 0.08 }, 'strip')
    // A tight weave never joins into long runs: 20,000 marks over 6 km.
    for (let k = 0; k < 20000; k++) s.add(k * 0.3, Math.sin(k) * 2, k, 0.3, k % 2 ? gravel : { ...gravel, depth: 0.002 }, 'strip')
    expect(s.count).toBeLessThanOrEqual(capacity)
    expect(s.count).toBe(all(s).length)
    expect(s.count).toBeGreaterThan(capacity / 2)
    const left = all(s).filter(m => m !== keep)
    expect(left.filter(m => m.depth > 0.01).length).toBeGreaterThan(left.length / 2)
    expect(left.at(-1)!.x).toBeGreaterThan(5990)
    // One busy patch cannot push out the rest of the world.
    const t = make(), far = t.add(500, 500, 0, 1, gravel, 'strip')
    for (let k = 0; k < 5000; k++) t.add(10, 10, k, 0.3, gravel, 'strip')
    expect(t.count).toBeLessThanOrEqual(cellCapacity + 1)
    expect(all(t)).toContain(far)
  })

  it('survives a save and load, twice, and keeps ageing where it left off', () => {
    const s = make()
    for (let k = 0; k < 500; k++)
      s.add(k * 7 - 1700, 900 - k * 3, k, 0.2 + (k % 20) / 5, { ...(k % 2 ? rut : gravel), width: 0.1 + (k % 5) / 10 }, k % 3 ? 'strip' : 'boot')
    s.exposure.advance(10030, () => snowing)
    const saved = JSON.parse(JSON.stringify(s.serialize()))
    expect(saved.marks.length).toBeLessThan(500 * 16 + 40 * 8 * 5)
    const back = new Store(new Exposure())
    expect(back.restore(saved)).toBe(true)
    expect(back.count).toBe(500)
    expect(back.exposure.minutes).toBe(10030)
    const near = (x: number, z: number, list: ReturnType<typeof all>) => list.reduce((a, b) => Math.hypot(a.x - x, a.z - z) < Math.hypot(b.x - x, b.z - z) ? a : b)
    const marks = all(back)
    for (const m of all(s)) {
      const n = near(m.x, m.z, marks)
      expect(Math.hypot(n.x - m.x, n.z - m.z)).toBeLessThan(0.002)
      expect(Math.cos(n.heading - m.heading)).toBeGreaterThan(0.99999)
      expect([n.ground, n.shape]).toEqual([m.ground, m.shape])
      expect(Math.abs(n.length - m.length)).toBeLessThan(0.01)
      expect(Math.abs(back.remaining(n) - s.remaining(m))).toBeLessThan(0.0015)
    }
    for (const x of [s, back]) x.exposure.advance(10100, () => ({ ...still, temp: 5 }))
    for (const m of all(s)) expect(Math.abs(back.remaining(near(m.x, m.z, marks)) - s.remaining(m))).toBeLessThan(0.0015)
    const again = new Store(new Exposure())
    again.restore(back.serialize())
    expect(again.serialize().marks.length).toBe(back.serialize().marks.length)
  })

  it('leaves clean ground for old, empty and damaged saves', () => {
    for (const bad of [undefined, null, {}, { v: 2 }, { v: 1, minutes: 5, marks: '%%' }, { v: 1, minutes: NaN, marks: '' }]) {
      const s = make()
      s.add(0, 0, 0, 1, rut, 'strip')
      expect(s.restore(bad)).toBe(false)
      expect(s.count).toBe(0)
    }
    const s = make()
    s.add(0, 0, 0, 1, rut, 'strip')
    const saved = s.serialize()
    expect(() => new Store(new Exposure()).restore({ ...saved, marks: saved.marks.slice(0, 8) })).not.toThrow()
  })
})

describe('in the game', () => {
  it('leaves ruts from all three real wheels in snow, under the axles, and next to none on a packed strip', () => {
    const roll = (air: Air) => {
      const tracks = createTracks(undefined, () => baseline), p = new Plane(), root = new T.Object3D()
      tracks.update(10000, () => air, 0, new T.Vector3())
      const place = () => {
        root.position.set(p.x, p.y, p.z)
        root.quaternion.setFromEuler(new T.Euler(p.pitch, -p.heading, -p.bank, 'YXZ'))
      }
      const axles: { x: number; z: number }[][] = [[], [], []]
      // Taxi power keeps the tail on the ground. Nobody is on the rudder, so the airplane swings.
      for (let k = 0; k < 6 / step; k++) {
        p.throttle = 0.45
        p.tick(neutral)
        place()
        tracks.wheels(p, root)
        root.updateMatrixWorld()
        if (k % 12 === 0) gear(p.wheels).forEach(({ at: [ahead, up, right] }, i) => {
          if (p.wheelContacts[i].load > 0) axles[i].push(root.localToWorld(new T.Vector3(right, up, -ahead)))
        })
      }
      return { axles, marks: all(tracks.store) }
    }
    const { axles, marks } = roll(snowing)
    expect(marks.length).toBeGreaterThan(3)
    expect(marks.every(m => m.ground === 'snow' && m.depth > 0.01)).toBe(true)
    const beside = (m: (typeof marks)[number], { x, z }: { x: number; z: number }) => {
      const dx = x - m.x, dz = z - m.z, sin = Math.sin(m.heading), cos = Math.cos(m.heading)
      const u = dx * sin + dz * cos
      return u > -0.06 && u < m.length + 0.06 && Math.abs(dx * cos - dz * sin) < 0.03
    }
    axles.forEach((path, i) => {
      const end = path.at(-1)!
      expect(Math.hypot(end.x - path[0].x, end.z - path[0].z), `wheel ${i} rolled`).toBeGreaterThan(2)
      // The last few centimetres are under the tyre until it rolls on.
      const past = path.filter(at => Math.hypot(at.x - end.x, at.z - end.z) > 0.5)
      const width = (m: { width: number }) => (i === 2 ? m.width < 0.15 : m.width > 0.2)
      const covered = past.filter(at => marks.some(m => width(m) && beside(m, at)))
      expect(covered.length / past.length, `wheel ${i} in its rut`).toBeGreaterThan(0.95)
    })
    const dry = roll(still).marks.filter(m => m.width > 0.2)
    expect(dry.every(m => m.depth < 0.006)).toBe(true)
  })

  it('leaves a left and a right boot print, and deeper ones under a load', () => {
    const tracks = createTracks(undefined, () => baseline), s = strips[0]
    tracks.update(10000, () => snowing, 0, new T.Vector3())
    tracks.boot(s.x, s.z, 0, -1, 0, 1.5)
    tracks.boot(s.x, s.z - 0.7, 0, -1, 0, 1.5)
    const [a, b] = all(tracks.store)
    expect(Math.abs(a.x - b.x)).toBeCloseTo(0.18, 2)
    expect([a.shape, b.shape]).toEqual(['boot', 'boot'])
  })

  it.each(['moose', 'bear', 'caribou'] as const)('puts down four feet a stride for a walking %s', species => {
    const b = new Behavior(species, 0.5), size = species === 'caribou' ? 0.663 : 1
    b.speed = 1.2
    let count = 0
    for (let k = 0; k < 1000; k++) {
      const was = b.stride
      b.stride += 0.02 * Math.PI * size
      footfalls(b, was, 1, () => count++)
    }
    expect(count).toBeGreaterThanOrEqual(39)
    expect(count).toBeLessThanOrEqual(41)
  })
})
