import * as T from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAudio } from '../../tests/fake-audio'
import { record, sideLength, tapeRate, tapes, type TapeId } from '../audio/tape'
import { gps } from '../nav/gps'
import { createSystems } from '../systems'
import { Deck, wobble } from './deck'
import { cockpitState, CockpitControls } from './interaction'
import { cockpitInterior } from './interior'
import type { Finishes } from './materials'
import { createTapes, type TapeFrame } from './tape'

const sides = new Map<TapeId, Float32Array<ArrayBuffer>>()
const side = (id: TapeId) => sides.get(id) ?? sides.set(id, record(id)).get(id)!
const rms = (x: Float32Array, from: number, to: number) => {
  let sum = 0
  for (let i = Math.floor(from * tapeRate); i < to * tapeRate; i++) sum += x[i] * x[i]
  return Math.sqrt(sum / ((to - from) * tapeRate))
}
/** Energy at a pitch in half a second of tape. */
function at(x: Float32Array, seconds: number, hz: number) {
  const n = tapeRate / 2, a = Math.floor(seconds * tapeRate)
  let c = 0, s = 0
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
    c += w * x[a + i] * Math.cos((2 * Math.PI * hz * i) / tapeRate)
    s += w * x[a + i] * Math.sin((2 * Math.PI * hz * i) / tapeRate)
  }
  return c * c + s * s
}

describe('what is on the tapes', () => {
  it.each(tapes.map((t) => t.id))('%s runs its stated length, clean and never clipping', (id) => {
    const x = side(id)
    expect(x.length / tapeRate).toBeCloseTo(sideLength(id), 1)
    let peak = 0
    for (const v of x) peak = Math.max(peak, Math.abs(v))
    expect(peak).toBeGreaterThan(0.3)
    expect(peak).toBeLessThan(0.75)
    // Only hiss on the leader, then music well above it to near the end.
    const hiss = rms(x, 0.2, 2.2)
    expect(hiss).toBeGreaterThan(0.001)
    expect(hiss).toBeLessThan(0.01)
    for (const t of [8, 25, 45]) expect(rms(x, t, t + 2)).toBeGreaterThan(hiss * 6)
    const again = record(id)
    expect(again.length === x.length && again.every((v, i) => v === x[i])).toBe(true)
  }, 120_000)
  it('is in tune: the guitar’s held notes sit within 10 cents', () => {
    const beat = 60 / 92
    for (const [b, midi] of [[0, 71], [4, 64], [6, 69], [12, 69]]) {
      const hz = 440 * 2 ** ((midi - 69) / 12), t = 2.6 + b * beat
      let best = 0, off = NaN
      for (let cents = -48; cents <= 48; cents += 4) {
        const power = at(side('gravel-bar'), t, hz * 2 ** (cents / 1200))
        if (power > best) (best = power), (off = cents)
      }
      expect(Math.abs(off)).toBeLessThan(10)
    }
  }, 120_000)
})

