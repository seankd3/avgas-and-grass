import { expect, it } from 'vitest'
import { altitude, bank } from '../../land'
import { clamp } from '../../math'
import { Atmosphere } from '../../weather/atmosphere'

// Highest elevation angle, in degrees, of terrain within each depth band.
function skyline(at: number[], heading: number, bands: number[]) {
  const dx = Math.sin(heading), dz = -Math.cos(heading)
  const best = bands.map(() => -90)
  for (let r = 100; r <= bands[bands.length - 1]; r += 40) {
    const y = Math.max(0, altitude(at[0] + dx * r, at[2] + dz * r))
    const b = bands.findIndex((e) => r <= e)
    best[b] = Math.max(best[b], (Math.atan2(y - at[1], r) * 180) / Math.PI)
  }
  return best
}

it('recedes from spur to middle ridge to a notched divide in the east', () => {
  const seat = [21500, 570, 5330]
  const view = Math.atan2(3000, 640)
  const rows: number[][] = []
  for (let a = -40; a <= 40; a += 1) rows.push(skyline(seat, view + (a * Math.PI) / 180, [4500, 8000, 15100]))
  const [near, middle, far] = [0, 1, 2].map((b) => rows.map((r) => r[b]))
  // The far divide stands clear above both nearer layers across the view.
  const clear = rows.filter(([n, m, f]) => f > Math.max(n, m) + 1).length
  expect(clear).toBeGreaterThan(40)
  expect(Math.max(...far)).toBeGreaterThan(Math.max(...middle) + 1.5)
  expect(Math.max(...middle)).toBeGreaterThan(Math.max(...near.slice(0, 60)))
  // One notch: a saddle well below the summits on either side of it.
  const low = far.indexOf(Math.min(...far.slice(45, 70)))
  const left = Math.max(...far.slice(low - 15, low)), right = Math.max(...far.slice(low + 1, low + 16))
  expect(Math.min(left, right) - far[low]).toBeGreaterThan(3)
})

it('keeps the gulf islands low and closes the ring without a seam', () => {
  let high = 0, water = 0, total = 0
  for (let x = -21000; x <= 21000; x += 300)
    for (let z = 22300; z <= 36000; z += 300) {
      total++
      if (bank(x, z) <= 0) water++
      high = Math.max(high, altitude(x, z))
    }
  expect(high).toBeLessThan(1500)
  expect(water / total).toBeGreaterThan(0.45)
  // The ring angle wraps on the western axis. Across it, the surface
  // changes no faster than its own slope beside it.
  for (let x = -36000; x <= -22500; x += 500) {
    const step = Math.abs(altitude(x, -0.01) - altitude(x, 0.01))
    const beside = Math.abs(altitude(x, 0.01) - altitude(x, 0.03))
    expect(step).toBeLessThan(1.5 * beside + 0.005)
  }
})

it('stays continuous where spurs cross the backbone and at the Gulf', () => {
  // A spur once ended at the backbone's axis, leaving a 1,058 m wall
  // 1 cm wide at this point. Step across it radially.
  const [x0, z0] = [30426.4, -1187.23]
  const r0 = Math.hypot(x0, z0)
  for (let s = -0.5; s <= 0.5; s += 0.01) {
    const a = r0 + s, b = a + 0.01
    expect(Math.abs(altitude((x0 * b) / r0, (z0 * b) / r0) - altitude((x0 * a) / r0, (z0 * a) / r0))).toBeLessThan(0.1)
  }
  // Walk out through the exterior on radial lines. Wherever a 5 m step is
  // steeper than 3:1, narrow it to 1 cm: a real slope shrinks, a wall does not.
  let worst = 0
  for (let k = 0; k < 180; k++) {
    const c = Math.cos((k * Math.PI) / 90), s = Math.sin((k * Math.PI) / 90)
    let ha = altitude(c * 21600, s * 21600)
    for (let r = 21605; r <= 38000; r += 5) {
      const hb = altitude(c * r, s * r)
      if (Math.abs(hb - ha) > 15) {
        let lo = r - 5, hi = r
        while (hi - lo > 0.01) {
          const mid = (lo + hi) / 2, h = altitude(c * mid, s * mid)
          if (Math.abs(h - altitude(c * lo, s * lo)) > Math.abs(altitude(c * hi, s * hi) - h)) hi = mid
          else lo = mid
        }
        worst = Math.max(worst, Math.abs(altitude(c * hi, s * hi) - altitude(c * lo, s * lo)))
      }
      ha = hb
    }
  }
  expect(worst).toBeLessThan(0.5)
  // The Gulf's early return meets the blended surface exactly along its
  // edge, which bends from z 19.5 km to 14 km west of the chart.
  for (let x = -36000; x <= -21700; x += 50) {
    const t = clamp((x + 21000) / -3000)
    const z = 19500 - 5500 * t * t * (3 - 2 * t)
    expect(Math.abs(altitude(x, z - 0.01) - altitude(x, z + 0.01))).toBeLessThan(0.1)
  }
})

it('preserves boundary wind physics inside the chart where upstream probes cross the edge', () => {
  const weather = new Atmosphere()
  weather.set('rain', 0)
  weather.advance(1 / 120, { x: 21380, y: 200, z: -21980, speed: 35 })
  const w = weather.windAt(21380, 200, -21980)
  // Original boundary profile produces ~+0.731 m/s vertical wind at this corner.
  expect(w.y).toBeCloseTo(0.731, 2)
})
