import { afterEach, describe, expect, test } from 'vitest'
import { altitude, runway, strips, type Strip } from '../land'
import { migrate } from '../career/save'
import { freshState } from '../career/model'
import { gradeSite, STAKE, stripMarks, stripName, syncStrips, type Ground } from './strips'
import { addStrip, emptyField } from './state'

const dry = () => ({ depth: 0, ice: false, top: 0 })
// A dry bench at 120 m, a mountainside rising 0.3 m per metre to the east, and a lake to the west.
const bench: Ground = { altitude: () => 120, water: dry, strips: [] }
const mountain: Ground = { altitude: (x) => 120 + 0.3 * x, water: dry, strips: [] }
const lake: Ground = { altitude: () => 2, water: (x) => (x < -20 ? { depth: 3.2, ice: false, top: 5.2 } : dry()), strips: [] }

afterEach(() => syncStrips([]))

describe('staking a bush strip', () => {
  test('a flat dry bench passes, graded to its own height', () => {
    const g = gradeSite(5000, 5000, 0.3, bench)
    expect(g.ok).toBe(true)
    if (!g.ok) return
    expect(g.strip).toMatchObject({ x: 5000, z: 5000, y: 120, lengthM: STAKE.lengthM, widthM: STAKE.widthM, surface: 'grass' })
    expect(g.gradeDeg).toBeCloseTo(0, 6)
  })

  test('a steep mountainside is turned down by its grade or side slope, with the number', () => {
    // Running east, straight up the hill: about 16.7° of grade.
    const up = gradeSite(0, 0, Math.PI / 2, mountain)
    expect(up.ok).toBe(false)
    if (!up.ok) expect(up.reason).toMatch(/falls 16\.7° .*6° at most/)
    // Running north, across it: the same slope from side to side.
    const across = gradeSite(0, 0, 0, mountain)
    expect(across.ok).toBe(false)
    if (!across.ok) expect(across.reason).toMatch(/16\.7° side slope/)
    // A gentle 3 % grade is fine.
    expect(gradeSite(0, 0, Math.PI / 2, { ...mountain, altitude: (x) => 120 + 0.03 * x }).ok).toBe(true)
  })

  test('deep water is turned down; so are timber, other strips and their approaches', () => {
    const wet = gradeSite(0, 0, Math.PI / 2, lake)
    expect(wet.ok).toBe(false)
    if (!wet.ok) expect(wet.reason).toMatch(/open water 3\.2 m deep/)
    const timbered = gradeSite(0, 0, 0, { ...bench, timber: (_x, z) => (Math.abs(z) < 5 ? 1 : 0) })
    expect(timbered.ok).toBe(false)
    if (!timbered.ok) expect(timbered.reason).toMatch(/standing tree/)
    const spruce = strips[0]
    const onto = gradeSite(spruce.x + 10, spruce.z, 0, { ...bench, strips: [spruce] })
    expect(onto.ok).toBe(false)
    if (!onto.ok) expect(onto.reason).toBe('it runs onto Spruce Creek')
    // Off the end of Spruce Creek, square across its final approach.
    const final = gradeSite(spruce.x, spruce.z - spruce.length / 2 - 250, Math.PI / 2, { ...bench, strips: [spruce] })
    expect(final.ok).toBe(false)
    if (!final.ok) expect(final.reason).toBe('it lies across the approach to Spruce Creek')
    const wreck = gradeSite(0, 0, 0, { ...bench, keepClear: [{ x: 0, z: 40, radius: 20, name: 'the 1958 Norseman wreck' }] })
    expect(wreck.ok).toBe(false)
    if (!wreck.ok) expect(wreck.reason).toBe('it runs through the 1958 Norseman wreck')
  })

  test('a staked strip joins the live strip list without regrading the land, and leaves it again', () => {
    const count = strips.length
    const before = altitude(5000, 5000)
    const g = gradeSite(5000, 5000, 0.3, bench)
    if (!g.ok) throw new Error(g.reason)
    const { field, strip } = addStrip(emptyField(), { ...g.strip, name: stripName(1) })
    const [live] = syncStrips(field.strips)
    expect(strips).toHaveLength(count + 1)
    expect(live).toMatchObject({ name: 'Bush Strip 1', staked: true, length: 120, width: 18 })
    expect(live.heading).toBeCloseTo(0.3, 9)
    // Its wheels roll on the strip's surface, and the terrain under it is untouched.
    expect(runway(5000, 5000)?.name).toBe('Bush Strip 1')
    expect(altitude(5000, 5000)).toBe(before)
    // Synced again with the same list, nothing doubles; emptied, it leaves.
    syncStrips(field.strips)
    expect(strips.filter((s: Strip) => s.staked)).toHaveLength(1)
    syncStrips([])
    expect(strips).toHaveLength(count)
    expect(runway(5000, 5000)).toBeUndefined()
    // Cones mark its edges and ends; the windsock stands off the threshold.
    const marks = stripMarks(strip)
    expect(marks.cones.length).toBeGreaterThanOrEqual(16)
    for (const c of marks.cones) expect(Math.hypot(c.x - 5000, c.z - 5000)).toBeLessThanOrEqual(Math.hypot(60, 9) + 1e-6)
  })

  test('strips and builds ride in the career save; old saves upgrade with an empty field', () => {
    const g = gradeSite(5000, 5000, 0.3, bench)
    if (!g.ok) throw new Error(g.reason)
    const { strip } = addStrip(emptyField(), { ...g.strip, name: stripName(1) })
    const s = freshState(7)
    s.customStrips = [strip]
    const back = migrate(JSON.parse(JSON.stringify(s)), 7)
    expect(back.customStrips).toEqual([strip])
    // A version-2 save from before building: no builds, no strips, everything else intact.
    const v2 = JSON.parse(JSON.stringify(freshState(9))) as Record<string, unknown>
    v2.version = 2
    delete v2.builds
    delete v2.customStrips
    const up = migrate(v2 as never, 9)
    expect(up.version).toBe(3)
    expect(up.builds).toEqual([])
    expect(up.customStrips).toEqual([])
    expect(up.ledger).toEqual(freshState(9).ledger)
  })
})

describe('on the real valley', () => {
  test('somewhere flat and dry passes; a mountainside and the river do not', () => {
    const real: Ground = { altitude }
    let flat: { x: number; z: number } | undefined, steep: { x: number; z: number } | undefined, wet: { x: number; z: number } | undefined
    for (let x = -12000; x <= 12000 && !(flat && steep && wet); x += 700)
      for (let z = -12000; z <= 12000 && !(flat && steep && wet); z += 700) {
        const y = altitude(x, z)
        const slope = Math.hypot(altitude(x + 20, z) - altitude(x - 20, z), altitude(x, z + 20) - altitude(x, z - 20)) / 40
        if (!steep && slope > 0.5) steep = { x, z }
        if (!wet && y < -2) wet = { x, z }
        if (!flat && y > 3 && slope < 0.01 && gradeSite(x, z, 0, real).ok) flat = { x, z }
      }
    expect(flat && steep && wet).toBeTruthy()
    expect(gradeSite(flat!.x, flat!.z, 0, real).ok).toBe(true)
    const hill = gradeSite(steep!.x, steep!.z, 0, real)
    expect(hill.ok).toBe(false)
    if (!hill.ok) expect(hill.reason).toMatch(/falls|side slope|hump/)
    const water = gradeSite(wet!.x, wet!.z, 0, real)
    expect(water.ok).toBe(false)
    if (!water.ok) expect(water.reason).toMatch(/open water/)
  })
})