const run = (deck: Deck, seconds: number, volts = 13, rate = 120) => {
  let popped = 0
  for (let i = 0; i < Math.round(seconds * rate); i++) popped += Number(deck.step(1 / rate, volts))
  return popped
}
const loaded = () => {
  const deck = new Deck(() => 100)
  deck.load('gravel-bar')
  return deck
}
describe('the works', () => {
  it('plays, winds and stops, with the key popping up at either end', () => {
    const deck = loaded()
    expect(deck.press('play')).toBe('down')
    expect(deck.press('play')).toBeUndefined()
    run(deck, 10)
    expect(deck.at).toBeGreaterThan(9.7)
    expect(deck.at).toBeLessThan(10)
    expect(deck.press('stop')).toBe('up')
    run(deck, 1)
    expect(deck.sounding).toBe(false)
    const stopped = deck.at
    run(deck, 5)
    expect(deck.at).toBe(stopped)
    deck.press('forward')
    expect(run(deck, 6)).toBe(1)
    expect([deck.at, deck.key]).toEqual([100, undefined])
    deck.press('play')
    expect(run(deck, 1)).toBe(1)
    deck.press('rewind')
    expect(run(deck, 7)).toBe(1)
    expect(deck.at).toBe(0)
  })
  it('keeps each cassette’s place while it is out', () => {
    const deck = loaded()
    deck.press('play')
    run(deck, 8)
    const left = deck.at
    expect(deck.press('eject')).toBe('lid')
    expect([deck.key, deck.press('play')]).toEqual([undefined, undefined])
    deck.load('late-light')
    expect(deck.at).toBe(0)
    deck.load('gravel-bar')
    expect(deck.at).toBe(left)
  })
  it('drags on a sagging bus and stalls on a dead one, with the key still down', () => {
    const speed = (volts: number) => {
      const deck = loaded()
      deck.press('play')
      run(deck, 2, volts)
      return deck.speed
    }
    expect([speed(14.2), speed(10)]).toEqual([1, 1])
    expect(speed(8.1)).toBeCloseTo(0.9, 2)
    expect(speed(0)).toBe(0)
    const deck = loaded()
    deck.press('play')
    run(deck, 3)
    run(deck, 2, 0)
    expect([deck.key, deck.sounding]).toEqual(['play', false])
    run(deck, 1)
    expect(deck.sounding).toBe(true)
  })
  it('does not depend on the frame rate', () => {
    const ends = [30, 60, 144].map((rate) => {
      const deck = loaded()
      deck.press('play')
      run(deck, 20, 13, rate)
      return deck.at
    })
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(0.03)
  })
  it('wavers by a worn machine’s half a percent, no more', () => {
    let most = 0
    for (let t = 0; t < 20; t += 0.01) most = Math.max(most, Math.abs(wobble(t)))
    expect(most).toBeGreaterThan(0.002)
    expect(most).toBeLessThan(0.006)
  })
})

it('takes its power from the airplane', () => {
  const drained = (tape: boolean) => {
    const systems = createSystems()
    systems.reset('cold', { x: 0, y: 0, z: 0, speed: 0, throttle: 0 })
    systems.tape = tape
    const state = Object.assign(cockpitState(), { master: true, alternator: false, mags: 'OFF', navLights: false, strobe: false, landingLight: false })
    const before = systems.electrics.charge
    for (let i = 0; i < 600; i++) systems.update(0.1, { x: 0, y: 0, z: 0, speed: 0, throttle: 0 }, state)
    return before - systems.electrics.charge
  }
  expect(drained(true) - drained(false)).toBeCloseTo(9 / 60, 3) // 9 W for a minute, in Wh
})

// The real cabin and GPS around the machine, drawn on a canvas that ignores the pen.
function cabin() {
  const calls: Record<string, unknown> = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    measureText: () => ({ width: 10 }),
    putImageData() {},
  }
  const context = new Proxy(calls, { get: (t, k: string) => t[k] ?? (() => ({ addColorStop() {} })) })
  vi.stubGlobal('document', { createElement: () => ({ width: 256, height: 256, getContext: () => context }) })
  vi.stubGlobal('Path2D', class {})
  const paints: Record<string, T.Material> = {}
  const finishes = new Proxy(paints, { get: (t, k: string) => (t[k] ??= Object.assign(new T.MeshStandardMaterial(), { name: k })) }) as unknown as Finishes
  const root = new T.Group(), fixed = new T.Group(), nav = new T.Group(), controls = new CockpitControls()
  root.add(fixed, nav)
  cockpitInterior(root, fixed, finishes, controls)
  gps(nav)
  const camera = new T.PerspectiveCamera(84)
  camera.position.set(0, 0.795, -0.088)
  root.add(camera)
  return { root, fixed, nav, controls, camera }
}
function setUp() {
  const c = cabin()
  const audio = fakeAudio()
  for (const [k, v] of Object.entries(audio.globals)) vi.stubGlobal(k, v)
  const buses: string[] = [], asked: TapeId[] = []
  const scene = new T.Scene()
  scene.add(c.root)
  let inside = true
  const players = createTapes({
    aircraft: c.root, scene, controls: c.controls,
    sound: { context: audio.ctx, bus: (name) => (buses.push(name), audio.node('bus-' + name) as unknown as GainNode) },
    bench: { x: 40, y: 1, z: 0, yaw: 0 },
    indoors: () => inside,
    recorder: (id, done) => (asked.push(id), done(new Float32Array(tapeRate)), () => {}),
  })
  const frame: TapeFrame = { run: true, seated: true, door: 0, volts: 13, camera: c.camera }
  scene.updateMatrixWorld(true)
  return { ...c, audio, buses, asked, players, frame, scene, outside: () => (inside = false) }
}
const nodes = (s: ReturnType<typeof setUp>, kind: string) => s.audio.nodes.filter((n) => n.kind === kind)
const last = (s: ReturnType<typeof setUp>, param: string) => s.audio.calls.filter((x) => x.param === param).at(-1)?.args[0]

