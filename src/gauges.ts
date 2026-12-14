import * as T from 'three'
import { box, mesh, rod } from './shapes'
import { ft, kt, rad, type Plane } from './flight'
import { clamp } from './land'
import { canvas, texture, type Finishes } from './cockpit/materials'

const dials = [
  { name: 'KNOTS', min: 0, max: 140, step: 20, value: (p: Plane) => p.speed * kt },
  { name: 'ATTITUDE' },
  { name: 'FT AGL', min: 0, max: 600, step: 100, value: (p: Plane) => p.agl * ft },
  { name: 'HDG', min: 0, max: 360, step: 30, value: (p: Plane) => p.heading / rad },
  { name: 'FT / SEC', min: -30, max: 30, step: 10, value: (p: Plane) => p.vy * ft },
  { name: 'RPM ×100', min: 0, max: 30, step: 5, value: (p: Plane) => 7 + 22 * p.throttle },
]
export const centers = dials.map((_, i) => (i - 2.5) * 0.107)
const sweep = 285 * rad
const ivory = '#faf3db'

function dialSheet() {
  const c = canvas(768, 512)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  dials.forEach(({ name, min, max, step }, i) => {
    if (min === undefined) return
    c.save()
    c.translate((i % 3) * 256 + 128, Math.floor(i / 3) * 256 + 128)
    const face = c.createRadialGradient(0, 20, 45, 0, 5, 131)
    face.addColorStop(0, '#202528')
    face.addColorStop(0.85, '#111519')
    face.addColorStop(1, '#020407')
    c.fillStyle = face
    c.fillRect(-128, -128, 256, 256)
    const compass = name === 'HDG'
    const angle = (f: number) => (compass ? f * Math.PI * 2 : (f - 0.5) * sweep)
    const band = (lo: number, hi: number, color: string, r = 117) => {
      c.beginPath()
      c.arc(0, 0, r, angle(lo / max) - Math.PI / 2, angle(hi / max) - Math.PI / 2)
      c.strokeStyle = color
      c.lineWidth = 8
      c.stroke()
    }
    if (name === 'KNOTS') {
      band(42, 105, '#61b895')
      band(105, 132, '#f9c354')
      band(132, 140, '#ff4832')
      band(36, 80, ivory, 107)
    }
    if (name === 'RPM ×100') {
      band(21, 27, '#65b88c')
      band(27, 30, '#f15b3b')
    }
    const divisions = ((max - min) / step) * 5
    for (let j = 0; j <= divisions; j++) {
      const a = angle(j / divisions)
      c.save()
      c.rotate(a)
      c.fillStyle = ivory
      c.fillRect(-1.8, -116, 3.6, j % 5 === 0 ? 20 : 10)
      if (j % 5 === 0) {
        c.translate(0, -78)
        c.rotate(-a)
        c.font = 'bold 26px sans-serif'
        const n = min + (j / 5) * step
        const label = compass ? ('NESW'[(n % 360) / 90] ?? n / 10) : n
        c.fillText(String(label), 0, 1, 49)
      }
      c.restore()
    }
    c.fillStyle = '#e2dfce'
    c.font = 'bold 16px sans-serif'
    c.fillText(name, 0, compass ? 36 : 44, compass ? 50 : 80)
    if (name === 'FT / SEC') {
      c.fillText('UP', 48, -8)
      c.fillText('DN', -48, -8)
    }
    c.restore()
  })
  return texture(c)
}

function attitude(parent: T.Group, x: number) {
  const c = canvas(256, 512)
  c.fillStyle = '#498ab5'
  c.fillRect(0, 0, 256, 256)
  c.fillStyle = '#945437'
  c.fillRect(0, 256, 256, 256)
  c.fillStyle = ivory
  c.fillRect(0, 254, 256, 4)
  for (let i = -6; i <= 6; i++) {
    const w = i % 2 ? 29 : 64
    c.fillRect(128 - w / 2, 255 + i * 21, w, 3)
  }
  const map = texture(c)
  map.repeat.y = 0.5
  const horizon = mesh(
    parent,
    new T.CircleGeometry(0.041, 48),
    new T.MeshBasicMaterial({ map }),
    x,
    0,
    0.004,
  )
  return (p: Plane) => {
    horizon.rotation.z = p.bank
    map.offset.y = 0.25 + clamp(p.pitch, -0.51, 0.51) * 0.47
  }
}

