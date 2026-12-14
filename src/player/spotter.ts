import * as T from 'three'

// Binocular lock-on for the walk. With the glasses up, the use button locks onto the animal
// under the dot and the view follows it as it moves, like the cockpit's ground lock. The stick
// nudges the view around the animal; a hard flick of the stick, losing sight of it for a moment,
// or lowering the glasses lets go.
export const spotting = {
  cone: 0.07, // radians from the dot an animal can be locked from, at least
  reach: 900, // metres
  follow: 12, // 1/s: how quickly the view settles on the animal
  most: 2.6, // rad/s: the fastest the view swings while settling, so locking on never whips
  nudge: 0.5, // share of the stick's turn that moves the view around the animal
  offset: 0.09, // radians the view can be nudged off the animal
  flick: 0.9, // stick deflection that breaks the lock, once the stick has been eased off
  swing: 2, // rad/s: a mouse flick this fast breaks it too
  unseen: 0.6, // seconds out of sight before the lock lets go
}

export type Sighting = {
  sight(origin: T.Vector3, range: number, visit: (key: object, point: T.Vector3, radius: number, alive: boolean) => void): void
  locate(key: object, out: T.Vector3): boolean
}
type View = { yaw: number; pitch: number }
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const bearing = (from: T.Vector3, to: T.Vector3, out: View) => {
  const x = to.x - from.x,
    z = to.z - from.z
  out.yaw = Math.atan2(x, -z)
  out.pitch = Math.atan2(to.y - from.y, Math.hypot(x, z))
  return out
}

export function spotter(clear: (from: T.Vector3, to: T.Vector3) => boolean) {
  let key: object | null = null,
    source: Sighting | null = null,
    hidden = 0,
    armed = false,
    offYaw = 0,
    offPitch = 0
  const point = new T.Vector3(),
    last: View = { yaw: 0, pitch: 0 },
    now: View = { yaw: 0, pitch: 0 }

  // The animal nearest the dot within the lock cone, if any.
  function find(sources: Iterable<Sighting>, eye: T.Vector3, yaw: number, pitch: number) {
    let best: { key: object; source: Sighting } | null = null,
      closest = Infinity
    for (const s of sources)
      s.sight(eye, spotting.reach, (k, p, radius) => {
        bearing(eye, p, now)
        const angle = Math.hypot(wrap(now.yaw - yaw) * Math.cos(pitch), now.pitch - pitch)
        const cone = Math.max(spotting.cone, Math.atan((radius * 2) / Math.max(1, eye.distanceTo(p))))
        if (angle < cone && angle < closest && clear(eye, p)) {
          closest = angle
          best = { key: k, source: s }
        }
      })
    return best as { key: object; source: Sighting } | null
  }

  return {
    get locked() {
      return key !== null
    },
    // Whether an animal is under the dot to lock onto.
    can(sources: Iterable<Sighting>, eye: T.Vector3, yaw: number, pitch: number) {
      return key === null && find(sources, eye, yaw, pitch) !== null
    },
    lock(sources: Iterable<Sighting>, eye: T.Vector3, yaw: number, pitch: number) {
      const found = find(sources, eye, yaw, pitch)
      if (!found || !found.source.locate(found.key, point)) return false
      key = found.key
      source = found.source
      bearing(eye, point, last)
      // Start from where the view is, so locking on eases across instead of jumping.
      offYaw = offPitch = hidden = 0
      armed = false
      return true
    },
    release() {
      key = source = null
    },
    // Moves the view with the locked animal. `dx`/`dy` are this frame's look turn (radians, dy
    // positive looks down) and `stick` the right stick's deflection. Returns false once the lock
    // has gone, and the caller turns the view as usual.
    follow(view: View, eye: T.Vector3, dx: number, dy: number, stick: number, dt: number) {
      if (!key || !source) return false
      // A stick already pushed hard while locking on must ease off before a flick counts.
      if (stick < spotting.flick * 0.6) armed = true
      const flick = (armed && stick > spotting.flick) || (stick < 0.1 && Math.hypot(dx, dy) > spotting.swing * dt)
      if (flick || !source.locate(key, point)) {
        key = source = null
        return false
      }
      hidden = clear(eye, point) ? 0 : hidden + dt
      if (hidden > spotting.unseen) {
        key = source = null
        return false
      }
      // Feed the animal's motion straight into the view and settle any remaining error, so a
      // running animal stays centred with no lag.
      bearing(eye, point, now)
      const moveYaw = wrap(now.yaw - last.yaw),
        movePitch = now.pitch - last.pitch
      last.yaw = now.yaw
      last.pitch = now.pitch
      offYaw = T.MathUtils.clamp(offYaw + dx * spotting.nudge, -spotting.offset, spotting.offset)
      offPitch = T.MathUtils.clamp(offPitch - dy * spotting.nudge, -spotting.offset, spotting.offset)
      view.yaw += moveYaw
      view.pitch += movePitch
      const settle = 1 - Math.exp(-dt * spotting.follow),
        most = spotting.most * dt
      view.yaw += T.MathUtils.clamp(wrap(now.yaw + offYaw - view.yaw) * settle, -most, most)
      view.pitch += T.MathUtils.clamp((now.pitch + offPitch - view.pitch) * settle, -most, most)
      return true
    },
  }
}
export type Spotter = ReturnType<typeof spotter>
