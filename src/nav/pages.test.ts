import * as T from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { syncStrips } from '../build/strips'
import { kt } from '../flight'
import type { Plane } from '../flight'
import { strips } from '../land'
import * as charts from './chart'
import { nm } from './course'
import { createNavigation } from '.'
import { roomFor } from './gps'

const surveyed = strips.slice()
afterEach(() => {
  strips.splice(0, strips.length, ...surveyed)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// Exercise the real instrument and record its LCD commands without a browser or chart worker.
function instrument(destination = 1) {
  const text: string[] = []
  const rectangles: number[][] = []
  /** Where each arrow points. */
  const tips: number[] = []
  const context = new Proxy({
    fillText: (value: string) => text.push(value),
    fillRect: (...args: number[]) => rectangles.push(args),
    moveTo: (x: number) => tips.push(x),
  }, { get: (t, key) => Reflect.get(t, key) ?? (() => ({ addColorStop() {} })) })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  vi.stubGlobal('Path2D', class {})
  vi.spyOn(charts, 'chart').mockReturnValue(new Promise(() => {}))
  const nav = createNavigation(new T.Group())
  const plane = { x: 0, z: 0, heading: 0, time: 0, destination } as Plane
  function update(dt = 0, from = 0) {
    text.length = rectangles.length = tips.length = 0
    plane.time += dt
    nav.update(dt, plane, from, true)
    expect(text.join(' ')).not.toMatch(/NaN|Infinity|undefined/)
    expect(rectangles.flat().every(Number.isFinite)).toBe(true)
    return text
  }
  function next() {
    nav.page()
    return update()
  }
  return { nav, plane, update, next, rectangles, tips }
}

it('cycles the physical LCD at paused time and wraps without changing waypoint or meshes', () => {
  const { nav, update, next } = instrument()
  const meshes = nav.root.getObjectsByProperty('isMesh', true)
  const first = update().slice()
  expect(first).toEqual(expect.arrayContaining(['NAV', 'BRG', 'DIS NM', 'GS KT', 'TRK', '0', '---']))
  expect(next()).toEqual(expect.arrayContaining(['MAP', 'N', '2NM']))
  expect(next()).toEqual(expect.arrayContaining(['CDI', 'DTK', 'TRK', 'XTK NM', 'ETE', '--:--']))
  const list = next()
  expect(list).toEqual(expect.arrayContaining(['NEAREST', 'SPRUCE CREEK', '500M GRVL', '000°', '0.1NM']))
  expect(list.filter(value => value.endsWith('NM'))).toHaveLength(4)
  expect(next()).toEqual(first)
  expect(nav.waypoint()).toBe(1)
  expect(nav.root.getObjectsByProperty('isMesh', true)).toEqual(meshes)
})

it('keeps the page while stowed and responds to a short stick tap after unstowing', () => {
  const { nav, plane, update, next } = instrument()
  update()
  next()
  expect(next()).toContain('CDI')
  nav.toggleGps()
  expect(update(1)).toHaveLength(0)
  nav.toggleGps()
  // The glass still shows the page it had, and is drawn again only when something on it changes.
  expect(update()).toHaveLength(0)
  plane.x += 50
  expect(update(1)).toContain('CDI')
  nav.stick(0.1, true)
  nav.stick(0, false)
  expect(update()).toContain('NEAREST')
})

it('holds the direct-to fix from selection even when CDI is opened later', () => {
  const { nav, plane, update, next } = instrument()
  plane.z = strips[0].z + nm
  update()
  nav.setWaypoint(0)
  plane.x = 0.24 * nm
  update(1)
  next()
  expect(next()).toEqual(expect.arrayContaining(['000°', '0.24R']))
  plane.x = -0.15 * nm
  expect(update(1)).toContain('0.15L')
  plane.x = 0
  expect(update(1)).toContain('ON CRS')
})

it('projects closing speed on the job leg and gives fly-to guidance beyond full scale', () => {
  const { plane, update, next, rectangles, tips } = instrument()
  strips[1] = { ...strips[1], x: 0, z: -nm }
  plane.z = nm / 60
  update()
  next()
  next()
  plane.z = 0
  expect(update(1)).toEqual(expect.arrayContaining(['01:00', 'ON CRS']))
  expect(rectangles.find(r => r[2] === 10 && r[3] === 60)?.[0]).toBe(175)
  plane.x = nm
  const fullScale = update(1)
  expect(fullScale).toContain('1.00R')
  expect(tips).toEqual([120])
  // Right of track commands a left correction: needle deflects to x = 175 - 124 = 51.
  expect(rectangles.find(r => r[2] === 10 && r[3] === 60)?.[0]).toBe(51)
  const full = rectangles.map(r => r.slice())
  plane.x = 2 * nm
  expect(update(1)).toEqual(expect.arrayContaining(['2.00R', '--:--']))
  expect(tips).toEqual([120, 9])
  expect(rectangles).toEqual(full)
  plane.x = -2 * nm
  expect(update(1)).toEqual(expect.arrayContaining(['2.00L']))
  expect(tips).toEqual([120, 351])
  // Left of track commands a right correction: needle deflects to x = 175 + 124 = 299.
  expect(rectangles.find(r => r[2] === 10 && r[3] === 60)?.[0]).toBe(299)
})

it.each([
  [0.49, 86.51, '28:49'],
  [0.49, 87.51, '38:28'],
  [359.51, 87.49, '--:--'],
])('projects unrounded bearing %s° and track %s° for CDI ETE (%s)', (bearingDeg, trackDeg, expectedEte) => {
  const { plane, update, next } = instrument(1)
  const brg = bearingDeg * Math.PI / 180
  const trk = trackDeg * Math.PI / 180
  const distM = 3 * nm
  const stepM = 90 / kt
  const target = strips[1]
  // End 3 NM from target on the requested bearing, arriving along trackDeg at 90 kt over 1 s.
  const endX = target.x - Math.sin(brg) * distM
  const endZ = target.z + Math.cos(brg) * distM
  plane.x = endX - Math.sin(trk) * stepM
  plane.z = endZ + Math.cos(trk) * stepM
  update()
  next()
  next()
  plane.x = endX
  plane.z = endZ
  expect(update(1)).toContain(expectedEte)
})

it('blanks CDI guidance on a zero-length coincident leg and tracks direct-to for away waypoints', () => {
  const { nav, plane, update, next, rectangles } = instrument(1)
  plane.x = strips[0].x
  plane.z = strips[0].z
  update()
  nav.setWaypoint(0)
  plane.x = strips[0].x + 0.5 * nm
  next()
  const coincident = next()
  expect(coincident).toContain('---')
  expect(coincident).not.toContain('ON CRS')
  expect(rectangles.find(r => r[2] === 10 && r[3] === 60)).toBeUndefined()
  // Direct-to an away waypoint uses the origin-to-target leg when origin differs from target.
  nav.setWaypoint(2)
  const away = update(1, 0)
  expect(away).toContain(strips[2].name.toUpperCase())
  expect(rectangles.find(r => r[2] === 10 && r[3] === 60)).toBeDefined()
})

it('shows staked strips on MAP and NEAREST, then recovers from losing the active strip', () => {
  const index = strips.length
  syncStrips([{ id: 's1', name: 'Bush Strip 1', x: 1200, z: 0, y: 0, heading: 0, lengthM: 120, widthM: 18, surface: 'grass' }])
  const { nav, plane, update, next } = instrument()
  update()
  expect(next()).toContain('BUS')
  nav.setWaypoint(index)
  expect(next()).toContain('BUSH STRIP 1')
  expect(next()).toEqual(expect.arrayContaining(['BUSH STRIP 1', '120M GRAS', '090°']))
  syncStrips([])
  expect(next()).toContain('SPRUCE CREEK')
  expect(nav.waypoint()).toBe(0)
  plane.destination = index
  expect(() => update(1, index)).not.toThrow()
})

it('handles missing endpoints and an empty or single-strip database', () => {
  strips.length = 0
  const { nav, update, next } = instrument(0)
  nav.nextWaypoint()
  expect(update()).toContain('NO STRIPS')
  for (let i = 0; i < 3; i++) expect(next()).toContain('NO STRIPS')
  strips.push(surveyed[0])
  nav.nextWaypoint()
  expect(next()).toContain('SPRUCE CREEK')
  next()
  next()
  // Settlements beyond home stay in the database.
  expect(next().filter(value => value.endsWith('NM'))[0]).toBe('0.1NM')
})

it('leaves out the names there is no room for on the map', () => {
  const marks = Array.from({ length: 12 }, (_, i) => ({ field: i, x: 40 + 9 * i, y: -60 + 7 * i }))
  const names = roomFor([...marks, { field: 99, x: -90, y: 0 }], 3)
  expect(names.map(n => n.field)).toContain(99)
  expect(names.map(n => n.field)).not.toContain(3)
  expect(names.length).toBeLessThan(8)
  for (const a of names) for (const b of names) if (a !== b)
    expect(Math.abs(a.x - b.x) >= 50 || Math.abs(a.y - b.y) >= 22).toBe(true)
})
