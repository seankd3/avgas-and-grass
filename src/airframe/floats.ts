import * as T from 'three'
import { bake, block, group, knob, mesh, rod, sphere } from '../shapes'
import type { Plane } from '../flight'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { random, smooth } from '../land'
import { floats as lines } from '../sim/parts/n72ak'
import { hull, place, rudderAngle, sternpost } from '../sim/floats'
import { loft, sheet, type Point } from './skin'

const spread = [1.15, -0.35] as const // where the bars cross, metres ahead of the step
const tanV = Math.tan((lines.deadrise * Math.PI) / 180)

// One bay of a float's skin, `bay` long and `girth` from the keel round to the middle of the deck. Real
// floats are flat aluminium sheets lapped over frames: rows of rivets, sheets that draw in a little
// between them, a non-skid walkway on the deck, and the tide lines and drag marks of a working life.
const bay = 0.62, girth = 1.06
const chineAt = 0.4, gunwaleAt = 0.79 // where those edges fall, round the girth
function plating(m: Finishes) {
  const w = 768, h = 1024, X = w / bay, Y = h / girth
  const c = canvas(w, h), relief = canvas(w, h), rough = canvas(w / 2, h / 2), rng = random(2000)
  c.fillStyle = '#eceae4'
  c.fillRect(0, 0, w, h)
  relief.fillStyle = '#808080'
  relief.fillRect(0, 0, w, h)
  rough.fillStyle = 'rgb(0,150,0)'
  rough.fillRect(0, 0, w / 2, h / 2)
  const y = (round: number) => h - round * Y
  // Rolled sheet: a faint grain along the hull.
  for (let i = 0; i < 5200; i++) {
    c.fillStyle = i % 2 ? '#ffffff16' : '#4b52550f'
    c.fillRect(rng() * w, rng() * h, 8 + rng() * 60, 1)
  }
  // Dull oxide where the hull sits in the water, darkest at the chine, with run-off streaks over it.
  const water = c.createLinearGradient(0, y(0), 0, y(gunwaleAt))
  for (const [t, ink] of [[0, '#5f5a4a88'], [0.45, '#6d6a5b66'], [0.56, '#57564a7a'], [0.66, '#82806f38'], [1, '#8f8d8200']] as const) water.addColorStop(t, ink)
  c.fillStyle = water
  c.fillRect(0, y(gunwaleAt), w, h - y(gunwaleAt))
  for (let i = 0; i < 150; i++) {
    const x = rng() * w, top = y(chineAt + rng() ** 1.5 * (gunwaleAt - chineAt)), run = 12 + rng() ** 2 * 150
    const drip = c.createLinearGradient(0, top, 0, top + run)
    drip.addColorStop(0, i % 3 ? '#4d4b3d22' : '#ffffff20')
    drip.addColorStop(1, '#4d4b3d00')
    c.fillStyle = drip
    c.fillRect(x, top, 1 + rng() * 4, run)
  }
  // Gravel and beach scars on the bottom.
  for (let i = 0; i < 340; i++) {
    c.fillStyle = i % 3 ? '#ffffff55' : '#3c3a3344'
    c.fillRect(rng() * w, y(rng() ** 1.5 * chineAt), 3 + rng() ** 3 * 90, 0.7 + rng())
  }
  // Oil-canning: the sheet stands off its frames in shallow pillows.
  const pillow = (x: number, a: number, b: number, deep: number) => {
    relief.save()
    relief.translate(x, (y(a) + y(b)) / 2)
    relief.scale(1, Math.abs(y(a) - y(b)) / (w / 2))
    const g = relief.createRadialGradient(0, 0, 0, 0, 0, w / 4)
    g.addColorStop(0, `rgba(${deep},${deep},${deep},.5)`)
    g.addColorStop(1, `rgba(${deep},${deep},${deep},0)`)
    relief.fillStyle = g
    relief.fillRect(-w / 4, -w / 4, w / 2, w / 2)
    relief.restore()
  }
  for (const x of [w * 0.25, w * 0.75]) {
    pillow(x, 0.02, chineAt, 116)
    pillow(x, chineAt, gunwaleAt, 142)
    pillow(x, gunwaleAt, girth, 118)
  }
  const seam = (x0: number, y0: number, x1: number, y1: number) => {
    for (const [ctx, ink, wide, off] of [[c, '#3f42434a', 5, 1.5], [c, '#2c2e2fb0', 1.4, 0], [c, '#ffffff90', 1, -1.5], [relief, '#a4a4a4', 5, -3], [relief, '#404040', 1.6, 0]] as const) {
      ctx.strokeStyle = ink
      ctx.lineWidth = wide
      ctx.beginPath()
      ctx.moveTo(x0 + off, y0 + off)
      ctx.lineTo(x1 + off, y1 + off)
      ctx.stroke()
    }
  }
  const rivet = (x: number, at: number) => {
    for (const dx of x < 4 ? [0, w] : x > w - 4 ? [0, -w] : [0])
      for (const [ctx, r, ink, off] of [[c, 4.4, '#33363630', 0.8], [c, 2.9, '#c9c9c4', 0], [c, 1.3, '#ffffffc0', -0.9], [relief, 3.4, '#d4d4d4', 0]] as const) {
        ctx.fillStyle = ink
        ctx.beginPath()
        ctx.arc(x + dx + off, at + off, r, 0, 2 * Math.PI)
        ctx.fill()
      }
  }
  // A lapped sheet joint on one frame, a plain row on the next, and rows along every long edge.
  seam(w / 2 + 9, 0, w / 2 + 9, h)
  for (const at of [0.035, chineAt - 0.022, chineAt + 0.022, gunwaleAt - 0.03]) for (let x = 0; x < w; x += 0.0258 * X) rivet(x, y(at))
  for (let d = 0.05; d < girth; d += 0.027) {
    rivet(1, y(d))
    rivet(w / 2, y(d))
    rivet(w / 2 + 18, y(d + 0.0135))
  }
  seam(0, y(gunwaleAt - 0.045), w, y(gunwaleAt - 0.045))
  // Black grit walkway down the crown of the deck, its edge worn by boots.
  const walk = gunwaleAt + 0.12
  for (const [ctx, k] of [[c, 1], [rough, 0.5]] as const) {
    ctx.fillStyle = k === 1 ? '#2e2f2ef2' : 'rgb(0,240,0)'
    ctx.fillRect(0, 0, w * k, y(walk) * k)
  }
  for (let i = 0; i < 9000; i++) {
    const v = rng() * y(walk)
    c.fillStyle = i % 2 ? '#8d8d885a' : '#0b0b0b70'
    c.fillRect(rng() * w, v, 1.4, 1.4)
    relief.fillStyle = i % 2 ? '#a2a2a2' : '#5c5c5c'
    relief.fillRect(rng() * w, v, 1.6, 1.6)
  }
  for (let i = 0; i < 260; i++) {
    c.fillStyle = '#c6c5bd90'
    c.fillRect(rng() * w, y(walk) - rng() ** 3 * 40 + 1, 2 + rng() * 10, 1 + rng() * 2)
  }
  const paint = m.metal.clone()
  paint.color.setHex(0xd6d6d0)
  paint.metalness = 0.86
  paint.roughness = 0.62
  paint.map = texture(c)
  paint.map.anisotropy = 8
  paint.map.wrapS = paint.map.wrapT = T.RepeatWrapping
  paint.normalMap = normalMapFromCanvas(relief, 1.1, true)
  paint.normalScale = new T.Vector2(1, 1)
  paint.roughnessMap = new T.CanvasTexture(rough.canvas)
  paint.roughnessMap.wrapS = paint.roughnessMap.wrapT = T.RepeatWrapping
  return paint
}

