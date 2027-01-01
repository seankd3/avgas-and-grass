import { expect, it } from 'vitest'
import { shaderFunction } from '../../tests/shaderProbe'
import { clamp, random } from '../land'
import { Atmosphere, presets } from './atmosphere'
import { cloudCells, cloudExtinction, cloudField, cloudRank, deckRim, immersion, sheetWeight, showerShare, type CloudDeck } from './cloudField'
import { billowAt } from './clouds'

// The drawn density at a point: the march's own shader text, reading the same textures the way the
// GPU does close to the eye, including 8 bit texels.
const cells = cloudCells()
function channel(u: number, v: number, index: number) {
  const x = u * 256 - 0.5, y = v * 256 - 0.5, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j
  const at = (a: number, b: number) => cells[4 * ((b & 255) * 256 + (a & 255)) + index] / 255
  return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy
}
const plain = (name: string, globals = {}) => shaderFunction(cloudField, name, globals)
const wxTower = plain('wxTower'), wxCrown = plain('wxCrown')
const fetches = { wxTower, wxCrown, wxGrain: (u: number, v: number) => channel(u, v, 1), wxBillow: billowAt }
const drawnRank = plain('wxRank', {
  wxCells: cells,
  textureLod(data: Uint8Array, { x, y }: { x: number; y: number }, lod: number) {
    if (data !== cells || lod !== 0) throw new Error('Expected the near cloud field')
    const r = channel(x, y, 0)
    return { r, rba: { x: r, y: channel(x, y, 2), z: channel(x, y, 3) } }
  },
})
const drawnCumulus = plain('wxCumulus', fetches), drawnSheet = plain('wxSheet', fetches)
const drawnCumulusExtinction = plain('wxCumulusExtinction', { wxTower }), drawnSheetExtinction = plain('wxSheetExtinction')
const drawnRim = plain('wxDeckRim'), drawnWeight = plain('wxSheetWeight'), drawnShower = plain('wxShower')

function drawn(c: CloudDeck, x: number, y: number, z: number) {
  const up = y - c.base, w = drawnWeight(c.cover), rank = drawnRank({ x, y: z }, 0)
  return (1 - w) * drawnCumulus(x, up, z, clamp(up / c.depth), rank, c.cover, -2) * drawnCumulusExtinction(rank) +
    w * drawnSheet(x, up, z, c.depth, drawnRim(c.base, c.depth, c.mist), rank, c.cover, 0) * drawnSheetExtinction(c.mist)
}

it('breaks up repeating rows of cloud without biasing the weather report', () => {
  const rng = random(782), n = 8192
  const bins = new Uint16Array(10)
  const offsets = [[1, 0], [0, 1], [1, -1], [2, 0], [0, 3], [4, 4], [5, -1]]
  const delta = offsets.map(() => 0)
  for (let i = 0; i < n; i++) {
    const x = (rng() - .5) * 120000, z = (rng() - .5) * 120000
    const rank = cloudRank(x, z)
    bins[Math.min(9, Math.floor(rank * 10))]++
    if (i < 512) expect(drawnRank({ x, y: z }, 0)).toBeCloseTo(rank, 10)
    // A texture seam should be no more visible than a step inside a cell.
    expect(Math.abs(rank - cloudRank(x + .01, z - .01))).toBeLessThan(.001)
    offsets.forEach(([dx, dz], j) => {
      delta[j] += Math.abs(rank - cloudRank(x + dx * 10085, z + dz * 10085)) / n
    })
  }
  console.log('cloud rank by decile', Array.from(bins), 'mean change across old tiles', delta)
  for (const count of bins) expect(Math.abs(count / n - .1)).toBeLessThan(.02)
  for (const change of delta) expect(change).toBeGreaterThan(.22)
})

it('leaves air above the smaller cells before reaching the developed towers', () => {
  const c = { ...presets.clear, cover: .54 }, rng = random(401)
  let short = 0, developed = 0, tall = 0
  for (let i = 0; i < 4000; i++) {
    const x = rng() * 20000, z = rng() * 20000
    if (!cloudExtinction(c, x, c.base + .28 * c.depth, z)) continue
    const rank = cloudRank(x, z)
    const upper = cloudExtinction(c, x, c.base + .73 * c.depth, z)
    if (rank < .72) {
      short++
      expect(upper).toBe(0)
    }
    if (rank > .96) {
      developed++
      if (upper > .005) tall++
    }
  }
  expect(short).toBeGreaterThan(200)
  expect(developed).toBeGreaterThan(60)
  expect(tall / developed).toBeGreaterThan(.5)
})

