import * as T from 'three'
import { random } from '../../land'

// Keep the distant crown and terrain brush atlas independent of close-up UVs.
export const tile = {
  white: 0,
  black: 1,
  birch: 2,
  aspen: 3,
  bark: 4,
  paper: 5,
  alder: 6,
  willow: 7,
  grass: 8,
  sedge: 9,
  dwarf: 10,
  berry: 11,
  fireweed: 12,
  moss: 13,
  lichen: 14,
  reindeer: 15,
} as const
type Pen = CanvasRenderingContext2D
type Dice = () => number
const tau = Math.PI * 2

function stroke(c: Pen, x: number, y: number, u: number, v: number, width: number, color: string) {
  c.strokeStyle = color
  c.lineWidth = width
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(u, v)
  c.stroke()
}

function bark(c: Pen, rng: Dice, paper: boolean) {
  c.fillStyle = paper ? '#d9d3be' : '#715845'
  c.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 6000; i++) {
    const x = rng() * 512,
      y = rng() * 512
    const light = rng() > 0.53
    const color = light ? 'rgba(255,248,217,.18)' : 'rgba(38,26,22,.19)'
    stroke(
      c,
      x,
      y,
      x + (paper ? rng() * 44 : rng() * 9 - 4),
      y + (paper ? rng() * 3 : rng() * 48),
      rng() ** 3 * 7 + 0.5,
      color,
    )
  }
  if (!paper) return
  for (let i = 0; i < 210; i++) {
    const x = rng() * 512,
      y = rng() * 512,
      length = 3 + rng() ** 3 * 66
    const lift = 0.4 + rng() ** 5 * 9
    stroke(c, x, y, x + length, y - 1, lift + 1, '#fff3d6')
    stroke(c, x, y + lift, x + length, y + lift - 1, lift, '#503728')
    if (lift < 4) continue
    c.fillStyle = '#ece0c4'
    c.beginPath()
    c.moveTo(x, y)
    c.quadraticCurveTo(x + length * 0.7, y + lift * 2, x + length, y - 1)
    c.lineTo(x + length * 0.8, y - lift)
    c.fill()
  }
}

function leaf(c: Pen, x: number, y: number, a: number, w: number, h: number, color: string) {
  c.save()
  c.translate(x, y)
  c.rotate(a)
  c.fillStyle = color
  c.beginPath()
  c.moveTo(0, 0)
  c.bezierCurveTo(-w, 0, -w * 0.54, -h * 0.76, 0, -h)
  c.bezierCurveTo(w * 0.42, -h * 0.62, w, -h * 0.12, 0, 0)
  c.fill()
  stroke(c, 0, 0, 0, -h * 0.88, w * 0.076, 'rgba(255,234,137,.5)')
  c.restore()
}

function needles(c: Pen, rng: Dice, black: boolean) {
  const hue = black ? 117 : 94
  // A woody axis with separated combs of new growth. Bright needles sit
  // along the outside of each twig, with a shadowed spine underneath.
  for (let i = 0; i < 23; i++) {
    const t = i / 23,
      x = t * 469,
      y = 256 + 18 * Math.sin(t * 4)
    stroke(c, x, y, x + 21, 256 + 18 * Math.sin((t + 1 / 23) * 4), 2 + (1 - t) * 7, '#574538')
    if (!i) continue
    for (const side of [-1, 1]) {
      const dx = (55 + rng() * 99) * (1 - 0.76 * t)
      const dy = side * (80 + rng() * 130) * (1 - 0.84 * t)
      stroke(c, x, y, x + dx, y + dy, 2.5, '#40382b')
      for (let j = 1; j <= 8; j++) {
        const u = x + (dx * j) / 8,
          v = y + (dy * j) / 8
        const a = Math.atan2(dy, dx) + (j % 2 ? 0.65 : -0.69)
        const length = 12 + rng() * 32
        const l = 11 + 10 * t + 10 * rng() + j * 0.82
        stroke(c, u, v, u + Math.cos(a) * length, v + Math.sin(a) * length, 2.4, '#303d26')
        for (const sign of [-1, 1]) {
          c.beginPath()
          c.lineWidth = 1.7
          c.strokeStyle = `hsl(${hue + rng() * 12} 26% ${l + sign * 5}%)`
          for (let k = 0; k < 18; k++) {
            const s = (k * length) / 18
            const p = u + Math.cos(a) * s,
              q = v + Math.sin(a) * s
            const tilt = a + sign * (0.47 + rng() * 0.91)
            const reach = 4 + rng() * 11
            c.moveTo(p, q)
            c.lineTo(p + Math.cos(tilt) * reach, q + Math.sin(tilt) * reach)
          }
          c.stroke()
        }
      }
    }
  }
}

