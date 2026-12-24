// The people in the world: passengers waiting, walking and riding, survivors at a search site, and
// whoever is speaking to the pilot in person. Everyone who talks has a body, and the voice comes
// from it.
import * as T from 'three'
import type { SpeakerId } from '../cast'
import type { CargoSpec } from '../missions'
import { mix } from '../rng'
import { Body, fabrics, type Pose } from './body'
import { look, speakerNamed } from './look'
import { Walk, type Footing, type Guide, type Spot } from './walk'

export type { Footing, Guide } from './walk'

export interface Introduction {
  id: string
  name: string
  speaker?: SpeakerId
  hurt?: CargoSpec['hurt']
  x: number
  z: number
  yaw?: number
}
const talkRange = 40 // metres; farther than this nobody is speaking to you
const drawRange = 350, poseRange = 140
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

export class Person {
  body: Body | undefined
  readonly walk: Walk
  shown = true
  riding = false
  sits = false // rests on the ground when there is nowhere to go
  leaving = 0 // seconds since they were done here
  guest = false // here only to talk
  quiet = 0 // seconds since a guest last spoke
  readonly pose: Pose
  readonly mouth = new T.Vector3()

  constructor(readonly who: Introduction, ground: Footing, guide?: Guide) {
    const l = look(who.name, who.speaker)
    this.walk = new Walk(ground, l.height / 1.75, guide)
    this.walk.limp = who.hurt === 'leg' ? 1 : 0
    if (who.hurt === 'cold' || who.hurt === 'slow') this.walk.pace = this.walk.hurry = 0.8
    this.walk.place(who.x, who.z, who.yaw ?? (mix(who.id) % 628) / 100)
    this.pose = {
      ...this.walk.drawn, speed: 0, chair: false, down: 0, time: 0, phase: (mix(who.name) % 628) / 100, headYaw: 0, headPitch: 0,
      limp: this.walk.limp, hold: who.hurt === 'arm' ? 1 : 0,
    }
    this.mouth.set(who.x, this.walk.y + 1.55, who.z)
  }

  update(dt: number, eye: T.Vector3 | undefined) {
    const p = this.pose, w = this.walk
    p.time += dt
    const away = eye ? Math.hypot(eye.x - w.x, eye.z - w.z) : Infinity
    p.chair = this.riding
    if (!this.riding) {
      const sit = this.sits && !w.target ? 1 : 0
      p.down += clamp(sit - p.down, -dt / 1.3, dt / 1.3)
      if (p.down < 0.05) {
        w.face = away < 6 && !this.leaving ? eye : undefined
        w.update(dt)
      }
      const d = w.drawn
      p.x = d.x
      p.y = d.y
      p.z = d.z
      p.yaw = d.yaw
      p.feet = d.feet
      p.speed = w.speed
    } else p.speed = p.down = 0
    // They look at you, within what a neck can do, and glance about otherwise.
    let yaw = 0.35 * Math.sin(p.time * 0.23 + p.phase) * Math.max(0, Math.sin(p.time * 0.11 + p.phase * 2)), pitch = 0.03
    if (eye && away < 14 && !this.riding && !this.leaving) {
      const to = wrap(Math.atan2(eye.x - p.x, eye.z - p.z) - p.yaw)
      if (Math.abs(to) < 1.9) {
        yaw = clamp(to, -1.15, 1.15)
        pitch = clamp(-Math.atan2(eye.y - this.mouth.y - 0.07, Math.max(0.5, away)), -0.5, 0.5)
      }
    }
    const ease = 1 - Math.exp(-dt * 5)
    p.headYaw += (yaw - p.headYaw) * ease
    p.headPitch += (pitch - p.headPitch) * ease
    const body = this.body
    if (!body) return
    body.mesh.visible = this.shown && (this.riding || away < drawRange)
    if (!body.mesh.visible || (away > poseRange && !this.riding && p.time > 1)) return
    if (!this.riding) {
      body.mesh.position.set(p.x, p.y, p.z)
      body.mesh.rotation.y = p.yaw
    }
    body.pose(p)
    body.mesh.updateMatrixWorld()
    this.mouth.copy(body.mouth).applyMatrix4(body.mesh.matrixWorld)
  }
}

