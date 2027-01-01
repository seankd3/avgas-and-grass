import { surveyAltitude, approach, apron, bank, barren, clamp, ecology, noise, random, smooth, stripDistance, stripsBy } from '../../land'
import { nearSupply } from '../../places/settlements'
import { trailGap } from '../../wildlife/trails'
import { freshwaterKind, wayGap } from '../../worldsim'
import { nearPier } from '../alpine/footprint'
import { ecology as treesAt } from '../ecology'
import { bluejoint } from './groundGroups'
import { pool } from './pools'

// Where the low plants of scrub.ts stand, and which. No drawing here, so that a
// worker can lay them out.
export const shapes = ['shrub', 'tussock', 'fern', 'club', 'mat'] as const
export const [shrub, tussock, fern, club, mat] = [0, 1, 2, 3, 4]

// Every layer reaches further with fewer plants. Each thins out plant by plant
// as the ones that stay `spread`, so the cover never ends in a ring. Far ones
// stand for a whole patch and `blend` towards the colour of the soil.
export const layers = [
  { reach: 42, pitch: 8, each: 136, budget: 3, size: .8, spread: 1.2, blend: 0 },
  { reach: 130, pitch: 16, each: 110, budget: 2, size: 1, spread: 1.7, blend: .15 },
  { reach: 320, pitch: 32, each: 92, budget: 3, size: 1.2, spread: 2.6, blend: .35 },
]
export const stride = 15

type Tone = readonly [number, number, number]
const mix = (a: Tone, b: Tone, t: number): Tone => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

type Habitat = NonNullable<ReturnType<typeof ecology>>
/**
 * Which plant takes a spot, or none. `patch` picks between neighbours that like
 * the same ground, so each kind stands in drifts.
 */
export function choose(e: Habitat, x: number, z: number, roll: number) {
  const woods = smooth(.16, .5, e.canopy), open = 1 - .85 * woods
  const cold = smooth(.1, .6, e.permafrost), damp = clamp(Math.max(e.moisture, e.wetness))
  const broad = noise(x / 23 + 5, z / 19 - 8), near = noise(x / 5.3 - 3, z / 4.7 + 21), other = noise(x / 11 + 40, z / 13)
  const drift = (n: number) => .12 + 1.5 * smooth(.32, .68, n)
  const weights = [
    // Dwarf birch and its company on open ground.
    open * (.3 + 1.2 * e.dwarfBirch + .5 * e.heath) * drift(.6 * broad + .4 * near),
    // Blueberry, crowberry and labrador tea go nearly everywhere.
    (.34 + .5 * e.heath + .22 * woods) * drift(.5 * (1 - broad) + .5 * other),
    open * (.1 + 1.1 * e.tussock + .55 * smooth(.35, .8, damp)) * drift(.5 * (1 - other) + .5 * near),
    // Willow and alder scrub along the drains.
    .7 * open * clamp(e.willow + e.alder) * drift(.7 * other + .3 * near),
    1.15 * woods * (1 - cold) * smooth(.12, .5, damp) * drift(.5 * other + .5 * near),
    // Devil's club wants deep shade, and leaves room between its thickets.
    .7 * smooth(.45, .8, e.canopy) * (1 - cold) * smooth(.3, .68, damp) * drift(.65 * (1 - broad) + .35 * near),
  ]
  const total = weights.reduce((a, b) => a + b)
  // Close to a full stand on good soil, and scattered on stones.
  const cover = clamp(1.8 * total) * (1 - .92 * smooth(.12, .7, e.scree))
  let pick = roll / Math.max(cover, 1e-6)
  if (pick >= 1) return
  pick *= total
  return weights.findIndex(w => (pick -= w) < 0)
}

const lichen: Tone = [.158, .146, .078]
// The mean colours of the ground in terrain.ts.
const openSoil: Tone = [.098, .092, .041], woodSoil: Tone = [.062, .066, .028]
const palette: readonly (readonly [Tone, Tone])[] = [
  [[.128, .132, .045], [.192, .096, .040]],
  [[.082, .108, .042], [.148, .080, .042]],
  [[.160, .165, .056], [.262, .190, .078]],
  [[.108, .138, .052], [.200, .172, .048]],
  [[.112, .170, .040], [.205, .172, .050]],
  [[.108, .162, .043], [.212, .188, .052]],
]
// Width and height at least, and how much more a vigorous plant has.
const build: readonly (readonly [number, number, number, number])[] = [
  [.6, .55, .2, .3], [.85, .75, .11, .13], [.42, .36, .26, .24], [.9, .8, .55, .7], [.75, .65, .38, .4], [.8, .7, .6, .65],
]
const shapeOf = [shrub, mat, tussock, shrub, fern, club]

