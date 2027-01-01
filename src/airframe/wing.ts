import * as T from 'three'
import { block, box, group, knob, mesh, rod, sphere } from '../shapes'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { baseRelief, skinned } from './finish'
import { hinge, loft, type Point } from './skin'
import { turtledeck, turtledeckLight } from './fuselage'
import type { ControlMotion } from './controls'
import { anchors } from './lights'
import { cap, dihedral, hingeZ, leadingZ, liftStruts, round, section, span, tipStart, tipZ } from './planform'
import { rad } from '../flight'

// One bay of doped fabric. Offset stitches are pressed through the pinked tape.
export function ribFinish(m: Finishes) {
  const c = canvas(128, 768),
    rng = random(214)
  const shade = c.createLinearGradient(0, 0, 128, 0)
  for (const [at, col] of [
    [0, '#fffdf8'],
    [0.08, '#fffdf8'],
    [0.1, '#f3e8d6'],
    [0.16, '#fcf8f0'],
    [0.5, '#fbf6ec'],
    [0.84, '#fcf8f0'],
    [0.9, '#f3e8d6'],
    [0.92, '#fffdf8'],
    [1, '#fffdf8'],
  ] as const)
    shade.addColorStop(at, col)
  c.fillStyle = shade
  c.fillRect(0, 0, 128, 768)
  const relief = baseRelief(m.linen, 128, 768)
  for (const x of [0, 128]) {
    const sign = x ? -1 : 1
    for (let y = 0; y < 768; y++) {
      const tooth = 10 + Math.abs((y % 6) - 3)
      relief.fillStyle = '#a0a0a0c0'
      relief.fillRect(x, y, sign * tooth, 1)
      c.fillStyle = '#efe0c6'
      c.fillRect(x + sign * tooth, y, sign, 1)
    }
    for (let y = 14; y < 768; y += 32) {
      // The tape pulls in at each tie. Feather a shallow crease out
      // across the bay on both sides of the raised cross-stitch.
      relief.save()
      relief.translate(x, y + 1)
      relief.rotate(sign * (rng() - 0.5) * 0.28)
      relief.scale(1, 0.23)
      const pinch = relief.createRadialGradient(0, 0, 0, 0, 0, 23 + rng() * 12)
      pinch.addColorStop(0, '#60606070')
      pinch.addColorStop(1, '#80808000')
      relief.fillStyle = pinch
      relief.fillRect(-35, -35, 70, 70)
      relief.restore()
      relief.fillStyle = '#b8b8b8'
      relief.fillRect(x, y, sign * 4, 2)
      c.fillStyle = '#ecd9b8'
      c.fillRect(x, y, sign * 4, 3)
      c.fillStyle = '#fffee9'
      c.fillRect(x, y, sign * 4, 1.7)
    }
  }
  for (let i = 0; i < 900; i++) {
    c.fillStyle = '#946a3822'
    c.fillRect(rng() * 128, rng() * 768, rng() * 2, 1)
  }
  // Dirt collects beside the edge tapes. Sun-worn creases follow the
  // perimeter in chord coordinates even where the wingtip curves away.
  const hem = c.createLinearGradient(0, 0, 0, 768)
  for (const [t, col] of [
    [0, '#47321c30'],
    [0.014, '#fff0bc4a'],
    [0.029, '#93643314'],
    [0.058, '#93521a00'],
    [0.935, '#61442500'],
    [0.97, '#724a2414'],
    [0.99, '#fff3bf30'],
    [1, '#53331d30'],
  ] as const)
    hem.addColorStop(t, col)
  c.fillStyle = hem
  c.fillRect(0, 0, 128, 768)
  for (let i = 0; i < 60; i++) {
    c.fillStyle = i % 2 ? '#874d2444' : '#fff9ea59'
    c.fillRect(
      128 * rng(),
      rng() > 0.5 ? rng() ** 3 * 50 : 768 - rng() ** 3 * 80,
      2 * rng(),
      6 * rng(),
    )
  }
  // Gloss in the same bay coordinates. The pinked tapes and the edge hems
  // carry extra coats of dope and read a little smoother than the open
  // fabric, whose dope thins slowly toward the middle of the bay.
  const gloss = canvas(64, 384),
    field = gloss.createLinearGradient(0, 0, 64, 0)
  for (const [at, g] of [
    [0, 196],
    [0.1, 204],
    [0.2, 219],
    [0.5, 226],
    [0.8, 219],
    [0.9, 204],
    [1, 196],
  ] as const)
    field.addColorStop(at, `rgb(128,${g},0)`)
  gloss.fillStyle = field
  gloss.fillRect(0, 0, 64, 384)
  for (const [y, h] of [
    [0, 20],
    [360, 24],
  ]) {
    gloss.fillStyle = 'rgba(128,200,0,0.7)'
    gloss.fillRect(0, y, 64, h)
  }
  const paint = skinned(m.linen.clone())
  paint.roughnessMap = new T.CanvasTexture(gloss.canvas)
  paint.roughnessMap.wrapS = paint.roughnessMap.wrapT = T.RepeatWrapping
  paint.map = texture(c)
  paint.map.wrapS = paint.map.wrapT = T.RepeatWrapping
  paint.normalMap = normalMapFromCanvas(relief, 0.62, true)
  paint.normalScale = new T.Vector2(1, 1)
  paint.roughness = 0.62
  return paint
}