it.each(['clear', 'overcast', 'drizzle', 'rain'] as const)('flies in the cloud that is drawn: %s', preset => {
  const c = presets[preset], rng = random(preset.length * 91)
  let inside = 0, open = 0
  for (let i = 0; i < 1000; i++) {
    const x = (rng() - 0.5) * 40000, z = (rng() - 0.5) * 40000, y = c.base - 80 + rng() * (c.depth + 160)
    const shown = drawn(c, x, y, z), flown = cloudExtinction(c, x, y, z)
    expect(Math.abs(shown - flown)).toBeLessThan(2e-4)
    if (immersion(shown) > 0.5) inside++
    if (shown === 0) open++
  }
  expect(inside).toBeGreaterThan(60)
  expect(open).toBeGreaterThan(60)
})

it('halfway between broken and overcast both kinds still agree', () => {
  const c = { ...presets.clear, cover: 0.7 }, rng = random(5)
  for (let i = 0; i < 400; i++) {
    const x = rng() * 3e4, z = rng() * 3e4, y = c.base - 60 + rng() * (c.depth + 120)
    expect(Math.abs(drawn(c, x, y, z) - cloudExtinction(c, x, y, z))).toBeLessThan(2e-4)
  }
  for (const v of [0, 0.4, 0.6, 0.77, 1]) {
    expect(drawnWeight(v)).toBeCloseTo(sheetWeight(v))
    expect(drawnShower(v)).toBeCloseTo(showerShare(v))
    expect(drawnRim(900 * v, 500, v)).toBeCloseTo(deckRim(900 * v, 500, v))
  }
})

/** Share of the ground under more than half shade with the sun overhead. */
function shaded(cover: number) {
  const { base, depth, mist } = presets.clear, n = 40, steps = 16
  let dark = 0
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let tau = 0
    for (let k = 0; k < steps; k++)
      tau += cloudExtinction({ base, depth, cover, mist }, i * 252.3, base - 60 + ((k + 0.5) / steps) * (depth + 120), j * 251.7) * (depth + 120) / steps
    if (tau > Math.LN2) dark++
  }
  return dark / n ** 2
}

it('shades the share of the ground that the cover promises', () => {
  let before = -1
  for (const cover of [0, 0.1, 0.2, 0.32, 0.45, 0.6, 0.75, 0.9, 1]) {
    const share = shaded(cover)
    expect(Math.abs(share - cover)).toBeLessThan(0.09)
    expect(share).toBeGreaterThan(before)
    before = share
  }
  expect(shaded(presets.clear.cover)).toBeLessThan(0.5)
})

it('drifts with the wind that blows at the clouds, whichever way it turns', () => {
  const air = new Atmosphere(), p = { x: 0, y: 10, z: 0, speed: 0 }
  air.set({ ...presets.clear, wx: -9, wz: 4 }, 0)
  air.advance(60, p)
  expect(air.driftX).toBeLessThan(-9 * 60 * 0.9)
  expect(air.driftX / air.driftZ).toBeCloseTo(-9 / 4)
  const west = air.driftX
  air.set({ ...presets.clear, wx: 9, wz: 0 }, 0)
  air.advance(60, p)
  expect(air.driftX).toBeGreaterThan(west + 9 * 60 * 0.9)
  // The same piece of cloud is downwind of where it stood.
  const c = air.conditions, at = { x: 900, y: c.base + 200, z: 300 }
  expect(cloudExtinction(c, at.x + air.driftX, at.y, at.z + air.driftZ, air.driftX, air.driftZ))
    .toBeCloseTo(cloudExtinction(c, at.x, at.y, at.z), 9)
})

it('ices, blinds and shakes the airplane inside a drawn cloud and in clear air beside it leaves it alone', () => {
  const air = new Atmosphere()
  air.set({ ...presets.clear, temp: 2 }, 0)
  const c = air.conditions, y = c.base + 180
  let cloudy: { x: number; y: number; z: number } | undefined, open: typeof cloudy
  for (let x = 0; x < 12000 && !(cloudy && open); x += 60) {
    const e = immersion(cloudExtinction(c, x, y, 0))
    if (e === 1) cloudy ??= { x, y, z: 0 }
    if (e === 0) open ??= { x, y, z: 0 }
  }
  const fly = (at: { x: number; y: number; z: number }) => {
    const a = new Atmosphere()
    a.set({ ...c }, 0)
    a.advance(1 / 60, { ...at, speed: 35 })
    return { rate: a.icingRate, seen: a.sample(at).visibility, wind: a.windAt(at.x, at.y, at.z).length() }
  }
  const inside = fly(cloudy!), outside = fly(open!)
  expect(inside.rate).toBeGreaterThan(0.002)
  expect(outside.rate).toBeLessThan(1e-9)
  expect(inside.seen).toBeLessThan(100)
  expect(outside.seen).toBeGreaterThan(4000)
  expect(inside.wind).toBeGreaterThan(0)
  expect(outside.wind).toBe(0)
})
