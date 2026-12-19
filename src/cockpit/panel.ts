import * as T from 'three'
import { box, group, mesh, rod, sphere } from '../shapes'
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

function fascia() {
  const c = canvas(2048, 736)
  c.scale(2, 2)
  const rng = random(525)
  const scale = 1024 / width
  c.translate(512, top * scale)
  const shade = c.createLinearGradient(0, -70, 0, 270)
  shade.addColorStop(0, '#171817')
  shade.addColorStop(0.12, '#272927')
  shade.addColorStop(0.57, '#232523')
  shade.addColorStop(1, '#1a1b1a')
  c.fillStyle = shade
  c.fillRect(-512, -88, 1024, 368)
  for (let i = 0; i < 9000; i++) {
    c.fillStyle = i % 2 ? '#ffffff0c' : '#0000001c'
    c.fillRect(rng() * 1024 - 512, rng() * 368 - 72, rng() * 2, 1)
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
    const ao = c.createRadialGradient(x, 4, 58, x, 4, 86)
    ao.addColorStop(0, '#020303f2')
    ao.addColorStop(1, '#03030300')
    c.fillStyle = ao
    c.fillRect(x - 86, -82, 172, 172)
    // The chamfered lip of each dial well catches the sky on its upper edge.
    const r = 0.0565 * scale
    const lip = c.createLinearGradient(x, -r, x, r)
    lip.addColorStop(0, '#8a877b66')
    lip.addColorStop(0.45, '#3a3a3522')
    lip.addColorStop(1, '#00000088')
    c.strokeStyle = lip
    c.lineWidth = 2.2
    c.beginPath()
    c.arc(x, 0, r, 0, 2 * Math.PI)
    c.stroke()
  }
  // Contact under the panel hardware stays in the fascia texture, even
  // when a few millimetres round a collar fit inside a single shadow texel.
  function contact(x: number, y: number, radius: number) {
    const u = x * scale,
      v = -y * scale,
      r = radius * scale
    const ao = c.createRadialGradient(u, v, r * 0.74, u, v, r + 9)
    ao.addColorStop(0, '#050403c4')
    ao.addColorStop(1, '#06050300')
    c.fillStyle = ao
    c.fillRect(u - r - 9, v - r - 9, 2 * r + 18, 2 * r + 18)
  }
  for (const x of centers)
    for (const s of [-1, 1]) for (const t of [-1, 1]) contact(x + s * 0.046, t * 0.046, 0.0046)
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
  legend(408, -34, 'TRIM', 11)
  c.fillStyle = '#0c0e0d'
  c.fillRect(405, -25, 15, 82)
  for (let j = -4; j <= 4; j++) {
    c.fillStyle = j ? ivory : '#83ce87'
    // Same zero and full-scale travel as the moving trim index in gauges.ts.
    c.fillRect(427, (0.008 + j * 0.007) * scale - 1, j % 2 ? 7 : 12, 2)
  }
  legend(451, -14, 'UP', 10)
  legend(451, 10, '0', 10, '#83ce87')
  legend(450, 46, 'DN', 11)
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
  return { geometry, map: texture(c) }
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
  return normalMapFromCanvas(c, 0.35, true, [width / 0.036, height / 0.036])
}

