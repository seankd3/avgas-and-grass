import * as T from 'three'
import { expect, it } from 'vitest'
import { Companion, type Frame, type Ground } from '../dog/behavior'
import { createDog } from '../dog'
import { Plane } from '../flight'
import { freshState } from '../career/model'
import { migrate } from '../career/save'
import { discoveryNear, generateSites } from './sites'
import { seasonModifiers } from './seasons'

const sites = generateSites(),
  woods = sites[0]
const ground: Ground = { height: () => 4, depth: () => 0, clear: () => true, shelter: () => undefined }
const weather = { temp: 12, rain: 0, snow: 0 }

it('leads at 65 m, waits and looks back, then leaves a permanent note only inside 12 m', () => {
  const player = { x: woods.x - 66, z: woods.z }
  const state = freshState(94)
  const known = (state.discoveries ??= [])
  expect(discoveryNear(sites, known, player)).toBeUndefined()
  player.x++
  const frame: Frame = {
    player,
    exit: { ...player },
    walking: true,
    weather,
    discovery: discoveryNear(sites, known, player)?.lead,
  }
  const dog = new Companion()
  dog.step(1 / 60, frame, ground)
  expect(dog.mode).toBe('finding')
  expect(dog.bark).toBe(true)
  for (let i = 0; i < 360; i++) dog.step(1 / 60, frame, ground)
  expect(dog.bark).toBe(false)
  expect(dog.x - player.x).toBeGreaterThan(17)
  expect(dog.x - player.x).toBeLessThanOrEqual(18)
  expect(Math.sin(dog.yaw)).toBeCloseTo(-1)
  player.x = woods.x - 12
  const note = discoveryNear(sites, known, player)!
  expect(note.found).toBe(woods)
  frame.discovery = note.lead
  dog.step(1 / 60, frame, ground)
  expect(dog.mode).toBe('following')
  known.push(note.found!.id)
  const saved = migrate(JSON.parse(JSON.stringify(state)), 94)
  player.x -= 30
  expect(discoveryNear(sites, saved.discoveries!, player)).toBeUndefined()
})

it('gives a nearby animal immediate priority, even during the excited call cooldown', () => {
  const player = { x: woods.x - 50, z: woods.z }
  const frame: Frame = { player, exit: player, walking: true, weather, discovery: woods }
  const dog = new Companion()
  dog.step(1 / 30, frame, ground)
  frame.danger = { x: player.x - 25, z: player.z }
  dog.step(1 / 30, frame, ground)
  expect(dog.mode).toBe('alert')
  expect(dog.bark).toBe(true)
  expect(dog.speed).toBe(0)
  // It swings round to the danger at once, as fast as a dog can step round.
  for (let i = 0; i < 20; i++) dog.step(1 / 30, frame, ground)
  expect(Math.cos(dog.yaw + Math.PI / 2)).toBeGreaterThan(0.99)
  dog.whistle(player)
  dog.step(1 / 30, frame, ground)
  expect(dog.mode).not.toBe('finding')
})

it('clears a live discovery and danger when staging a walk', () => {
  const scene = new T.Scene(),
    aircraft = new T.Group(),
    camera = new T.PerspectiveCamera(),
    plane = new Plane()
  scene.add(aircraft)
  aircraft.position.set(0, 8, -190)
  aircraft.updateMatrixWorld()
  camera.position.set(2, 9, -189)
  const lead = { x: 48, z: -190 }
  const dog = createDog(scene, aircraft, { blocked: () => false, danger: () => undefined })
  try {
    dog.update(1 / 60, camera, plane, true, false, weather, 0, false, lead)
    expect(dog.brain.mode).toBe('finding')
    dog.update(1 / 60, camera, plane, true, false, weather, 0, true, lead)
    const staged = dog.snapshot()
    expect(staged.mode).toBe('following')
    dog.update(1, camera, plane, true, false, weather, 0, true)
    expect(dog.snapshot()).toEqual(staged)
  } finally {
    dog.dispose()
  }
})

it('points from the lake shore without entering deep water and ignores flooded gear', () => {
  const lake = sites[1],
    bank = sites[3]
  const near = (s: typeof woods) => ({ x: s.x + 20, z: s.z })
  const player = near(lake)
  const frame: Frame = {
    player,
    exit: player,
    walking: true,
    weather,
    discovery: discoveryNear(sites, [], player)?.lead,
  }
  const dog = new Companion()
  const shore: Ground = { ...ground, depth: (x) => (x < player.x - 3 ? 1 : 0) }
  for (let i = 0; i < 180; i++) dog.step(1 / 60, frame, shore)
  expect(dog.mode).toBe('finding')
  expect(dog.x).toBeGreaterThanOrEqual(player.x - 3)
  expect(dog.x).toBeLessThan(player.x - 2)
  expect(discoveryNear(sites, [], near(lake), seasonModifiers('winter'))?.lead).toBe(lake)
  expect(discoveryNear(sites, [], near(bank))?.lead).toBe(bank)
  expect(discoveryNear(sites, [], near(bank), seasonModifiers('spring-breakup'))).toBeUndefined()
})
