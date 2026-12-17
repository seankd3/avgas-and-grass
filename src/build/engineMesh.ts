// Castings for the parts-built four-stroke, in part-local coordinates (see the engine section of
// engineering/catalog.ts for the frames). The workshop's X-ray sees through the crankcase, barrels
// and heads, so the crank, rods and pistons can be watched at work.
import * as T from 'three'
import {
  barrelHeightM,
  crankcaseSize,
  crankEnds,
  cylinderX,
  headSize,
  type PartSpec,
  pistonCrownM,
  pistonSkirtM,
} from '../engineering'
import type { Shade } from './driveMesh'

type Piece = { g: T.BufferGeometry; shade: Shade }
type V3 = readonly [number, number, number]

class Casting {
  readonly pieces: Piece[] = []

  add(shade: Shade, g: T.BufferGeometry) {
    this.pieces.push({ shade, g })
    return g
  }

  block(shade: Shade, [x, y, z]: V3, [w, h, d]: V3) {
    return this.add(shade, new T.BoxGeometry(w, h, d).translate(x, y, z))
  }

  /** A round bar from `a` to `b`. */
  bar(shade: Shade, a: V3, b: V3, r: number, sides = 20) {
    const from = new T.Vector3(...a)
    const to = new T.Vector3(...b)
    const span = to.clone().sub(from)
    const g = new T.CylinderGeometry(r, r, span.length(), sides)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), span.clone().normalize()))
    g.translate(...from.add(to).multiplyScalar(0.5).toArray())
    return this.add(shade, g)
  }

  /** A ring (tube section) about the X axis: rim, bearing shell, boss. */
  ringX(shade: Shade, [x, y, z]: V3, outer: number, inner: number, width: number, sides = 40) {
    const profile = [
      new T.Vector2(inner, -width / 2),
      new T.Vector2(outer, -width / 2),
      new T.Vector2(outer, width / 2),
      new T.Vector2(inner, width / 2),
      new T.Vector2(inner, -width / 2),
    ]
    return this.add(shade, new T.LatheGeometry(profile, sides).rotateZ(-Math.PI / 2).translate(x, y, z))
  }

  /** An annulus lying in the X-Z plane from `y` up through `height`: walls, liners, fins, gaskets. */
  annulusY(shade: Shade, y: number, outer: number, inner: number, height: number) {
    const shape = new T.Shape()
    shape.absarc(0, 0, outer, 0, 2 * Math.PI, false)
    const hole = new T.Path()
    hole.absarc(0, 0, inner, 0, 2 * Math.PI, true)
    shape.holes.push(hole)
    const g = new T.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 24 })
    return this.add(shade, g.rotateX(-Math.PI / 2).translate(0, y, 0))
  }

  /** A flat profile in the Y-Z plane extruded along X from `x` through `width`. */
  profileX(shade: Shade, shape: T.Shape, x: number, width: number) {
    // Shape (u, v) → (z = −u, y = v); extrusion → +X.
    const g = new T.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 16 })
    return this.add(shade, g.rotateY(Math.PI / 2).translate(x, 0, 0))
  }
}

const n = (p: PartSpec, key: string) => Number(p.params[key])
const alloy = (p: PartSpec): Shade =>
  p.material === 'cast-iron' ? 'cast-iron' : p.material.startsWith('steel') ? 'steel-4130' : 'al-6061-t6'

