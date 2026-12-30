import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { grizzly } from './bear'
import { stature, type Mammal } from './behavior'
import { Coat, type Palm, type Point } from './coat'
import { proportions, quadruped } from './rig'

// Use the actual coat stations and marking functions at one ring per station.
// The long, narrow parts need fewer sides than the back and flanks.
class Outline extends Coat {
  constructor(private readonly sides = 6) {
    super()
  }

  override loft(...[rings, , vertical, pattern]: Parameters<Coat['loft']>) {
    // Secondary lofts (bell, bib, brush) are unpatterned.
    const sides = pattern ? this.sides : 4
    super.loft(rings, 0, vertical, pattern, false, { sides, subdivisions: 1 })
  }

  override oval(center: Point, radii: Point, color: number, pitch = 0, roll = 0, gloss = 0) {
    // Keep outer ears and the dark nose. Lids, nostrils and ear linings
    // would be smaller than a pixel at the switch.
    if (center[1] > 0 && radii[1] >= 0.08 && radii[2] > 0.05)
      super.oval(center, radii, color, pitch, roll, gloss, [4, 3])
    else if (gloss > 0.8 && radii[0] >= 0.06)
      super.oval(center, radii, color, pitch, roll, gloss, [4, 2])
  }

  override sweep(path: Point[], radii: number[], color: number, ridges = 0, gloss = 0, flatAxis?: Point) {
    if (Math.max(...radii) < (flatAxis ? 0.06 : 0.02)) return
    // Preserve the full horn curl, broad palms and brow shovel. A single
    // taper keeps each tine's root and tip without the intermediate bends.
    const palm = flatAxis && path.length > 3
    const steps = ridges ? 8 : palm || path.length !== 4 ? path.length - 1 : 1
    super.sweep(path, radii, color, 0, gloss, flatAxis, palm ? 6 : 3, steps)
  }

  // One face each way between the notches and the points keeps the spread.
  override palm(palm: Palm) { super.palm(palm, 2, [0.03, 1]) }

  override tine() {} // Whiskers, teeth and the smallest shovel points.
}

// One continuous limb. The shader bends it at the knee and the ankle. The top stays in the shoulder
// or haunch, the hock bends back and the toes project beyond the ankle.
function leg(s: Mammal, front: boolean) {
  const leg = new Coat()
  const fur = { bear: 0x513627, moose: 0x4c392e, sheep: 0xe7decd, caribou: 0x5a4636, fox: 0xa74b20 }[s]
  const sock = s === 'fox' ? 0x211918 : s === 'moose' ? 0x85735f : 0xded5c2
  const foot = s === 'fox' ? sock : 0x302820
  const rings: Parameters<Coat['loft']>[0] = s === 'bear'
    ? [
        [1.04, 0, 0.16, 0.19, fur],
        [0.84, 0, 0.2, front ? 0.25 : 0.296, fur],
        [0.56, front ? -0.05 : 0.05, 0.16, 0.21, 0x38241b],
        [0.27, front ? 0 : -0.06, 0.11, 0.13, 0x301f16],
        [0.12, 0.04, 0.12, 0.15, 0x291b16],
        [0, 0.09, 0.13, 0.18, 0x191619],
      ]
    : [
        [1.58, 0, 0.154, 0.231, fur],
        [1.26, front ? -0.04 : 0.1, 0.12, 0.16, fur],
        [0.81, front ? 0.07 : -0.09, 0.07, 0.085, sock],
        [0.57, front ? 0.04 : -0.15, 0.055, 0.06, sock],
        [0.12, 0.02, 0.05, 0.06, sock],
        [0, 0.08, 0.08, 0.105, foot],
      ]
  leg.loft(rings, 0, true, undefined, false, { sides: 4, subdivisions: 1 })
  return leg.geometry()
}

export function mammalOutline(s: Mammal) {
  // The caribou needs a ring sample on the dark stripe above its pale belly.
  const trunk = new Outline(s === 'caribou' ? 16 : 8)
  const head = new Outline()
  if (s === 'bear') grizzly(trunk, head, new Outline(), new Outline())
  else quadruped(s, trunk, head)
  const { size, width, reach, headY, headZ } = proportions(s)
  const scale = size / stature[s]
  const parts = [trunk.geometry(), head.geometry().rotateX(0.05).translate(0, headY, headZ)]
  const motion = Array<number>(trunk.vertexCount + head.vertexCount).fill(0)
  for (const end of [-1, 1]) {
    const limb = leg(s, end > 0)
    for (const side of [-1, 1]) {
      parts.push(limb.clone().translate(side * width, 0, end * reach))
      for (let i = 0; i < limb.attributes.position.count; i++) motion.push(1)
    }
  }
  const g = mergeGeometries(parts)!.scale(scale, scale, scale)
  g.deleteAttribute('surface')
  return { g, motion: Float32Array.from(motion) }
}
