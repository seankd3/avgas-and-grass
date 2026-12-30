import * as T from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fakeAudio } from '../../../tests/fake-audio'
import type { VoiceBank } from '../../voice/bank'
import { Mixer } from '../../audio/mixer'
import { heardFrom, Radio, type Listener } from '../radio'
import { Body, fabrics } from './body'
import { createPeople, type Footing } from './index'
import { look } from './look'
import { Walk } from './walk'

const cloth = fabrics()
afterAll(() => cloth.dispose())
const flat: Footing = { height: () => 0, depth: () => 0, clear: () => true }
const still = { speed: 0, chair: false, down: 0, time: 1, phase: 0, headYaw: 0, headPitch: 0, limp: 0, hold: 0 }

describe('a body', () => {
  it('keeps its planted feet within 5 mm of where they landed, on legs that never stretch', () => {
    const body = Body.now(look('Dale Whitcomb'), cloth), p = new T.Vector3()
    for (const limp of [0, 1]) {
      const w = new Walk(flat, look('Dale Whitcomb').height / 1.75)
      w.place(0, 0, 0.4)
      w.limp = limp
      w.target = { x: 6, z: 16 }
      const landed = [new T.Vector3(), new T.Vector3()], down = [false, false]
      let slid = 0, gap = 0
      for (let i = 0; i < 900; i++) {
        w.update(1 / 90)
        body.mesh.position.set(w.drawn.x, w.drawn.y, w.drawn.z)
        body.mesh.rotation.y = w.drawn.yaw
        body.pose({ ...still, ...w.drawn, speed: w.speed, limp })
        body.mesh.updateMatrixWorld(true)
        for (const n of [0, 1] as const) {
          gap = Math.max(gap, body.gap(n, p))
          body.ball(n, p).applyMatrix4(body.mesh.matrixWorld)
          const f = w.drawn.feet[n], on = f.swing >= 1 && f.lift === 0
          if (on && !down[n]) landed[n].copy(p)
          if (on) slid = Math.max(slid, p.distanceTo(landed[n]))
          down[n] = on
        }
      }
      expect(slid).toBeLessThan(0.005)
      expect(gap).toBeLessThan(0.004)
    }
    body.dispose()
  })
  it('breathes and shifts its weight while the feet stay put', () => {
    const body = Body.now(look('Linda Hagen'), cloth), w = new Walk(flat)
    w.place(0, 0, 0)
    const hips: number[] = [], chest: number[] = []
    for (let t = 0; t < 12; t += 0.25) {
      body.pose({ ...still, ...w.drawn, time: t })
      hips.push(body.mesh.skeleton.bones[0].position.x)
      chest.push(body.mesh.skeleton.bones[2].scale.z)
    }
    expect(Math.max(...hips) - Math.min(...hips)).toBeGreaterThan(0.02)
    expect(Math.max(...chest) - Math.min(...chest)).toBeGreaterThan(0.015)
    body.dispose()
  })
  it('is sound geometry: every vertex finite and carried by its bones', () => {
    for (const name of ['Ada Nicolai', 'Earl Lunde']) {
      const body = Body.now(look(name), cloth), { position, skinWeight, normal } = body.mesh.geometry.attributes
      let bad = 0
      for (let i = 0; i < position.count; i++) {
        if (![position.getX(i), position.getY(i), position.getZ(i), normal.getY(i)].every(Number.isFinite)) bad++
        if (Math.abs(skinWeight.getX(i) + skinWeight.getY(i) - 1) > 1e-5) bad++
      }
      expect(bad).toBe(0)
      expect(position.count).toBeLessThan(26000)
      body.dispose()
    }
  })
  it('looks the same every time and unlike the next person', () => {
    expect(look('Glen Fenske')).toEqual(look('Glen Fenske'))
    const crowd = ['Glen Fenske', 'Earl Lunde', 'Carol Brandt', 'Sue Petrie', 'Norm Esai', 'Wes Hagen'].map((n) => look(n))
    expect(new Set(crowd.map((l) => JSON.stringify([l.hair, l.wear, l.coat, l.shirt, l.hat]))).size).toBe(crowd.length)
    expect(new Set(crowd.map((l) => l.height)).size).toBe(crowd.length)
  })
})