// A flat fitting cut from plate, standing across the span: its outline as aft and up, closed round a
// bolt's eye at its lower end.
function plate(parent: T.Group, paint: T.Material, x: number, thick: number, outline: [number, number][], [z, y, r]: [number, number, number]) {
  const shape = new T.Shape(outline.map(([z, y]) => new T.Vector2(z, y)))
  // Round the eye from the last corner to the first, the long way.
  const a = outline[outline.length - 1], b = outline[0], from = Math.atan2(a[1] - y, a[0] - z), to = Math.atan2(b[1] - y, b[0] - z)
  const way = outline.length > 2 ? -1 : 1
  const start = from + way * 0.9, end = to - way * 0.9, turn = way * ((way * (end - start) + 4 * Math.PI) % (2 * Math.PI))
  for (let i = 0; i <= 7; i++) shape.lineTo(z + r * Math.cos(start + (turn * i) / 7), y + r * Math.sin(start + (turn * i) / 7))
  const g = new T.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false }).rotateY(-Math.PI / 2)
  return mesh(parent, g, paint, x + thick / 2)
}

// Cut the bays at a constant aircraft Z, including where the root and tip
// change chord. Each movable surface has its own rolled nose and end ribs.
const radius = 0.043,
  noseZ = hingeZ - radius,
  sparZ = noseZ - 0.012
function panel(
  parent: T.Group,
  tape: T.Material,
  s: number,
  stations: number[],
  part: 'wing' | 'end' | 'control',
) {
  const moving = part === 'control'
  const count = moving ? 14 : 22
  function sample(x: number, i: number, side: number): [number, number, number, number, number] {
    const leading = section(x, 0, side).z
    const length = section(x, 1, side).z - leading
    const f = 0.5 - 0.5 * Math.cos((i * Math.PI) / count)
    const start = moving ? (noseZ - leading) / length : 0
    const end = part === 'wing' ? (sparZ - leading) / length : 1
    const t = start + (end - start) * f
    let { y, z } = section(x, t, side)
    if (moving && z < noseZ + radius) {
      const center = (y + section(x, t, -side).y) / 2
      y = center + (y - center) * Math.sqrt(Math.max(0, 1 - ((noseZ + radius - z) / radius) ** 2))
    }
    return [s * x, y, z, (x - 0.397) / 0.31, t]
  }
  loft(parent, tape, stations.length, 2 * count + 1,
    (i, j) => sample(stations[i], Math.abs(j - count), j <= count ? 1 : -1), s < 0)
  // Close the rear spar or trailing hem, and both exposed end ribs.
  loft(parent, tape, stations.length, 2, (i, j) => sample(stations[i], count, j ? 1 : -1), s < 0)
  for (const x of [stations[0], stations[stations.length - 1]])
    loft(parent, tape, count + 1, 2, (i, j) => sample(x, i, j ? 1 : -1), (x === stations[0]) !== (s > 0))
}

// The tank lid is a screwed-on formed panel. It bridges the fabric bays.
// Slight fuel discolouration and scratches radiate from the vented neck.
function tankLid(m: Finishes) {
  const c = canvas(768, 1024),
    rng = random(151)
  c.fillStyle = '#fffdfa'
  c.fillRect(0, 0, 768, 512)
  for (const [width, colour] of [
    [12, '#75502510'],
    [3, '#583e2570'],
  ] as const) {
    c.lineWidth = width
    c.strokeStyle = colour
    c.strokeRect(1, 1, 766, 510)
  }
  const center = ((cap.x - 0.464) / 1.154) * 768
  const high = (1 - (cap.t - 0.195) / 0.495) * 512
  const stain = c.createRadialGradient(center, high, 38, center, high, 105)
  stain.addColorStop(0, '#76552540')
  stain.addColorStop(0.26, '#bb712f14')
  stain.addColorStop(1, '#b26a2300')
  c.fillStyle = stain
  c.fillRect(0, 0, 768, 512)
  c.translate(center, high)
  for (let i = 0; i < 240; i++) {
    c.rotate(rng() * 6)
    c.fillStyle = i % 3 ? '#55341436' : '#fffdf4'
    c.fillRect(40 + 52 * rng() ** 2, 0, rng() ** 3 * 21, 1 + rng())
  }
  // Both lids share one atlas. Reverse the lettering on the starboard lid
  // to cancel its mirrored span coordinates when read from the leading edge.
  c.resetTransform()
  c.drawImage(c.canvas, 0, 0, 768, 512, 0, 512, 768, 512)
  c.fillStyle = '#292322'
  c.font = 'bold 13px monospace'
  c.textAlign = 'center'
  for (const side of [-1, 1]) {
    c.setTransform(-side, 0, 0, 1, center, high + (side > 0 ? 512 : 0))
    c.fillText('AVGAS', 0, -63)
  }
  const paint = skinned(m.linen.clone())
  paint.map = texture(c)
  paint.normalMap = m.yellow.normalMap
  return paint
}

