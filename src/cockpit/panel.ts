import * as T from 'three'
import { bake, block, box, group, knob, mesh, rod } from '../shapes'
import { loft } from '../airframe/skin'
import { centers, gauges } from '../gauges'
import { random } from '../land'
import type { Plane } from '../flight'
import type { Readout } from '../systems'
import { magnetoAngles, type Placard } from './placards'
import type { CockpitControls } from './interaction'
import { canvas, normalMapFromCanvas, texture, type Finishes } from './materials'

const width = 0.78
const top = 0.066
const height = 0.28
// The key switch, low and left of centre, in plain view past both gloves and the GPS.
const ignition = [-0.093, -0.097] as const
const edge = [
  [-0.39, -0.058],
  [-0.367, -0.005],
  [-0.332, 0.039],
  [-0.29, 0.058],
  [-0.2, top],
  [0.2, top],
  [0.29, 0.058],
  [0.332, 0.039],
  [0.367, -0.005],
  [0.39, -0.058],
]

// Ivory screen print and dull black crinkle paint. Only the needles, the gloves
// and the operating hardware stand out against it.
const ivory = '#e4d9bd'
const flange = 0.054
const screwOffset = 0.046

function fascia() {
  const c = canvas(2048, 736)
  c.scale(2, 2)
  const rng = random(525)
  const scale = 1024 / width
  c.translate(512, top * scale)
  const finish = canvas(1024, 368)
  finish.translate(512, top * scale)
  finish.fillStyle = '#bcbcbc'
  finish.fillRect(-512, -88, 1024, 368)
  const shade = c.createLinearGradient(0, -70, 0, 270)
  shade.addColorStop(0, '#202120')
  shade.addColorStop(0.12, '#414440')
  shade.addColorStop(0.57, '#383a38')
  shade.addColorStop(1, '#232421')
  c.fillStyle = shade
  c.fillRect(-512, -88, 1024, 368)
  for (let i = 0; i < 9000; i++) {
    const x = rng() * 1024 - 512, y = rng() * 368 - 88
    c.fillStyle = i % 2 ? '#ffffff0c' : '#0000001c'
    c.fillRect(x, y, rng() * 2, 1)
    finish.fillStyle = i % 2 ? '#ffffff70' : '#00000033'
    finish.fillRect(x, y, 2, 1)
  }
  // Rubbed-through paint and bare aluminium only along the folded edges.
  for (let i = 0; i < 320; i++) {
    const [x, y] = edge[Math.floor(rng() * edge.length)]
    c.fillStyle = i % 3 ? '#15141287' : '#8d8572a0'
    c.fillRect(x * scale + rng() * 78 - 39, -y * scale + rng() ** 2 * 23, rng() * 9, rng() * 2)
  }
  for (let i = 0; i < 160; i++) {
    c.save()
    c.translate(rng() * 1024 - 512, rng() * 270 - 71)
    c.rotate(rng() * Math.PI)
    c.fillStyle = i % 3 ? '#a59e8c2e' : '#0c0b0a55'
    c.fillRect(0, 0, rng() ** 4 * 33, 0.8)
    c.restore()
  }
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  // Legends are screened straight onto the paint. Only the few regulatory
  // notices sit on small engraved plates.
  function legend(x: number, y: number, label: string, size = 12, color = ivory) {
    c.fillStyle = color
    c.font = 'bold ' + size + 'px sans-serif'
    c.fillText(label, x, y)
  }
  function plate(x: number, y: number, w: number, label: string) {
    c.fillStyle = '#121312'
    c.fillRect(x - w / 2, y - 8, w, 16)
    c.lineWidth = 0.6
    c.strokeStyle = '#4b4840'
    c.strokeRect(x - w / 2 + 1, y - 7, w - 2, 14)
    legend(x, y + 0.5, label, 10)
  }
  for (const center of centers) {
    const x = center * scale
    // The shallow square mounting plate traps dirt along its lower edge.
    for (let i = 8; i > 0; i--) {
      const r = flange * scale + i
      c.fillStyle = '#0908042a'
      c.beginPath()
      c.roundRect(x - r, 2 - r, 2 * r, 2 * r, 11 + i)
      c.fill()
    }
  }
  // Every annual, a screwdriver slips. Bare metal shows round the fasteners.
  for (const center of centers)
    for (const s of [-1, 1]) for (const t of [-1, 1])
      for (let i = 0; i < 9; i++) {
        const a = rng() * Math.PI * 2, r = (0.0056 + rng() ** 2 * 0.007) * scale
        c.save()
        c.translate((center + s * screwOffset) * scale + Math.cos(a) * r, -t * screwOffset * scale + Math.sin(a) * r)
        c.rotate(a + rng())
        c.fillStyle = i % 3 ? '#a9a28f8c' : '#07060566'
        c.fillRect(0, 0, 1 + rng() ** 2 * 7, 0.5 + rng() * 0.7)
        c.restore()
      }
  // Contact under the panel hardware stays in the fascia texture, even
  // when a few millimetres round a collar fit inside a single shadow texel.
  function contact(x: number, y: number, radius: number) {
    const u = x * scale,
      v = -y * scale,
      r = radius * scale
    // Polished halo from a pilot's fingertips. The contact shadow stays
    // fixed, while the slick patch picks up the actual cabin reflections.
    const rub = finish.createRadialGradient(u, v, r, u, v + 9, r + 26)
    rub.addColorStop(0, '#505050')
    rub.addColorStop(1, '#50505000')
    finish.fillStyle = rub
    finish.fillRect(u - r - 26, v - r - 26, 2 * r + 52, 2 * r + 61)
    const ao = c.createRadialGradient(u, v, r * 0.74, u, v, r + 9)
    ao.addColorStop(0, '#050403c4')
    ao.addColorStop(1, '#06050300')
    c.fillStyle = ao
    c.fillRect(u - r - 9, v - r - 9, 2 * r + 18, 2 * r + 18)
  }
  for (const side of [-1, 1]) {
    contact(side * 0.326, -0.116, 0.022)
    contact(side * 0.304, -0.183, 0.016)
    for (let i = 3; i <= 5; i++) contact(side * i * 0.0495, -0.113, 0.013)
  }
  contact(ignition[0], ignition[1], 0.016)
  // Keys and fingernails cut pairs of fine dark grooves and bright burrs
  // through the crinkle coat, densest on the lower side of each fitting.
  for (const [x, y, r] of [
    [...ignition, 0.034],
    [-0.326, -0.116, 0.023],
    [0.326, -0.116, 0.023],
    [-0.304, -0.183, 0.017],
  ]) {
    for (let i = 0; i < 44; i++) {
      const start = rng() * Math.PI, sweep = 0.02 + rng() ** 3 * 0.53
      const radius = (r + rng() ** 2 * 0.014) * scale
      for (const offset of [0, 0.65]) {
        c.strokeStyle = offset ? '#dfd5b840' : '#05070875'
        c.lineWidth = 0.55
        c.beginPath()
        c.arc(x * scale, -y * scale + offset, radius, start, start + sweep)
        c.stroke()
      }
    }
  }
  plate(-416, 10, 62, 'N72AK')
  plate(-298, 186, 84, 'NO SMOKING')
  legend(-375, 80, 'CARB HEAT')
  plate(ignition[0] * scale, 186, 64, 'VFR ONLY')
  plate(102, 184, 64, 'NO SPINS')
  legend(428, 93, 'MIXTURE')
  legend(-403, 200, 'PRIMER')
  legend(408, 200, 'CABIN HEAT')
  legend(402, -34, 'TRIM', 11)
  c.fillStyle = '#0c0e0d'
  c.fillRect(394, -25, 15, 82)
  for (let j = -4; j <= 4; j++) {
    c.fillStyle = j ? ivory : '#83ce87'
    // Same zero and full-scale travel as the moving trim index in gauges.ts.
    c.fillRect(415, (0.008 + j * 0.007) * scale - 1, j % 2 ? 7 : 12, 2)
  }
  legend(437, -26, 'UP', 10)
  legend(437, 10.5, '0', 10, '#83ce87')
  legend(438, 47, 'DN', 10)
  for (const [i, label] of ['BATT', 'ALT', 'NAV', 'LAND', 'STROBE', 'PITOT'].entries()) {
    const x = (i < 3 ? i - 5 : i) * 65
    legend(x, 104, label)
    legend(x - 28, 128, 'ON', 9)
    legend(x - 28, 176, 'OFF', 9)
  }
  const geometry = new T.ShapeGeometry(
    new T.Shape(
      [...edge, [0.39, top - height], [-0.39, top - height]].map(([x, y]) => new T.Vector2(x, y)),
    ),
  )
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, uv.getX(i) / width + 0.5, 1 - ((top - uv.getY(i)) * scale) / 368)
  return { geometry, map: texture(c), roughnessMap: new T.CanvasTexture(finish.canvas) }
}

