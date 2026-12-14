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
