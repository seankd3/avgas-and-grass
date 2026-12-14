import * as T from 'three'
import { box, group, mesh, rod, sphere } from '../shapes'
import { centers, gauges } from '../gauges'
import { random } from '../land'
import type { Plane } from '../flight'
import type { Readout } from '../systems'
import type { Placard } from './placards'
import type { CockpitControls } from './interaction'
import { canvas, texture, type Finishes } from './materials'

const width = 0.78
const top = 0.066
const height = 0.28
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

function fascia() {
  const c = canvas(2048, 736)
  c.scale(2, 2)
  const rng = random(525)
  const scale = 1024 / width
  c.translate(512, top * scale)
  const shade = c.createLinearGradient(0, -70, 0, 270)
  shade.addColorStop(0, '#262827')
  shade.addColorStop(0.12, '#747570')
  shade.addColorStop(0.57, '#585955')
  shade.addColorStop(1, '#353631')
  c.fillStyle = shade
  c.fillRect(-512, -88, 1024, 368)
  for (let i = 0; i < 47000; i++) {
    c.fillStyle = i % 2 ? '#ffffff19' : '#19100a39'
    c.fillRect(rng() * 1024 - 512, rng() * 368 - 72, rng() * 2, 1)
  }
  // Rubbed-through enamel and exposed aluminium around the folded edges.
  for (let i = 0; i < 720; i++) {
    const [x, y] = edge[Math.floor(rng() * edge.length)]
    c.fillStyle = i % 3 ? '#29262087' : '#d6c8a796'
    c.fillRect(x * scale + rng() * 78 - 39, -y * scale + rng() ** 2 * 23, rng() * 9, rng() * 2)
  }
  for (let i = 0; i < 400; i++) {
    c.save()
    c.translate(rng() * 1024 - 512, rng() * 270 - 71)
    c.rotate(rng() * Math.PI)
    c.fillStyle = i % 3 ? '#e1d9c451' : '#221c1969'
    c.fillRect(0, 0, rng() ** 4 * 33, 0.8)
    c.restore()
  }
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  function plate(x: number, y: number, w: number, label: string, color = '#f3edda') {
    c.fillStyle = '#19191995'
    c.fillRect(x - w / 2, y - 8, w + 1, 21)
    c.fillStyle = '#171918'
    c.fillRect(x - w / 2, y - 10, w, 20)
    c.lineWidth = 0.65
    c.strokeStyle = '#a99974'
    c.strokeRect(x - w / 2 + 1, y - 9, w - 2, 18)
    c.fillStyle = color
    c.font = 'bold 13px sans-serif'
    c.fillText(label, x, y, w - 6)
  }
  for (const center of centers) {
    const x = center * scale
    const ao = c.createRadialGradient(x, 4, 58, x, 4, 86)
    ao.addColorStop(0, '#040606ef')
    ao.addColorStop(1, '#08070800')
    c.fillStyle = ao
    c.fillRect(x - 86, -82, 172, 172)
  }
  // Contact under the panel hardware stays in the fascia texture, even
  // when a few millimetres round a collar fit inside a single shadow texel.
  function contact(x: number, y: number, radius: number) {
    const u = x * scale,
      v = -y * scale,
      r = radius * scale
    const ao = c.createRadialGradient(u, v, r * 0.74, u, v, r + 9)
    ao.addColorStop(0, '#090705bb')
    ao.addColorStop(1, '#0c090600')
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
  plate(-416, 10, 74, 'N72AK')
  plate(-429, 41, 96, 'NO SMOKING', '#ffb675')
  plate(-429, 93, 89, 'CARB HEAT')
  plate(-103, 184, 83, 'VFR ONLY')
  plate(102, 184, 86, 'NO SPINS', '#ffc580')
  plate(428, 93, 88, 'MIXTURE')
  plate(-403, 200, 76, 'PRIMER')
  plate(408, 200, 90, 'CABIN HEAT')
  plate(403, -31, 50, 'TRIM')
  c.fillStyle = '#101412'
  c.fillRect(405, -25, 15, 82)
  for (let j = -4; j <= 4; j++) {
    c.fillStyle = j ? '#f4eeda' : '#83ce87'
    c.fillRect(425, j * 10 + 10, j % 2 ? 7 : 12, 2)
  }
  c.font = 'bold 12px sans-serif'
  c.fillText('UP', 445, -12)
  c.fillText('DN', 450, 46)
  for (const [i, label] of ['BATT', 'ALT', 'NAV', 'LAND', 'STROBE', 'PITOT'].entries())
    plate((i < 3 ? i - 5 : i) * 65, 103, 61, label)
  // The pilot can pick out the split master and the lighting group by
  // touch. Their colour stripes follow the two rows of switch legends.
  for (let i = -5; i <= 5; i++) {
    if (Math.abs(i) < 3) continue
    c.fillStyle = i < -3 ? '#bd4c34' : '#d1b583'
    c.fillRect(i * 65 - 30, 114, 60, 3)
    c.fillStyle = '#e6d3ac'
    c.font = 'bold 10px sans-serif'
    c.fillText('ON', i * 65 - 23, 129)
    c.fillText('OFF', i * 65 - 23, 168)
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
  mesh(
    front,
    geometry,
    new T.MeshStandardMaterial({
      map,
      roughnessMap: m.tube.roughnessMap,
      roughness: 0.98,
      metalness: 0.15,
      envMap: m.tube.envMap,
      fog: false,
    }),
  )
  const update = gauges(panel, front, m)
  const direction = compass(parent, fixed, m, label)
  const screw = (x: number, y: number) => {
    rod(front, m.metal, [x, y, 0], [x, y, 0.0024], 0.0046, 0.0036, 10)
    box(front, m.seal, x, y, 0.0026, 0.006, 0.0013, 0.0006).rotation.z = x * 150 + y * 17
  }
  for (const x of centers)
    for (const s of [-1, 1]) for (const t of [-1, 1]) screw(x + s * 0.046, t * 0.046)
  box(front, m.rim, -0.088, -0.098, 0.002, 0.078, 0.047, 0.004)
  label(front, 'identity', 0.075, 0.038, -0.088, -0.098, 0.0045)
  for (const x of [-0.123, -0.053])
    for (const y of [-0.116, -0.08])
      rod(front, m.metal, [x, y, 0.0045], [x, y, 0.0056], 0.002, 0.0015, 7)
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
  const fuses = canvas(1536, 144)
  fuses.fillStyle = '#292824'
  fuses.fillRect(0, 0, 1536, 144)
  fuses.strokeStyle = '#c8af80'
  fuses.strokeRect(4, 4, 1528, 136)
  fuses.font = 'bold 22px sans-serif'
  fuses.textAlign = 'center'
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
  for (const [i, name] of labels.entries()) {
    const x = 768 + (((i - 6) * 0.041) / 0.55) * 1536
    fuses.fillStyle = '#e8d8b4'
    fuses.fillText(name, x, 29)
    fuses.fillStyle = '#10100e'
    fuses.beginPath()
    fuses.arc(x, 72, 37, 0, 2 * Math.PI)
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
    rod(front, m.metal, [x, -0.176, 0.006], [x, -0.176, 0.012], 0.011, 0.01, 6)
    rod(front, m.rim, [x, -0.176, 0.012], [x, -0.176, 0.024], 0.007)
    rod(front, m.stitch, [x, -0.176, 0.024], [x, -0.176, 0.025], 0.004)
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
        m.metal,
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
    rod(knob, side < 0 ? m.seal : m.red, [0, 0, 0.04], [0, 0, 0.069], 0.018, 0.023, 24)
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8
      const dx = Math.cos(a) * 0.021,
        dy = Math.sin(a) * 0.021
      rod(knob, side < 0 ? m.rim : m.red, [0.8 * dx, 0.8 * dy, 0.045], [dx, dy, 0.068], 0.0025, 0.003, 6)
    }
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
    controls.bind(key, plunger, [0, 0, 0.033], 0.016, (s) => {
      plunger.position.z = s[key] ? 0.038 : 0
    })
  }
  return (p: Plane, systems: Readout, trimPosition: number) => {
    update(p, systems, trimPosition)
    direction(p.heading)
  }
}