// Wrinkle-finish paint: a tiling relief of small ridges, a few millimetres
// across, that only shows where light grazes the panel.
function crinkle() {
  const size = 256
  const c = canvas(size)
  const rng = random(711)
  c.fillStyle = '#808080'
  c.fillRect(0, 0, size, size)
  c.lineCap = 'round'
  for (let i = 0; i < 1500; i++) {
    const x = rng() * size,
      y = rng() * size,
      a = rng() * Math.PI,
      l = 4 + rng() * 9,
      bend = (rng() - 0.5) * l
    const dx = Math.cos(a) * l,
      dy = Math.sin(a) * l
    // Repeat a ridge across the tile edge it crosses, so the tiling is seamless.
    const wraps = [[0, 0]]
    if (x < 14) wraps.push([size, 0])
    if (x > size - 14) wraps.push([-size, 0])
    if (y < 14) wraps.push([0, size])
    if (y > size - 14) wraps.push([0, -size])
    for (const [ox, oy] of wraps) {
      for (const [shift, color] of [[1, '#5a5a5a'], [0, '#b0b0b0']] as const) {
        c.strokeStyle = color
        c.lineWidth = 1.3
        c.beginPath()
        c.moveTo(x + ox + shift, y + oy + shift)
        c.quadraticCurveTo(x + ox + dx / 2 - dy * bend * 0.05 + shift, y + oy + dy / 2 + dx * bend * 0.05 + shift, x + ox + dx + shift, y + oy + dy + shift)
        c.stroke()
      }
    }
  }
  return normalMapFromCanvas(c, 0.55, true, [width / 0.078, height / 0.078])
}