export function plot(i: number, j: number, { pitch, each, size, reach, spread, blend }: typeof layers[number]) {
  const data: number[] = [], rng = random(Math.imul(i, 73259) ^ Math.imul(j, 28181) ^ Math.imul(reach, 6151))
  const left = i * pitch, top = j * pitch
  const pads = stripsBy(left, top).filter(s => stripDistance(s, left + pitch / 2, top + pitch / 2) < 60 + pitch)
  // The survey of soils is far coarser than this.
  const cells = new Map<number, ReturnType<typeof ecology>>()
  function soil(x: number, z: number) {
    const u = Math.floor(x / 8), v = Math.floor(z / 8), key = (u - Math.floor(left / 8)) * 64 + v - Math.floor(top / 8)
    if (!cells.has(key)) cells.set(key, ecology(8 * u + 4, 8 * v + 4))
    return cells.get(key)
  }
  // Trees are cut back from flight paths, roads, yards and banks (../ecology.ts).
  const crowns = new Map<number, number>()
  function shade(x: number, z: number, { canopy }: Habitat) {
    if (canopy < .1) return canopy
    const u = Math.floor(x / 4), v = Math.floor(z / 4), key = (u - Math.floor(left / 4)) * 64 + v - Math.floor(top / 4)
    let kept = crowns.get(key)
    if (kept === undefined) crowns.set(key, kept = treesAt(4 * u + 2, 4 * v + 2).canopy)
    return Math.min(canopy, kept)
  }
  for (let k = 0; k < each; k++) {
    const x = left + rng() * pitch, z = top + rng() * pitch
    const roll = rng(), vigour = rng(), own = rng(), turn = rng() * Math.PI * 2, ripe = rng()
    if (apron(x, z) < 4 || barren(x, z)) continue
    const e = soil(x, z)
    if (!e) continue
    // The soil says what forest could stand here. Ferns and devil's club go by the trees that do.
    const canopy = shade(x, z, e)
    // Bluejoint crowds out nearly everything lower than itself.
    const kind = choose({ ...e, canopy }, x, z, roll / (1 - .85 * smooth(.3, .75, bluejoint(e, approach(x, z)))))
    if (kind === undefined || kind < 0) continue
    const [w0, w1, h0, h1] = build[kind], tall = h0 + h1 > 1
    if (bank(x, z) < (tall ? 7 : 5) || freshwaterKind(x, z) || trailGap(x, z) < .4 + .5 * size * (w0 + w1) * (1 + .6 * spread) || wayGap(x, z) < 1.2 ||
        nearSupply(x, z, 1.5) || nearPier(x, z, 1.5) ||
        pads.some(s => stripDistance(s, x, z) < (s.surface === 'sand' ? 55 : tall ? 30 : 9))) continue
    // Stand on the same two triangles as the 2 m ground.
    const a = 2 * Math.floor(x / 2), b = 2 * Math.floor(z / 2), u = (x - a) / 2, v = (z - b) / 2
    const nw = surveyAltitude(a, b), se = surveyAltitude(a + 2, b + 2), cross = u > v ? surveyAltitude(a + 2, b) : surveyAltitude(a, b + 2)
    const dx = u > v ? cross - nw : se - cross, dz = se - nw - dx
    const y = nw + u * dx + v * dz, grade = Math.hypot(dx, dz) / 2
    if (y < .7 || grade > .95) continue
    // Only sedge has its feet in a bog pool, and none stands in the middle.
    const pond = pool(x, z, y, grade, { moisture: e.moisture, canopy })
    if (pond > (shapeOf[kind] === tussock ? .45 : .08)) continue
    // Wind keeps everything low towards the last of the soil.
    const high = Math.min(smooth(330, 640, y + 60 * (noise(x / 40, z / 37) - .5)), smooth(.3, .72, e.scree + .2 * (noise(x / 40, z / 37) - .5)))
    if (own < high) continue
    const small = size * (1 - .45 * high)
    const hue = clamp(noise(x / 17 + 60, z / 15) * 1.4 - .34 + .5 * (ripe - .5) + .25 * high)
    const [green, turned] = palette[kind]
    // Reindeer lichen lies pale among the berries where it is cold and dry.
    const pale = kind === 1 && e.permafrost * (1 - e.wetness) > 1.35 - ripe
    const tone = mix(pale ? lichen : mix(green, turned, hue), mix(openSoil, woodSoil, smooth(.2, .6, canopy)), blend), light = .84 + .34 * vigour
    // Devil's club has few and broad leaves. Spread any wider they would lie there like sheets.
    data.push(x, y, z, small * (w0 + w1 * vigour), small * (h0 + h1 * vigour * (.6 + .4 * ripe)), turn, own, reach,
      dx / 2, dz / 2, tone[0] * light, tone[1] * light, tone[2] * light, shapeOf[kind], shapeOf[kind] === club ? Math.min(.8, spread) : spread)
  }
  return bundle(data)
}

export type Plot = ReturnType<typeof bundle>
/** Plants by kind, and the furthest seen first, so that a refresh can copy them a run at a time. */
function bundle(data: number[]) {
  const order = Array.from({ length: data.length / stride }, (_, k) => k * stride)
    .sort((a, b) => data[a + 13] - data[b + 13] || data[b + 6] - data[a + 6])
  const plants = new Float32Array(data.length), ends = new Uint32Array(shapes.length + 1)
  let low = Infinity, high = -Infinity
  order.forEach((from, k) => {
    for (let c = 0; c < stride; c++) plants[k * stride + c] = data[from + c]
    ends[data[from + 13] + 1] = k + 1
    low = Math.min(low, data[from + 1])
    high = Math.max(high, data[from + 1])
  })
  for (let k = 1; k < ends.length; k++) ends[k] = Math.max(ends[k], ends[k - 1])
  return { plants, ends, low, high }
}
