import * as T from 'three'
import { bake, box, group, mesh, rod, sphere } from '../shapes'
import { centers, gauges } from '../gauges'
import { random } from '../land'
import type { Plane } from '../flight'
import { canvas, texture, type Finishes } from './materials'

const width = 0.96
const top = 0.066
const height = 0.324
const edge = [
  [-0.48, -0.048],
  [-0.465, -0.016],
  [-0.398, 0.041],
  [-0.36, 0.058],
  [-0.31, top],
  [0.31, top],
  [0.36, 0.058],
  [0.398, 0.041],
  [0.465, -0.016],
  [0.48, -0.048],
]

function fascia() {
  const c = canvas(1024, 352)
  const rng = random(525)
  const scale = 1024 / width
  c.translate(512, top * scale)
  const shade = c.createLinearGradient(0, -70, 0, 270)
  shade.addColorStop(0, '#191d1e')
  shade.addColorStop(0.12, '#6e706c')
  shade.addColorStop(0.57, '#585954')
  shade.addColorStop(1, '#292927')
  c.fillStyle = shade
  c.fillRect(-512, -72, 1024, 352)
  for (let i = 0; i < 47000; i++) {
    c.fillStyle = i % 2 ? '#ffffff19' : '#19100a39'
    c.fillRect(rng() * 1024 - 512, rng() * 352 - 72, rng() * 2, 1)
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
    c.fillStyle = '#1b1d1d'
    c.fillRect(x - w / 2, y - 10, w, 20)
    c.fillStyle = color
    c.font = 'bold 12px monospace'
    c.fillText(label, x, y, w - 6)
  }
  for (const center of centers) {
    const x = center * scale
    const ao = c.createRadialGradient(x, 4, 47, x, 4, 66)
    ao.addColorStop(0, '#040606ef')
    ao.addColorStop(1, '#08070800')
    c.fillStyle = ao
    c.fillRect(x - 66, -62, 132, 132)
  }
  plate(-366, 0, 72, 'N72AK')
  plate(-380, 32, 92, 'NO SMOKING', '#ff9c63')
  plate(-389, 69, 85, 'THROTTLE')
  plate(0, 90, 203, 'VFR ONLY   •   DAY / NIGHT')
  plate(0, 115, 203, 'NO INTENTIONAL SPINS', '#ffc580')
  plate(380, 64, 80, 'FUEL')
  plate(364, -46, 46, 'TRIM')
  c.fillStyle = '#141715'
  c.fillRect(359, -37, 12, 77)
  for (let j = -4; j <= 4; j++) {
    c.fillStyle = j ? '#f4eeda' : '#83ce87'
    c.fillRect(373, j * 9, j % 2 ? 6 : 11, 2)
  }
  c.font = 'bold 11px sans-serif'
  c.fillText('UP', 395, -34)
  c.fillText('DN', 395, 36)
  c.fillText('L', 326, 117)
  c.fillText('R', 432, 117)
  c.fillText('BOTH', 380, 83)
  c.fillStyle = '#ff724f'
  c.fillText('OFF', 380, 169)
  for (const [i, label] of ['BATT', 'ALT', 'NAV', 'LAND', 'STROBE', 'PITOT'].entries())
    plate((i < 3 ? i - 5 : i) * 55, 86, 53, label)
  const geometry = new T.ShapeGeometry(
    new T.Shape(
      [...edge, [0.48, top - height], [-0.48, top - height]].map(([x, y]) => new T.Vector2(x, y)),
    ),
  )
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, uv.getX(i) / width + 0.5, 1 - ((top - uv.getY(i)) * scale) / 352)
  return { geometry, map: texture(c) }
}

