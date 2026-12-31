import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { altitude, runway } from '../land'
import { cellSize, populate, type Animal } from './habitat'
import { createWildlife } from './index'
import { leave } from './travel'
import { pack, trails, Trails, type Near } from './trails'

const plane = { x: 0, y: 1e4, z: 0, throttle: 0 }
const near: Near = { line: 0, at: 0, distance: 0 }
const off = (t: Trails, a: Animal) => (t.near(a.p.x, a.p.z, 200, near) ? near.distance : Infinity)
const living = (wildlife: ReturnType<typeof createWildlife>, at: T.Vector3, range = 900) => {
  const out: Animal[] = []
  wildlife.target.sight(at, range, (key) => out.push(key as Animal))
  return out.filter((a) => !a.flight)
}
// Long winding trails over open, level ground through many cells: one by the sea for moose, one inland for caribou.
const row = { moose: 0, caribou: -30 }
const winding = new Trails(pack(Object.values(row).map((j) => ({
  use: 1, points: Array.from({ length: 900 }, (_, k) => ({ x: (k * 9 - 200) * 4, z: Math.round(j * cellSize + 60 + 40 * Math.sin(k / 14)) * 4 })),
}))))
function open(species: keyof typeof row, fps = 60) {
  const land = { altitude: () => 388, trails: winding }
  for (let i = 3; i < 60; i++) {
    const [first] = populate(i, row[species], 18, land, () => true)
    if (first?.brain.species !== species || !first.travel) continue
    const wildlife = createWildlife(new T.Scene(), land), camera = new T.PerspectiveCamera(60, 1.6, 0.1, 5000)
    camera.position.set(first.p.x, 389.7, first.p.z + 160)
    wildlife.update(0, camera, plane, true, 18)
    const band = living(wildlife, camera.position).find((a) => a.id.i === i && a.id.j === row[species])!.band
    const run = (seconds: number, each = () => {}) => {
      for (let k = 0; k < seconds * fps; k++) {
        wildlife.update(1 / fps, camera, plane, true, 18)
        each()
      }
    }
    return { wildlife, camera, band, run }
  }
  throw Error('No travelling ' + species)
}

describe('animals on the real trails', () => {
  it('meet a walker who follows one, and keep to it', () => {
    const t = trails!, land = { altitude, trails: t }, lines = Array.from({ length: t.count }, (_, k) => t.line(k)).filter(({ x, z }) => Math.hypot(x[0], z[0]) < 18000)
    // Where the first good herd or lone walker is already under way, on ground without a strip.
    let on = 0, cells = 0
    for (const line of lines) {
      const k = line.x.length >> 1, x = line.x[k], z = line.z[k]
      if (runway(x, z)) continue
      cells++
      const band = populate(Math.floor(x / cellSize), Math.floor(z / cellSize), 18, land, () => true)
      if (!band.some((a) => a.travel)) continue
      on++
      for (const a of band) expect(off(t, a)).toBeLessThan(1.5)
    }
    expect(on).toBeGreaterThan(cells / 12)
    const line = lines.find(({ x, z }) => {
      const k = x.length >> 1, band = populate(Math.floor(x[k] / cellSize), Math.floor(z[k] / cellSize), 18, land, () => true)
      return band[0]?.travel && x.length > 60
    })!
    const k = line.x.length >> 1, wildlife = createWildlife(new T.Scene(), land), camera = new T.PerspectiveCamera(60, 1.6, 0.1, 5000)
    camera.position.set(line.x[k], altitude(line.x[k], line.z[k]) + 250, line.z[k])
    wildlife.update(0, camera, { ...plane }, false, 18)
    const walkers = living(wildlife, camera.position).filter((a) => a.travel), from = walkers.map((a) => a.p.clone())
    let strayed = 0, checks = 0
    for (let n = 0; n < 40 * 20; n++) {
      wildlife.update(1 / 20, camera, plane, false, 18)
      if (n % 20 === 0) for (const a of walkers) if (a.travel) {
        checks++
        if (off(t, a) > 2) strayed++
      }
    }
    expect(checks).toBeGreaterThan(100)
    expect(strayed / checks).toBeLessThan(0.05)
    const moved = walkers.map((a, n) => a.p.distanceTo(from[n])).sort((a, b) => a - b)
    expect(moved[moved.length >> 1]).toBeGreaterThan(20)
    wildlife.dispose()
  })
})

