import * as T from 'three'
import { group, mesh } from './shapes'
import { ft, kt, rad, type Plane } from './flight'
import { clamp } from './land'

type Arc = [from: number, to: number, color: string]
const dials: {
  name: string
  unit: string
  max: number
  min?: number
  step: number
  arcs?: Arc[]
  value: (p: Plane) => number
}[] = [
  {
    name: 'AIRSPEED',
    unit: 'KNOTS',
    max: 140,
    step: 20,
    arcs: [
      [36, 80, '#e9e6dc'],
      [42, 105, '#3fa34d'],
      [105, 132, '#e6b531'],
      [132, 140, '#d8402b'],
    ],
    value: (p) => p.speed * kt,
  },
  { name: 'ALTITUDE', unit: 'FT AGL', max: 600, step: 100, value: (p) => p.agl * ft },
  { name: 'HEADING', unit: 'DEG', max: 360, step: 60, value: (p) => (((p.heading / rad) % 360) + 360) % 360 },
  { name: 'CLIMB', unit: 'FT/S', min: -30, max: 30, step: 10, value: (p) => p.vy * ft },
  {
    name: 'TACH',
    unit: 'RPM ×100',
    max: 30,
    step: 5,
    arcs: [
      [21, 27, '#3fa34d'],
      [27, 30, '#d8402b'],
    ],
    value: (p) => 7 + 22 * p.throttle,
  },
]
const sweep = Math.PI * 1.5
const face = 'Barlow Condensed, Arial Narrow, sans-serif'

function dialFace(d: (typeof dials)[number]) {
  const size = 512,
    r = size / 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d')!
  c.translate(r, r)
  // Matte black face with a soft vignette, like a printed instrument dial under glass.
  const bg = c.createRadialGradient(0, -40, 20, 0, 0, r)
  bg.addColorStop(0, '#20262a')
  bg.addColorStop(0.8, '#121619')
  bg.addColorStop(1, '#07090a')
  c.fillStyle = bg
  c.fillRect(-r, -r, size, size)
  const min = d.min ?? 0
  const angle = (v: number) => ((v - min) / (d.max - min) - 0.5) * sweep - Math.PI / 2
  for (const [from, to, color] of d.arcs ?? []) {
    c.beginPath()
    c.strokeStyle = color
    c.lineWidth = from === 36 ? 9 : 14
    c.arc(0, 0, from === 36 ? 214 : 226, angle(from), angle(to))
    c.stroke()
  }
  const minor = d.step / 5
  for (let v = min; v <= d.max + 1e-6; v += minor) {
    const major = Math.abs(v / d.step - Math.round(v / d.step)) < 1e-6
    c.save()
    c.rotate(angle(v) + Math.PI / 2)
    c.fillStyle = '#f3efe2'
    c.fillRect(major ? -3.5 : -1.8, -236, major ? 7 : 3.6, major ? 34 : 18)
    c.restore()
    if (major && !(d.name === 'HEADING' && v === d.max)) {
      const a = angle(v)
      c.fillStyle = '#f3efe2'
      c.font = `600 44px ${face}`
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      const label = d.name === 'HEADING' ? (['N', '6', '12', 'S', '24', '30'][v / 60] ?? '') : String(Math.abs(v))
      c.fillText(label, Math.cos(a) * 160, Math.sin(a) * 160)
    }
  }
  c.textAlign = 'center'
  c.fillStyle = '#c9c3b2'
  c.font = `600 30px ${face}`
  c.fillText(d.name, 0, 86)
  c.font = `500 22px ${face}`
  c.fillStyle = '#8f8a7d'
  c.fillText(d.unit, 0, 116)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

// A soft highlight across the cover glass, so each dial reads as glass over paint.
function glassSheen() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const c = canvas.getContext('2d')!
  const g = c.createLinearGradient(0, 0, 256, 256)
  g.addColorStop(0, 'rgba(255,255,255,0.16)')
  g.addColorStop(0.35, 'rgba(255,255,255,0.03)')
  g.addColorStop(0.6, 'rgba(255,255,255,0)')
  c.fillStyle = g
  c.beginPath()
  c.arc(128, 128, 128, 0, Math.PI * 2)
  c.fill()
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return map
}

export function gauges(parent: T.Group) {
  const panel = group(parent, 0, 0.52, -0.516)
  const bezel = new T.MeshStandardMaterial({ color: 0x2b2f31, metalness: 0.85, roughness: 0.38 })
  const needlePaint = new T.MeshBasicMaterial({ color: 0xfaf6ea })
  const capPaint = new T.MeshStandardMaterial({ color: 0x111416, metalness: 0.6, roughness: 0.4 })
  const sheen = new T.MeshBasicMaterial({ map: glassSheen(), transparent: true, depthWrite: false })
  // Tapered needle with a short counterweight tail.
  const needleShape = new T.Shape()
  needleShape.moveTo(-0.0032, -0.014)
  needleShape.lineTo(0.0032, -0.014)
  needleShape.lineTo(0.0016, 0.056)
  needleShape.lineTo(0, 0.06)
  needleShape.lineTo(-0.0016, 0.056)
  needleShape.closePath()
  const needleGeometry = new T.ShapeGeometry(needleShape)
  const needles = dials.map((d, i) => {
    const x = (i - 2) * 0.168
    mesh(panel, new T.CircleGeometry(0.066, 48), new T.MeshBasicMaterial({ map: dialFace(d) }), x, 0, 0)
    const ring = mesh(panel, new T.TorusGeometry(0.0685, 0.0055, 10, 48), bezel, x, 0, 0.002)
    ring.castShadow = false
    const needle = group(panel, x, 0, 0.003)
    mesh(needle, needleGeometry, needlePaint, 0, 0, 0)
    mesh(panel, new T.CircleGeometry(0.0085, 20), capPaint, x, 0, 0.0045)
    mesh(panel, new T.CircleGeometry(0.066, 48), sheen, x, 0, 0.006)
    return needle
  })
  return (p: Plane, show: boolean) => {
    panel.visible = show
    if (show)
      needles.forEach((m, i) => {
        const d = dials[i],
          min = d.min ?? 0
        m.rotation.z = (0.5 - clamp((d.value(p) - min) / (d.max - min))) * sweep
      })
  }
}