export function createPeople(scene: T.Scene, ground: () => Footing, guide?: Guide) {
  const crowd = new Map<string, Person>()
  const waiting: { person: Person; work: Generator<void, Body> }[] = []
  const cloth = fabrics() // woven at start-up, where a pause doesn't show
  const cabin = new T.Group()
  cabin.name = 'career-passengers'
  // Asked for each time, so whoever owns the ground can arrive after the people do.
  const underfoot: Footing = {
    height: (x, z) => ground().height(x, z), depth: (x, z, y) => ground().depth(x, z, y), clear: (x, z, y) => ground().clear(x, z, y),
  }
  function* outfit(p: Person): Generator<void, Body> {
    yield
    return yield* Body.sew(look(p.who.name, p.who.speaker), cloth)
  }
  function seat(p: Person) {
    const mesh = p.body?.mesh
    if (!mesh) return
    if (p.riding) {
      // The rear seat, facing the nose, a little hunched under the roof.
      cabin.add(mesh)
      mesh.position.set(0, -0.25, 0.61)
      mesh.rotation.y = Math.PI
    } else scene.add(mesh)
  }
  // A few milliseconds of tailoring a frame; nobody is seen half dressed.
  function dress(budget: number) {
    const until = performance.now() + budget
    while (waiting.length) {
      const { person, work } = waiting[0]
      const r = work.next()
      if (r.done) {
        waiting.shift()
        if (crowd.get(person.who.id) !== person) r.value.dispose()
        else {
          person.body = r.value
          person.body.mesh.name = 'person ' + person.who.name
          seat(person)
        }
      }
      if (performance.now() >= until) return
    }
  }

  const people = {
    cabin,
    get: (id: string) => crowd.get(id),
    all: () => crowd.values(),
    // Someone is here. Whoever already is stays where they are.
    add(who: Introduction) {
      const had = crowd.get(who.id)
      if (had) return had
      const p = new Person({ ...who, speaker: who.speaker ?? speakerNamed(who.name) }, underfoot, guide)
      p.sits = who.hurt === 'leg' || who.hurt === 'cold'
      p.pose.down = p.sits ? 1 : 0
      crowd.set(who.id, p)
      waiting.push({ person: p, work: outfit(p) })
      return p
    },
    ride(p: Person, on: boolean) {
      if (p.riding === on) return
      p.riding = on
      seat(p)
    },
    drop(id: string) {
      const p = crowd.get(id)
      if (!p) return
      crowd.delete(id)
      p.body?.dispose()
    },
    // Done here: they walk away from the pilot and are gone once out of the way.
    leave(id: string) {
      const p = crowd.get(id)
      if (!p) return
      if (!p.shown || p.riding) return people.drop(id)
      p.leaving ||= 0.001
      p.sits = false
    },
    // Whoever speaks these lines in person, if they are near enough to be heard.
    speaker(id: SpeakerId, near: Spot) {
      let best: Person | undefined, least = Infinity
      for (const p of crowd.values()) {
        if (!p.shown || p.riding || p.leaving) continue
        const theirs = p.who.speaker === id || (id === 'rescued' && !p.guest && !p.who.speaker)
        if (!theirs) continue
        // Of a stranded party, the one who isn't hurt does the talking.
        const d = Math.hypot(p.walk.x - near.x, p.walk.z - near.z) + (id === 'rescued' && p.who.hurt ? 6 : 0)
        if (d < least && d < talkRange + 6) (best = p), (least = d)
      }
      return best
    },
    aboard: (id: SpeakerId) => [...crowd.values()].some((p) => p.riding && p.who.speaker === id),
    // Someone has something to say to the pilot. If they aren't here yet they come over, from
    // behind if there is open ground there, so nobody appears out of the air in front of you.
    host(id: SpeakerId, name: string, eye: Spot, ahead: number) {
      const here = people.speaker(id, eye)
      if (here) {
        here.quiet = 0
        return here
      }
      let spot: Spot | undefined
      const old = crowd.get('host:' + id)
      if (old) people.drop('host:' + id)
      for (let i = 0; i < 48 && !spot; i++) {
        const turn = Math.PI + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.27, d = 11 - (i % 3) * 2
        const x = eye.x + Math.sin(ahead + turn) * d, z = eye.z + Math.cos(ahead + turn) * d
        const y = underfoot.height(x, z)
        if (underfoot.depth(x, z, y) < 0.05 && underfoot.clear(x, z, y)) spot = { x, z }
      }
      if (!spot) return undefined
      const p = people.add({ id: 'host:' + id, name, speaker: id, ...spot, yaw: Math.atan2(eye.x - spot.x, eye.z - spot.z) })
      p.guest = true
      return p
    },
    // `seated`: the pilot is still in the airplane, so callers stand off from the propeller.
    update(dt: number, eye: T.Vector3 | undefined, seated = false) {
      dress(2)
      for (const p of [...crowd.values()]) {
        const w = p.walk
        const away = eye ? Math.hypot(eye.x - w.x, eye.z - w.z) : Infinity
        if (p.guest && !p.leaving) {
          p.quiet += dt
          w.stop = seated ? 6 : 2.3
          w.target = away < 25 ? eye : undefined
          if (p.quiet > 75 || away > 60) p.leaving = 0.001
        }
        if (p.leaving) {
          p.leaving += dt
          if (eye && (!w.target || p.leaving < 0.1 || w.speed < 0.05)) {
            const a = away > 0.1 ? Math.atan2(w.x - eye.x, w.z - eye.z) : w.yaw
            w.target = { x: w.x + Math.sin(a) * 80, z: w.z + Math.cos(a) * 80 }
          }
          if (p.leaving > 60 || away > 70 || (p.leaving > 25 && away > 30)) {
            people.drop(p.who.id)
            continue
          }
        }
        p.update(dt, eye)
      }
    },
    /** Everyone dressed now, for tests and stills. */
    ready: () => dress(Infinity),
    dispose() {
      for (const id of [...crowd.keys()]) people.drop(id)
      waiting.length = 0
      cloth.dispose()
      cabin.removeFromParent()
    },
  }
  return people
}
export type People = ReturnType<typeof createPeople>
