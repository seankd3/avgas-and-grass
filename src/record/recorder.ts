// Flight recorder for `npm run live`. It samples the airplane and the pilot's view at 30 Hz and
// posts them in batches to .live/tracks/<id>.jsonl, so tools/evolution can replay a real flight.
import type { Plane } from '../flight'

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

const every = 1000 / 30
const postEvery = 2000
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
    vy: r(p.vy, 3),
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

class Recorder {
  read?: () => View
  readonly id: string
  private pending: string[] = []
  private posting = false

  constructor() {
    this.id = sessionStorage.getItem(idKey) ?? new Date().toISOString().replace(/[:.]/g, '-')
    sessionStorage.setItem(idKey, this.id)
    try {
      this.pending = JSON.parse(sessionStorage.getItem(pendingKey) ?? '[]') as string[]
    } catch {
      /* Nothing carried over. */
    }
    sessionStorage.removeItem(pendingKey)
    setInterval(() => this.sample(), every)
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

  private sample() {
    const v = this.read?.()
    // Only flying counts: menus, pauses, walking and a hidden tab are left out of the track.
    if (!v || v.mode !== 'flight' || v.modal || document.hidden) return
    this.pending.push(JSON.stringify(sample(v, performance.timeOrigin + performance.now())))
    if (this.pending.length > keep) this.pending.splice(0, this.pending.length - keep)
  }

  private async post() {
    if (this.posting || !this.pending.length) return
    this.posting = true
    const lines = this.pending.slice()
    try {
      const res = await fetch('/__live/track/' + this.id, { method: 'POST', body: lines.join('\n') })
      if (res.ok) this.pending.splice(0, lines.length)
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
  ;(g.ggRecorder ??= new Recorder()).read = read
}