function compass(parent: T.Group, fixed: T.Group, m: Finishes) {
  const housing = group(fixed, 0.222, 0.553, -0.644)
  box(housing, m.seal, 0, -0.052, 0, 0.1, 0.02, 0.06)
  box(housing, m.rim, 0, -0.043, 0, 0.121, 0.01, 0.073)
  for (const x of [-0.052, 0.052]) rod(housing, m.metal, [x, -0.04, 0], [x, -0.036, 0], 0.004, 0.004, 6)
  rod(housing, m.pad, [0, 0, -0.04], [0, 0, 0.038], 0.042, 0.048, 32)
  mesh(housing, new T.TorusGeometry(0.041, 0.005, 8, 36), m.rim, 0, 0, 0.038)
  box(housing, m.metal, 0, 0, 0.04, 0.074, 0.035, 0.003)
  box(housing, m.seal, 0, 0, 0.042, 0.072, 0.033, 0.002)
  const c = canvas(1024, 48)
  c.fillStyle = '#101518'
  c.fillRect(0, 0, 1024, 48)
  c.font = 'bold 26px sans-serif'
  c.textAlign = 'center'
  c.fillStyle = '#fff2cb'
  for (let i = 0; i <= 72; i++) {
    const x = (i * 1024) / 72
    c.fillRect(x - 1, 1, 2, i % 2 ? 6 : 11)
    if (!(i % 6)) c.fillText('NESW'[(i / 18) % 4] ?? String(i / 2), x, 39)
  }
  const map = texture(c)
  map.wrapS = T.RepeatWrapping
  map.repeat.x = 0.12
  const card = mesh(parent, new T.PlaneGeometry(0.069, 0.029), new T.MeshBasicMaterial({ map }))
  card.position.copy(housing.position)
  card.position.z += 0.044
  box(housing, m.red, 0, 0.013, 0.045, 0.002, 0.013, 0.002)
  return (heading: number) => {
    map.offset.x = heading / (2 * Math.PI) - 0.06
  }
}

export function instrumentPanel(parent: T.Group, fixed: T.Group, m: Finishes) {
  const panel = group(parent, 0, 0.456, -0.555)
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
    }),
  )
  const update = gauges(panel, front, m)
  const direction = compass(parent, fixed, m)
  const screw = (x: number, y: number) => {
    rod(front, m.metal, [x, y, 0], [x, y, 0.0024], 0.0046, 0.0036, 10)
    box(front, m.seal, x, y, 0.0026, 0.006, 0.0013, 0.0006).rotation.z = x * 150 + y * 17
  }
  for (const x of centers)
    for (const s of [-1, 1]) for (const t of [-1, 1]) screw(x + s * 0.041, t * 0.041)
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
    points.push(x, y, 0, x, 0.1 - x * x * 0.41, -0.323)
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
  box(front, m.rim, 0, -0.25, 0.004, 0.939, 0.012, 0.015)
  box(front, m.seal, 0, -0.189, 0.003, 0.55, 0.05, 0.006)
  for (let i = -6; i <= 6; i++) {
    const x = i * 0.041
    rod(front, m.metal, [x, -0.188, 0.006], [x, -0.188, 0.012], 0.011, 0.01, 6)
    rod(front, m.rim, [x, -0.188, 0.012], [x, -0.188, 0.024], 0.007)
    rod(front, m.stitch, [x, -0.188, 0.024], [x, -0.188, 0.025], 0.004)
  }
  for (const i of [-5, -4, -3, 3, 4, 5]) {
    const x = i * 0.0515
    rod(front, m.rim, [x, -0.113, 0], [x, -0.113, 0.005], 0.013)
    rod(front, m.metal, [x, -0.113, 0.005], [x, -0.113, 0.011], 0.01, 0.009, 6)
    const y = i < -3 || i === 3 ? -0.096 : -0.13
    rod(front, m.metal, [x, -0.113, 0.01], [x, y, 0.033], 0.003, 0.004)
    sphere(front, i < -3 ? m.red : m.metal, x, y, 0.033, 0.005, 0.005, 0.006)
  }
  rod(front, m.seal, [0.356, -0.111, 0], [0.356, -0.111, 0.009], 0.039, 0.038, 32)
  rod(front, m.metal, [0.356, -0.111, 0.009], [0.356, -0.111, 0.023], 0.017)
  box(front, m.red, 0.356, -0.102, 0.026, 0.014, 0.063, 0.013)
  rod(front, m.metal, [-0.364, -0.112, 0], [-0.364, -0.112, 0.018], 0.026, 0.021, 16)
  const grip = group(panel, -0.364, -0.112, 0)
  rod(grip, m.metal, [0, 0, -0.056], [0, 0, 0], 0.008)
  rod(grip, m.seal, [0, 0, 0], [0, 0, 0.036], 0.023, 0.029, 24)
  rod(grip, m.stitch, [0, 0, 0.036], [0, 0, 0.037], 0.018)
  for (let i = 0; i < 20; i++) {
    const x = 0.028 * Math.cos((Math.PI * i) / 10),
      y = 0.028 * Math.sin((Math.PI * i) / 10)
    rod(grip, m.rim, [x * 0.8, y * 0.8, 0.003], [x, y, 0.035], 0.002, 0.002, 6)
  }
  bake(grip)
  return (p: Plane) => {
    update(p)
    direction(p.heading)
    grip.position.z = 0.063 - p.throttle * 0.042
  }
}