function compass(parent: T.Group, fixed: T.Group, m: Finishes, label: Placard) {
  const housing = group(fixed, 0.165, 0.557, -0.666)
  box(housing, m.seal, 0, -0.052, 0, 0.1, 0.02, 0.06)
  box(housing, m.rim, 0, -0.043, 0, 0.121, 0.01, 0.073)
  for (const x of [-0.052, 0.052]) rod(housing, m.metal, [x, -0.04, 0], [x, -0.036, 0], 0.004, 0.004, 6)
  rod(housing, m.pad, [0, 0, -0.04], [0, 0, 0.038], 0.042, 0.048, 32)
  mesh(housing, new T.TorusGeometry(0.041, 0.005, 8, 36), m.rim, 0, 0, 0.038)
  box(housing, m.metal, 0, 0, 0.04, 0.074, 0.035, 0.003)
  box(housing, m.seal, 0, 0, 0.042, 0.072, 0.033, 0.002)
  // The correction slip sits in a folded bracket beside the wet compass.
  const clip = group(housing, 0.102, -0.027, 0.021)
  clip.rotation.set(-0.39, 0.025, 0.024)
  box(clip, m.rim, 0, 0, 0, 0.108, 0.05, 0.006)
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

export function instrumentPanel(
  parent: T.Group,
  fixed: T.Group,
  m: Finishes,
  controls: CockpitControls,
  label: Placard,
) {
  const panel = group(parent, 0, 0.449, -0.565)
  panel.rotation.x = -0.39
  const front = group(fixed)
  front.position.copy(panel.position)
  front.rotation.copy(panel.rotation)
  const { geometry, map } = fascia()
  const fasciaMesh = mesh(
    front,
    geometry,
    new T.MeshStandardMaterial({
      map,
      roughnessMap: m.tube.roughnessMap,
      roughness: 1,
      metalness: 0,
      normalMap: crinkle(),
      normalScale: new T.Vector2(0.35, 0.35),
      envMap: m.tube.envMap,
      envMapIntensity: 0.4,
      fog: false,
    }),
  )
  fasciaMesh.material.userData.convexOccluder = true
  const update = gauges(panel, front, m)
  // A machined rebate around the existing lens. Its inner edge stays
  // outside the 46 mm dial radius, including the two setting knobs.
  const rebate = [
    [0.056, 0.001], [0.055, 0.008], [0.052, 0.0145],
    [0.048, 0.0145], [0.0465, 0.013], [0.0465, 0.011],
  ].map(([radius, depth]) => new T.Vector2(radius, depth))
  for (const x of centers)
    mesh(front, new T.LatheGeometry(rebate, 48).rotateX(Math.PI / 2), m.rim, x)
  const direction = compass(parent, fixed, m, label)
  // Black-oxide instrument screws stay quieter than the needles they hold.
  const screw = (x: number, y: number) => {
    rod(front, m.rim, [x, y, 0], [x, y, 0.0024], 0.0046, 0.0036, 10)
    box(front, m.seal, x, y, 0.0026, 0.006, 0.0013, 0.0006).rotation.z = x * 150 + y * 17
  }
  for (const x of centers)
    for (const s of [-1, 1]) for (const t of [-1, 1]) screw(x + s * 0.046, t * 0.046)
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
  box(mags, m.red, 0, 0.0025, 0.011, 0.005, 0.017, 0.009)
  box(mags, m.stitch, 0, 0.0105, 0.011, 0.0054, 0.0018, 0.0075)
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
  mesh(front, deck, m.pad)
  // A folded lower edge, circuit breaker bank and small friction collars.
  box(front, m.rim, 0, -0.21, 0.004, 0.768, 0.012, 0.015)
  box(front, m.pad, 0, -0.177, 0.003, 0.55, 0.05, 0.006)
  // Push-to-reset breakers: flush buttons with their amp rating screened
  // beneath, plainly not switches.
  const fuses = canvas(1536, 144)
  fuses.fillStyle = '#1e1f1d'
  fuses.fillRect(0, 0, 1536, 144)
  fuses.fillStyle = '#4a473f'
  fuses.fillRect(10, 140, 1516, 1)
  fuses.textAlign = 'center'
  fuses.textBaseline = 'middle'
  const labels = [
    'FIELD',
    'MAIN',
    'NAV',
    'COM',
    'GPS',
    'INT',
    'INST',
    'CABIN',
    'LDG',
    'STB',
    'PITOT',
    'AUX',
    'SPARE',
  ]
  const amps = [5, 25, 5, 5, 3, 5, 5, 5, 10, 5, 10, 5, 5]
  for (const [i, name] of labels.entries()) {
    const x = 768 + (((i - 6) * 0.041) / 0.55) * 1536
    fuses.fillStyle = ivory
    fuses.font = 'bold 19px sans-serif'
    fuses.fillText(name, x, 24)
    fuses.font = 'bold 17px sans-serif'
    fuses.fillText(String(amps[i]), x, 120)
    const well = fuses.createRadialGradient(x, 72, 14, x, 72, 30)
    well.addColorStop(0, '#060605')
    well.addColorStop(1, '#06060500')
    fuses.fillStyle = well
    fuses.beginPath()
    fuses.arc(x, 72, 30, 0, 2 * Math.PI)
    fuses.fill()
  }
  mesh(
    front,
    new T.PlaneGeometry(0.55, 0.05),
    new T.MeshStandardMaterial({ map: texture(fuses), fog: false }),
    0,
    -0.177,
    0.0065,
  )
  for (let i = -6; i <= 6; i++) {
    const x = i * 0.041
    rod(front, m.rim, [x, -0.176, 0.006], [x, -0.176, 0.0085], 0.0085, 0.0085, 6)
    rod(front, m.pad, [x, -0.176, 0.0085], [x, -0.176, 0.0125], 0.0043, 0.0041, 12)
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
  for (const i of [-5, -4, -3, 3, 4, 5] as const) {
    const x = i * 0.0495
    rod(front, m.rim, [x, -0.113, 0], [x, -0.113, 0.005], 0.013)
    rod(front, m.metal, [x, -0.113, 0.005], [x, -0.113, 0.011], 0.01, 0.009, 6)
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
    rod(toggle, m.metal, [0, 0, 0], [0, 0, 0.029], 0.003, 0.004)
    sphere(toggle, i < -3 ? m.red : m.metal, 0, 0, 0.029, 0.005, 0.005, 0.006)
    controls.bind(key, toggle, [0, 0, 0.023], 0.01, (s) => {
      toggle.rotation.x = s[key] ? -0.64 : 0.64
    })
  }
  for (const side of [-1, 1]) {
    const x = side * 0.326,
      y = -0.116
    rod(front, m.metal, [x, y, 0], [x, y, 0.014], 0.022, 0.018, 16)
    const knob = group(panel, x, y)
    // Leave enough stem inside the panel for the full pull.
    rod(knob, m.metal, [0, 0, -0.04], [0, 0, 0.044], 0.007)
    const grip = side < 0 ? m.seal : m.red
    rod(knob, grip, [0, 0, 0.04], [0, 0, 0.066], 0.018, 0.0215, 32)
    knurl(knob, grip, 0.044, 0.022, 0.0187, 0.0218)
    rod(knob, grip, [0, 0, 0.066], [0, 0, 0.069], 0.023, 0.0225, 32)
    rod(knob, m.stitch, [0, 0, 0.069], [0, 0, 0.07], 0.012)
    rod(knob, side < 0 ? m.seal : m.red, [0, 0, 0.07], [0, 0, 0.071], 0.009)
    const cap = side < 0 ? m.stitch : m.metal
    if (side > 0) {
      rod(knob, cap, [0, 0, 0.071], [0, 0, 0.076], 0.006, 0.005, 16)
    } else {
      for (const sign of [-1, 1]) box(knob, cap, sign * 0.004, 0, 0.071, 0.0018, 0.01, 0.001)
      box(knob, cap, 0, 0, 0.071, 0.008, 0.002, 0.001)
    }
    controls.bind(side < 0 ? 'carbHeat' : 'mixture', knob, [0, 0, 0.06], 0.024, (s) => {
      knob.position.z = 0.045 * (side < 0 ? Number(s.carbHeat) : 1 - s.mixture)
    })
    const key = side < 0 ? 'primer' : 'cabinHeat'
    const plunger = group(panel, side * 0.304, -0.183)
    const u = plunger.position.x
    rod(front, m.rim, [u, -0.183, 0], [u, -0.183, 0.014], 0.016)
    rod(plunger, m.metal, [0, 0, -0.03], [0, 0, 0.032], 0.006)
    rod(plunger, side < 0 ? m.metal : m.seal, [0, 0, 0.023], [0, 0, 0.038], 0.011, 0.016, 16)
    if (side < 0) {
      knurl(plunger, m.metal, 0.026, 0.011, 0.0122, 0.0159)
      rod(plunger, m.metal, [0, 0, 0.038], [0, 0, 0.039], 0.016, 0.014, 24)
      box(plunger, m.rim, 0, 0.009, 0.039, 0.002, 0.008, 0.0008)
    }
    controls.bind(key, plunger, [0, 0, 0.033], 0.016, (s) => {
      plunger.position.z = s[key] ? 0.038 : 0
    })
  }
  return (p: Plane, systems: Readout, trimPosition: number) => {
    update(p, systems, trimPosition)
    direction(p.heading)
  }
}