// A pressed teardrop boot, flared at the skin and drawn out behind
// the fitting. Sections run along the strut axis, with the seam on the aft edge.
export function fairing(
  body: T.Group,
  paint: T.Material,
  x: number,
  y: number,
  z: number,
  size: number,
  dzDy = 0,
  // The height of the skin it closes onto. Without one its rim is level.
  skinAt?: (x: number, z: number) => number,
) {
  const profile = [[-0.064, 0.013], [-0.038, 0.017], [-0.017, 0.026], [-0.008, 0.04], [0.006, 0.045]]
  return loft(body, paint, profile.length, 17, (i, j) => {
    const [h, r] = profile[i]
    const a = j * Math.PI / 8
    const aft = Math.cos(a)
    const px = x - size * r * Math.sin(a) * (1 - 0.32 * aft), pz = z + h * size * dzDy + size * r * (1.72 * aft + 0.53)
    // The flange lies flat along the skin.
    const bed = skinAt && i > 2 ? skinAt(px, pz) - (i === 3 ? 0.0028 : 0.0006) * size : y + h * size
    return [px, bed, pz, j / 16, i / 4]
  })
}

/** Gives a turned piece one more ring of corners round its longest stretch, that share of the way up it. */
function waist(g: T.BufferGeometry, share: number) {
  const { position } = g.attributes, index = Array.from(g.index!.array), ends = new Map<string, number>()
  g.computeBoundingBox()
  const { min, max } = g.boundingBox!, height = min.y + share * (max.y - min.y), made: Record<string, number[]> = {}
  for (const name in g.attributes) made[name] = Array.from(g.attributes[name].array)
  const between = (a: number, b: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`
    if (!ends.has(key)) {
      ends.set(key, made.position.length / 3)
      const f = (height - position.getY(a)) / (position.getY(b) - position.getY(a))
      for (const name in made) {
        const n = g.attributes[name].itemSize
        for (let c = 0; c < n; c++) made[name].push(T.MathUtils.lerp(made[name][a * n + c], made[name][b * n + c], f))
      }
    }
    return ends.get(key)!
  }
  const cut: number[] = []
  for (let i = 0; i < index.length; i += 3) {
    const t = index.slice(i, i + 3), above = t.map((k) => position.getY(k) > height)
    // The corner that stands alone on its side of the cut comes first.
    const lone = above.findIndex((up, k) => up !== above[(k + 1) % 3] && up !== above[(k + 2) % 3])
    if (lone < 0) cut.push(...t)
    else {
      const [a, b, c] = [0, 1, 2].map((k) => t[(lone + k) % 3]), p = between(a, b), q = between(a, c)
      cut.push(a, p, q, p, b, c, p, c, q)
    }
  }
  for (const name in made) g.setAttribute(name, new T.Float32BufferAttribute(made[name], g.attributes[name].itemSize))
  g.setIndex(cut)
}

// The front of a sealed-beam lamp: a shallow dish of glass pressed into vertical flutes over the
// silvered bowl, with the filament's shield in the middle.
export function sealedBeam() {
  const rings = 8, around = 40, pos: number[] = [], uv: number[] = [], index: number[] = []
  for (let i = 0; i <= rings; i++)
    for (let j = 0; j <= around; j++) {
      const r = (0.0445 * i) / rings, a = (j / around) * 2 * Math.PI, x = r * Math.cos(a), y = r * Math.sin(a)
      const flute = 0.0011 * Math.cos((x / 0.0445) * 9 * Math.PI) * T.MathUtils.smoothstep(r, 0.008, 0.016) * (1 - T.MathUtils.smoothstep(r, 0.039, 0.044))
      pos.push(x, y, -0.009 * (1 - (r / 0.0445) ** 2) - flute - 0.004 * (1 - T.MathUtils.smoothstep(r, 0.004, 0.009)))
      uv.push(0.5 + x * 11, 0.5 + y * 11)
      const k = i * (around + 1) + j
      if (i && j) index.push(k - around - 2, k, k - 1, k - around - 2, k - around - 1, k)
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

// Where the wing root meets the cabin. One formed sheet runs from the curb of the skylight, over
// the end rib and on to the first bay. Behind the trailing edge it draws down on to the turtledeck.
// Between the skylight and the deck the same surface carries on across the roof. It is taped and doped
// over like the deck and the tank lids, so the light runs across the join.
const edge = { curb: 0.3045, outer: 0.445 }
const roofEnd = 1.16, trailing = section(edge.outer, 1, 1), smoothstep = T.MathUtils.smoothstep, lerp = T.MathUtils.lerp
const acrossAt = (x: number, z: number) => {
  // The deck is widest at its rails, so find the place across it that stands at x.
  let low = 0, high = 1
  for (let k = 0; k < 14; k++) {
    const mid = (low + high) / 2
    if (turtledeck(z, mid)[0] < x) low = mid
    else high = mid
  }
  return low
}
const deckAt = (x: number, z: number) => turtledeck(z, acrossAt(x, z))[1]
// Where the sheet beds down it is one skin with the deck, so it takes the deck's own shading.
const deckLight = new T.Vector3(), ownLight = new T.Vector3()
function bed(sheet: T.Mesh, light: ReturnType<typeof turtledeckLight>, share: (vertex: number, x: number, z: number) => number) {
  const at = sheet.geometry.getAttribute('position'), normal = sheet.geometry.getAttribute('normal')
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i), z = at.getZ(i), w = share(i, x, z)
    if (w <= 0) continue
    light(z, Math.sign(x) * acrossAt(Math.abs(x), z), deckLight)
    ownLight.fromBufferAttribute(normal, i).lerp(deckLight, w).normalize()
    normal.setXYZ(i, ownLight.x, ownLight.y, ownLight.z)
  }
}
// A clean part of the tank lid's picture, away from its neck and edges.
const plain = (x: number, z: number): [number, number] => [0.82 + 0.06 * Math.abs(x), 0.62 + 0.03 * z]
function roofAt(x: number, z: number) {
  const flat = 1.0655
  if (z < 0.83) return flat
  const t = (z - 0.83) / (roofEnd - 0.83)
  return lerp(flat, deckAt(Math.min(Math.abs(x), 0.36), z) + 0.0012, t * t * (3 - 2 * t))
}
function rootFairing(body: T.Group, m: Finishes, lid: T.Material, s: number, light: ReturnType<typeof turtledeckLight>) {
  // Down the chord, then the run-out behind the trailing edge.
  const chord = Array.from({ length: 29 }, (_, i) => 0.5 - 0.5 * Math.cos((i * Math.PI) / 28))
  const tail = Array.from({ length: 10 }, (_, i) => (i + 1) / 10)
  const across = [0.3045, 0.308, 0.33, 0.355, 0.363, 0.37, 0.378, 0.386, 0.394, 0.402, 0.41, 0.419, 0.432, 0.445].map((x) => (x - edge.curb) / (edge.outer - edge.curb))
  const reach = (t: number) => lerp(edge.outer, 0.335, t * t * (3 - 2 * t))
  function top(row: number, f: number): Point {
    const t = row < chord.length ? chord[row] : 1, past = row < chord.length ? 0 : tail[row - chord.length]
    const x = lerp(edge.curb, reach(past), f)
    const wing = section(Math.max(x, 0.397), t, 1)
    const z = past ? lerp(trailing.z, roofEnd, past) : wing.z
    // The rolled lip stands proud of the rib and beds down at the flange.
    const proud = 0.001 + 0.0065 * (1 - smoothstep(x, 0.419, 0.445)), roof = roofAt(x, z)
    const over = past ? lerp(trailing.y + proud, deckAt(Math.min(x, 0.36), z) + 0.0012, past * past * (3 - 2 * past)) : wing.y + proud
    // It climbs to the wing inboard of the end rib, or falls to it outboard.
    const high = smoothstep(over - roof, -0.008, 0.012)
    const w = smoothstep(x, lerp(0.392, 0.36, high), lerp(0.42, 0.394, high))
    // The curb's front edge is folded down over the windshield header.
    const front = row === 0 ? 0.036 : 0
    return [s * x, lerp(roof - front, over, w), z - 0.007 * (1 - w) * (row === 0 ? 1 : 0)]
  }
  const rows = chord.length + tail.length
  const upper = loft(body, lid, rows, across.length + 1, (i, j) => {
    const [x, y, z] = top(i, across[Math.max(0, j - 1)])
    // First a turned-down edge on the glass of the skylight.
    return [x, j ? y : y - 0.024, z, ...plain(x, z)]
  }, s < 0)
  bed(upper, light, (_, __, z) => smoothstep(z, lerp(trailing.z, roofEnd, 0.25), roofEnd - 0.01))
  // The lower half laps the bottom of the rib as far in as the door's header tube, and from there
  // lines the roof over the pilot's head to the skylight's tube. Aft of the cabin it stays under the
  // upper half as that comes down.
  loft(body, m.yellow, chord.length, 6, (i, j) => {
    const x = [0.3165, 0.385, 0.392, 0.406, 0.428, 0.445][j]
    const { y, z } = section(Math.max(x, 0.397), chord[i], -1)
    return [s * x, j < 2 ? Math.min(1.0155, roofAt(x, z) - 0.02) : y - [0.001, 0.009, 0.006, 0.001][j - 2], z, z * 1.3, x * 2]
  }, s > 0)
  // Behind the rear bulkhead it closes against the side of the turtledeck: a web that follows the
  // deck and stands off it only as far as the edge above does, so it runs out to nothing with it.
  const bay = [0, 0.35, 0.7, 1].map((f) => [lerp(0.836, trailing.z, f), 0])
  const back = [...bay, ...tail.map((past) => [lerp(trailing.z, roofEnd, past), past])]
  const web = loft(body, lid, back.length, 9, (i, j) => {
    const [z, past] = back[i], [ex, ey] = past ? top(chord.length + i - bay.length, 1) : [s * edge.outer, section(edge.outer, (z - leadingZ) / (trailing.z - leadingZ), -1).y - (i < bay.length - 1 ? 0.001 : -0.001)]
    // Where the deck stands under that edge, and how far down its side the web is let in.
    let under = 1
    while (under > 0.5 && turtledeck(z, under)[0] > Math.abs(ex) + 0.001) under -= 0.01
    const f = j / 8, [x, y] = turtledeck(z, lerp(under, Math.max(0.95, under), f)), [ax, ay] = turtledeck(z, under)
    const hang = (1 - f) ** 2, proud = 0.0014 * (1 - f)
    return [s * (x + (Math.abs(ex) - ax) * hang + proud), y + (ey - ay) * (1 - f) + proud, z, ...plain(x, z)]
  }, s < 0)
  bed(web, light, (i, _, z) => Math.max(smoothstep((i % 9) / 8, 0.35, 1), smoothstep(z, lerp(trailing.z, roofEnd, 0.6), roofEnd - 0.01)))
}
function rearRoof(body: T.Group, paint: T.Material, light: ReturnType<typeof turtledeckLight>) {
  const rows = [0.664, 0.665, 0.72, 0.785, 0.83, 0.87, 0.905, 0.94, 0.975, 1.01, 1.045, 1.08, 1.12, roofEnd]
  const roof = loft(body, paint, rows.length, 13, (i, j) => {
    const x = edge.curb * (1 - j / 6), z = rows[i]
    return [x, roofAt(x, z) - (i ? 0 : 0.026), z, ...plain(x, z)]
  }, true)
  bed(roof, light, (_, __, z) => smoothstep(z, 0.92, roofEnd - 0.01))
  for (const x of [-0.27, -0.16, -0.05, 0.05, 0.16, 0.27])
    for (const z of [0.683, 1.128]) rod(body, paint, [x, roofAt(x, z) - 0.002, z], [x, roofAt(x, z) + 0.0018, z], 0.0046, 0.0038, 6)
}

/** The underside of a wing at a place. */
const lowerSkin = (x: number, z: number) => {
  const lead = section(Math.abs(x), 0, -1).z
  return section(Math.abs(x), (z - lead) / (section(Math.abs(x), 1, -1).z - lead), -1).y
}

export function wings(body: T.Group, root: T.Group, m: Finishes, tape: T.Material) {
  const lid = tankLid(m)
  const moves: ((motion: ControlMotion) => void)[] = []
  const light = turtledeckLight()
  rearRoof(body, lid, light)
  for (const s of [-1, 1]) {
    const stations: number[] = []
    for (let i = 0; i < 14; i++)
      for (const f of [0, 0.11, 0.5, 0.89]) {
        const x = 0.397 + (i + f) * 0.31
        if (x < tipStart) stations.push(x)
      }
    for (let i = 0; i <= 15; i++) stations.push(tipStart + round * Math.sin((i * Math.PI) / 30))
    const between = (a: number, b: number) => [a, ...stations.filter((x) => x > a && x < b), b]
    panel(body, tape, s, between(0.397, 0.56), 'end')
    panel(body, tape, s, between(0.56, 4.7), 'wing')
    panel(body, tape, s, between(4.7, span), 'end')
    for (const [a, b, flap] of [
      [0.57, 2.81, true],
      [2.83, 4.69, false],
    ] as const) {
      const surface = group(root)
      panel(surface, tape, s, between(a, b), 'control')
      // The hinge follows wing dihedral. Flaps hang from the lower skin.
      const height = (x: number) => 1.036 + dihedral * (x - 0.397) - (flap ? 0.049 : 0)
      const z = noseZ + radius
      for (const x of [a + 0.15, (a + b) / 2, b - 0.15]) {
        const y = height(x), at = s * x
        // Two plate ears stand down from the rear spar, with the surface's own single one between
        // them on a clevis bolt. The flap's reach below the wing, so their feet show on the skin.
        const under = (z: number) => lowerSkin(x, z)
        const root = flap ? under(sparZ - 0.03) + 0.004 : y + 0.02, foot = flap ? under(z + 0.05) + 0.004 : y + 0.016
        const drop = flap ? 0.052 : 0.03
        for (const d of [-0.0115, 0.0115]) plate(body, m.yellow, at + d, 0.0032, [[sparZ - drop, root], [sparZ + 0.004, root], [z + 0.004, y + 0.0135]], [z, y, 0.0135])
        plate(surface, m.yellow, at, 0.0045, [[z + 0.066, foot], [z + 0.03, foot]], [z, y, 0.0135])
        rod(body, m.metal, [at - 0.019, y, z], [at + 0.021, y, z], 0.0042, 0.0042, 6)
        rod(body, m.metal, [at - 0.0205, y, z], [at - 0.0155, y, z], 0.0076, 0.0076, 6)
        rod(body, m.metal, [at + 0.0155, y, z], [at + 0.0195, y, z], 0.0074, 0.0074, 6)
        if (flap)
          for (const [parent, mid, long, w] of [[body, sparZ - 0.036, 0.074, 0.052], [surface, z + 0.058, 0.066, 0.036]] as const) {
            // Doublers bedded on the cloth, each with its four screws.
            const lift = under(mid) - 0.0012, lean = Math.atan2(under(mid + 0.02) - under(mid - 0.02), 0.04)
            const pad = box(parent, m.yellow, at, lift, mid, w, 0.0032, long)
            pad.rotation.set(-lean, 0, s * dihedral)
            for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
              const px = at + dx * (w / 2 - 0.007), pz = mid + dz * (long / 2 - 0.008), py = under(pz) + s * dx * (w / 2) * dihedral
              rod(parent, m.metal, [px, py - 0.0024, pz], [px, py - 0.0045, pz], 0.0032, 0.0024, 6)
            }
          }
      }
      const name = (s < 0 ? 'Left ' : 'Right ') + (flap ? 'flap' : 'aileron')
      const rotate = hinge(surface, name, [s * a, height(a), z], new T.Vector3(1, s * dihedral, 0))
      moves.push(({ roll, flap: degrees }) => {
        const up = s * roll
        rotate(rad * (flap ? degrees : -up * (up > 0 ? 20 : 16)))
      })
    }
    rootFairing(body, m, lid, s, light)
    // The tank panel rests on the ribs, with its screws following the local camber. The outer
    // flange of the root fairing is screwed to the first rib, clear of the lid.
    for (let i = 0; i < 11; i++) {
      const { y, z } = section(0.429, 0.045 + i * 0.09, 1)
      rod(body, m.metal, [s * 0.429, y + 0.003, z], [s * 0.429, y + 0.008, z], 0.004, 0.003, 6)
    }
    function panelAt(i: number, j: number): [number, number, number] {
      const x = 0.464 + (1.154 * i) / 18,
        t = 0.195 + (0.495 * j) / 12
      const { y, z } = section(x, t, 1, false)
      return [s * x, y + 0.005, z]
    }
    loft(body, lid, 19, 13, (i, j) => [...panelAt(i, j), i / 18, j / 24 + (s < 0 ? 0.5 : 0)], s > 0)
    for (const edge of [0, 1]) {
      for (const spanwise of [true, false]) {
        const count = spanwise ? 18 : 12
        const outward = edge ? 1 : -1
        loft(body, m.yellow, count + 1, 2, (i, j) => {
          const [x, y, z] = spanwise ? panelAt(i, 12 * edge) : panelAt(18 * edge, i)
          return [x, y - j * 0.007, z, i / count, j]
        }, spanwise ? outward === s : outward !== s)
      }
    }
    for (let i = 0; i <= 18; i += 2)
      for (let j = 0; j <= 12; j += 2) {
        if (i > 0 && i < 18 && j > 0 && j < 12) continue
        const [x, y, z] = panelAt(i, j)
        rod(body, m.metal, [x, y - 0.002, z], [x, y + 0.001, z], 0.005, 0.004, 6)
      }
    const capX = s * cap.x,
      { y, z } = cap
    rod(body, m.seal, [capX, y - 0.006, z], [capX, y + 0.01, z], 0.074, 0.07, 32)
    rod(body, m.metal, [capX, y + 0.008, z], [capX, y + 0.013, z], 0.068, 0.068, 32)
    rod(body, m.rim, [capX, y + 0.013, z], [capX, y + 0.016, z], 0.056, 0.056, 32)
    rod(body, m.metal, [capX, y + 0.016, z], [capX, y + 0.022, z], 0.056, 0.053, 32)
    for (let j = 0; j < 8; j++) {
      const a = (j * Math.PI) / 4
      const x = capX + 0.063 * Math.cos(a),
        d = z + 0.063 * Math.sin(a)
      rod(body, m.metal, [x, y + 0.012, d], [x, y + 0.016, d], 0.0045, 0.004, 6)
    }
    box(body, m.rim, capX, y + 0.026, z, 0.071, 0.012, 0.015)
    rod(body, m.metal, [capX, y + 0.028, z], [capX, y + 0.097, z], 0.006)
    rod(body, m.metal, [capX, y + 0.097, z], [capX, y + 0.097, z - 0.045], 0.006)
    const nav = s < 0 ? anchors.navLeft : anchors.navRight
    const strobe = s < 0 ? anchors.strobeLeft : anchors.strobeRight
    sphere(body, m.rim, s * (span - 0.019), nav.y, tipZ - 0.018, 0.043, 0.032, 0.079)
    // Cast base, perimeter gasket and a separate retaining ring for each lens.
    const base = mesh(body, new T.SphereGeometry(1, 14, 8), m.yellow, s * (span - 0.036), nav.y, tipZ)
    base.scale.set(0.047, 0.039, 0.127)
    for (const lamp of [nav, strobe]) {
      const seat = mesh(body, new T.TorusGeometry(0.023, 0.003, 5, 18), m.metal,
        s * (span + 0.015), lamp.y, lamp.z)
      seat.rotation.y = Math.PI / 2
      seat.scale.x = lamp === nav ? 2.18 : 1.15
    }
    sphere(body, s === 1 ? 0x14885b : m.red, ...nav.toArray(), 0.024, 0.023, 0.053)
    rod(body, m.rim, [s * (span - 0.035), strobe.y, strobe.z], strobe.toArray(), 0.025, 0.022)
    sphere(body, m.metal, ...strobe.toArray(), 0.02, 0.021, 0.026)
    // Recessed inspection covers below the rear spar, with the two
    // quarter-turn buttons and their pressed perimeter.
    for (const x of [1.44, 2.57, 3.75, 4.43]) {
      const { y, z } = section(x, 0.634, -1)
      knob(body, m.yellow, [s * x, y + 0.009, z], [s * x, y - 0.004, z], 0.078, 0.076, 0.0035, 0.0007)
      // Its back is lined, as a tear shows.
      mesh(body, new T.CircleGeometry(0.077, 12).rotateX(-Math.PI / 2), m.fabric, s * x, y + 0.0095, z)
      for (const dx of [-0.052, 0.052])
        rod(body, m.metal, [s * x + dx, y - 0.004, z], [s * x + dx, y - 0.0065, z], 0.005, 0.004, 12)
    }
    // Underwing tiedown ring and the welded saddle around its upper half.
    const tiedown = section(3.548, 0.19, -1)
    rod(
      body,
      m.yellow,
      [s * 3.548, tiedown.y + 0.009, tiedown.z],
      [s * 3.548, tiedown.y - 0.028, tiedown.z],
      0.025,
      0.017,
      10,
    )
    mesh(
      body,
      new T.TorusGeometry(0.032, 0.005, 6, 20),
      m.metal,
      s * 3.548,
      tiedown.y - 0.051,
      tiedown.z,
    ).rotation.y = Math.PI / 2
    // Streamlined lift struts, fork ends and triangulated jury struts.
    const joints: number[][] = []
    for (const { t, anchor, end } of liftStruts(s)) {
      const z = end[2]
      const at = (f: number) => anchor.map((v, i) => v + (end[i] - v) * f)
      const spar = knob(body, m.yellow, at(0.022), at(0.975), 0.022, 0.023, 0.006)
      spar.scale.z = 1.92
      // It can bend where the jury strut is clamped to it, so a crash leaves it in its collar.
      waist(spar.geometry, (0.4855 - 0.022) / (0.975 - 0.022))
      rod(body, m.rim, at(0), at(0.033), 0.021)
      rod(body, m.metal, at(0.009), at(0.015), 0.026)
      // The upper end: a machined fork screwed into the tube, bolted to the lug that comes down from
      // the spar through a doubler on the skin.
      rod(body, m.metal, at(0.972), at(0.983), 0.0155, 0.0135)
      knob(body, m.metal, at(0.974), at(0.9772), 0.0195)
      for (const d of [-0.013, 0.013]) {
        const [a, b] = [at(0.982), at(1.0005)]
        const ear = block(body, m.metal, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z + d, Math.hypot(b[0] - a[0], b[1] - a[1]), 0.027, 0.006, 0.002)
        ear.rotation.z = Math.atan2(b[1] - a[1], b[0] - a[0])
      }
      {
        const { y } = section(3.635, t, -1)
        knob(body, m.metal, [s * 3.632, y + 0.03, z], [s * 3.611, y - 0.012, z], 0.0145, 0.0135, 0.004).scale.z = 0.42
        const plate = block(body, m.yellow, s * 3.625, section(3.625, t, -1).y - 0.0005, z, 0.1, 0.005, 0.09, 0.002)
        plate.rotation.z = s * dihedral
      }
      // Fork ears, transverse pins, and hex heads bolt the lift struts
      // to the spar lugs. Keep them on the spar side of the flap gap.
      for (const f of [0.018, 0.9955]) {
        const [x, y, z] = at(f)
        if (f > 0.5) {
          for (const d of [-1, 1]) rod(body, m.metal, [x, y, z + d * 0.0165], [x, y, z + d * 0.024], 0.0105, 0.0105, 6)
          rod(body, m.rim, [x, y, z - 0.028], [x, y, z + 0.028], 0.0055)
          continue
        }
        for (const d of [-0.023, 0.023]) {
          rod(body, m.metal, [x, y, z + d], [x - s * 0.043, y - 0.019, z + d], 0.011, 0.01, 7)
          rod(body, m.metal, [x, y, z + d], [x, y, z + 1.36 * d], 0.012, 0.012, 6)
        }
        rod(body, m.rim, [x, y, z - 0.035], [x, y, z + 0.035], 0.006, 0.006, 8)
      }
      const joint = at(0.485)
      joints.push(joint)
      const attach = section(Math.abs(joint[0]), t, -1)
      rod(body, m.yellow, joint, [joint[0], attach.y, z], 0.012)
      fairing(body, m.yellow, joint[0], attach.y, z, 1, (z - joint[2]) / (attach.y - joint[1]), lowerSkin)
      rod(body, m.metal, at(0.478), at(0.493), 0.03).scale.z = 1.55
      const far = section(1.946, 0.845 - t, -1)
      rod(body, m.yellow, joint, [joint[0], far.y, far.z], 0.008)
    }
    rod(body, m.yellow, joints[0], joints[1], 0.011)
    if (s < 0) {
      const h = anchors.landing.y
      // A moulded pod let into the leading edge. Two sealed-beam lamps sit in its dark well, each in
      // a sprung ring, behind a clear cover that carries on the pod's own curve.
      const face = leadingZ - 0.03
      const ring = (grow: number, z: number, j: number): [number, number] => {
        // Straight sides joined by quarter rounds, twelve steps to each.
        const a = (j * Math.PI) / 24, turn = 0.036 + Math.max(-0.034, grow), k = j % 12 === 0 ? 0 : 1
        const c = Math.cos(a), d = Math.sin(a)
        const x = Math.sign(k ? c : Math.round(c)) * (0.142 + Math.min(0, grow + 0.034)), y = Math.sign(k ? d : Math.round(d)) * Math.max(0.0001, 0.014 + Math.min(0, grow + 0.034))
        return [-3.98 + x + turn * c, h + y + turn * d + 0.04 * Math.max(0, z - face)]
      }
      const shell = [[0.022, 0.1], [0.018, 0.06], [0.012, 0.03], [0.007, 0.012], [0.003, 0.004], [0, 0], [-0.003, 0.0005]]
      loft(body, m.yellow, shell.length, 49, (i, j) => [...ring(shell[i][0], face + shell[i][1], j), face + shell[i][1], i / 6, j / 48])
      loft(body, m.rim, 3, 49, (i, j) => {
        const [x, y] = ring(-0.003, face, j), f = i === 2 ? 0 : 1
        return [-3.98 + (x + 3.98) * f, h + (y - h) * f, i ? face + 0.0265 : face, i / 2, j / 48]
      })
      const cover = [[-0.004, 0.001], [-0.007, -0.004], [-0.014, -0.0085], [-0.026, -0.011], [-0.05, -0.012]]
      loft(body, m.glass, cover.length, 49, (i, j) => {
        const [grow, d] = cover[i], [x, y] = ring(Math.max(grow, -0.0499), face, j)
        return [i === 4 ? -3.98 + (x + 3.98) * 0.6 : x, y, face + d, i / 4, j / 48]
      })
      for (const { x } of anchors.landingLamps) {
        // The bowl, its frosted reflector and the ribbed lens.
        const bowl = [[0.047, -0.016], [0.0475, 0.001], [0.0462, 0.0036], [0.0435, 0.0036]]
        mesh(body, new T.LatheGeometry(bowl.map(([r, d]) => new T.Vector2(r, d)), 32).rotateX(-Math.PI / 2), m.metal, x, h, face + 0.012)
        mesh(body, sealedBeam(), m.polish, x, h, face + 0.0125)
        for (const a of [0.8, 2.34, 3.94, 5.48])
          rod(body, m.metal, [x + 0.053 * Math.cos(a), h + 0.05 * Math.sin(a), face + 0.027], [x + 0.053 * Math.cos(a), h + 0.05 * Math.sin(a), face + 0.021], 0.0042, 0.0034, 8)
      }
      for (const j of [3, 9, 15, 21, 27, 33, 39, 45]) {
        const [x, y] = ring(0.0016, face, j)
        rod(body, m.metal, [x, y, face + 0.002], [x, y, face - 0.0022], 0.0032, 0.0025, 8)
      }
      const pitot = section(2.32, 0.165, -1)
      fairing(body, m.yellow, -2.32, pitot.y, pitot.z, 1.15, 0, lowerSkin)
      rod(body, m.rim, [-2.32, pitot.y - 0.064, pitot.z], [-2.32, pitot.y - 0.081, pitot.z], 0.017, 0.015, 6)
      const elbow = new T.CatmullRomCurve3([
        new T.Vector3(-2.32, pitot.y, pitot.z),
        new T.Vector3(-2.32, 0.875, pitot.z),
        new T.Vector3(-2.32, 0.85, pitot.z - 0.01),
        new T.Vector3(-2.32, 0.84, pitot.z - 0.035),
        new T.Vector3(-2.32, 0.84, leadingZ - 0.114),
      ])
      mesh(body, new T.TubeGeometry(elbow, 22, 0.009, 8), m.metal)
      const tip = (d: number) => [-2.32, 0.84, leadingZ - d]
      rod(body, m.metal, tip(0.11), tip(0.148), 0.011, 0.008, 12)
      rod(body, m.seal, tip(0.148), tip(0.1486), 0.005, 0.005, 12)
    }
  }
  return (motion: ControlMotion) => {
    for (const move of moves) move(motion)
  }
}