describe('people', () => {
  it('sit while hurt, get up to follow, and look at the pilot', () => {
    const people = createPeople(new T.Scene(), () => flat)
    const p = people.add({ id: 'a', name: 'Dale Whitcomb', hurt: 'leg', x: 0, z: 0, yaw: 0 })
    const eye = new T.Vector3(3, 1.7, 3)
    for (let i = 0; i < 120; i++) people.update(1 / 60, eye)
    expect(p.pose.down).toBe(1)
    expect(p.pose.headYaw).toBeGreaterThan(0.6)
    p.walk.target = { x: 0, z: 8 }
    for (let i = 0; i < 900; i++) people.update(1 / 60, eye)
    expect(p.pose.down).toBeLessThan(0.05)
    expect(p.walk.z).toBeGreaterThan(5.5)
    people.dispose()
  })
  it('send someone over to speak, from out of sight, onto open ground, once', () => {
    const wall: Footing = { ...flat, clear: (_, z) => z > -4 } // nothing but wall behind
    const people = createPeople(new T.Scene(), () => wall)
    const eye = new T.Vector3(0, 1.7, 0)
    const agnes = people.host('agnes', 'Agnes', eye, 0)!
    expect(agnes).toBeDefined()
    expect(agnes.walk.z).toBeGreaterThan(-4)
    for (let i = 0; i < 900; i++) people.update(1 / 60, eye)
    expect(Math.hypot(agnes.walk.x, agnes.walk.z)).toBeLessThan(3)
    expect(people.host('agnes', 'Agnes', eye, 0)).toBe(agnes)
    expect(people.speaker('agnes', eye)).toBe(agnes)
    for (let i = 0; i < 60 * 150; i++) people.update(1 / 60, eye)
    expect(people.get('host:agnes')).toBeUndefined() // said their piece and went
    people.dispose()
  })
  it('do not turn up twice when the speaker is already in the airplane', () => {
    const people = createPeople(new T.Scene(), () => flat)
    const elsie = people.add({ id: 'p', name: 'Elsie Esai', x: 0, z: 0 })
    expect(people.aboard('elsie')).toBe(false)
    expect(people.speaker('elsie', { x: 3, z: 3 })).toBe(elsie)
    people.ride(elsie, true)
    expect(people.aboard('elsie')).toBe(true)
    expect(people.speaker('elsie', { x: 3, z: 3 })).toBeUndefined()
    people.dispose()
  })
})

describe('a voice', () => {
  const facing = (yaw: number): Listener => {
    const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw)
    return { at: { x: 10, y: 2, z: 5 }, turn: q, airborne: false }
  }
  it('swings round the head as it turns', () => {
    const out = { x: 0, y: 0, z: 0 }, mouth = { x: 10, y: 1.6, z: 0 }
    heardFrom(facing(0), mouth, out)
    expect(out.z).toBeCloseTo(-5) // straight ahead
    expect(out.x).toBeCloseTo(0)
    heardFrom(facing(Math.PI / 2), mouth, out) // turned to the left, so it is on the right
    expect(out.x).toBeCloseTo(5)
    heardFrom(facing(Math.PI), mouth, out)
    expect(out.z).toBeCloseTo(5)
    const q = new T.Quaternion().setFromEuler(new T.Euler(0.4, 1.1, -0.3)), v = new T.Vector3(3, -1, 7)
    heardFrom({ at: { x: 0, y: 0, z: 0 }, turn: q, airborne: false }, v, out)
    expect(new T.Vector3(out.x, out.y, out.z).distanceTo(v.clone().applyQuaternion(q.clone().invert()))).toBeLessThan(1e-9)
  })

  const audio = fakeAudio()
  beforeAll(() => {
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('removeEventListener', () => {})
    for (const [k, v] of Object.entries(audio.globals)) vi.stubGlobal(k, v)
  })
  afterAll(() => void vi.unstubAllGlobals())
  it('leaves through the air outside, from the body, and follows it', async () => {
    const mixer = new Mixer(audio.ctx), mouth = { x: 4, y: 1.6, z: 0 }
    const bank = { line: async () => [{ duration: 3 }] } as unknown as VoiceBank
    const radio = new Radio({
      altitude: () => 0, bank, output: () => mixer.input, mouth: () => mouth,
      people: () => ({ intercom: mixer.bus.radio, outside: mixer.bus.environment }),
    })
    radio.listener = { at: { x: 0, y: 1.6, z: 0 }, turn: { x: 0, y: 0, z: 0, w: 1 }, airborne: false }
    radio.update()
    radio.say({ speaker: 'agnes', text: 'Hello', from: 'person', urgent: false })
    await new Promise((done) => setTimeout(done))
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000)
    radio.update()
    const pan = audio.nodes.find((n) => n.kind === 'panner')!
    expect(pan).toBeDefined()
    const x = () => audio.calls.filter((c) => c.node === pan.id && c.param === 'positionX').at(-1)!.args[0]
    expect(x()).toBeCloseTo(4)
    mouth.x = -6
    radio.update()
    expect(x()).toBeCloseTo(-6)
    vi.restoreAllMocks()
    radio.dispose()
  })
})
