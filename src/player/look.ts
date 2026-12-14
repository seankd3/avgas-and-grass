import type * as T from 'three'

// Shooter-style view control, shared by the stick and the mouse.
//
// Stick: a radial dead zone (the direction is kept, so diagonals are not squashed), the same
// angular rate on both axes, a response curve that keeps small pushes precise, and a turn boost
// that ramps in after the stick has been held at its edge. The boost is radial too, so looking
// up and down accelerates exactly like turning.
export const stick = {
  rate: 3.7, // rad/s at full deflection, about 210°/s on both axes
  dead: 0.1,
  outer: 0.97, // travel beyond this counts as full deflection
  exponent: 2.2, // soft near the centre for fine aim; full rate is unchanged
  boost: 0.8, // extra rate once the stick has been held at its edge
  boostIn: [0.12, 0.45] as const, // seconds at the edge before the boost starts and is full
}
export const mouse = { radiansPerCount: 0.0021 }

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export class StickLook {
  private edge = 0
  // Returns the yaw and pitch change in radians for this frame. Positive x turns right, positive
  // y looks down (the raw stick convention). `scale` slows the view while zoomed.
  delta(x: number, y: number, dt: number, scale = 1): [number, number] {
    const m = Math.hypot(x, y)
    if (m < stick.dead) {
      this.edge = 0
      return [0, 0]
    }
    const t = Math.min(1, (m - stick.dead) / (stick.outer - stick.dead))
    this.edge = t >= 0.999 ? this.edge + dt : 0
    const boost = 1 + stick.boost * smoothstep(stick.boostIn[0], stick.boostIn[1], this.edge)
    const rate = (stick.rate * t ** stick.exponent * boost * scale * dt) / m
    return [x * rate, y * rate]
  }
  reset() {
    this.edge = 0
  }
}

// Sensitivity while zoomed, so a given stick or mouse movement sweeps the same part of the screen.
export function zoomScale(fov: number, baseFov: number) {
  return Math.tan((fov * Math.PI) / 360) / Math.tan((baseFov * Math.PI) / 360)
}

export const pitchLimit = [-1.45, 1.4] as const

// The view centre is independent of lens and camera roll.
export function lookForward(out: T.Vector3, yaw: number, pitch: number) {
  return out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch))
}

export function shotDirection(base: T.Vector3, right: T.Vector3, up: T.Vector3, spread: number, aim: number, index: number) {
  // At full aim the first trace is the centre. Other pellets retain their spread.
  if (aim === 1 && index === 0) return base.clone()
  const radius = spread * Math.sqrt(Math.random()), angle = Math.random() * Math.PI * 2
  return base.clone().addScaledVector(right, Math.cos(angle) * radius).addScaledVector(up, Math.sin(angle) * radius).normalize()
}

// Aim assist for the controller, never the mouse. Over an animal the view slows (friction), and
// while the stick moves it is drawn a little toward the animal (magnetism), more so when aimed.
export const assist = {
  friction: [0.3, 0.5] as const, // share of the look rate taken off at the centre: hip, aimed
  magnetism: [0.1, 0.2] as const, // radians pulled toward the animal per radian turned: hip, aimed
  zone: 2.5, // the zone around an animal, in multiples of its body radius
  least: 0.02, // the zone's smallest half-angle, radians, so a far animal can still be found
}
export type AimPoint = { x: number; y: number; z: number; radius: number }

// Returns how much to scale this frame's look and the extra yaw and pitch (radians, pitch up
// positive) that pull toward the best animal near the dot.
export function aimAssist(eye: T.Vector3, yaw: number, pitch: number, points: readonly AimPoint[], dx: number, dy: number, aim: number) {
  let best = 0,
    pullYaw = 0,
    pullPitch = 0,
    gap = 0
  for (const p of points) {
    const x = p.x - eye.x,
      y = p.y - eye.y,
      z = p.z - eye.z
    const flat = Math.hypot(x, z),
      distance = Math.hypot(flat, y)
    if (distance < 0.5) continue
    let offYaw = Math.atan2(x, -z) - yaw
    offYaw = Math.atan2(Math.sin(offYaw), Math.cos(offYaw))
    const offPitch = Math.atan2(y, flat) - pitch
    const angle = Math.hypot(offYaw * Math.cos(pitch), offPitch)
    const zone = Math.max(assist.least, Math.atan((p.radius * assist.zone) / distance))
    const weight = 1 - smoothstep(0, zone, angle)
    if (weight <= best) continue
    best = weight
    pullYaw = offYaw
    pullPitch = offPitch
    gap = angle
  }
  const mix = (pair: readonly [number, number]) => pair[0] + (pair[1] - pair[0]) * aim
  const scale = 1 - mix(assist.friction) * best
  const turned = Math.hypot(dx, dy)
  if (!best || !turned || !gap) return { scale, yaw: 0, pitch: 0 }
  // Pull only while the stick is not pushing away from the animal.
  const along = (dx * pullYaw * Math.cos(pitch) - dy * pullPitch) / (turned * gap)
  const pull = Math.min(gap, mix(assist.magnetism) * turned * best * Math.min(1, along + 1))
  return { scale, yaw: (pullYaw / gap) * pull, pitch: (pullPitch / gap) * pull }
}