// The pair of floats, drawn from the same lines the water pushes on (src/sim/floats.ts): riveted
// aluminium hulls with a V bottom, a step and a rising afterbody, two spreader bars, the struts and
// wires up to the fuselage, and a rudder on each stern that lifts for the run.
export function floats(root: T.Group, m: Finishes) {
  const gear = group(root)
  gear.name = 'Floats'
  const rigging = group(gear)
  // A point on a float: `s` ahead of the step, `h` over its keel, `out` from the keel, model axes.
  const at = (side: number, s: number, h: number, out: number): Point => {
    const [ahead, up] = place(s, h)
    return [side * (lines.track + out), up, -ahead]
  }
  const hullPaint = plating(m)
  const rows = 27
  for (const side of [-1, 1]) {
    for (const aft of [false, true]) {
      const along = (i: number) => {
        const t = i / (rows - 1)
        return aft ? -1e-6 - lines.aft * t : lines.fore * (1 - t) ** 1.4
      }
      // The half section in two sheets that meet at a hard chine: the bottom, flared so the spray
      // turns down off its lip, and the side, which rolls over the gunwale into a crowned deck.
      const section = (i: number, across: number) => {
        const s = along(i), { keel, beam, deck } = hull(s), half = Math.max(0.006, beam / 2)
        const chine = Math.min(deck - 0.05, keel + half * tanV)
        const point = (out: number, up: number, round: number): [...Point, number, number] =>
          [...at(side, s, up, out * half * across), s / bay, round / girth]
        const flare = Math.min(0.016, half * 0.06)
        const bottom = [[0, 0], [0.05, 0.05], [0.35, 0.33], [0.7, 0.72], [0.9, 0.965], [1.035, 1.0]].map(([x, u]) =>
          point(x, keel + (chine - keel) * u - flare * Math.sin(Math.PI * x) * (x < 1 ? 1 : 0), (x / 1.035) * chineAt))
        const roll = Math.min(0.05, (deck - chine) * 0.35), crown = 0.035
        const side_: [...Point, number, number][] = [point(1.035, chine, chineAt), point(1, chine + 0.012, chineAt + 0.014)]
        for (const t of [0.3, 0.65, 1]) side_.push(point(1 - 0.05 * t + 0.012 * Math.sin(Math.PI * t), T.MathUtils.lerp(chine + 0.012, deck - roll, t), T.MathUtils.lerp(chineAt + 0.014, gunwaleAt - 0.04, t)))
        for (const a of [22.5, 45, 67.5, 90].map((d) => (d * Math.PI) / 180)) {
          const inboard = (roll * (1 - Math.cos(a))) / half
          side_.push(point(0.95 - Math.min(0.5, inboard), deck - roll + roll * Math.sin(a), gunwaleAt - 0.04 + 0.08 * (a / (Math.PI / 2))))
        }
        const edge = 0.95 - Math.min(0.5, roll / half)
        for (const t of [0.35, 0.7, 1]) side_.push(point(edge * (1 - t), deck + crown * (1 - (1 - t) ** 2), T.MathUtils.lerp(gunwaleAt + 0.04, girth, t)))
        return { bottom, side: side_ }
      }
      for (const across of [-1, 1])
        for (const sheetOf of ['bottom', 'side'] as const)
          loft(rigging, hullPaint, rows, section(0, 1)[sheetOf].length, (i, j) => section(i, across)[sheetOf][j], side * across > 0)
      // The step's face, or the stern: a flat plate across the last frame.
      const ring = [...section(rows - 1, side).bottom, ...section(rows - 1, side).side].map((p) => p.slice(0, 3) as Point)
      const far = [...section(rows - 1, -side).bottom, ...section(rows - 1, -side).side].map((p) => p.slice(0, 3) as Point)
      const middle: Point = [(ring[5][0] + far[5][0]) / 2, ring[5][1], ring[5][2]]
      for (let i = 1; i < ring.length; i++) {
        sheet(rigging, m.metal, middle, ring[i - 1], ring[i], middle)
        sheet(rigging, m.metal, middle, far[i], far[i - 1], middle)
      }
      // A worn keel strip, and the spray rail along each chine.
      const line = (from: number, to: number, r: number, paint: T.Material, p: (s: number) => Point) =>
        mesh(rigging, new T.TubeGeometry(new T.CatmullRomCurve3(Array.from({ length: 14 }, (_, i) => new T.Vector3(...p(T.MathUtils.lerp(from, to, i / 13))))), 26, r, 6), paint)
      const [from, to] = aft ? [-0.01, -lines.aft] : [lines.fore * 0.985, 0]
      line(from, to, 0.011, m.metal, (s) => at(side, s, hull(s).keel - 0.002, 0))
      for (const across of [-1, 1])
        line(aft ? -0.01 : lines.fore * 0.9, to, 0.0075, m.metal, (s) => {
          const { keel, beam, deck } = hull(s)
          return at(side, s, Math.min(deck - 0.05, keel + (beam / 2) * tanV), (across * beam * 1.035) / 2)
        })
    }
    // A moulded rubber bumper on the bow, a mooring cleat fore and aft, hatches, and a rubber ball
    // in the pump-out cup of every compartment.
    const nose = hull(lines.fore - 0.03)
    const bumper = at(side, lines.fore - 0.02, (nose.deck + nose.keel) / 2 + 0.02, 0)
    sphere(rigging, m.rubber, ...bumper, 0.098, 0.068, 0.075)
    for (const s of [2.2, -1.9]) {
      const deck = hull(s).deck + 0.033
      block(rigging, m.metal, ...at(side, s, deck + 0.004, 0), 0.05, 0.008, 0.11, 0.003)
      for (const d of [-0.028, 0.028]) knob(rigging, m.metal, at(side, s + d, deck, 0), at(side, s + d, deck + 0.036, 0), 0.0105, 0.009)
      knob(rigging, m.metal, at(side, s - 0.1, deck + 0.045, 0), at(side, s + 0.1, deck + 0.045, 0), 0.0085, 0.0085, 0.005)
      knob(rigging, m.metal, at(side, s - 0.05, deck + 0.041, 0), at(side, s + 0.05, deck + 0.041, 0), 0.0125, 0.0125, 0.006)
    }
    for (const s of [1.75, 1.1, 0.35, -0.45, -1.2]) {
      const deck = hull(s).deck + 0.02
      knob(rigging, m.metal, at(side, s, deck - 0.01, -0.17), at(side, s, deck + 0.006, -0.17), 0.034, 0.032, 0.003)
      sphere(rigging, m.rubber, ...at(side, s, deck + 0.012, -0.17), 0.023, 0.016, 0.023)
    }
    for (const s of [0.72, -0.86]) {
      const deck = hull(s).deck + 0.031
      knob(rigging, m.metal, at(side, s, deck - 0.01, 0.02), at(side, s, deck + 0.009, 0.02), 0.108, 0.104, 0.004)
      knob(rigging, m.rim, at(side, s, deck, 0.02), at(side, s, deck + 0.0105, 0.02), 0.086, 0.086, 0.002)
      knob(rigging, m.metal, at(side, s - 0.034, deck + 0.02, 0.02), at(side, s + 0.034, deck + 0.02, 0.02), 0.006, 0.006, 0.003)
      for (const d of [-0.03, 0.03]) rod(rigging, m.metal, at(side, s + d, deck, 0.02), at(side, s + d, deck + 0.02, 0.02), 0.005)
    }
    // Struts from the lower longerons to the deck, and the wires that cross between them.
    const fuselage = [[side * 0.327, -0.362, -0.827], [side * 0.327, -0.362, 0.144]] as const
    const feet = [spread[0], spread[1]].map((s) => at(side, s, hull(s).deck, -0.12))
    fuselage.forEach((top, i) => {
      // Streamlined tube, bolted between the ears of a deck fitting on its own doubler plate.
      rod(rigging, m.yellow, [...top], feet[i], 0.022, 0.022, 20).scale.z = 1.9
      const [fx, fy, fz] = feet[i]
      block(rigging, m.metal, fx, fy + 0.024, fz, 0.13, 0.009, 0.15, 0.003)
      for (const d of [-0.026, 0.026]) block(rigging, m.metal, fx, fy + 0.052, fz + d * 1.75, 0.05, 0.062, 0.006, 0.002)
      knob(rigging, m.metal, [fx, fy + 0.06, fz - 0.06], [fx, fy + 0.06, fz + 0.06], 0.0085, 0.0085, 0.002)
      for (const dx of [-0.052, 0.052]) for (const dz of [-0.062, 0.062])
        knob(rigging, m.metal, [fx + dx, fy + 0.024, fz + dz], [fx + dx, fy + 0.034, fz + dz], 0.0075, 0.0065)
      rod(rigging, m.metal, [...top], feet[1 - i], 0.005, 0.005, 5)
      rod(rigging, m.metal, [-top[0], top[1], top[2]], feet[i], 0.005, 0.005, 5)
    })
  }
  for (const s of spread) {
    const h = hull(s).deck - 0.05
    rod(rigging, m.metal, at(-1, s, h, 0), at(1, s, h, 0), 0.03, 0.03, 24).scale.z = 1.5
  }
  bake(rigging, true)
  const rudders = [-1, 1].map((side) => {
    const rudder = group(gear, side * lines.track, sternpost[1], -sternpost[0])
    rudder.rotation.order = 'YXZ'
    // A thin blade pressed with two stiffening beads, on a post with a tiller for the cables.
    knob(rudder, m.rim, [0, -0.27, 0], [0, 0.15, 0], 0.012, 0.012, 0.003)
    block(rudder, m.metal, 0, -0.13, 0.095, 0.006, 0.3, 0.18, 0.0025)
    for (const y of [-0.04, -0.13, -0.22]) for (const d of [-0.003, 0.003]) rod(rudder, m.metal, [d, y, 0.02], [d, y - 0.012, 0.165], 0.0038, 0.0028, 8)
    block(rudder, m.metal, 0, 0.12, 0, 0.17, 0.007, 0.034, 0.003)
    for (const x of [-0.074, 0.074]) {
      knob(rudder, m.metal, [x, 0.112, 0], [x, 0.133, 0], 0.0065)
      rod(rudder, m.metal, [x, 0.127, 0], [x, 0.127, -0.36], 0.0018)
    }
    bake(rudder, true)
    return rudder
  })
  return (p: Plane) => {
    gear.visible = p.floats
    if (!p.floats) return
    // Down at a taxi, up for the run and in the air, as the sim has them.
    const raised = p.ground ? smooth(5, 8, p.groundSpeed) : 1
    for (const rudder of rudders) rudder.rotation.set(-1.7 * raised, -rudderAngle(p.pedal) * (1 - raised), 0)
  }
}
