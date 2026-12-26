import * as T from 'three'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { CockpitControls } from '../cockpit/interaction'
import { Plane, neutral, step } from '../flight'
import { createTracks } from '../fx/tracks'
import { button, Xbox } from '../gamepad'
import { altitude, localPoint, strips } from '../land'
import { group } from '../shapes'
import { baseline } from '../wilderness/seasons'
import { onFoot, type OnFoot, type Saved } from './onfoot'

// The whole walk, played with a controller: the real physics, hands, items and save.
const home = strips[0], spot = localPoint(home, 0, home.length / 2 - 90)
let foot: OnFoot, plane: Plane, root: T.Group, tracks: ReturnType<typeof createTracks>
const pad = new Xbox(), camera = new T.PerspectiveCamera()
const held = new Set<number>()
let stick = [0, 0]

beforeAll(async () => {
  const quiet = { addEventListener() {}, removeEventListener() {} }
  const pen: object = new Proxy({}, { get: (_, k) => k === 'createImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * w * h) }) : () => pen, set: () => true })
  // Rapier times its steps by the window's clock, and stops dead without one.
  vi.stubGlobal('window', { ...quiet, performance })
  vi.stubGlobal('document', { ...quiet, pointerLockElement: null, getElementById: () => null, createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => pen }) })
  tracks = createTracks(undefined, () => baseline)
  tracks.update(10000, () => ({ rain: 0, snow: 0, temp: -5, wx: 0, wz: 0 }), 0, new T.Vector3())
  Object.assign(tracks.exposure, { fresh: 0, soak: 1, frozen: false })
  plane = new Plane()
  plane.place(spot.x, spot.z, home.heading)
  root = new T.Group()
  const stickPost = group(root, 0, -0.315, -0.335)
  stickPost.name = 'Stick'
  group(root, -0.34, 0.17, -0.136).name = 'Throttle'
  for (const [side, name] of [[-1, 'Left'], [1, 'Right']] as const) {
    group(root, side * 0.149, -0.308, -0.54).name = name + ' pedal'
    group(root, side * 0.149, -0.308, -0.372).name = name + ' brake'
  }
  settle()
  foot = await onFoot({
    scene: new T.Scene(), root, plane, obstacles: [], pad, canvas: quiet as unknown as HTMLCanvasElement, camera,
    cockpitControls: new CockpitControls(), doors: { doorUpper: group(root), doorLower: group(root) },
    audio: () => undefined, muted: () => true, walking: () => true, board() {}, cabin() {}, pause() {},
    tanks: () => ({ left: 0, right: 0 }), ground: tracks, exposure: () => ({ airTempC: 5, windMs: 0, rain: 0, snow: 0, immersion: 0, waterTempC: 5, radiantWm2: 0 }),
    tread: (feet, kg, shod) => tracks.walk(feet.x, feet.z, kg, shod),
    footfall: (feet, facing, kg, _, shod) => shod ? tracks.tramp(feet.x, feet.z, facing.x, facing.z, kg) : tracks.boot(feet.x, feet.z, facing.x, facing.z, kg, 3),
  })
})
afterAll(() => {
  foot.dispose()
  vi.unstubAllGlobals()
})
function settle() {
  root.position.set(plane.x, plane.y, plane.z)
  root.rotation.set(plane.pitch, -plane.heading, -plane.bank, 'YXZ')
  root.updateMatrixWorld(true)
}
function play(seconds: number) {
  for (let t = 0; t < seconds; t += 1 / 60) {
    pad.read([{ index: 0, connected: true, mapping: 'standard', axes: [...stick, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.has(i), value: Number(held.has(i)), touched: false })) } as unknown as Gamepad])
    for (let i = 0; i < 2; i++) {
      foot.step(step)
      const shove = foot.shove(step)
      plane.tick({ ...neutral, rpm: 0, empty: true, ...(shove && { shove }) })
      settle()
      tracks.wheels(plane, root)
    }
    foot.frame(1 / 60, true, 1)
    foot.view(camera, 1)
  }
}
const tap = (id: number) => {
  held.add(id)
  play(0.1)
  held.delete(id)
  play(0.4)
}
const saved = (): Saved => JSON.parse(JSON.stringify(foot.snapshot()))
/** Stand somewhere in the airplane's frame, look at something in it, and hold a thing. */
function stand(at: [number, number, number], look: [number, number, number], kind?: 'shovel' | 'planks' | 'snowshoes') {
  const s = saved(), feet = root.localToWorld(new T.Vector3(...at)), to = root.localToWorld(new T.Vector3(...look))
  feet.y = altitude(feet.x, feet.z)
  to.sub(feet)
  Object.assign(s, { feet: feet.toArray(), yaw: Math.atan2(to.x, -to.z), pitch: Math.atan2(to.y - 1.66, Math.hypot(to.x, to.z)) })
  const h = s.inv.hands
  if (h) Object.assign(s.items.find((i) => i.id === h.id)!, { place: 'world', pos: [feet.x + 5, feet.y + 0.2, feet.z + 5] })
  s.inv = { long: null, side: null, hands: null, held: null }
  if (kind) {
    const it = s.items.find((i) => i.kind === kind && !i.laid)!
    it.place = 'carried'
    s.inv.hands = { id: it.id, kind }
    s.inv.held = 'hands'
  }
  foot.restore(s)
  play(0.5)
}
const kinds = (s: Saved, place: string) => s.items.filter((i) => i.place === place).map((i) => i.kind)
const wheel: [number, number, number] = [0.93, -1.05, -0.62]

