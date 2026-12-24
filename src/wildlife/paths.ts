// One walking map around the pilot, shared by everyone who comes to them on foot: the dog, a
// charging bear, people. It holds the cost of walking to the pilot from each square metre within
// 24 m, worked out from the pilot outward and only as far as somebody asks.
//
//   const ways = walkMap({ height, depth, clear, open })
//   ways.update(dt, feet)                    // once a frame, with the pilot's feet
//   if (ways.toward(x, y, z, next)) steer at `next`, else walk straight at the pilot
//
// `toward` returns false when the straight line is open, when the walker is beyond the map, or
// when there is no way through. Ask again every step: `next` moves on as the walker does.
import * as T from 'three'

export type Point = { x: number; z: number }
export type Footing = {
  height(x: number, z: number): number
  /** Water over the ground, m. */
  depth?(x: number, z: number, y: number): number
  /** Whether a body fits with its feet here. */
  clear(feet: T.Vector3, room: number): boolean
  /** 0 when something solid stands between two points. */
  open?(from: T.Vector3, to: T.Vector3, reaching?: boolean): number
}

const reach = 24,
  span = reach * 2 + 1,
  // Wider than any walker, so a thin wall always closes a whole square.
  room = 0.7,
  wade = 0.21,
  // Ground tests a second: 60 a frame at 60 Hz. The rest is arithmetic.
  rate = 3600,
  // Doors, the airplane and streamed trees change, so ground is looked at again.
  stale = 4
const steps = [1, 0, -1, 0, 0, 1, 0, -1, 1, 1, 1, -1, -1, 1, -1, -1]

function field() {
  return {
    cost: new Float32Array(span * span),
    done: new Uint8Array(span * span),
    next: new Int16Array(span * span),
    heap: [] as number[],
    i: NaN,
    j: NaN,
    x: 0,
    y: 0,
    z: 0,
    age: Infinity,
  }
}
type Field = ReturnType<typeof field>