function leaves(c: Pen, rng: Dice, id: number) {
  const willow = id === tile.willow
  const yellow = id === tile.birch || id === tile.aspen
  const bark = '#645039'
  // Individual aspen blades use the reserved upper right corner.
  if (id === tile.aspen) {
    leaf(c, 448, 122, 0, 95, 116, '#c5c557')
    c.translate(0, 132)
    c.scale(1, 0.74)
  }
  const spine = (t: number) => 256 - Math.sin(t * 2.7) * 39
  for (let i = 0; i < 19; i++) {
    const t = i / 19,
      x = 454 * t,
      y = spine(t)
    stroke(c, x, y, x + 25, spine(t + 1 / 19), 2 + (1 - t) * 8, bark)
    if (i === 0) continue
    for (const sign of [-1, 1]) {
      const dx = (48 + rng() * 108) * (1 - t * 0.82)
      const dy = sign * (48 + rng() * 145) * (1 - t * t) * (sign < 0 ? 0.82 : 1.15)
      stroke(c, x, y, x + dx, y + dy, 2.7, bark)
      const hue = yellow ? 43 + rng() * 37 : willow ? 79 + rng() * 21 : 65 + rng() * 22
      for (let j = 1; j < 8; j++) {
        const f = j / 8,
          u = x + f * dx,
          v = y + f * dy
        const a = u + 12 + rng() * 36,
          b = v + (rng() - 0.46) * 77
        stroke(c, u, v, a, b, 1.5, bark)
        for (let k = 0; k < 4; k++) {
          const size = 9 + rng() * 13
          const l = 19 + t * 9 + f * 8 + rng() * 19
          leaf(
            c,
            a,
            b,
            willow ? 1.4 + rng() * 2.2 : rng() * tau,
            size * (willow ? 0.24 : id === tile.aspen ? 0.84 : 0.62),
            size * (willow ? 1.65 : 1),
            `hsl(${hue} ${yellow ? 56 : 35}% ${l}%)`,
          )
        }
      }
    }
  }
}

function tuft(c: Pen, rng: Dice, sedge: boolean) {
  for (let i = 0; i < 176; i++) {
    const offset = (rng() - 0.5) * 427
    const root = 256 + offset * (0.18 + rng() * 0.56)
    const x = 256 + offset,
      y = 40 + Math.abs(offset) * 0.91 + rng() * 232
    const arc = sedge ? Math.abs(offset) * 0.83 : 0
    const w = 1.4 + rng() * (sedge ? 4.8 : 3.5)
    const hue = 37 + rng() * (sedge ? 37 : 49)
    c.fillStyle = `hsl(${hue} 36% ${24 + rng() * 36}%)`
    c.beginPath()
    c.moveTo(root - w, 512)
    c.quadraticCurveTo(root, y - arc, x, y)
    c.quadraticCurveTo(root + w, y - arc, root + w, 512)
    c.fill()
  }
  if (!sedge) return

  // Two nodding cotton heads per spray. Keep the fibres together as a
  // soft silhouette so their coverage survives downsampling as one shape.
  for (const [x, y, r] of [[185, 53, 9], [317, 99, 7]]) {
    stroke(c, 256 + (x - 256) * 0.45, 512, x, y, 3.5, '#837541')
    c.save()
    c.translate(x, y)
    c.rotate((x - 256) * 0.003)
    c.scale(r, r * 2)
    const silk = c.createRadialGradient(-0.19, -0.3, 0, 0, 0, 1)
    silk.addColorStop(0, '#dfd6ba')
    silk.addColorStop(0.58, '#c2b596')
    silk.addColorStop(1, 'rgba(164,146,110,0)')
    c.fillStyle = silk
    c.fillRect(-1, -1, 2, 2)
    c.restore()
  }
}

