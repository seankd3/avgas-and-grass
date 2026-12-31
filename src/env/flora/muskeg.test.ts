import { expect, it } from 'vitest'
import { blend, clamp, smooth } from '../../land'
import terrain from '../terrain.ts?raw'
import { muskegBog, muskegFloor, muskegPool, muskegSky } from './muskeg'
import { flark } from './pools'

type Vec2 = [number, number]
type Vec4 = { r: number; g: number; b: number; a: number; rg: Vec2 }
const v4 = (r = 0.5, g = 0.5, b = 0.5, a = 0.5): Vec4 => ({ r, g, b, a, rg: [r, g] })

const baseSite = {
  p: [120, 6280] as Vec2,
  // The ground a pixel covers, sideways and onwards.
  pDx: [0, 0] as Vec2,
  pDy: [0, 0] as Vec2,
  drainage: 0.78,
  slope: 0.9994,
  h: 42,
  toe: 95,
  shore: 0,
  wet: 0,
  boundary: 250,
  kind: 0,
  strip: { x: 0, y: 0, z: 0, w: 0 },
  land: { x: 110, y: 250, z: 0.02, w: 0 },
  species: { x: 0, y: 0, z: 0.35, w: 0 },
  broad: v4(0.5, 0.5, 0.5, 0.5),
  sag: 0.5,
  rough: v4(0.5, 0.5, 0.5, 0.5),
  grain: v4(0.5, 0.5, 0.62, 0.5),
  grit: v4(0.5, 0.5, 0.5, 0.5),
}
const surveyFields = {
  region: 1,
  water: v4(0.18, 0.82, 0.6, 0.1),
  coverMap: v4(0, 0, 0, 0),
}
const baseMoss: [number, number, number] = [0.065, 0.09, 0.035]

function evalMuskeg(survey: boolean, overrides: Partial<typeof baseSite & typeof surveyFields> = {}) {
  const s = { ...baseSite, ...(survey ? surveyFields : {}), ...overrides }
  // One channel at a time, so a colour is a number. The noise is given, and what only leans the light is left out.
  const preprocess = (src: string) =>
    src
      .replace(/\/\/.*/g, '')
      .replace(/#ifdef TERRAIN_FIELDS([^]*?)#endif/g, survey ? '$1' : '')
      .replace(/(vec2 (bent|rise)|mat2 askew|float sag|groundPbrNorm) \*?= [^;]+;/g, '')
      .replace(/if\(foot < 3\.\)\{[^}]+\}/, '')
      .replace(/vec4 tuft = [^;]+;/, 'let tuft = { b: .18, a: .43 };')
      .replace(/vec2 bogWarp = [^;]+;/, `let bogWarp = {
        x: p[0] * .105 + 30. * (sag - .5) + 3.2 * (rough.b - .5),
        y: p[1] * .105 + 30. * (.5 - sag) + 3.2 * (rough.b - .5),
      };`)
      .replace(/\bp\.x\b/g, 'p[0]')
      .replace(/\bp\.y\b/g, 'p[1]')
      .replace(/\b(float|vec[234])\s+(?=\w+ =)/g, 'let ')

  const body = `
    let bog = 0, hummock = 0, pool = 0, flark = 0;
    let moss = _moss, soil = _moss;
    ${preprocess(muskegBog)}
    ${preprocess(muskegFloor)}
    soil = moss;
    ${preprocess(muskegPool)}
    return { bog, hummock, pool, soil };
  `
  const keys = Object.keys(s)
  const fn = new Function(
    's', '_moss', 'smoothstep', 'mix', 'clamp', 'vec3',
    `const { min, max, sin, cos, abs, hypot } = Math, length = v => hypot(...v);
     const { ${keys.join(', ')} } = s;
     ${body}`,
  )
  const rgb: number[] = []
  let out = { bog: 0, hummock: 0, pool: 0 }
  for (let i = 0; i < 3; i++) {
    const r = fn(s, baseMoss[i], smooth, blend, clamp, (...c: number[]) => c[i]) as {
      bog: number
      hummock: number
      pool: number
      soil: number
    }
    rgb.push(r.soil)
    out = { bog: r.bog, hummock: r.hummock, pool: r.pool }
  }
  return { ...out, soil: rgb as [number, number, number] }
}

it('keeps the weather pool-light hook intact in terrain.ts', () => {
  expect(terrain).toContain('pool*vec3(')
})