function crankcase(p: PartSpec, c: Casting) {
  const cylinders = n(p, 'cylinders')
  const { length: L, width: W, deck: D, foot: F } = crankcaseSize(cylinders, n(p, 'pitchMm'), n(p, 'deckMm'), n(p, 'footMm'))
  const shade = alloy(p)
  const t = 0.006
  const midY = (D - F) / 2
  // Back wall, front cover, sump floor and the two ends.
  for (const s of [-1, 1]) c.block(shade, [0, midY, s * (W / 2 - t / 2)], [L, D + F, t])
  c.block(shade, [0, -F + 0.012 + t / 2, 0], [L, t, W])
  for (const s of [-1, 1]) c.block(shade, [s * (L / 2 - t / 2), midY, 0], [t, D + F, W])
  // Deck with a bore opening under each cylinder.
  const deck = new T.Shape()
  deck.moveTo(-L / 2, -W / 2)
  deck.lineTo(L / 2, -W / 2)
  deck.lineTo(L / 2, W / 2)
  deck.lineTo(-L / 2, W / 2)
  deck.closePath()
  const hole = Math.min(0.36 * n(p, 'pitchMm') * 1e-3, W / 2 - 0.008, L / 2 - 0.008)
  for (let i = 0; i < cylinders; i++) {
    const h = new T.Path()
    h.absarc(cylinderX(i, cylinders, n(p, 'pitchMm')), 0, hole, 0, 2 * Math.PI, true)
    deck.holes.push(h)
  }
  c.add(shade, new T.ExtrudeGeometry(deck, { depth: 0.008, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, D, 0))
  // Sump flange and its foot pads, bolted down at the corners.
  c.block(shade, [0, -F + 0.006, 0], [L + 0.024, 0.012, W + 0.024])
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const at: V3 = [sx * (L / 2 + 0.004), -F + 0.012, sz * (W / 2 + 0.004)]
      c.bar('steel-4130', at, [at[0], at[1] + 0.007, at[2]], 0.006, 6)
    }
  // Vertical ribs on both walls, a rib across each end, and the cover's screws.
  const ribs = Math.max(3, Math.round(L / 0.028))
  for (let i = 0; i <= ribs; i++)
    for (const s of [-1, 1])
      c.block(shade, [-L / 2 + 0.006 + ((L - 0.012) * i) / ribs, midY - 0.004, s * (W / 2 + 0.003)], [0.005, (D + F) * 0.86, 0.006])
  for (const x of [-L / 2 + 0.012, L / 2 - 0.012])
    for (const y of [D - 0.012, -F + 0.03]) c.bar('steel-4130', [x, y, W / 2 + 0.006], [x, y, W / 2 + 0.01], 0.0045, 6)
  for (const s of [-1, 1]) c.block(shade, [s * (L / 2 + 0.003), -F * 0.45, 0], [0.006, 0.006, W * 0.9])
  // Main bearing bosses with bronze shells, and the cam bore bosses.
  const main = (n(p, 'mainMm') / 2) * 1e-3
  for (const s of [-1, 1]) {
    c.ringX(shade, [s * (L / 2 + 0.005), 0, 0], main + 0.013, main + 0.003, 0.02)
    c.ringX('bronze', [s * (L / 2 + 0.005), 0, 0], main + 0.003, main, 0.021)
    c.ringX(shade, [s * (L / 2 + 0.003), 0.5 * D, -0.28 * W], 0.013, 0.007, 0.012, 24)
  }
  // Magneto pad and an ochre oil filler on the back.
  c.block(shade, [-L / 2 + 0.04, 0, -W / 2 - 0.002], [0.05, 0.05, 0.004])
  c.bar('al-6061-t6', [L / 2 - 0.028, -F + 0.04, -W / 2], [L / 2 - 0.028, -F + 0.04, -W / 2 - 0.012], 0.011)
  c.bar('ochre', [L / 2 - 0.028, -F + 0.04, -W / 2 - 0.012], [L / 2 - 0.028, -F + 0.04, -W / 2 - 0.024], 0.013, 12)
}