it('finds the gear aboard in a save from before there was any', () => {
  const old = saved()
  old.items = old.items.filter((i) => !['shovel', 'snowshoes', 'planks'].includes(i.kind))
  expect(foot.restore(old)).toBe(true)
  expect(kinds(saved(), 'cargo').sort()).toEqual(['planks', 'shovel', 'snowshoes'])
  // Once only: loading it again adds nothing.
  const again = saved()
  foot.restore(again)
  expect(saved().items).toEqual(again.items)
})
it('digs at a wheel, winds the pilot, and says when to', () => {
  stand([2.4, 0, -0.5], wheel, 'shovel')
  expect(foot.hint(true)).toContain('Hold RT Scrape off the mud')
  const before = tracks.store.count, breath = foot.body.state.exertion
  held.add(button.rt)
  play(3)
  held.clear()
  expect(tracks.store.count).toBeGreaterThan(before)
  expect(foot.hint(true)).not.toContain('Scrape')
  expect(foot.body.state.exertion).toBeGreaterThan(breath + 0.01)
})
it('lays the boards one at a time, keeps them through a save, and picks them up as a pair', () => {
  stand([2.4, 0, -0.5], wheel, 'planks')
  expect(foot.hint(true)).toContain('RT Lay a board')
  tap(button.rt)
  expect(foot.describe().holding).toBe('planks')
  stand([-2.4, 0, -0.5], [-wheel[0], wheel[1], wheel[2]], 'planks')
  tap(button.rt)
  expect(foot.describe().holding).toBeNull()
  expect(plane.boarded).toEqual([true, true, false])
  const s = saved()
  expect(s.items.filter((i) => i.laid)).toHaveLength(2)
  foot.restore(s)
  play(0.2)
  expect(saved().items.filter((i) => i.laid)).toEqual(s.items.filter((i) => i.laid))
  // Both come up into the hands.
  for (const side of [1, -1]) {
    const [bx, by, bz] = saved().items.find((i) => i.laid && Math.sign(root.worldToLocal(new T.Vector3().fromArray(i.pos)).x) === side)!.pos
    const at = root.worldToLocal(new T.Vector3(bx, by, bz))
    const s2 = saved(), carried = s2.inv
    const feet = root.localToWorld(new T.Vector3(at.x + side * 1.2, 0, at.z)), to = new T.Vector3(bx, by, bz)
    feet.y = altitude(feet.x, feet.z)
    to.sub(feet)
    Object.assign(s2, { inv: carried, feet: feet.toArray(), yaw: Math.atan2(to.x, -to.z), pitch: Math.atan2(to.y - 1.66, Math.hypot(to.x, to.z)) })
    foot.restore(s2)
    play(0.3)
    expect(foot.hint(true)).toContain('A Pick up board')
    tap(button.a)
  }
  const boards = saved().items.filter((i) => i.kind === 'planks')
  expect(boards).toMatchObject([{ boards: 2, place: 'carried' }])
  expect(plane.boarded).toEqual([false, false, false])
})
it('straps the snowshoes on and off, through a save, with the hands free between', () => {
  stand([5, 0, 3], [9, 0.6, 3], 'snowshoes')
  expect(foot.hint(true)).toBe('RT Strap on the snowshoes')
  tap(button.rt)
  expect(foot.describe()).toMatchObject({ snowshoes: true, holding: null })
  const s = saved()
  s.pitch = -1.4
  foot.restore(s)
  play(0.3)
  expect(foot.describe().snowshoes).toBe(true)
  expect(foot.hint(true)).toBe('A Take off the snowshoes')
  tap(button.a)
  expect(foot.describe()).toMatchObject({ snowshoes: false, holding: 'snowshoes' })
})
it('pushes the airplane from the tail, walks along with it, and swings it round', () => {
  Object.assign(tracks.exposure, { soak: 0 })
  plane.place(spot.x, spot.z, home.heading)
  tracks.update(10001, () => ({ rain: 0, snow: 0, temp: 5, wx: 0, wz: 0 }), 0, new T.Vector3())
  settle()
  play(1)
  stand([0.1, 0, 5.2], [0, 0.12, 4.3])
  expect(foot.hint(true)).toContain('Hold RT Push')
  const gap = () => Math.hypot(foot.feet().x - plane.x, foot.feet().z - plane.z)
  const at = { x: plane.x, z: plane.z }, apart = gap()
  held.add(button.rt)
  stick = [0, -1]
  play(6)
  expect(Math.hypot(plane.x - at.x, plane.z - at.z)).toBeGreaterThan(1.5)
  expect(Math.abs(gap() - apart)).toBeLessThan(0.4)
  const nose = plane.heading
  stick = [1, 0]
  play(5)
  expect(plane.heading).toBeLessThan(nose - 0.5)
  held.clear()
  stick = [0, 0]
  play(3)
  expect(plane.groundSpeed).toBeLessThan(0.02)
  expect(plane.crash).toBe('')
})
