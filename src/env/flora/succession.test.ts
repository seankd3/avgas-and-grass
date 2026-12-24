import { expect, it } from 'vitest'
import { blend, smooth } from '../../land'
import terrain from '../terrain.ts?raw'
import { succession } from './succession'

const dry = {
  species: { x: 0, y: 1 }, land: { x: 100, z: 0 }, ground: { y: 90 },
  broad: { b: 0.5 }, rough: { b: 0.5 }, grain: { b: 0.5 },
  drainage: 0.29, wet: 0, shore: 0, bog: 0, glacier: 0, rock: 0,
  boundary: 100, kind: 0, edge: { x: 0, y: 0 },
}
const fields = { region: 1, coverMap: { a: 1, r: 0 }, water: { r: 0.12, g: 0.35 } }
const moss = [0.065, 0.09, 0.035]

// Run the actual fragment arithmetic one colour component at a time.
// Only declarations and the optional survey guards differ from JS here.
function shader(survey: boolean) {
  const body = succession
    .replace(/#ifdef TERRAIN_FIELDS([^]*?)#endif/g, survey ? '$1' : '')
    .replace(/\b(float|vec3)\s+/g, 'let ')
  const inputs = survey ? { ...dry, ...fields } : dry
  const run = new Function(
    'site', 'moss', 'smoothstep', 'mix', 'vec3',
    `const { min, max } = Math;
     let burnCover = 0;
     const { ${Object.keys(inputs).join(', ')} } = site;
     ${body}
     return moss;`,
  )
  return (overrides: Partial<typeof dry & typeof fields> = {}) => {
    const site = { ...inputs, ...overrides }
    return moss.map((value, i) => run(site, value, smooth, blend, (...rgb: number[]) => rgb[i]) as number)
  }
}
const analytic = shader(false)
const survey = shader(true)
const age = (years: number) => ({
  coverMap: { a: Math.round(255 * Math.max(0, 1 - years / 42)) / 255, r: 0 },
  species: { x: 0, y: 1 - smooth(4, 40, years) },
})

it('uses one organic layer after crowns and before bars, alpine cover and runway paint', () => {
  expect(succession).not.toMatch(/NaN|undefined|Infinity|sampler|texture|--|\+-/)
  const parts = terrain.split('${succession}')
  expect(parts).toHaveLength(2)
  expect(parts[0]).toContain('mix(moss,tree,canopy)')
  expect(parts[1]).toMatch(/soil = moss;[^]*soil = mix\(moss,strand,shore\)[^]*\$\{highCountry\}[^]*runwayColor/)
  expect(terrain).not.toMatch(/mix\(moss,[^;]*(?:species\.y|coverMap\.a)/)
})

it('orders charcoal, cinnamon, young hardwoods and mature cover at the packed survey ages', () => {
  const fresh = survey(age(2)), mid = survey(age(9)), older = survey(age(21))
  expect(fresh[0]).toBeLessThan(moss[0])
  expect(mid[0]).toBeGreaterThan(2 * fresh[0])
  expect(mid[0]).toBeGreaterThan(mid[1])
  expect(older[1]).toBeGreaterThan(mid[1])
  expect(survey({ ...age(9), broad: { b: 0.68 } })[2]).toBeGreaterThan(mid[2])
  expect(survey({ ...age(21), species: { x: 0.9, y: 0.54 } })[1]).toBeGreaterThan(older[1])
  for (const years of [42, 78, 128, 255]) expect(survey(age(years))).toEqual(moss)
  // A stale interpolated grove must not darken a mature survey texel.
  expect(survey({ coverMap: age(42).coverMap })).toEqual(moss)
})

it('uses grove severity for analytic regrowth and fades back to it outside the survey', () => {
  for (const years of [2, 9, 21, 42]) {
    const { coverMap } = age(years)
    const species = { x: 0, y: coverMap.a }
    expect(analytic({ species })).toEqual(survey(age(years)))
    expect(survey({ region: 0, species })).toEqual(analytic({ species }))
  }
})

it('keeps dry islands and a broken edge in both worlds without needing canopy for a fresh burn', () => {
  for (const shade of [analytic, survey]) {
    expect(shade()).not.toEqual(moss)
    expect(shade({ rough: { b: 0.69 } })[0]).toBeGreaterThan(shade()[0])
    expect(shade({ rough: { b: 0.32 }, land: { x: 100, z: 0.82 } })).toEqual(moss)
    const edge = { species: { x: 0, y: 0.32 } }
    expect(shade({ ...edge, rough: { b: 0.35 } })).toEqual(moss)
    expect(shade({ ...edge, rough: { b: 0.65 } })).not.toEqual(moss)
  }
})

it('stops at a wet draw, channel or bank even on freshly burned ground', () => {
  for (const shade of [analytic, survey]) {
    expect(shade({ drainage: 0.65 })).toEqual(moss)
    expect(shade({ bog: 0.48 })).toEqual(moss)
    expect(shade({ land: { x: -1, z: 0 } })).toEqual(moss)
    expect(shade({ wet: 0.1 })).toEqual(moss)
    expect(shade({ shore: 0.1 })).toEqual(moss)
  }
  expect(survey({ water: { r: 20 / 31, g: 0.22 } })).toEqual(moss)
  expect(survey({ water: { r: 0.1, g: 0.75 } })).toEqual(moss)
})

it('rejects filtered burn from the far bank on an unburned inland water sample', () => {
  const bank = { species: { x: 0, y: 0 }, coverMap: { a: age(2).coverMap.a / 2, r: 0 } }
  expect(survey(bank)).toEqual(moss)
})

it('leaves snow, ice, exposed rock, the apron and every strip surface alone', () => {
  expect(survey({ coverMap: { a: 0.95, r: 1 / 15 } })).toEqual(moss)
  for (const shade of [analytic, survey]) {
    expect(shade({ glacier: 0.4 })).toEqual(moss)
    expect(shade({ rock: 0.8 })).toEqual(moss)
    expect(shade({ ground: { y: 620 } })).toEqual(moss)
    expect(shade({ boundary: 0 })).toEqual(moss)
    for (let kind = 1; kind <= 5; kind++) expect(shade({ kind })).toEqual(moss)
  }
})