it('separates rust sedge strings, green moss margins and dark peat hollows across viewing distances', () => {
  const samples = Array.from({ length: 72 }, (_, i) =>
    evalMuskeg(true, { p: [100 + i * 1.1, 6280] }),
  )
  const raised = samples.filter((s) => s.hummock > 0.85)
  const hollow = samples.filter((s) => s.hummock < 0.15)
  const margin = samples.filter((s) => s.hummock > 0.35 && s.hummock < 0.65)
  expect(raised.length).toBeGreaterThan(5)
  expect(hollow.length).toBeGreaterThan(5)
  expect(margin.length).toBeGreaterThan(2)
  // Raised mats read warmer/rustier than dark peat hollows; margins carry green moss.
  expect(raised[0].soil[0]).toBeGreaterThan(1.8 * hollow[0].soil[0])
  expect(raised[0].soil[0]).toBeGreaterThan(raised[0].soil[1])
  expect(margin[0].soil[1] / margin[0].soil[0]).toBeGreaterThan(1.1 * raised[0].soil[1] / raised[0].soil[0])
  // The strings stay in place from a walk to where a pixel covers eight metres.
  const cruise = evalMuskeg(true, { p: [100 + samples.findIndex((s) => s.hummock > 0.85) * 1.1, 6280], pDx: [8, 0], pDy: [0, 8] })
  expect(cruise.hummock).toBeGreaterThan(0.8)
})

it('confines pools to flat, saturated peat hollows and separates damp clearings from ponds', () => {
  const hollowPt = Array.from({ length: 48 }, (_, i) => [100 + i * 1.1, 6280] as Vec2).find(
    (p) => evalMuskeg(true, { p }).hummock < 0.1,
  )!
  const raisedPt = Array.from({ length: 48 }, (_, i) => [100 + i * 1.1, 6280] as Vec2).find(
    (p) => evalMuskeg(true, { p }).hummock > 0.9,
  )!
  // Water stands only where the peat has sunk.
  // The sinking also moves the strings, so look along the line for a hollow.
  const lowest = (relief: number) => Array.from({ length: 48 }, (_, i) =>
    evalMuskeg(true, { p: [100 + i * 1.1, 6280], sag: relief })).sort((a, b) => a.hummock - b.hummock)[0]
  const wetHollow = lowest(0.66), dryHollow = lowest(0.4)
  expect(dryHollow.pool).toBeLessThan(0.1)
  const wetRaised = evalMuskeg(true, { p: raisedPt })
  expect(wetHollow.pool).toBeGreaterThan(0.5)
  expect(wetRaised.pool).toBe(0)

  // A moderately damp clearing stays solid (no pond) even on flat open ground.
  const dampClearing = evalMuskeg(false, { p: hollowPt, sag: 0.7, drainage: 0.56, grain: v4(0.5, 0.5, 0.45, 0.5) })
  expect(dampClearing.bog).toBeGreaterThan(0.25)
  expect(dampClearing.pool).toBe(0)

  // Closed canopy suppresses pools.
  expect(evalMuskeg(true, { p: hollowPt, land: { x: 110, y: 250, z: 0.35, w: 0 } }).pool).toBe(0)
})

it('never climbs hillsides, masks landing strips, enters banks/channels or invades dry burn scars', () => {
  const hollowPt = Array.from({ length: 48 }, (_, i) => [100 + i * 1.1, 6280] as Vec2).find(
    (p) => evalMuskeg(true, { p }).hummock < 0.1,
  )!
  // Hillside (> 6 deg) has zero pool; steep slope (> 15 deg) has zero bog.
  expect(evalMuskeg(true, { p: hollowPt, slope: 0.99 }).pool).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, slope: 0.95 }).bog).toBe(0)
  // Landing strips and aprons are strictly excluded.
  expect(evalMuskeg(true, { p: hollowPt, strip: { x: 0, y: 0, z: 12, w: 200 } }).bog).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, kind: 2, boundary: 4 }).pool).toBe(0)
  // Banks and real water are excluded.
  expect(evalMuskeg(true, { p: hollowPt, land: { x: 12, y: 250, z: 0, w: 0 } }).bog).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, shore: 0.5 }).pool).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, wet: 0.4 }).pool).toBe(0)
  // Dry burn scars get no muskeg or pool, while saturated wet draws still interrupt burns.
  expect(evalMuskeg(false, { p: hollowPt, drainage: 0.5, species: { x: 0, y: 0.95, z: 0, w: 0 } }).bog).toBe(0)
  expect(evalMuskeg(false, { p: hollowPt, drainage: 0.8, species: { x: 0, y: 0.95, z: 0, w: 0 } }).bog).toBeGreaterThan(0.5)
})

