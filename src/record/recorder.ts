// Flight recorder for `npm run live`. It samples the airplane and the pilot's view 30 times a
// simulated second and posts them in batches to .live/tracks/<id>.jsonl, so tools/evolution can
// replay a real flight.
import { step, type Plane } from '../flight'

export type View = {
  p: Plane
  mode: string
  modal: string
  cockpit: boolean
  orbit: number
  tilt: number
  lens: number
  binoculars: boolean
}
export type Sample = ReturnType<typeof sample>

const every = 4 // physics steps between samples
const slack = 500 // ms the simulation may fall behind the wall clock before the track is cut
const postEvery = 2000
const most = 2000 // samples in one post
const keep = 30 * 60 * 30 // samples held while the server is unreachable: 30 minutes
const idKey = 'gg-track-id',
  pendingKey = 'gg-track-pending'

const r = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits

export function sample(v: View, t: number) {
  const p = v.p
  return {
    t: r(t, 1),
    x: r(p.x, 3),
    y: r(p.y, 3),
    z: r(p.z, 3),
    heading: r(p.heading, 5),
    pitch: r(p.pitch, 5),
    bank: r(p.bank, 5),
    speed: r(p.speed, 3),
    vx: r(p.vx, 3),
    vy: r(p.vy, 3),
    vz: r(p.vz, 3),
    throttle: r(p.throttle, 4),
    trim: r(p.trim, 4),
    ground: p.ground,
    cockpit: v.cockpit,
    orbit: r(v.orbit, 4),
    tilt: r(v.tilt, 4),
    lens: r(v.lens, 2),
    binoculars: v.binoculars,
  }
}

// Times samples by the simulation, so they are as evenly spaced as the flight they show however
// unevenly it was drawn. The times stay epoch milliseconds, close enough to the wall clock to line
// up with voice notes: after a pause or a stall the count starts again from the clock.
export class Pace {
  private start = -Infinity
  private steps = 0
  /** Call after each physics step. Returns the sample's time when one is due. */
  step(wall: number) {
    const now = () => this.start + this.steps * step * 1000
    this.steps++
    if (wall - now() > slack) {
      this.start = wall
      this.steps = 0
    }
    return this.steps % every ? undefined : now()
  }
}

export class Recorder {
  read?: () => View
  readonly id: string
  private pending: string[] = []
  private posting = false
  private readonly pace = new Pace()

  constructor() {
    this.id = sessionStorage.getItem(idKey) ?? new Date().toISOString().replace(/[:.]/g, '-')
    sessionStorage.setItem(idKey, this.id)
    try {
      this.pending = JSON.parse(sessionStorage.getItem(pendingKey) ?? '[]') as string[]
    } catch {
      /* Nothing carried over. */
    }
    sessionStorage.removeItem(pendingKey)
    setInterval(() => void this.post(), postEvery)
    // A full reload keeps unsent samples in this tab's session storage.
    addEventListener('pagehide', () => {
      try {
        sessionStorage.setItem(pendingKey, JSON.stringify(this.pending.slice(-15000)))
      } catch {
        /* Storage full: those samples are lost. */
      }
    })
  }

  /** After each physics step. Only flying counts: pauses don't step, and a walk is left out. */
  step() {
    const v = this.read?.()
    if (!v || v.mode !== 'flight') return
    const t = this.pace.step(performance.timeOrigin + performance.now())
    if (t === undefined) return
    this.pending.push(JSON.stringify(sample(v, t)))
    if (this.pending.length > keep) this.pending.splice(0, this.pending.length - keep)
  }

  // A backlog goes in pieces, each dropped only once the server has it.
  async post() {
    if (this.posting) return
    this.posting = true
    try {
      while (this.pending.length) {
        const lines = this.pending.slice(0, most)
        const res = await fetch('/__live/track/' + this.id, { method: 'POST', body: lines.join('\n') })
        if (!res.ok) break
        // Samples past the limit may have been dropped from the front meanwhile.
        const last = this.pending.indexOf(lines[lines.length - 1])
        this.pending.splice(0, last + 1)
      }
    } catch {
      /* The server is restarting; try again with the next batch. */
    } finally {
      this.posting = false
    }
  }
}

// One recorder per tab. A code swap re-runs main.ts, which points it at the new game state.
export function track(read: () => View) {
  const g = globalThis as { ggRecorder?: Recorder }
  const recorder = (g.ggRecorder ??= new Recorder())
  recorder.read = read
  return recorder
}