function crankshaft(p: PartSpec, c: Casting) {
  const throws = n(p, 'throws')
  const shaft = n(p, 'shaftMm') * 1e-3
  const r = (n(p, 'strokeMm') / 2) * 1e-3
  const web = Math.max(8, 0.55 * n(p, 'shaftMm')) * 1e-3
  const pin = 0.8 * shaft
  const webR = r + 0.75 * shaft
  const { rear, front } = crankEnds(throws, n(p, 'pitchMm'))
  // Main journal end to end, ground bright; a keyed output stub.
  c.bar('steel-52100', [rear - 0.004, 0, 0], [front, 0, 0], shaft / 2, 24)
  c.block('steel-4130', [front - 0.02, shaft / 2, 0], [0.035, shaft * 0.12, shaft * 0.25])
  // Counterweighted webs either side of each crankpin.
  const profile = new T.Shape()
  const a0 = (205 * Math.PI) / 180
  const a1 = (335 * Math.PI) / 180
  const boss = 0.62 * shaft
  profile.moveTo(webR * Math.cos(a0), webR * Math.sin(a0))
  profile.absarc(0, 0, webR, a0, a1, false)
  profile.lineTo(boss, r)
  profile.absarc(0, r, boss, 0, Math.PI, false)
  profile.closePath()
  for (let i = 0; i < throws; i++) {
    const x = cylinderX(i, throws, n(p, 'pitchMm'))
    for (const s of [-1, 1]) c.profileX('steel-4130', profile, x + s * (pin / 2 + web / 2) - web / 2, web)
    c.bar('steel-52100', [x - pin / 2 - 0.001, r, 0], [x + pin / 2 + 0.001, r, 0], shaft / 2, 24)
  }
  // Timing gear for the 2:1 cam drive.
  const gearX = ((throws - 1) * n(p, 'pitchMm') * 1e-3) / 2 + 0.04
  c.ringX('bronze', [gearX, 0, 0], 0.014, shaft / 2, 0.009, 28)
  for (let k = 0; k < 18; k++) {
    const a = (k * 2 * Math.PI) / 18
    c.add('bronze', new T.BoxGeometry(0.009, 0.004, 0.003).translate(gearX, 0.0155, 0).rotateX(a))
  }
}

function flywheel(p: PartSpec, c: Casting) {
  const R = n(p, 'radiusMm') * 1e-3
  const massKg = n(p, 'massKg')
  const bore = (n(p, 'boreMm') / 2) * 1e-3
  const t = Math.min(0.08, Math.max(0.012, massKg / (7200 * Math.PI * R * R * 0.5)))
  const mid = -(t / 2 + 0.006)
  const face = -(t + 0.006)
  // Heavy rim, thin web, deep hub.
  c.ringX('cast-iron', [mid, 0, 0], R, 0.82 * R, t, 56)
  c.ringX('cast-iron', [mid, 0, 0], 0.83 * R, bore + 0.014, 0.35 * t, 48)
  c.ringX('cast-iron', [mid + 0.003, 0, 0], bore + 0.014, bore, t + 0.012, 28)
  // Cooling fan vanes on the outboard face, a starter cup and the ring of flywheel magnets.
  const vanes = 18
  for (let k = 0; k < vanes; k++) {
    const a = (k * 2 * Math.PI) / vanes
    const g = new T.BoxGeometry(0.012, 0.42 * R, 0.0035).rotateX(0.32).translate(face - 0.006, 0.6 * R, 0).rotateX(a)
    c.add('cast-iron', g)
  }
  c.ringX('steel-304', [face - 0.008, 0, 0], 0.035, bore + 0.004, 0.016, 32)
  for (let k = 0; k < 8; k++) c.bar('steel-52100', [face - 0.016, 0.018, 0], [face - 0.012, 0.018, 0], 0.003, 6).rotateX((k * Math.PI) / 4)
  c.add('nylon', new T.BoxGeometry(t * 0.7, 0.008, 0.03).translate(mid, R - 0.002, 0))
  // Starter ring gear on the rim.
  const teeth = Math.round((2 * Math.PI * R) / 0.007)
  for (let k = 0; k < teeth; k++) {
    const a = (k * 2 * Math.PI) / teeth
    c.add('steel-4130', new T.BoxGeometry(t * 0.45, 0.004, 0.0035).translate(mid + t * 0.25, R + 0.0018, 0).rotateX(a))
  }
}