it('leaves the strings out of parts of a bog, so it never looks ploughed', () => {
  // Swing of the hummocks along a 90 m line, wherever the bog is, with the noise held level.
  const swing = (x: number, z: number) => {
    const line = Array.from({ length: 30 }, (_, i) => evalMuskeg(true, { p: [x + 3 * i, z], grain: v4() }).hummock)
    return Math.max(...line) - Math.min(...line)
  }
  let ribbed = 0, plain = 0
  for (let x = -3000; x < 3000; x += 500) for (let z = -3000; z < 3000; z += 500) {
    const s = swing(x, z)
    if (s > 0.8) ribbed++
    if (s < 0.2) plain++
  }
  expect(ribbed).toBeGreaterThan(20)
  expect(plain).toBeGreaterThan(20)
})

it('lets plants know of the same pools that are painted', () => {
  let wet = 0, dry = 0
  for (let k = 0; k < 4000; k++) {
    // Evenly spread over all that matters, mostly where pools can be.
    const at = (n: number, low: number, high: number) => low + (high - low) * ((k * n + .5) % 1)
    const x = at(.7549, -4000, 4000), z = at(.5698, -4000, 4000), y = at(.8192, 0, 160)
    const broad = at(.6711, .42, .8), rough = at(.5497, .25, .75), grain = at(.4503, .25, .75), sag = at(.2899, .4, .8), slope = at(.3688, .994, 1)
    const moisture = at(.2481, .4, 1), shore = at(.2036, 15, 90), toe = shore + at(.167, -4, 4)
    const field = at(.137, 20, 200), canopy = at(.1124, 0, .3)
    const mine = flark({ x, z, y, broad, rough, grain, sag, slope, moisture, shore, toe, dry: field, canopy })
    const painted = evalMuskeg(true, {
      p: [x, z], h: y, broad: v4(.5, .5, broad), rough: v4(.5, .5, rough), grain: v4(.5, .5, grain), sag, slope,
      water: v4(0, moisture), land: { x: shore, y: 250, z: canopy, w: 0 }, toe, strip: { x: field, y: 0, z: 1e-9, w: 0 },
    }).pool
    expect(Math.abs(mine - painted)).toBeLessThan(1e-6)
    if (painted > .1) wet++
    else dry++
  }
  expect(wet).toBeGreaterThan(100)
  expect(dry).toBeGreaterThan(100)
  // What goes into it: the scales of the noise.
  for (const read of ['smoothstep(48.,250.,ground.y)', 'mix(vec2(.38,-.69),vec2(.16,-.11),upland)', 'vec2(51.,-65.)*(broad.b-.5)*upland', 'vec2(7.9,-5.6)*(rough.b-.5)', 'textureGrad(field,st/1610.', 'textureGrad(field,(st+drift)/171.', 'habitat/vec2(24.7,38.9)', 'land.x+8.*(rough.b-.5)+3.*(grain.b-.38)']) expect(terrain).toContain(read)
  for (const read of ['p + (rough.b - .5) * vec2(83., 58.) + (broad.b - .5) * vec2(-104., 151.)', 'mat2(.819, -.574, .574, .819)', 'askew * bent / 1130.']) expect(muskegFloor).toContain(read)
})

it('keeps every pond at any height, and mirrors the sky in it', () => {
  // From a walk to six kilometres up, the same water lies in the same hollows.
  const wide = Array.from({ length: 40 }, (_, i) => evalMuskeg(true, { p: [100 + i * 3, 6280], sag: 0.75 }).pool)
  const high = Array.from({ length: 40 }, (_, i) => evalMuskeg(true, { p: [100 + i * 3, 6280], sag: 0.75, pDx: [6, 0], pDy: [0, 6] }).pool)
  const mean = (all: number[]) => all.reduce((a, b) => a + b) / all.length
  expect(mean(wide)).toBeGreaterThan(0.5)
  expect(Math.abs(mean(high) - mean(wide))).toBeLessThan(0.1)
  // No water shows on dry moss, however small it is drawn.
  expect(evalMuskeg(true, { sag: 0.35, pDx: [60, 0], pDy: [0, 60] }).pool).toBe(0)
  expect(terrain).toContain('${muskegSky}')
  expect(muskegSky).toContain('skyScatter(away)')
})