function compass(parent: T.Group, m: Finishes, label: Placard) {
  const housing = group(parent, 0.165, 0.557, -0.666)
  block(housing, m.seal, 0, -0.052, 0, 0.1, 0.02, 0.06)
  block(housing, m.rim, 0, -0.043, 0, 0.121, 0.01, 0.073, 0.0025)
  for (const x of [-0.052, 0.052]) rod(housing, m.metal, [x, -0.04, 0], [x, -0.036, 0], 0.004, 0.004, 6)
  knob(housing, m.pad, [0, 0, -0.04], [0, 0, 0.038], 0.042, 0.048, 0.007)
  mesh(housing, new T.TorusGeometry(0.041, 0.005, 8, 36), m.rim, 0, 0, 0.038)
  box(housing, m.metal, 0, 0, 0.04, 0.074, 0.035, 0.003)
  box(housing, m.seal, 0, 0, 0.042, 0.072, 0.033, 0.002)
  // The correction slip sits in a folded bracket beside the wet compass.
  const clip = group(housing, 0.116, -0.02, 0.021)
  clip.rotation.set(-0.39, 0.025, 0.024)
  block(clip, m.rim, 0, 0, 0, 0.108, 0.05, 0.006, 0.002)
  label(clip, 'deviation', 0.102, 0.043, 0, 0, 0.0035)
  for (const x of [-0.05, 0.05]) box(clip, m.metal, x, 0, 0.004, 0.003, 0.046, 0.002)
  for (const y of [-0.028, 0.028])
    for (const x of [-0.02, 0.02]) rod(housing, m.metal, [x, y, 0.037], [x, y, 0.042], 0.0035, 0.0025, 8)
  const c = canvas(1024, 48)
  c.fillStyle = '#101518'
  c.fillRect(0, 0, 1024, 48)
  c.font = 'bold 26px sans-serif'
  c.textAlign = 'center'
  c.fillStyle = '#fff2cb'
  // A wet compass is read off the rim of a card that stays pointing north, on its side nearest the
  // pilot, so its numbers run backwards: heading north, 3 (030°) shows left of N and 33 right.
  for (let i = 0; i <= 72; i++) {
    const x = ((72 - i) * 1024) / 72
    c.fillRect(x - 1, 1, 2, i % 2 ? 6 : 11)
    if (!(i % 6)) c.fillText('NESW'[(i / 18) % 4] ?? String(i / 2), x, 39)
  }
  const map = texture(c)
  map.wrapS = T.RepeatWrapping
  map.repeat.x = 0.12
  const card = mesh(
    parent,
    new T.PlaneGeometry(0.069, 0.029),
    new T.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xaaaaaa, fog: false }),
  )
  card.position.copy(housing.position)
  card.position.z += 0.044
  box(housing, m.red, 0, 0.013, 0.045, 0.002, 0.013, 0.002)
  return (heading: number) => {
    map.offset.x = -heading / (2 * Math.PI) - 0.06
  }
}