function connectingRod(p: PartSpec, c: Casting) {
  const L = n(p, 'lengthMm') * 1e-3
  const be = n(p, 'bigEndMm') * 1e-3
  const eye = 0.8 * be
  const small = 0.45 * be
  const w = 0.6 * be
  // Big end with its bronze shell and cap bolts, small end with its bush.
  c.ringX('steel-4130', [0, 0, 0], eye, be / 2 + 0.0015, w, 32)
  c.ringX('bronze', [0, 0, 0], be / 2 + 0.0015, be / 2, w * 1.02, 32)
  for (const s of [-1, 1]) c.bar('steel-52100', [0, -eye * 0.95, s * eye * 0.78], [0, eye * 0.2, s * eye * 0.78], 0.0028, 8)
  c.block('nylon', [0, -0.0004, 0], [w * 1.01, 0.0008, eye * 2.02])
  c.ringX('steel-4130', [0, L, 0], small, 0.3 * be + 0.001, w, 24)
  c.ringX('bronze', [0, L, 0], 0.3 * be + 0.001, 0.3 * be, w * 1.02, 24)
  // I-beam shank: two flanges and a web, tapering toward the small end.
  const shank = L - eye * 0.85 - small * 0.85
  const mid = eye * 0.85 + shank / 2
  for (const s of [-1, 1]) c.block('steel-4130', [0, mid, s * eye * 0.36], [w * 0.92, shank, eye * 0.2])
  c.block('steel-4130', [0, mid, 0], [w * 0.36, shank, eye * 0.7])
}

function piston(p: PartSpec, c: Casting) {
  const D = n(p, 'diameterMm') * 1e-3
  const crown = pistonCrownM(n(p, 'diameterMm'))
  const skirt = pistonSkirtM(n(p, 'diameterMm'))
  const body = new T.CylinderGeometry(D / 2 - 0.0002, D / 2 - 0.0002, crown + skirt, 40)
  c.add('al-6061-t6', body.translate(0, (crown - skirt) / 2, 0))
  // Two compression rings and the oil ring; carbon on the crown.
  for (const [dy, shade] of [
    [0.005, 'cast-iron'],
    [0.0105, 'cast-iron'],
    [0.017, 'steel-52100'],
  ] as const)
    c.add(shade, new T.CylinderGeometry(D / 2, D / 2, 0.0018, 40).translate(0, crown - dy, 0))
  c.add('heat', new T.CylinderGeometry(D / 2 - 0.002, D / 2 - 0.002, 0.0006, 40).translate(0, crown + 0.0003, 0))
  // Wrist pin through its bosses.
  c.bar('steel-52100', [-D * 0.47, 0, 0], [D * 0.47, 0, 0], 0.11 * D, 20)
  for (const s of [-1, 1]) c.ringX('al-6061-t6', [s * D * 0.44, 0, 0], 0.17 * D, 0.11 * D, 0.03 * D, 20)
}

function barrel(p: PartSpec, c: Casting) {
  const bore = n(p, 'boreMm')
  const rb = (bore / 2) * 1e-3
  const rw = rb + 0.005
  const finR = 0.72 * bore * 1e-3
  const h = barrelHeightM(bore)
  // Iron liner in an alloy wall.
  c.annulusY('cast-iron', 0, rb + 0.0025, rb, h)
  c.annulusY('al-6061-t6', 0, rw, rb + 0.0025, h)
  c.annulusY('al-6061-t6', 0, rw + 0.009, rw, 0.007)
  const fins = Math.max(4, Math.floor(h / 0.0075))
  const pitch = (h - 0.014) / (fins - 1)
  for (let k = 0; k < fins; k++) c.annulusY('al-6061-t6', 0.009 + k * pitch, finR - (k % 2) * 0.001, rw, 0.0022)
  // Copper head gasket and four studs.
  c.annulusY('copper', h - 0.0015, rw + 0.004, rb, 0.0015)
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2
    const x = Math.cos(a) * (rw + 0.0045)
    const z = Math.sin(a) * (rw + 0.0045)
    c.bar('steel-4130', [x, 0.007, z], [x, 0.013, z], 0.004, 6)
  }
}

