import { describe, expect, it } from 'vitest'
import { blueprint, emptyField, place, readStrips, type CustomStrip } from '../../build/state'
import { onMap, worldId } from '../../build/extent'
import { worldBounds } from '../../land'
import { Career, freshState } from '../model'
import { beside } from '../places'
import { migrate } from '../save'
import { resurvey, type Land } from '../resurvey'
import { flat, places } from './fixtures'

// Dry level ground west of `shore`, sea beyond it.
const land = (shore = Infinity): Land => ({
  places,
  altitude: (x, z) => (x < shore ? flat(x, z) : -5),
  water: (x) => ({ depth: x < shore ? 0 : 5, ice: false, top: 0 }),
  surveyed: [],
  pad: (p, n) => beside(p, 3 + n, 0),
})
const strip = (id: string, x: number): CustomStrip =>
  ({ id, name: id, x, z: 5000, y: 99, heading: 0, lengthM: 120, widthM: 18, surface: 'grass' })
function career() {
  const c = new Career(places, freshState(3), { altitude: flat })
  c.advance(120)
  c.accept(c.state.board[0].id)
  const s = c.state
  const make = blueprint('rack')!.make
  let f = place(emptyField(), 'rack', 'Rack', make(), { x: 500, y: 99, z: 5000, yaw: 1 }).field
  f = place(f, 'rack', 'Rack', make(), { x: 9000, y: 99, z: 5000, yaw: 0 }).field
  s.builds = [...f.builds]
  s.customStrips = [strip('near', 500), strip('far', 9000)]
  s.parked = { anything: 1 }
  s.world = 'an earlier survey'
  return s
}

describe('when the land changes under a career', () => {
  it('leaves everything where it was on the same survey', () => {
    const s = { ...career(), world: worldId }
    const before = structuredClone(s)
    expect(resurvey(s, land())).toEqual([])
    expect(s).toEqual(before)
  })
  it('moves the airplane home and says so, keeping money, jobs, fuel and builds', () => {
    const s = career()
    const { ledger, fuelL, active } = structuredClone(s)
    const plane = structuredClone(s.plane)
    const said = resurvey(s, land(8000)).join(' ')
    expect(s.parked).toBeUndefined()
    expect(said).toContain(places[0].name)
    expect(s.world).toBe(worldId)
    expect([s.ledger, s.fuelL, s.plane, s.active.length]).toEqual([ledger, fuelL, plane, active.length])
    // Both builds stand on dry ground; the one now at sea was brought home.
    expect(s.builds).toHaveLength(2)
    for (const b of s.builds) expect([b.pose.x < 8000, b.pose.y]).toEqual([true, flat(b.pose.x, b.pose.z)])
    expect(s.builds[0].pose).toMatchObject({ x: 500, z: 5000, yaw: 1 })
    const job = s.active[0].job
    for (const c of Object.values(s.cargo)) {
      const from = places.find((p) => p.id === job.from)!
      expect(Math.hypot(c.x - from.x, c.z - from.z)).toBeLessThan(200)
    }
  })
  it('keeps a strip the sea has taken, and stakes it again when the land comes back', () => {
    const s = career()
    resurvey(s, land(8000))
    expect(s.customStrips.map((c) => [c.id, c.y])).toEqual([['near', flat(500, 5000)]])
    expect(s.strandedStrips!.map((c) => c.id)).toEqual(['far'])
    const later = migrate(JSON.parse(JSON.stringify({ ...s, world: 'the next survey' })), 1)
    resurvey(later, land())
    expect(later.customStrips.map((c) => c.id)).toEqual(['near', 'far'])
    expect(later.strandedStrips).toBeUndefined()
  })
  it('stands home in for a place the survey no longer has', () => {
    const s = career()
    s.active[0].job.to = 'gone'
    s.board[0].from = 'gone too'
    resurvey(s, land())
    expect(s.active[0].job.to).toBe(places[0].id)
    expect(s.board.every((j) => places.some((p) => p.id === j.from))).toBe(true)
  })
  it('loads a save from before worlds were named', () => {
    const { world: _, parked: __, ...old } = career()
    const s = migrate(JSON.parse(JSON.stringify(old)), 1)
    expect(resurvey(s, land())).toEqual([])
    expect(s.world).toBe(worldId)
  })
})

describe('strips across the whole map', () => {
  const corners = [[worldBounds.minX, worldBounds.minZ], [worldBounds.maxX, worldBounds.maxZ]]
  it('load wherever this world reaches', () => {
    const far = corners.map(([x, z], i) => ({ ...strip('corner-' + i, x), z }))
    const s = migrate(JSON.parse(JSON.stringify({ ...freshState(1), customStrips: far })), 1)
    expect(s.customStrips).toEqual(far)
    expect(readStrips(far)).toEqual(far)
  })
  it('are kept, not used, beyond its edge', () => {
    const off = strip('off', worldBounds.maxX + 5000)
    expect(onMap(off.x, off.z)).toBe(false)
    const s = migrate(JSON.parse(JSON.stringify({ ...freshState(1), customStrips: [off] })), 1)
    expect(s.customStrips).toEqual([])
    expect(s.strandedStrips).toEqual([off])
  })
})