function shrub(c: Pen, rng: Dice, id: number) {
  const flower = id === tile.fireweed
  for (let i = 0; i < (flower ? 5 : 25); i++) {
    const x = 50 + rng() * 412,
      y = 39 + rng() * 192 + Math.abs(x - 256) * 0.26
    const base = 256 + (x - 256) * 0.56
    stroke(c, base, 512, x, y, flower ? 4 : 6, flower ? '#9f4938' : '#603923')
    const hue = id === tile.dwarf ? 22 + rng() * 53 : 65 + rng() * 33
    for (let j = 0; j < 34; j++) {
      const f = j / 34,
        u = base + (x - base) * f,
        v = 512 + (y - 512) * f
      const sign = j % 2 ? 1 : -1
      if (flower && f > 0.68) {
        const r = 5 + 23 * (1 - f)
        for (let k = 0; k < 4; k++)
          leaf(c, u + sign * r, v, k * 1.57 + f * 9, r * 0.77, r, k % 2 ? '#dc498b' : '#fa8aba')
      } else {
        const size = 14 + rng() * 29
        leaf(
          c,
          u,
          v,
          sign * (0.43 + rng() * 1.36),
          size * (flower ? 0.24 : 0.77),
          size * (flower ? 2.1 : 1),
          `hsl(${hue} 43% ${19 + f * 14 + rng() * 17}%)`,
        )
        if (id === tile.berry && rng() < 0.12) {
          c.fillStyle = '#522c45'
          c.beginPath()
          c.arc(u, v, 6, 0, tau)
          c.fill()
          c.fillStyle = '#ae859b'
          c.fillRect(u - 3, v - 3, 4, 3)
        }
      }
    }
  }
}

function cushion(c: Pen, rng: Dice, id: number) {
  const moss = id === tile.moss
  for (let i = 0; i < 720; i++) {
    const x = 35 + rng() * 442,
      y = 512 - rng() * (421 - (x - 256) ** 2 * 0.005)
    const l = 19 + rng() * 28 + (512 - y) * 0.05
    const color = `hsl(${moss ? 76 : 61} ${moss ? 52 : 18}% ${l + (moss ? 0 : 16)}%)`
    if (id === tile.reindeer) {
      stroke(c, x, y, x + 3, y - 32, 5, color)
      for (let j = 0; j < 5; j++)
        stroke(c, x + 2, y - j * 7, x + rng() * 36 - 18, y - j * 7 - 16, 3, color)
    } else {
      c.fillStyle = color
      c.beginPath()
      c.ellipse(x, y, 5 + rng() * 12, 9 + rng() * 19, rng() * 3, 0, tau)
      c.fill()
    }
  }
}

export function closeAtlas() {
  const canvas = document.createElement('canvas')
  const size = 1536
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d')!
  for (const id of Object.values(tile)) {
    const rng = random(656 + id)
    c.save()
    c.scale(size / 2048, size / 2048)
    c.translate((id % 4) * 512, Math.floor(id / 4) * 512)
    c.beginPath()
    c.rect(0, 0, 512, 512)
    c.clip()
    if (id <= tile.black) needles(c, rng, id === tile.black)
    else if (id === tile.paper || id === tile.bark) bark(c, rng, id === tile.paper)
    else if (id <= tile.willow) leaves(c, rng, id)
    else if (id <= tile.sedge) tuft(c, rng, id === tile.sedge)
    else if (id <= tile.fireweed) shrub(c, rng, id)
    else cushion(c, rng, id)
    c.restore()
  }
  // Derive a two-channel tangent normal from veins, needle edges and bark
  // relief once at build time. DataTexture rows follow the canvas orientation.
  const pixels = c.getImageData(0, 0, size, size).data
  const height = new Uint8Array(size * size)
  for (let i = 0; i < height.length; i++) height[i] = (pixels[i * 4 + 1] + pixels[i * 4 + 3]) >> 1
  const slopes = new Uint8ClampedArray(height.length * 2)
  slopes.fill(128)
  for (let i = size; i < height.length - size; i++) {
    slopes[i * 2] = 128 + (height[i - 1] - height[i + 1]) * 0.65
    slopes[i * 2 + 1] = 128 + (height[i + size] - height[i - size]) * 0.65
  }
  const normalMap = new T.DataTexture(new Uint8Array(slopes.buffer), size, size, T.RGFormat)
  normalMap.flipY = true
  normalMap.generateMipmaps = true
  normalMap.minFilter = T.LinearMipmapLinearFilter
  normalMap.magFilter = T.LinearFilter
  normalMap.needsUpdate = true
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return { map, normalMap }
}