export function gauges(panel: T.Group, fixed: T.Group, m: Finishes) {
  const sheet = new T.MeshBasicMaterial({ map: dialSheet() })
  const enamel = new T.MeshBasicMaterial({ color: 0xfff4d7 })
  const orange = new T.MeshBasicMaterial({ color: 0xffad35 })
  const updateAttitude = attitude(panel, centers[1])
  const lens = canvas(128)
  const light = lens.createLinearGradient(40, 0, 85, 128)
  light.addColorStop(0, '#aedbff5c')
  light.addColorStop(0.42, '#c2dcf615')
  light.addColorStop(0.43, '#dfffff00')
  light.addColorStop(1, '#ffda930d')
  lens.fillStyle = light
  lens.fillRect(0, 0, 128, 128)
  const glass = new T.MeshBasicMaterial({ map: texture(lens), transparent: true, depthWrite: false })
  const pointer = new T.CylinderGeometry(0.00065, 0.0022, 0.047, 6)
  pointer.translate(0, 0.0125, 0)
  const indicators = dials.map(({ name, min, max, value }, i) => {
    const x = centers[i]
    rod(fixed, m.seal, [x, 0, 0], [x, 0, 0.003], 0.049, 0.048, 48)
    mesh(fixed, new T.TorusGeometry(0.044, 0.004, 8, 48), m.rim, x, 0, 0.006)
    mesh(fixed, new T.TorusGeometry(0.041, 0.00075, 6, 48), m.metal, x, 0, 0.008)
    mesh(fixed, new T.CircleGeometry(0.041, 48), glass, x, 0, 0.009)
    if (!value) {
      for (const s of [-1, 1]) {
        box(fixed, orange, x + s * 0.022, 0, 0.007, 0.024, 0.0025, 0.001)
        box(fixed, orange, x + s * 0.01, -0.002, 0.007, 0.002, 0.006, 0.001)
      }
      for (let j = -3; j <= 3; j++) {
        const a = j * 15 * rad
        box(
          fixed,
          enamel,
          x + 0.036 * Math.sin(a),
          0.036 * Math.cos(a),
          0.007,
          0.0015,
          j % 2 ? 0.003 : 0.006,
          0.001,
        ).rotation.z = -a
      }
      return updateAttitude
    }
    const face = new T.CircleGeometry(0.041, 48)
    const uv = face.getAttribute('uv')
    for (let k = 0; k < uv.count; k++)
      uv.setXY(k, (uv.getX(k) + (i % 3)) / 3, (uv.getY(k) + 1 - Math.floor(i / 3)) / 2)
    mesh(fixed, face, sheet, x, 0, 0.004)
    const needle = mesh(panel, pointer, enamel, x, 0, 0.006)
    rod(fixed, m.rim, [x, 0, 0.005], [x, 0, 0.008], 0.005, 0.0045, 16)
    rod(fixed, m.metal, [x, 0, 0.008], [x, 0, 0.0085], 0.002)
    return (p: Plane) => {
      needle.rotation.z =
        name === 'HDG' ? -p.heading : (0.5 - clamp((value(p) - min) / (max - min))) * sweep
    }
  })
  const trim = box(panel, orange, 0.343, 0, 0.006, 0.018, 0.004, 0.004)
  return (p: Plane & { trim?: number }) => {
    for (const update of indicators) update(p)
    trim.position.y = 0.035 * clamp(p.trim ?? 0, -1, 1)
  }
}