function head(p: PartSpec, c: Casting) {
  const { side: S, body: B, cover: C } = headSize(n(p, 'valveMm'))
  // Solid combustion-chamber casting, then a stack of fins.
  c.block('al-6061-t6', [0, 0.275 * B, 0], [S, 0.55 * B, S])
  const fins = Math.max(3, Math.round((0.45 * B) / 0.0065))
  for (let k = 0; k < fins; k++) {
    const y = 0.55 * B + ((k + 0.6) * 0.45 * B) / fins
    c.block('al-6061-t6', [0, y, 0], [S * (k % 2 ? 0.97 : 1), 0.0022, S * (k % 2 ? 0.97 : 1)])
  }
  c.block('al-6061-t6', [0, 0.775 * B, -0.2 * S], [S * 0.34, 0.45 * B, S * 0.5])
  // Pressed-steel rocker cover over the valve gear, with its gasket and screws.
  c.block('nylon', [0, B + 0.001, -0.2 * S], [S * 0.62, 0.002, S * 0.52])
  c.block('steel-304', [0, B + C / 2, -0.2 * S], [S * 0.6, C * 0.98, S * 0.5])
  for (const s of [-1, 1]) c.bar('steel-4130', [s * S * 0.22, B + C, -0.2 * S], [s * S * 0.22, B + C + 0.004, -0.2 * S], 0.004, 6)
  // Spark-plug boss.
  c.bar('al-6061-t6', [0, 0.55 * B, 0.27 * S], [0, B, 0.27 * S], 0.013, 16)
  // Intake port: a flange around a dark throat.
  const ix = -0.22 * S
  c.block('al-6061-t6', [ix, 0.5 * B, -S / 2 - 0.0015], [0.034, 0.03, 0.003])
  c.bar('nylon', [ix, 0.5 * B, -S / 2 - 0.0031], [ix, 0.5 * B, -S / 2 - 0.0029], 0.009, 16)
  // Exhaust stub into a small canister muffler with a tailpipe.
  const ex = 0.3 * S
  const out = -S / 2 - 0.028
  c.bar('heat', [ex, 0.5 * B, -S / 2 + 0.004], [ex, 0.5 * B, out], 0.0085, 14)
  c.bar('casing', [ex + 0.006, 0.5 * B - 0.035, out - 0.012], [ex + 0.006, 0.5 * B + 0.025, out - 0.012], 0.019, 20)
  c.bar('heat', [ex + 0.006, 0.5 * B - 0.035, out - 0.012], [ex + 0.006, 0.5 * B - 0.048, out - 0.012], 0.006, 10)
}

function sparkPlug(c: Casting) {
  c.bar('steel-52100', [0, -0.019, 0], [0, 0, 0], 0.007, 14)
  c.add('steel-304', new T.CylinderGeometry(0.0105, 0.0105, 0.012, 6).translate(0, 0.006, 0))
  c.bar('ptfe', [0, 0.012, 0], [0, 0.05, 0], 0.0055, 18)
  for (const y of [0.026, 0.032, 0.038, 0.044]) c.bar('ptfe', [0, y - 0.0012, 0], [0, y + 0.0012, 0], 0.0064, 18)
  c.bar('steel-304', [0, 0.05, 0], [0, 0.056, 0], 0.003, 10)
}

function carburettor(p: PartSpec, c: Casting) {
  const venturi = (n(p, 'venturiMm') / 2) * 1e-3
  const throat = venturi + 0.007
  // Mounting flange and the throat casting, air entering from −Z.
  c.block('al-6061-t6', [0, 0, -0.003], [0.042, 0.036, 0.006])
  c.bar('al-6061-t6', [0, 0, -0.006], [0, 0, -0.05], throat, 24)
  c.bar('nylon', [0, 0, -0.0502], [0, 0, -0.0498], venturi, 20)
  // Float bowl with a brass drain screw, and the fuel inlet.
  c.bar('al-6061-t6', [0, -throat - 0.03, -0.028], [0, -throat + 0.002, -0.028], 0.022, 28)
  c.bar('bronze', [0, -throat - 0.03, -0.028], [0, -throat - 0.036, -0.028], 0.004, 6)
  c.bar('bronze', [0.022, -throat - 0.012, -0.028], [0.034, -throat - 0.012, -0.028], 0.0025, 8)
  // Throttle and choke levers.
  c.block('steel-304', [0.017 + throat * 0.4, 0.006, -0.018], [0.003, 0.026, 0.008])
  c.block('steel-304', [-0.017 - throat * 0.4, -0.004, -0.04], [0.003, 0.02, 0.007])
  // Oiled-foam air cleaner in a black canister, held by an ochre wing nut.
  c.bar('casing', [0, 0, -0.055], [0, 0, -0.095], 0.034, 32)
  c.bar('ochre', [0, 0, -0.095], [0, 0, -0.099], 0.008, 6)
  c.block('ochre', [0, 0, -0.1], [0.024, 0.006, 0.003])
}

