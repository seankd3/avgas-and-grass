import * as T from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { syncStrips } from '../build/strips'
import type { CustomStrip } from '../build/state'
import type { Plane } from '../flight'
import { strips } from '../land'
import * as charts from './chart'
import { createNavigation } from '.'

afterEach(() => {
  syncStrips([])
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('a GPS on a staked strip falls back to home when the strip is taken up (a career reset)', () => {
  // Real meshes; canvas drawing is a no-op and no chart is printed.
  const context = new Proxy({}, { get: () => () => ({ addColorStop() {} }) })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  vi.spyOn(charts, 'chart').mockReturnValue(new Promise(() => {}))
  const surveyed = strips.length
  const staked: CustomStrip = { id: 'strip-1', name: 'Bush Strip 1', x: 3000, z: 3000, y: 30, heading: 0, lengthM: 120, widthM: 18, surface: 'grass' }
  syncStrips([staked])
  const nav = createNavigation(new T.Group())
  const plane = { x: 0, z: 0, y: 30, heading: 0, time: 0, destination: 0 } as unknown as Plane
  nav.update(1, plane, 0, true)
  nav.setWaypoint(surveyed)
  nav.update(1, plane, 0, true)
  expect(nav.waypoint()).toBe(surveyed)
  // The career is reset: its staked strips go, and the GPS keeps drawing.
  syncStrips([])
  expect(() => nav.update(1, plane, 0, true)).not.toThrow()
  expect(nav.waypoint()).toBe(0)
  // Cycling from a strip that was taken up starts again from home.
  syncStrips([staked])
  nav.setWaypoint(surveyed)
  syncStrips([])
  nav.nextWaypoint()
  expect(nav.waypoint()).toBe(1)
  expect(() => nav.update(1, plane, 0, false)).not.toThrow()
})