// Straight-sided diamond cuts. Split the faces for crisp light changes as
// the pilot moves, keeping the whole collar in the knob's existing paint.
function knurl(part: T.Group, paint: T.Material, z: number, length: number, base: number, end: number) {
  const teeth = 20
  const grip = loft(part, paint, 7, teeth * 2 + 1, (i, j) => {
    const a = -j * Math.PI / teeth
    const r = T.MathUtils.lerp(base, end, i / 6) + ((i + j) % 2 ? 0.0012 : 0)
    return [r * Math.cos(a), r * Math.sin(a), z + length * i / 6, i / 6, j / (2 * teeth)]
  })
  const smooth = grip.geometry
  grip.geometry = smooth.toNonIndexed()
  smooth.dispose()
  grip.geometry.computeVertexNormals()
}

// Turned profiles run from the panel out toward the pilot, then in toward
// the bore. The different slopes pick up the skylight as the head moves.
function turned(section: [number, number][], segments: number) {
  return new T.LatheGeometry(section.map(([r, z]) => new T.Vector2(r, z)), segments).rotateX(Math.PI / 2)
}

function mountInstruments(front: T.Group, m: Finishes) {
  const a = flange - 0.001, b = screwOffset
  const plate = new T.Shape()
  plate.moveTo(-b, a)
  plate.lineTo(b, a).quadraticCurveTo(a, a, a, b)
  plate.lineTo(a, -b).quadraticCurveTo(a, -a, b, -a)
  plate.lineTo(-b, -a).quadraticCurveTo(-a, -a, -a, -b)
  plate.lineTo(-a, b).quadraticCurveTo(-a, a, -b, a)
  // The seal in gauges.ts covers the centre. Keep the plate behind the
  // face, and the retaining lip clear of the scale and setting knobs.
  const mount = new T.ExtrudeGeometry(plate, {
    curveSegments: 2, depth: 0.0016, bevelSegments: 1, bevelSize: 0.001, bevelThickness: 0.0008,
  })
  const bezel = turned([
    [0.056, 0.003], [0.056, 0.006], [0.0535, 0.008],
    [0.053, 0.0128], [0.0515, 0.0145], [0.048, 0.0145],
    [0.0465, 0.013], [0.0465, 0.011],
  ], 48)
  const screw = turned([[0.0047, 0.0034], [0.0045, 0.0046], [0.0034, 0.0053], [0, 0.0055]], 10)
  for (const x of centers) {
    mesh(front, mount, m.rim, x, 0, 0.001)
    mesh(front, bezel, m.rim, x)
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      const u = x + s * b, v = t * b
      mesh(front, screw, m.metal, u, v)
      box(front, m.seal, u, v, 0.0055, 0.007, 0.0014, 0.0004).rotation.z = u * 150 + v * 17
    }
  }
}