function camshaft(p: PartSpec, c: Casting) {
  const lift = n(p, 'liftMm') * 1e-3
  // Half the lobe's width in cam degrees: the crank's duration over four.
  const half = ((n(p, 'durationDeg') / 4) * Math.PI) / 180
  const base = 0.011
  c.bar('steel-52100', [-0.05, 0, 0], [0.05, 0, 0], 0.007, 20)
  const lobe = (nose: number) => {
    const s = new T.Shape()
    for (let k = 0; k <= 64; k++) {
      const a = (k * 2 * Math.PI) / 64
      let off = Math.atan2(Math.sin(a - nose), Math.cos(a - nose))
      off = Math.abs(off)
      const r = base + (off < half ? lift * Math.cos((Math.PI / 2) * (off / half)) ** 2 : 0)
      if (k === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a))
      else s.lineTo(r * Math.cos(a), r * Math.sin(a))
    }
    return s
  }
  // Intake and exhaust lobes about 110° apart on the cam.
  c.profileX('steel-4130', lobe(Math.PI / 2 + 0.96), -0.022, 0.01)
  c.profileX('steel-4130', lobe(Math.PI / 2 - 0.96), 0.008, 0.01)
  // The 2:1 timing gear.
  c.ringX('bronze', [0.04, 0, 0], 0.028, 0.007, 0.008, 40)
  for (let k = 0; k < 36; k++) {
    const a = (k * 2 * Math.PI) / 36
    c.add('bronze', new T.BoxGeometry(0.008, 0.004, 0.003).translate(0.04, 0.0295, 0).rotateX(a))
  }
}

function magneto(c: Casting) {
  // Base plate on the pad, laminated iron core, red-varnished coil, kill switch and governor arm.
  c.block('steel-304', [0, 0, -0.0025], [0.075, 0.07, 0.005])
  c.block('steel-4130', [0, -0.01, -0.02], [0.052, 0.018, 0.03])
  c.bar('red', [-0.022, 0.014, -0.024], [0.022, 0.014, -0.024], 0.014, 24)
  c.bar('copper', [-0.026, 0.014, -0.024], [-0.022, 0.014, -0.024], 0.0125, 16)
  c.bar('nylon', [0.024, 0.014, -0.024], [0.024, 0.04, -0.024], 0.0035, 8)
  c.block('nylon', [-0.026, -0.026, -0.012], [0.012, 0.01, 0.014])
  c.block('steel-304', [0.03, -0.022, -0.009], [0.004, 0.03, 0.005])
  c.bar('chrome', [0.03, -0.006, -0.009], [0.012, 0.03, -0.009], 0.0016, 6)
}

/** Detail for a four-stroke engine part, or undefined for anything else. */
export function engineCasting(p: PartSpec): Piece[] | undefined {
  const c = new Casting()
  switch (p.type) {
    case 'crankcase':
      crankcase(p, c)
      break
    case 'crankshaft':
      crankshaft(p, c)
      break
    case 'engine-flywheel':
      flywheel(p, c)
      break
    case 'connecting-rod':
      connectingRod(p, c)
      break
    case 'piston':
      piston(p, c)
      break
    case 'cylinder-barrel':
      barrel(p, c)
      break
    case 'cylinder-head':
      head(p, c)
      break
    case 'spark-plug':
      sparkPlug(c)
      break
    case 'carburettor':
      carburettor(p, c)
      break
    case 'camshaft':
      camshaft(p, c)
      break
    case 'magneto':
      magneto(c)
      break
    default:
      return
  }
  return c.pieces
}