describe('a band on a trail', () => {
  it('strings out in single file, goes either way and never bunches', () => {
    const { band, run, wildlife } = open('caribou')
    expect(band.length).toBeGreaterThan(6)
    const start = band[0].p.x
    run(60)
    const file = band.filter((a) => a.travel).map((a) => a.travel!.along)
    expect(file.length).toBe(band.length)
    for (let k = 1; k < file.length; k++) {
      expect(file[k - 1] - file[k]).toBeGreaterThan(1)
      expect(file[k - 1] - file[k]).toBeLessThan(9)
    }
    for (const a of band) expect(off(winding, a)).toBeLessThan(1.2)
    expect(Math.abs(band[0].p.x - start)).toBeGreaterThan(30)
    wildlife.dispose()
    const ways = new Set<number>()
    for (let i = 3; i < 60; i++)
      for (const a of populate(i, row.caribou, 18, { altitude: () => 388, trails: winding }, () => true)) if (a.travel) ways.add(Math.sign(Math.sin(a.yaw)))
    expect(ways.size).toBe(2)
  })
  it('leaves it at once when alarmed, and as one', () => {
    const { band, camera, run, wildlife } = open('caribou')
    run(5)
    camera.position.set(band[3].p.x, 389.7, band[3].p.z + 60)
    wildlife.notifyShot(camera.position.x, camera.position.z)
    run(0.1)
    expect(band.every((a) => a.brain.action === 'flee' && !a.travel)).toBe(true)
    run(6)
    expect(band.filter((a) => off(winding, a) > 12).length).toBeGreaterThan(band.length / 2)
    wildlife.dispose()
  })
  it('steps off to feed at the end, and takes a trail again later', () => {
    const { band, camera, run, wildlife } = open('caribou', 10)
    camera.position.y = 520
    // Nearly there.
    const { trip } = band[0].travel!
    trip.end = band[0].travel!.along + 12
    let fed = 0
    run(35, () => { if (band.some((a) => !a.travel && a.brain.action === 'graze' && off(winding, a) > 2)) fed++ })
    expect(band.every((a) => !a.travel && a.rest! > 10)).toBe(true)
    expect(fed).toBeGreaterThan(20)
    for (const a of band) a.rest = 0
    run(40)
    expect(band.every((a) => a.travel && a.travel.trip !== trip)).toBe(true)
    wildlife.dispose()
  })
  it('stays with a pilot who follows it out of the ground it came from', () => {
    const { band, camera, run, wildlife } = open('caribou', 10)
    // As far as a long walk takes them.
    for (const a of band) {
      leave(a, 1000)
      a.p.x += 900
    }
    camera.position.set(band[0].p.x - 124, 520, band[0].p.z)
    run(1)
    camera.position.x += 250
    run(1)
    const there = living(wildlife, camera.position)
    expect(band.every((a) => there.includes(a))).toBe(true)
    camera.position.x += 2000
    run(1)
    camera.position.x -= 2000
    run(1)
    expect(living(wildlife, camera.position).includes(band[0])).toBe(false)
    wildlife.dispose()
  })
  it('walks alike at 30 and 120 frames a second', () => {
    const ends = [30, 120].map((fps) => {
      const { band, run, wildlife } = open('caribou', fps)
      run(40)
      wildlife.dispose()
      return band.map((a) => a.p.clone())
    })
    ends[0].forEach((p, k) => expect(p.distanceTo(ends[1][k])).toBeLessThan(1.5))
  })
})

it('a lone moose walks to a trail near by and takes it', () => {
  const { band: [moose], run, wildlife } = open('moose')
  moose.travel = undefined
  moose.p.z += 35
  moose.rest = 0
  expect(off(winding, moose)).toBeGreaterThan(15)
  run(75)
  expect(moose.travel).toBeDefined()
  expect(off(winding, moose)).toBeLessThan(1.2)
  wildlife.dispose()
})

it('looks once for a way round what stops it, and turns to that without walking on the spot', () => {
  const land = { altitude: () => 388 }
  for (let i = 3; i < 60; i++) {
    const [first] = populate(i, row.moose, 18, land, () => true)
    if (first?.brain.species !== 'moose') continue
    // Open ground only behind it.
    let checks = 0, walled = false
    const back = first.p.clone(), away = { x: Math.sin(first.yaw), z: Math.cos(first.yaw) }
    const solids = { open: () => 1, clear: (p: T.Vector3) => (checks++, !walled || (p.x - back.x) * away.x + (p.z - back.z) * away.z < 0.01) }
    const wildlife = createWildlife(new T.Scene(), { ...land, solids }), camera = new T.PerspectiveCamera(60, 1.6, 0.1, 5000)
    camera.position.set(first.p.x, 520, first.p.z + 60)
    wildlife.update(0, camera, plane, false, 18)
    const moose = living(wildlife, camera.position).find((a) => a.id.i === i && a.id.j === row.moose)!
    moose.course = moose.yaw
    walled = true
    checks = 0
    let turned = 0, yaw = moose.yaw, others = living(wildlife, camera.position).length
    for (let k = 0; k < 8 * 60; k++) {
      wildlife.update(1 / 60, camera, plane, false, 18)
      turned += Math.abs(Math.atan2(Math.sin(moose.yaw - yaw), Math.cos(moose.yaw - yaw)))
      yaw = moose.yaw
    }
    expect((moose.p.x - back.x) * away.x + (moose.p.z - back.z) * away.z).toBeLessThan(0.1)
    expect(moose.p.distanceTo(back)).toBeGreaterThan(1)
    expect(turned).toBeLessThan(8)
    // Little more than the one step it takes each time.
    expect(checks / others).toBeLessThan(8 * 60 * 1.3)
    wildlife.dispose()
    return
  }
  throw Error('No moose')
})