export function instrumentPanel(
  parent: T.Group,
  fixed: T.Group,
  m: Finishes,
  controls: CockpitControls,
  label: Placard,
) {
  const panel = group(parent, 0, 0.449, -0.565)
  panel.rotation.x = -0.39
  // The board and everything bolted to it is one stiff piece: a hard crash moves it whole
  // (airframe/damage.ts). The compass stands on it, placed in the airplane's own axes.
  panel.name = 'Instrument panel'
  const front = group(panel), stand = group(panel)
  stand.quaternion.copy(panel.quaternion).invert()
  stand.position.copy(panel.position).negate().applyQuaternion(stand.quaternion)
  const { geometry, map, roughnessMap } = fascia()
  mesh(
    front,
    geometry,
    new T.MeshStandardMaterial({
      map,
      roughnessMap,
      roughness: 1,
      metalness: 0,
      normalMap: crinkle(),
      normalScale: new T.Vector2(0.68, 0.68),
      envMap: m.tube.envMap,
      envMapIntensity: 0.76,
      fog: false,
    }),
  )
  const update = gauges(panel, front, m)
  mountInstruments(front, m)
  const direction = compass(stand, m, label)
  // Key switch: the panel's one polished, thumb-worn ring around a red key.
  // The key turns clockwise OFF, R, L, BOTH and springs back from START.
  const [kx, ky] = ignition
  label(front, 'ignition', 0.06, 0.06, kx, ky, 0.0012)
  rod(front, m.rim, [kx, ky, 0], [kx, ky, 0.0055], 0.0128, 0.0122, 24)
  mesh(front, new T.TorusGeometry(0.0127, 0.0023, 8, 32), m.metal, kx, ky, 0.0055)
  rod(front, m.seal, [kx, ky, 0.0055], [kx, ky, 0.0068], 0.0098, 0.0098, 24)
  const mags = group(panel, kx, ky, 0.0068)
  rod(mags, m.metal, [0, 0, 0], [0, 0, 0.007], 0.0032, 0.0028, 8)
  // Seen from the seat the key's depth hides its lower end, so the setting
  // reads from the white index on the plug and the white tip of the head.
  box(mags, m.stitch, 0, 0.0072, 0.0004, 0.0022, 0.005, 0.0008)
  block(mags, m.red, 0, 0.0025, 0.011, 0.005, 0.017, 0.009, 0.0012)
  box(mags, m.stitch, 0, 0.0105, 0.011, 0.0052, 0.0014, 0.0068)
  controls.bind('mags', mags, [0, 0, 0.012], 0.022, (s) => {
    mags.rotation.z = magnetoAngles[s.mags]
  })
  // Rolled coaming and a thin stitched welt follow the curved panel edge.
  const lip = new T.CatmullRomCurve3(edge.map(([x, y]) => new T.Vector3(x, y, 0.003)))
  mesh(front, new T.TubeGeometry(lip, 70, 0.009, 10), m.pad)
  mesh(front, new T.TubeGeometry(lip, 70, 0.001, 6), m.stitch, 0, 0.002, 0.008)
  for (let i = 0; i < 60; i++) {
    const t = i / 60
    const { x, y } = lip.getPointAt(t)
    const [dx, dy] = lip.getTangentAt(t).toArray()
    box(front, m.stitch, x, y - 0.002, 0.012, 0.008, 0.0012, 0.0008).rotation.z = Math.atan2(dy, dx)
  }
  const deck = new T.BufferGeometry()
  const points: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  for (let i = 0; i <= 70; i++) {
    const { x, y } = lip.getPoint(i / 70)
    points.push(x, y, 0, x, 0.079 - x * x * 0.6, -0.332)
    uv.push(i / 70, 0, i / 70, 1)
    const a = 2 * i
    if (i) indices.push(a - 2, a, a + 1, a - 2, a + 1, a - 1)
  }
  deck.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  deck.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  deck.setIndex(indices)
  deck.computeVertexNormals()
  // The dash is part of the airframe, from the panel's edge to the firewall.
  const dash = mesh(fixed, deck, m.pad)
  dash.position.copy(panel.position)
  dash.rotation.copy(panel.rotation)
  // A folded lower edge, circuit breaker bank and small friction collars.
  box(front, m.rim, 0, -0.21, 0.004, 0.768, 0.012, 0.015)
  box(front, m.pad, 0, -0.177, 0.003, 0.55, 0.05, 0.006)
  // Push-to-reset breakers: pale buttons that stand in turned collars, each with its rating stamped
  // on the cap. Caps and strip are one sheet, so a cap wears the part of the print it stands over.
  const w = 2048, h = 186, px = w / 0.55
  const fuses = canvas(w, h)
  const enamel = fuses.createLinearGradient(0, 0, 0, h)
  enamel.addColorStop(0, '#565954')
  enamel.addColorStop(1, '#434641')
  fuses.fillStyle = enamel
  fuses.fillRect(0, 0, w, h)
  const rng = random(88)
  for (let i = 0; i < 5000; i++) {
    fuses.fillStyle = i % 2 ? '#ffffff0a' : '#00000018'
    fuses.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1)
  }
  // Paint rubbed off along the folded edges.
  for (let i = 0; i < 260; i++) {
    fuses.fillStyle = i % 3 ? '#0000003c' : '#b5b0a37a'
    fuses.fillRect(rng() * w, i % 2 ? rng() ** 3 * 9 : h - rng() ** 3 * 9, rng() * 22, 1 + rng())
  }
  fuses.textAlign = 'center'
  fuses.textBaseline = 'middle'
  const labels = ['FIELD', 'MAIN', 'NAV', 'COM', 'GPS', 'INT', 'INST', 'CABIN', 'LDG', 'STB', 'PITOT', 'AUX', 'SPARE']
  const amps = [5, 25, 5, 5, 3, 5, 5, 5, 10, 5, 10, 5, 5]
  const capY = 0.0065, cap = 0.0068 // over the strip's middle, and the button's radius, m
  for (const [i, name] of labels.entries()) {
    const x = w / 2 + (i - 6) * 0.041 * px, y = h / 2 + capY * px
    fuses.fillStyle = ivory
    fuses.font = 'bold 27px sans-serif'
    fuses.fillText(name, x, 31, 138)
    // Dirt gathers in a thin ring round the collar.
    const ring = fuses.createRadialGradient(x, y, 36, x, y, 52)
    ring.addColorStop(0, '#0b0a08c0')
    ring.addColorStop(1, '#0b0a0800')
    fuses.fillStyle = ring
    fuses.fillRect(x - 52, y - 52, 104, 104)
    const face = fuses.createRadialGradient(x - 5, y - 6, 2, x, y, 28)
    face.addColorStop(0, '#e2dfd3')
    face.addColorStop(0.8, '#cfcbbd')
    face.addColorStop(1, '#a39e90')
    fuses.fillStyle = face
    fuses.beginPath()
    fuses.arc(x, y, 30, 0, 2 * Math.PI)
    fuses.fill()
    fuses.fillStyle = '#211f1b'
    fuses.font = 'bold 28px sans-serif'
    fuses.fillText(String(amps[i]), x, y + 1, 36)
  }
  const strip = new T.MeshStandardMaterial({ map: texture(fuses), roughness: 0.62, envMap: m.tube.envMap, envMapIntensity: 0.54, fog: false })
  mesh(front, new T.PlaneGeometry(0.55, 0.05), strip, 0, -0.177, 0.0065)
  for (let i = -6; i <= 6; i++) {
    const x = i * 0.041, y = -0.177 - capY
    mesh(front, turned([[0.0105, 0], [0.0105, 0.0022], [0.0096, 0.0032], [0.0082, 0.0032], [0.0076, 0.0024], [0.0076, 0.001]], 20), m.metal, x, y, 0.0065)
    // The button: a moulded barrel with a rolled edge, and its printed top.
    const g = turned([[cap, 0], [cap, 0.0052], [cap * 0.93, 0.0062], [cap * 0.8, 0.0066], [0, 0.0067]], 18)
    const { position, uv } = g.attributes
    for (let k = 0; k < uv.count; k++) uv.setXY(k, 0.5 + (x + position.getX(k)) / 0.55, 0.5 + (position.getY(k) - capY) / 0.05)
    mesh(front, g, strip, x, y, 0.0065)
  }
  // The split master (red BATT and ALT), then the lights and pitot heat, as labelled.
  const switches = {
    [-5]: 'master',
    [-4]: 'alternator',
    [-3]: 'navLights',
    3: 'landingLight',
    4: 'strobe',
    5: 'pitotHeat',
  } as const
  const washer = turned([
    [0.013, 0], [0.013, 0.0028], [0.0122, 0.0036], [0.008, 0.0036],
  ], 20)
  const socket = turned([
    [0.007, 0.0105], [0.0065, 0.012], [0.005, 0.012], [0.004, 0.011],
  ], 16)
  for (const i of [-5, -4, -3, 3, 4, 5] as const) {
    const x = i * 0.0495
    mesh(front, washer, m.rim, x, -0.113)
    rod(front, m.metal, [x, -0.113, 0.0035], [x, -0.113, 0.011], 0.0105, 0.009, 6).rotateY(i * 0.37)
    mesh(front, socket, m.seal, x, -0.113)
    for (const sign of [-1, 1])
      rod(
        front,
        m.rim,
        [x + sign * 0.017, -0.113, 0],
        [x + sign * 0.017, -0.113, 0.003],
        0.0025,
        0.002,
        8,
      )
    const key = switches[i]
    const toggle = group(panel, x, -0.113, 0.01)
    rod(toggle, m.metal, [0, 0, 0], [0, 0, 0.029], 0.003, 0.004, 14)
    mesh(toggle, new T.SphereGeometry(0.005, 20, 12), i < -3 ? m.red : m.metal, 0, 0, 0.029).scale.z = 1.2
    controls.bind(key, toggle, [0, 0, 0.023], 0.01, (s) => {
      toggle.rotation.x = s[key] ? -0.64 : 0.64
    })
  }
  for (const side of [-1, 1]) {
    const x = side * 0.326,
      y = -0.116
    mesh(front, turned([
      [0.022, 0], [0.022, 0.0035], [0.019, 0.005], [0.018, 0.0125],
      [0.0165, 0.014], [0.0105, 0.014], [0.009, 0.0125],
    ], 24), m.metal, x, y)
    rod(front, m.seal, [x, y, 0.009], [x, y, 0.0135], 0.01, 0.01, 24)
    const pull = group(panel, x, y)
    // Leave enough stem inside the panel for the full pull.
    rod(pull, m.metal, [0, 0, -0.04], [0, 0, 0.044], 0.007)
    const grip = side < 0 ? m.seal : m.red
    rod(pull, grip, [0, 0, 0.04], [0, 0, 0.066], 0.018, 0.0215, 32)
    knurl(pull, grip, 0.044, 0.022, 0.0187, 0.0218)
    // Moulded in one: a rolled rim, a shallow dish and a ring filled with paint round the middle.
    mesh(pull, turned([
      [0.0205, 0.0655], [0.0222, 0.0662], [0.0229, 0.0674], [0.0229, 0.0686], [0.022, 0.07], [0.0205, 0.0703], [0.0186, 0.0698], [0.0135, 0.0692], [0, 0.0692],
    ], 40), grip)
    mesh(pull, new T.RingGeometry(0.0092, 0.0118, 40), m.stitch, 0, 0, 0.0694)
    if (side > 0) knob(pull, m.metal, [0, 0, 0.069], [0, 0, 0.0755], 0.0058, 0.0054)
    else {
      for (const sign of [-1, 1]) box(pull, m.stitch, sign * 0.004, 0, 0.0692, 0.0018, 0.01, 0.0008)
      box(pull, m.stitch, 0, 0, 0.0692, 0.008, 0.002, 0.0008)
    }
    controls.bind(side < 0 ? 'carbHeat' : 'mixture', pull, [0, 0, 0.06], 0.024, (s) => {
      pull.position.z = 0.045 * (side < 0 ? Number(s.carbHeat) : 1 - s.mixture)
    })
    const key = side < 0 ? 'primer' : 'cabinHeat'
    const plunger = group(panel, side * 0.304, -0.183)
    const u = plunger.position.x
    knob(front, m.rim, [u, -0.183, 0], [u, -0.183, 0.014], 0.016)
    rod(plunger, m.metal, [0, 0, -0.03], [0, 0, 0.032], 0.006)
    knob(plunger, side < 0 ? m.metal : m.seal, [0, 0, 0.023], [0, 0, 0.0385], 0.011, 0.016, 0.002)
    if (side < 0) {
      knurl(plunger, m.metal, 0.026, 0.011, 0.0122, 0.0159)
      box(plunger, m.rim, 0, 0.009, 0.039, 0.002, 0.008, 0.0008)
    }
    controls.bind(key, plunger, [0, 0, 0.033], 0.016, (s) => {
      plunger.position.z = s[key] ? 0.038 : 0
    })
  }
  front.name = 'Panel board'
  bake(front, true)
  return (p: Plane, systems: Readout, trimPosition: number) => {
    update(p, systems, trimPosition)
    direction(p.heading)
  }
}
