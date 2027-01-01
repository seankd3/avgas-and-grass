import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, falls, smooth } from '../../land'
import { inland, runoff } from '../../worldsim'
import { stream } from '../../../tests/spots'
import { patch } from '../patch'
import { impact } from './cascades'
import { channelGeometry, surfaceCurrent } from './channel'
import { fragmentShader, vertexShader } from './shader'

// Evaluate the production scalar GLSL with the same inputs as the shader.
function scalar(name: string) {
  const [, args, body] = fragmentShader.match(new RegExp('float ' + name + '\\(([^)]*)\\)\\{([^}]+)\\}'))!
  return new Function('smoothstep', 'clamp', 'time', ...args.replaceAll('float ', '').split(','),
    'const {min,max,sin,abs}=Math, inversesqrt=x=>1/Math.sqrt(x);' + body.replaceAll('const float ', 'const ').replaceAll('float ', 'let '))
    .bind(null, smooth, T.MathUtils.clamp)
}

it('resets only invisible parcels, with finite constant variance through each handover', () => {
  const weight = scalar('parcelWeight').bind(null, 0)
  expect(weight(0)).toBe(0)
  expect(weight(1)).toBe(0)
  expect(weight(.5)).toBe(1)
  for (let i = 0; i <= 100; i++) {
    const t = i / 100
    const a = weight(t), b = weight((t + .5) % 1)
    const norm = Math.hypot(a, b)
    expect(a + b).toBeCloseTo(1)
    expect((a / norm) ** 2 + (b / norm) ** 2).toBeCloseTo(1)
  }
  expect(fragmentShader).toContain('along(velocity,axis)*(sc/.19)')
})

it('breaks progressively on steeper beds, faster runs and shallower bar crossings', () => {
  const energy = scalar('rapidEnergy').bind(null, 0)
  const foam = scalar('rapidFoam').bind(null, 0)
  for (const h of [-1, 0, .15, .4, 1, 4, 100]) {
    for (const fall of [0, .03, .08, .16, .5]) {
      let previous = 0
      for (const speed of [0, .1, .4, .9, 1.6, 3, 9]) {
        const e = energy(speed, h, fall, 0)
        expect(e).toBeGreaterThanOrEqual(previous)
        expect(e).toBeLessThanOrEqual(1)
        expect(foam(e, 0, 1, 1, .5, .7, .65)).toBeGreaterThanOrEqual(foam(previous, 0, 1, 1, .5, .7, .65))
        if (speed === 0 || h <= 0) expect(e).toBe(0)
        previous = e
      }
    }
  }
  expect(energy(1.7, .4, 0, 0)).toBeGreaterThan(energy(1.7, 3, 0, 0))
  // A fast but deep reach at low Froude number should not carry breaking
  // crests from bank to bank. A bed step at the same speed still can.
  expect(energy(3, 22, 0, 0)).toBe(0)
  expect(energy(3, 22, .16, 0)).toBeGreaterThan(.5)
  expect(energy(1.7, 3, 0, 1)).toBeGreaterThan(energy(1.7, 3, 0, 0))
  const slopes = [0, .03, .08, .16].map(fall => energy(1.4, 2, fall, 0))
  expect(slopes.every((e, i) => !i || e > slopes[i - 1])).toBe(true)
  expect(foam(0, 0, 0, 1, 1, 1, 1)).toBe(0)
})

it('forms smooth current lanes in running water and scatters them on breaking crests', () => {
  const slick = scalar('currentSlick').bind(null, 0)
  expect(slick(0, 2, 0, .25)).toBe(0)
  expect(slick(1, .1, 0, .25)).toBe(0)
  expect(slick(1, 2, 0, -.2)).toBe(0)
  const run = slick(1, 2, 0, .25)
  expect(slick(1, 2, 1, .25)).toBeLessThan(.25 * run)
  expect(slick(1, .8, 0, .25)).toBeLessThan(run)
  expect(slick(1, .8, 0, .25)).toBeGreaterThan(0)
})

it('reveals pebble crowns through a draining film and moves the swash edge up the bank', () => {
  const stone = scalar('exposedStone').bind(null, 0)
  const wash = scalar('bankWash').bind(null, 0)
  const high = stone(.06, 1, .16, 0, 5)
  expect(high).toBeCloseTo(.5)
  expect(stone(.06, 1, .16, 1, 5)).toBeLessThan(high)
  expect(stone(.06, .3, .16, 0, 5)).toBe(0)
  expect(stone(.06, 1, .01, 0, 5)).toBe(0)
  expect(stone(.12, 1, .16, 0, 5)).toBe(0)
  expect(stone(.01, 1, .16, 0, 64)).toBe(0)
  expect(wash(.05, .01, 1, 0, 1)).toBe(0)
  expect(wash(.05, .01, 0, 0, 0)).toBe(0)
  expect(wash(.05, .01, 1, 0, 0)).toBeGreaterThan(wash(.13, .01, 1, 0, 0))
  expect(wash(.05, .01, .3, 0, 0)).toBeLessThan(wash(.13, .01, .3, 0, 0))
  for (const surge of [-1, 0, 1]) for (const wave of [.1, .5, 1]) {
    expect(wash(.4, .6, wave, surge, 0)).toBe(0)
  }
})