describe('in the world', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('stands on the dash with every key in plain sight, clear of the compass, the GPS and the sky', () => {
    const { root, fixed, nav, controls, camera, players } = setUp()
    const made = root.getObjectByName('tape player')!
    const ray = new T.Raycaster(), eye = camera.getWorldPosition(new T.Vector3())
    const blocked: string[] = []
    for (const key of ['rewind', 'play', 'forward', 'stop', 'eject']) {
      const cap = made.getObjectByName('tape ' + key)!
      const to = cap.localToWorld(new T.Vector3(0, 0, 0.012)).sub(eye)
      ray.set(eye, to.clone().normalize())
      ray.far = to.length() + 0.05
      const hit = ray.intersectObject(root, true).find((h) => {
        const m = (h.object as T.Mesh).material as T.Material
        return h.object.visible && m.name !== 'glass' && !(m instanceof T.ShaderMaterial)
      })
      let o: T.Object3D | null = hit?.object ?? null
      while (o && o !== cap) o = o.parent
      if (!o) blocked.push(`${key} by ${hit?.object.parent?.name} at ${hit?.point.toArray().map((v) => v.toFixed(3))}`)
      // And looking straight at it picks it.
      camera.lookAt(cap.localToWorld(new T.Vector3(0, 0, 0.012)))
      camera.updateMatrixWorld(true)
      controls.look(camera)
      expect(controls.target).toBe('tape ' + key)
    }
    expect(blocked).toEqual([])
    // The top stays at least 12 degrees below the eye, so it hides the cowling and not the country.
    const bounds = new T.Box3().setFromObject(made)
    expect(Math.atan2(eye.y - bounds.max.y, eye.z - bounds.min.z)).toBeGreaterThan((12 * Math.PI) / 180)
    // Nothing of the compass or the GPS runs through it.
    const boxes = (from: T.Object3D) => {
      const list: T.Box3[] = []
      from.traverse((o) => o instanceof T.Mesh && !(o.material instanceof T.ShaderMaterial) && list.push(new T.Box3().setFromObject(o).expandByScalar(-0.002)))
      return list
    }
    const parts = boxes(made), size = new T.Vector3(), through: string[] = []
    for (const around of [fixed, nav]) for (const part of boxes(around)) {
      part.getSize(size)
      // The dash and the sheets of the cabin are bigger than anything standing on it.
      if (Math.max(size.x, size.y, size.z) < 0.2 && parts.some((p) => p.intersectsBox(part))) through.push(JSON.stringify(part))
    }
    expect(through).toEqual([])
    players.dispose()
    expect(root.getObjectByName('tape player')).toBeUndefined()
  }, 120_000)

  it('works from the dot: plays from where the tape stands, through the cabin, and stops when paused', () => {
    const s = setUp()
    const press = (key: string) => {
      s.camera.lookAt(s.root.getObjectByName('tape ' + key)!.localToWorld(new T.Vector3(0, 0, 0.012)))
      s.camera.updateMatrixWorld(true)
      s.controls.look(s.camera)
      s.controls.press('key')
      s.controls.release('key')
    }
    const go = (seconds: number) => {
      for (let i = 0; i < seconds * 60; i++) s.players.update(1 / 60, s.frame, false)
    }
    go(0.5)
    expect(nodes(s, 'panner')).toHaveLength(0) // an untouched player costs nothing
    press('play')
    expect(s.players.drawing).toBe(true)
    go(1)
    expect(s.asked).toEqual(['gravel-bar'])
    expect(s.buses).toContain('effects')
    const music = () => nodes(s, 'buffer-source').filter((n) => (n.buffer as { length: number })?.length === tapeRate)
    expect(music()).toHaveLength(1)
    expect((music()[0].playbackRate as { value: number }).value).toBeGreaterThan(0)
    expect(s.players.list().find((c) => c.name === 'Cockpit tape player: Play Gravel bar')).toMatchObject({ state: 'down', focused: true })
    const stop = vi.fn()
    music()[0].stop = stop
    s.frame.run = false
    go(0.1)
    expect(stop).toHaveBeenCalledOnce()
    const at = s.players.cockpit.at
    go(1)
    expect(s.players.cockpit.at).toBe(at)
    s.frame.run = true
    go(0.1)
    expect(music()).toHaveLength(2)
    // The master switch goes off: the motor runs down with the key still in.
    s.frame.volts = 0
    go(1)
    expect([s.players.cockpit.speed, s.players.cockpit.key]).toEqual([0, 'play'])
    press('eject')
    press('eject')
    expect(s.players.cockpit).toMatchObject({ tape: 'fuel-stop', open: false, at: 0, key: undefined })
    expect(s.players.drawing).toBe(false)
  }, 120_000)

  it('is quieter and duller from outside a shut door, and swings round with the head', () => {
    const s = setUp()
    s.controls.look(s.camera)
    s.players.cockpit.press('play')
    s.players.update(0.1, s.frame, false)
    s.frame.seated = false
    s.camera.position.set(3, 0.7, 0)
    s.scene.updateMatrixWorld(true)
    s.players.update(0.1, s.frame, false)
    const shut = last(s, 'frequency')!
    expect(shut).toBeLessThan(700)
    expect(last(s, 'positionX')).toBeLessThan(-2)
    s.frame.door = 1
    s.players.update(0.1, s.frame, false)
    expect(last(s, 'frequency')).toBeGreaterThan(5000)
    s.camera.rotation.set(0, Math.PI, 0)
    s.players.update(0.1, s.frame, false)
    expect(last(s, 'positionX')).toBeGreaterThan(2)
  }, 120_000)

  it('has a second player on the bench, worked by hand on foot', () => {
    const s = setUp()
    s.root.remove(s.camera)
    s.scene.add(s.camera)
    const made = s.scene.children.find((o) => o.name === 'tape player')!
    const key = made.getObjectByName('tape play')!.localToWorld(new T.Vector3(0, 0, 0.012))
    s.camera.position.copy(key).add(new T.Vector3(0, 0.6, 0.8))
    s.camera.lookAt(key)
    s.camera.updateMatrixWorld(true)
    s.players.update(0.1, s.frame, false)
    expect([s.players.usable(), s.players.use()]).toEqual([false, undefined]) // building, or in a menu
    s.players.update(0.1, s.frame, true)
    expect(s.players.hint(true)).toBe('A Play Fuel stop')
    expect(s.players.use()).toBe('')
    for (let i = 0; i < 30; i++) s.players.update(1 / 30, { ...s.frame, volts: 0 }, true)
    // The hangar's is on the mains, not the airplane's bus.
    expect(s.players.hangar.speed).toBe(1)
    expect(s.players.drawing).toBe(false)
    expect(s.buses.at(-1)).toBe('environment')
    s.camera.position.x += 30
    s.camera.updateMatrixWorld(true)
    s.outside()
    s.players.update(0.1, s.frame, true)
    expect(s.players.usable()).toBe(false)
    expect(last(s, 'frequency')).toBeLessThan(2000)
    s.players.dispose()
    expect(s.scene.children.some((o) => o.name === 'tape player')).toBe(false)
  }, 120_000)
})