export type WalkMap = ReturnType<typeof walkMap>
export function walkMap(ground: Footing) {
  // Ground already looked at, kept by world square as the map follows the pilot. NaN is no footing.
  const size = 64
  const atI = new Int32Array(size * size).fill(2 ** 31 - 1),
    atJ = new Int32Array(size * size),
    when = new Float64Array(size * size),
    high = new Float32Array(size * size)
  const p = new T.Vector3(),
    q = new T.Vector3()
  let time = 0,
    budget = 0,
    now = field(),
    before = field()

  // Undefined when this frame has no ground tests left.
  function footing(i: number, j: number) {
    const k = (i & (size - 1)) + (j & (size - 1)) * size
    if (atI[k] === i && atJ[k] === j && time - when[k] < stale) return high[k]
    if (budget < 1) return
    budget--
    const x = i + 0.5,
      z = j + 0.5,
      y = ground.height(x, z)
    atI[k] = i
    atJ[k] = j
    when[k] = time
    return (high[k] =
      Number.isFinite(y) && (ground.depth?.(x, z, y) ?? 0) <= wade && ground.clear(p.set(x, y, z), room) ? y : NaN)
  }

  function push(f: Field, n: number) {
    const { heap, cost } = f
    let k = heap.length
    heap.push(n)
    while (k) {
      const up = (k - 1) >> 1
      if (cost[heap[up]] <= cost[n]) break
      heap[k] = heap[up]
      k = up
    }
    heap[k] = n
  }
  function pop(f: Field) {
    const { heap, cost } = f
    const top = heap[0],
      last = heap.pop()!
    if (!heap.length) return top
    let k = 0
    for (;;) {
      let c = 2 * k + 1
      if (c >= heap.length) break
      if (c + 1 < heap.length && cost[heap[c + 1]] < cost[heap[c]]) c++
      if (cost[heap[c]] >= cost[last]) break
      heap[k] = heap[c]
      k = c
    }
    heap[k] = last
    return top
  }

  function begin(x: number, y: number, z: number) {
    const f = before
    before = now
    now = f
    f.cost.fill(Infinity)
    f.done.fill(0)
    f.heap.length = 0
    f.i = Math.floor(x)
    f.j = Math.floor(z)
    f.x = x
    f.y = y
    f.z = z
    f.age = 0
    const middle = reach + reach * span
    f.cost[middle] = 0
    f.next[middle] = middle
    push(f, middle)
  }

  // Someone standing hard against a wall is in a square that has no footing of its own.
  // Join it only to the squares on their side.
  function reachable(x: number, y: number, z: number, i: number, j: number, h: number) {
    return !ground.open || ground.open(p.set(x, y + 0.6, z), q.set(i + 0.5, h + 0.6, j + 0.5), true) > 0
  }
  // Work outward until square n is settled. False when out of ground tests or out of ground.
  function settle(f: Field, n: number) {
    while (!f.done[n] && f.heap.length) {
      const c = f.heap[0]
      if (f.done[c]) {
        pop(f)
        continue
      }
      const a = c % span,
        b = (c - a) / span,
        i = f.i + a - reach,
        j = f.j + b - reach
      const h = footing(i, j)
      if (h === undefined) return false
      const home = c === reach + reach * span,
        level = Number.isNaN(h) ? f.y : h
      // Look at all the ground first, so running out leaves this square to be done again whole.
      for (let k = 0; k < 16; k += 2)
        if (Math.max(Math.abs(a + steps[k] - reach), Math.abs(b + steps[k + 1] - reach)) <= reach &&
          footing(i + steps[k], j + steps[k + 1]) === undefined) return false
      pop(f)
      f.done[c] = 1
      for (let k = 0; k < 16; k += 2) {
        const u = steps[k],
          v = steps[k + 1]
        if (Math.max(Math.abs(a + u - reach), Math.abs(b + v - reach)) > reach) continue
        const m = c + u + v * span
        if (f.done[m]) continue
        const y = footing(i + u, j + v)!,
          length = u && v ? Math.SQRT2 : 1
        if (!(Math.abs(y - level) <= 0.1 + 0.8 * length)) continue
        // No cutting the corner of a building.
        if (u && v && (Number.isNaN(footing(i + u, j)!) || Number.isNaN(footing(i, j + v)!))) continue
        if (home && Number.isNaN(h) && !reachable(f.x, f.y, f.z, i + u, j + v, y)) continue
        const cost = f.cost[c] + length
        if (cost >= f.cost[m]) continue
        f.cost[m] = cost
        f.next[m] = c
        push(f, m)
      }
    }
    return !!f.done[n]
  }

  // Whether every square under the straight line has footing.
  function straight(x: number, y: number, z: number, tx: number, tz: number, goal: boolean) {
    const n = Math.ceil(Math.hypot(tx - x, tz - z) / 0.35)
    let level = y
    for (let k = 1; k <= n; k++) {
      const i = Math.floor(x + ((tx - x) * k) / n),
        j = Math.floor(z + ((tz - z) * k) / n)
      if (goal && i === now.i && j === now.j) break
      if (i === Math.floor(x) && j === Math.floor(z)) continue
      const h = footing(i, j)
      if (h === undefined || !(Math.abs(h - level) <= 1.24)) return false
      level = h
    }
    return true
  }

  function along(f: Field, x: number, y: number, z: number, out: Point) {
    const i = Math.floor(x),
      j = Math.floor(z),
      a = i - f.i + reach,
      b = j - f.j + reach
    if (!(a >= 0 && b >= 0 && a < span && b < span)) return false
    let n = a + b * span
    const here = footing(i, j)
    if (here === undefined) return false
    if (Number.isNaN(here)) {
      let best = -1
      for (let k = 0; k < 16; k += 2) {
        const u = a + steps[k],
          v = b + steps[k + 1]
        if (u < 0 || v < 0 || u >= span || v >= span) continue
        const m = u + v * span,
          h = footing(i + steps[k], j + steps[k + 1])
        if (h === undefined || Number.isNaN(h) || !settle(f, m) || (best >= 0 && f.cost[m] >= f.cost[best])) continue
        if (reachable(x, y, z, i + steps[k], j + steps[k + 1], h)) best = m
      }
      if (best < 0) return false
      n = best
      out.x = i + 0.5 + (n % span) - a
      out.z = j + 0.5 + Math.floor(n / span) - b
      return true
    }
    if (!settle(f, n)) return false
    // Head for the farthest square of the way that is in the open from here.
    out.x = i + 0.5
    out.z = j + 0.5
    for (let k = 0; k < 12 && f.next[n] !== n; k++) {
      n = f.next[n]
      const tx = f.i + (n % span) - reach + 0.5,
        tz = f.j + Math.floor(n / span) - reach + 0.5
      if (k && !straight(x, y, z, tx, tz, false)) break
      out.x = tx
      out.z = tz
    }
    return true
  }

  return {
    /** Follow the pilot's feet. Call once a frame, before anyone asks the way. */
    update(dt: number, feet: Readonly<T.Vector3>) {
      dt = dt > 0 ? Math.min(dt, 0.1) : 0
      time += dt
      now.age += dt
      budget = rate * dt
      const moved = Math.floor(feet.x) !== now.i || Math.floor(feet.z) !== now.j
      if (moved ? now.age > 0.25 : now.age > stale) begin(feet.x, feet.y, feet.z)
    },
    /** The next point on the way from (x, y, z) to the pilot, when it is not simply straight ahead. */
    toward(x: number, y: number, z: number, out: Point) {
      if (!(Math.max(Math.abs(x - now.x), Math.abs(z - now.z)) < reach)) return false
      if (straight(x, y, z, now.x, now.z, true) &&
        (!ground.open || ground.open(p.set(x, y + 0.6, z), q.set(now.x, now.y + 0.6, now.z), true) > 0)) return false
      return along(now, x, y, z, out) || along(before, x, y, z, out)
    },
  }
}