it('keeps ice and windless still shores quiet and animates the wet line with either driver', () => {
  const wash = scalar('swash')
  const cover = scalar('foamCoverage').bind(null, 0)
  for (const bubbles of [-.71, 0, .71]) {
    expect(cover(0, bubbles, 0)).toBe(0)
    expect(cover(2, bubbles, 1)).toBe(0)
    expect(cover(.7, bubbles, .25)).toBeCloseTo(.5 * cover(.7, bubbles, 0))
  }
  for (const t of [0, 1, 125]) {
    expect(wash(t, .5, 0, 0, 0)).toBe(0)
    expect(wash(t, .5, 40, 1, 1)).toBe(0)
    expect(wash(t, .5, 0, 1, 0)).toBeGreaterThan(0)
    expect(wash(t, .5, 14, 0, 0)).toBeGreaterThan(0)
  }
  expect(wash(0, .5, 14, 0, 0)).not.toBe(wash(1, .5, 14, 0, 0))
  expect(fragmentShader).toMatch(/else if\(frozen>\.5\)\{[^}]+\}else\{\s*color = surface\(/)
  expect(vertexShader).toContain('if(sea.x+sea.y>0. && flow.w>=0. && response<=0.){')
})

it('runs the same crest onto wet shingle and breaks it over a shallow bed', () => {
  const wash = scalar('seaWash').bind(null, 0)
  const spill = scalar('spilling').bind(null, 0)
  const wet = scalar('beachWetness').bind(null, 0)
  expect(wash(0, 0, 0)).toBe(0)
  expect(wash(0, 0, .8)).toBeGreaterThan(0)
  const high = wash(.16, .11, 0), low = wash(-.16, .11, 1)
  expect(high).toBe(wash(.16, .11, 1))
  expect(high).toBeGreaterThan(low)
  expect(wet(.36, .01, .5, high)).toBeGreaterThan(wet(.36, .01, .5, low))
  expect(spill(-.16, .15, .02, .08)).toBe(0)
  expect(spill(.16, .15, .02, .08)).toBe(1)
  expect(spill(.16, .15, .02, 2)).toBe(0)
  expect(spill(.16, .8, .02, .08)).toBe(0)
  expect(spill(.44, .8, .02, .08)).toBeGreaterThan(.9)
  expect(spill(.16, .65, .6, .08)).toBeGreaterThan(0)
})

it('keeps tributaries clear at equal speed while fast glacial water carries more flour', () => {
  const load = scalar('flourLoad').bind(null, 0)
  const scatter = scalar('flourScatter').bind(null, 0)
  for (const thread of [-.71, 0, .71]) {
    expect(load(0, 0, 0, thread)).toBe(0)
    expect(load(1, 0, 2.7, thread)).toBeGreaterThan(load(1, 0, .3, thread))
    expect(load(1, 1, 2.7, thread)).toBeLessThan(.031)
  }
  expect(scatter(-1)).toBeGreaterThan(scatter(1))
  for (const angle of [-1.001, -1, 0, 1, 1.001]) expect(Number.isFinite(scatter(angle))).toBe(true)
})

it('retains flour over bars, settling in deep pools without adding sediment to lakes', () => {
  const source = scalar('flourLoad').bind(null, 0)
  const retained = scalar('suspendedFraction').bind(null, 0)
  for (const speed of [0, .6, 1.7, 3.2, 6]) for (const plume of [0, .5, 1]) {
    let previous = 1
    for (const depth of [0, .6, 1.5, 2, 4, 7, 10, 13, 26]) {
      const fraction = retained(depth, speed, plume)
      expect(fraction).toBeGreaterThan(0)
      expect(fraction).toBeLessThanOrEqual(previous)
      if (depth <= 1.5) expect(fraction).toBe(1)
      expect(source(0, 0, speed, .4) * fraction).toBe(0)
      previous = fraction
    }
  }
  expect(retained(9, 3, .5)).toBeGreaterThan(retained(9, .5, .5))
  expect(retained(9, 2, 1)).toBeGreaterThan(retained(9, 2, 0))
})

it('accelerates downhill and pins seasonal low-water shorelines', () => {
  const { x, z } = stream()
  const run = (grade: number) => Math.hypot(...surfaceCurrent(x, z, 1, (u, v) => {
    const way = runoff(x, z, true)!
    return 100 - grade * ((u - x) * Math.cos(way.angle) + (v - z) * Math.sin(way.angle))
  }))
  expect(run(.22)).toBeGreaterThan(run(0))

  const terrain = patch(0, 0, 32)
  const { position } = terrain.attributes
  for (let i = 0; i < position.count; i++) position.setY(i, i === 144 ? 1 : i === 146 ? -.2 : -2)
  const sea = channelGeometry(terrain, () => -6)!
  const { flow, lane } = sea.attributes, indices = sea.index!.array
  let pinned = 0
  for (let i = 0; i < indices.length; i += 3) {
    const tri = Array.from(indices.slice(i, i + 3))
    if (flow.getW(tri[0]) < 0 || !tri.some(v => flow.getZ(v) <= .25)) continue
    for (const v of tri) expect(lane.getY(v)).toBeLessThan(0)
    pinned++
  }
  expect(pinned).toBeGreaterThan(0)
  sea.dispose()
  terrain.dispose()
})

it('feathers the wet film to zero within the seasonal decal on either side of the bank', () => {
  const wet = scalar('beachWetness').bind(null, 0)
  const coverage = scalar('beachCoverage').bind(null, 0)
  expect(coverage(-.18, 0)).toBe(0)
  expect(coverage(0, 0)).toBe(1)
  expect(coverage(0, 64)).toBe(0)
  expect(wet(.8, .6, 0, 1)).toBe(0)
  expect(wet(.1, .06, .5, 1)).toBeGreaterThan(wet(.1, .06, .5, 0))
  for (const wash of [0, .5, 1]) for (const noise of [0, .5, 1]) {
    let previous = 1
    for (let i = -20; i <= 80; i++) {
      const value = wet(i / 100, .04, noise, wash)
      expect(value).toBeLessThanOrEqual(previous)
      expect(value).toBeGreaterThanOrEqual(0)
      previous = value
    }
  }
})

it('holds aerated water under falling jets and dissipates the wash before the pool edge', () => {
  const foam = scalar('impactFoam')
  for (const churn of [-.5, 0, .5]) for (let t = 0; t < 10; t += .2) {
    expect(foam(0, 0, churn, t)).toBeGreaterThan(.8)
    expect(foam(0, 2, churn, t)).toBe(0)
  }
  expect(foam(0, 1.3, 0, 0)).not.toBeCloseTo(foam(0, 1.3, 0, 3))
})

it('fans out from each landing, recirculates within the basin and fades into the outlet', () => {
  const profile = scalar('jetProfile').bind(null, 0)
  const basin = scalar('poolInfluence').bind(null, 0)
  const foam = scalar('foamTrail').bind(null, 0)
  expect(falls.length).toBeGreaterThan(0)
  for (const source of falls) {
    const { x, z, width } = impact(source)
    const run = source.radius
    expect(basin(Math.hypot(source.x - x, source.z - z) / source.radius)).toBe(1)
    expect(profile(0, 0, width)).toBe(1)
    expect(profile(0, -width, width)).toBe(0)
    const centre = profile(0, run, width)
    expect(centre).toBeGreaterThan(0)
    expect(centre).toBeLessThan(1)
    expect(foam(1, 0)).toBe(1)
    expect(foam(centre, run / width)).toBeLessThan(centre)
    expect(foam(centre, 5)).toBe(0)
    expect(profile(width, run, width) / centre).toBeGreaterThan(profile(width, 0, width))
    expect(profile(width, run, width)).toBeLessThan(centre)
  }
  expect(basin(1)).toBeGreaterThan(basin(1.25))
  expect(basin(1.6)).toBe(0)
})

it('keeps sediment streaks bounded in deep water with the matching sampling footprint', () => {
  const decay = scalar('shearFalloff').bind(null, 0)
  const shear = (depth: number) => depth * decay(depth)
  for (const h of [.05, .4, 1, 20, 100]) {
    expect(shear(h)).toBeLessThan(5)
    expect((shear(h + .001) - shear(h - .001)) / .002).toBeCloseTo(decay(h) ** 2, 6)
  }
})

it('lets a stream break white on a steep reach and glide over a level one', () => {
  const steep: number[] = [], level: number[] = []
  for (let x = -20000; x < 20000; x += 40) for (let z = -20000; z < 20000; z += 40) {
    const here = runoff(x, z)
    if (!here?.stream || here.area < 60) continue
    const depth = inland(x, z)
    if (depth < .15 || depth > .8) continue
    const levels: number[] = []
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      const near = runoff(x + 12 * i, z + 12 * j)
      if (near?.stream) levels.push(near.level)
    }
    const drop = Math.max(...levels) - Math.min(...levels)
    const speed = Math.hypot(...surfaceCurrent(x, z, depth, altitude)), froude = speed / Math.sqrt(9.81 * depth)
    if (levels.length > 6 && drop < .05) level.push(froude)
    if (drop > 1.5) steep.push(froude)
  }
  expect(Math.min(steep.length, level.length)).toBeGreaterThan(20)
  // The shader starts to break the water at .22.
  expect(Math.max(...level)).toBeLessThan(.22)
  expect(steep.sort((a, b) => a - b)[steep.length >> 1]).toBeGreaterThan(.45)
})
