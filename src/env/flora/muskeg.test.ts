import { expect, it } from 'vitest'
import { blend, clamp, smooth } from '../../land'
import terrain from '../terrain.ts?raw'
import { muskegBog, muskegFloor, muskegPool } from './muskeg'

type Vec2 = [number, number]
type Vec4 = { r: number; g: number; b: number; a: number; rg: Vec2 }
const v4 = (r = 0.5, g = 0.5, b = 0.5, a = 0.5): Vec4 => ({ r, g, b, a, rg: [r, g] })

const baseSite = {
  p: [120, 6100] as Vec2,
  dist: 40,
  drainage: 0.78,
  hollowGround: 0.45,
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
  const preprocess = (src: string) =>
    src
      .replace(/#ifdef TERRAIN_FIELDS([^]*?)#endif/g, survey ? '$1' : '')
      .replace(/\bvec2\s+(\w+)\s*=\s*([^;]+);/g, (_, name, expr) => {
        if (name === 'bogWarp') {
          return `let bogWarp = {
            x: p[0] * .16 + 3.1 * (rough.r - .5) + 1.4 * (broad.r - .5),
            y: p[1] * .16 - 2.7 * (rough.g - .5) + 1.9 * (broad.g - .5),
          };`
        }
        return `let ${name} = ${expr};`
      })
      .replace(/\b(float|vec3)\s+/g, 'let ')

  const body = `
    let bog = 0, hummock = 0, pool = 0;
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
    `const { min, max, sin } = Math;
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

it('replaces terrain bog and pool blocks while keeping the weather pool-light hook', () => {
  for (const snippet of [muskegBog, muskegFloor, muskegPool]) {
    expect(snippet).not.toMatch(/NaN|undefined|Infinity|sampler|texture|--|\+-/)
  }
  expect(terrain).toContain('${muskegBog}')
  expect(terrain).toContain('${muskegFloor}')
  expect(terrain).toContain('${muskegPool}')
  // Keep sky.ts weather pool-light replacement hook intact.
  expect(terrain).toContain('pool*vec3(')
  // Muskeg floor must sit after close-range forest carpet so hummocks hold on foot.
  expect(terrain.indexOf('${muskegFloor}')).toBeGreaterThan(terrain.indexOf('mix(moss,carpet'))
  expect(terrain.indexOf('${muskegFloor}')).toBeLessThan(terrain.indexOf('${succession}'))
})

it('separates rust sedge strings, green moss margins and dark peat hollows across viewing distances', () => {
  const samples = Array.from({ length: 48 }, (_, i) =>
    evalMuskeg(true, { p: [100 + i * 1.1, 6100], dist: 15 }),
  )
  const raised = samples.filter((s) => s.hummock > 0.85)
  const hollow = samples.filter((s) => s.hummock < 0.15)
  const margin = samples.filter((s) => s.hummock > 0.35 && s.hummock < 0.65)
  expect(raised.length).toBeGreaterThan(5)
  expect(hollow.length).toBeGreaterThan(5)
  expect(margin.length).toBeGreaterThan(2)
  // Raised mats read warmer/rustier than dark peat hollows; margins carry green moss.
  expect(raised[0].soil[0]).toBeGreaterThan(2.5 * hollow[0].soil[0])
  expect(raised[0].soil[0]).toBeGreaterThan(raised[0].soil[1])
  expect(margin[0].soil[1]).toBeGreaterThan(margin[0].soil[0])
  expect(margin[0].soil[1]).toBeGreaterThan(2 * hollow[0].soil[1])
  // Hummock phase persists from cruise (240 m) to walking (15 m) at the same world point.
  const cruise = evalMuskeg(true, { p: [100 + samples.findIndex((s) => s.hummock > 0.85) * 1.1, 6100], dist: 240 })
  expect(cruise.hummock).toBeGreaterThan(0.8)
})

it('confines pools to flat, saturated peat hollows and separates damp clearings from ponds', () => {
  const hollowPt = Array.from({ length: 48 }, (_, i) => [100 + i * 1.1, 6100] as Vec2).find(
    (p) => evalMuskeg(true, { p }).hummock < 0.1,
  )!
  const raisedPt = Array.from({ length: 48 }, (_, i) => [100 + i * 1.1, 6100] as Vec2).find(
    (p) => evalMuskeg(true, { p }).hummock > 0.9,
  )!
  const wetHollow = evalMuskeg(true, { p: hollowPt })
  const wetRaised = evalMuskeg(true, { p: raisedPt })
  expect(wetHollow.pool).toBeGreaterThan(0.5)
  expect(wetRaised.pool).toBe(0)

  // A moderately damp clearing stays solid (no pond) even on flat open ground.
  const dampClearing = evalMuskeg(false, { p: hollowPt, drainage: 0.56, hollowGround: 0, grain: v4(0.5, 0.5, 0.45, 0.5) })
  expect(dampClearing.bog).toBeGreaterThan(0.25)
  expect(dampClearing.pool).toBe(0)

  // Closed canopy suppresses pools.
  expect(evalMuskeg(true, { p: hollowPt, land: { x: 110, y: 250, z: 0.35, w: 0 } }).pool).toBe(0)
})

it('never climbs hillsides, masks landing strips, enters banks/channels or invades dry burn scars', () => {
  const hollowPt = Array.from({ length: 48 }, (_, i) => [100 + i * 1.1, 6100] as Vec2).find(
    (p) => evalMuskeg(true, { p }).hummock < 0.1,
  )!
  // Hillside (> 6 deg) has zero pool; steep slope (> 15 deg) has zero bog.
  expect(evalMuskeg(true, { p: hollowPt, slope: 0.99 }).pool).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, slope: 0.95 }).bog).toBe(0)
  // Landing strips and aprons are strictly excluded.
  expect(evalMuskeg(true, { p: hollowPt, strip: { x: 0, y: 0, z: 12, w: 200 } }).bog).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, kind: 2, boundary: 4 }).pool).toBe(0)
  // Banks, real water and active survey channels are excluded.
  expect(evalMuskeg(true, { p: hollowPt, land: { x: 12, y: 250, z: 0, w: 0 } }).bog).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, shore: 0.5 }).pool).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, wet: 0.4 }).pool).toBe(0)
  expect(evalMuskeg(true, { p: hollowPt, water: v4(0.9, 0.82, 0.6, 0.1) }).bog).toBe(0)
  // Dry burn scars get no muskeg or pool, while saturated wet draws still interrupt burns.
  expect(evalMuskeg(false, { p: hollowPt, drainage: 0.5, species: { x: 0, y: 0.95, z: 0, w: 0 } }).bog).toBe(0)
  expect(evalMuskeg(false, { p: hollowPt, drainage: 0.8, species: { x: 0, y: 0.95, z: 0, w: 0 } }).bog).toBeGreaterThan(0.5)
})
