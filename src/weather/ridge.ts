import { blend, clamp, smooth, surveyAltitude } from '../land'
import { inland, landAt } from '../worldsim'
import { weatherHeight } from './landHeights'

// The surface the air meets. Camera detail, lake beds and bathymetry
// should never make their way into the pressure field.
export function airFloor(x: number, z: number) {
  const floor = surveyAltitude(x, z)
  return floor > 0 ? floor + inland(x, z) : 0
}

// Sample the same water tops and broad relief that cast cloud shadows.
// At the survey margin blend back to the chart through the normal terrain path.
export function ridgeHeight(x: number, z: number) {
  const data = landAt(x, z)
  if (!data) return airFloor(x, z)
  const edge = data.within(x, z)
  if (edge <= 20) return airFloor(x, z)
  const height = weatherHeight(data.head, (x - data.left) / 20, (z - data.top) / 20)
  return edge >= 300 ? height : blend(airFloor(x, z), height, smooth(20, 300, edge))
}

export const windShear = (y: number, h: number, rise = 0) => {
  const open = 0.5 + 0.5 * (1 - Math.exp(-h / 70)) + 0.27 * smooth(100, 1400, y)
  if (rise <= 12) return open
  const shadow = smooth(12, 100, rise) * (1 - smooth(0, 1.5 * rise, h))
  return open * (1 - 0.48 * shadow)
}

export const flowSample = () => ({ x: 0, y: 0, z: 0, lee: 0, through: 1 })

// A steep drop that levels out can shelter a roll of air. In a section
// following the terrain use a stream function -A h (1-h/H)^3 per unit
// incoming speed. It vanishes at both boundaries, so the air carried
// back towards the wall is returned above, with no net loss of flow.
const rollCeiling = 180, separationDrop = 60
function leeRoll(drop: number, nextDrop: number, h: number, component: 'wind' | 'transport') {
  const depth = Math.min(rollCeiling, .9 * drop)
  if (drop <= separationDrop || h >= depth) return 0
  const strength = .56 * smooth(separationDrop, 145, drop) * smooth(20, 115, drop - nextDrop)
  const q = h / depth, left = 1 - q
  return strength * left * left * (component === 'transport' ? h * left : 4 * q - 1)
}

/** Mean airflow over a section parallel to the incoming wind. Wind is
 * in world axes, m/s. The gust field adds its own motion afterwards. */
export function ridgeFlow(
  x: number, y: number, z: number, ground: number, wx: number, wz: number,
  out = flowSample(), height = ridgeHeight, vertical = true,
) {
  const speed = Math.hypot(wx, wz)
  out.through = 1
  if (!speed) {
    out.x = out.y = out.z = out.lee = 0
    return out
  }
  // Shorten the section in a lull. Its orientation must not jump
  // the gust strength from a lee to an open face as wind passes zero.
  const dx = wx / Math.max(1, speed), dz = wz / Math.max(1, speed)
  const h = Math.max(0, y - ground)
  const back = height(x - 220 * dx, z - 220 * dz)
  const ahead = height(x + 220 * dx, z + 220 * dz)
  const rise = back - ground

  // Accelerate over a ridge with lower ground on both sides. On an
  // oblique climb, turn part of the flow towards the lower shoulder.
  const crest = smooth(10, 95, Math.min(-rise, ground - ahead))
  const climb = smooth(12, 105, -rise) * smooth(8, 85, ahead - ground)
  const low = Math.exp(-h / 210)
  const along = windShear(y, h, rise) * (1 + .24 * crest * low)
  let turn = 0
  if (climb > 0) {
    const left = height(x + 160 * dz, z - 160 * dx)
    const right = height(x - 160 * dz, z + 160 * dx)
    turn = .32 * low * climb * clamp((left - right) / 160, -1, 1)
  }
  const roll = leeRoll(rise, ground - ahead, h, 'wind')
  const forward = along / Math.sqrt(1 + turn * turn) + roll
  out.x = forward * (wx - turn * wz)
  out.z = forward * (wz + turn * wx)
  const upstream = height(x - 440 * dx, z - 440 * dz)
  out.lee = smooth(0, 1, speed) * Math.max(smooth(12, 100, rise), .55 * smooth(24, 170, upstream - ground)) * Math.exp(-h / 430)
  // The plant grid needs the lee turbulence but never the lift.
  if (!vertical) {
    out.y = 0
    return out
  }

  // The short section resolves the crest. The broad one carries lift
  // higher. Centred differences put the change from lift to sink over
  // the summit, and integrate to zero across an isolated symmetric hill.
  const front = height(x + 90 * dx, z + 90 * dz)
  const rear = height(x - 90 * dx, z - 90 * dz)
  const near = (front - rear) / 180
  const broad = (ahead - back) / 440
  const grade = blend(broad, near, .65 * Math.exp(-h / 115))
  // Below separation the air following the slope can itself be going uphill.
  const primary = .65 * clamp(grade, -.7, .7) * Math.exp(-h / 530) * (1 + Math.min(0, roll) / along)

  // Difference the same transported volume on either side of the plane.
  // Air rises where the pocket opens and sinks where it closes. Keep the
  // two 220 m sections centred on the existing probes at -90 and +90 m.
  let circulation = 0
  if (h > 0 && h < rollCeiling) {
    const into = height(x - 310 * dx, z - 310 * dz) - rear
    const past = height(x - 130 * dx, z - 130 * dz) - front
    const entering = into > separationDrop ? leeRoll(into, rear - height(x + 130 * dx, z + 130 * dz), h, 'transport') : 0
    const leaving = past > separationDrop ? leeRoll(past, front - height(x + 310 * dx, z + 310 * dz), h, 'transport') : 0
    circulation = (leaving - entering) / 180
  }

  // A damped return lobe downstream of the ridge. A second pair of
  // heights samples the displaced slope, so the wake stays over the land
  // in steady air and reverses with the wind. No periodic gust is added.
  const distant = height(x - 880 * dx, z - 880 * dz)
  const rebound = .21 * clamp((upstream - distant) / 440, -.7, .7) *
    smooth(2, 9, speed) * smooth(0, 110, h) * Math.exp(-h / 710)
  out.y = speed * (primary + circulation + rebound)
  return out
}
