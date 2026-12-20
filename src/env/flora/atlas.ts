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
// The fork scar cell inside the paper tile: [left, top, right, bottom].
// Flaps and grass blades sample their own strips higher up the tile.
export const scarRect = [0.62, 0.6, 0.84, 0.78]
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

// Broken scaly plates in loose columns, each lit along its upper lip and
// shadowed below, with an occasional fresh flake of red inner bark.
function plates(c: Pen, rng: Dice) {
  c.fillStyle = '#3f3027'
  c.fillRect(0, 0, 512, 512)
  for (let row = -1; row < 23; row++) {
    let x = -rng() * 30
    while (x < 530) {
      const w = 17 + rng() * 31,
        h = 19 + rng() * 21
      const y = row * 23 + rng() * 9 - 4
      const corners = [
        [x + rng() * 5, y + rng() * 5],
        [x + w * (0.4 + rng() * 0.2), y - rng() * 4],
        [x + w - rng() * 5, y + rng() * 6],
        [x + w + rng() * 3 - 1, y + h * (0.5 + rng() * 0.3)],
        [x + w * (0.5 + rng() * 0.3), y + h + rng() * 4],
        [x + rng() * 4, y + h - rng() * 6],
      ]
      const shape = () => {
        c.beginPath()
        corners.forEach(([u, v], i) => (i ? c.lineTo(u, v) : c.moveTo(u, v)))
        c.closePath()
      }
      c.save()
      c.translate(0, 3)
      shape()
      c.fillStyle = 'rgba(18,11,8,.5)'
      c.fill()
      c.restore()
      shape()
      c.fillStyle = `hsl(${21 + rng() * 11} ${17 + rng() * 12}% ${32 + rng() * 12}%)`
      c.fill()
      if (rng() < 0.14) {
        c.fillStyle = `hsl(${12 + rng() * 8} 38% ${33 + rng() * 6}%)`
        c.fillRect(x + w * 0.25, y + h * 0.3, w * (0.3 + rng() * 0.3), h * 0.4)
      }
      stroke(c, corners[0][0], corners[0][1], corners[1][0], corners[1][1], 1.6, 'rgba(255,238,208,.22)')
      stroke(c, corners[1][0], corners[1][1], corners[2][0], corners[2][1], 1.6, 'rgba(255,238,208,.16)')
      x += w + 2 + rng() * 5
    }
  }
}

// Birch bark folds down around a dark, oval knot. Break the flaking
// edges into short bands so the scar still reads as bark from up close.
function knot(c: Pen, rng: Dice, x: number, y: number, w: number, h: number) {
  c.save()
  c.translate(x, y)
  c.scale(w, h)
  for (const side of [-1, 1]) {
    const slump = 0.54 + rng() * 0.34
    for (let i = 0; i < 26; i++) {
      const t = (i + rng()) / 26
      const a = side * (0.05 + t * 0.38)
      const b = 0.17 + t * t * slump + rng() * 0.09
      const end = a + side * (0.04 + rng() * 0.09)
      stroke(c, a, b - 0.04, end, b, 0.068 * (1 - t), 'rgba(255,242,215,.8)')
      stroke(c, a, b, end, b + 0.04, 0.02 + 0.09 * (1 - t), 'rgba(51,35,24,.76)')
    }
  }
  for (const [size, color] of [[0.24, '#8b6044'], [0.18, '#352620'], [0.1, '#211d19']] as const) {
    c.fillStyle = color
    c.beginPath()
    c.ellipse(0, 0.22, size, size * 0.8, -0.17, 0, tau)
    c.fill()
  }
  c.restore()
}

// Keep marks clear of the strips sampled by flaps and grass blades.
const reserved = (x: number, y: number) =>
  (x > 40 && x < 230 && y > 90 && y < 175) || (x > 300 && x < 445 && y > 295 && y < 410)

function bark(c: Pen, rng: Dice, paper: boolean) {
  c.fillStyle = paper ? '#d9d3be' : '#715845'
  c.fillRect(0, 0, 512, 512)
  if (!paper) plates(c, rng)
  for (let i = 0; i < (paper ? 6000 : 2600); i++) {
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
  // Dark lenticels, a few small scars, then the full fork scar cell.
  for (let i = 0; i < 150; i++) {
    const x = rng() * 512,
      y = rng() * 512
    if (reserved(x, y)) continue
    stroke(c, x, y, x + 4 + rng() * 13, y + rng() * 2 - 1, 1.3 + rng() * 1.7, 'rgba(48,37,31,.72)')
  }
  for (let i = 0; i < 9; i++) {
    const x = 30 + rng() * 452,
      y = 20 + rng() * 440
    if (reserved(x, y) || reserved(x + 30, y + 30) || reserved(x - 30, y + 30)) continue
    knot(c, rng, x, y, 22 + rng() * 26, 16 + rng() * 18)
  }
  const [left, top, right, bottom] = scarRect.map((f) => f * 512)
  knot(c, rng, (left + right) / 2, top + 6, (right - left) * 0.94, (bottom - top) * 0.8)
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

// The hanging cone grows from this bud on the close-up needle stem.
const needleLength = 447
const needleAxis = (t: number) => 256 + 10 * Math.sin(t * Math.PI * 2) - 9 * t * t
const budAt = 22 / 24
export const coneBud = { x: budAt * needleLength / 512, y: needleAxis(budAt) / 512 }

// The same shoots go into the folded near mesh and the projected crown.
// Thicken fine needles before reducing a spray to 64 or 128 pixels.
export function needles(c: Pen, black: boolean, distant = false) {
  const rng = random(656 + Number(black))
  const hue = black ? 103 : 94
  const sat = black ? 21 : 26
  for (let i = 0; i < 24; i++) {
    const t = i / 24, x = t * (distant ? 473 : needleLength), y = needleAxis(t)
    stroke(c, x, y, x + 20, needleAxis(t + 1 / 24), distant ? 2 + (1 - t) * 7 : 1 + (1 - t) * 5.8, '#574538')
    if (!i) continue
    for (const side of [-1, 1]) {
      // Tips turn outwards. Buds alternate along the curved twig with
      // two distinct flushes of growth, leaving fine gaps at the edges.
      const u = x + rng() * 9
      const dx = (65 + rng() * 95) * (1 - .82 * t)
      // Stagger the tips of the close shoots instead of ending both
      // sides in parallel combs. The distant atlas keeps its thick tufts.
      const curl = distant ? 0 : Math.sin(i * 1.56 + side * 1.73)
      const dy = side * (75 + rng() * 124) * (1 - (distant ? .89 : .78) * t) * (1 + .13 * curl)
      const bow = (.12 + rng() * .31 + .31 * curl) * dx
      let prevX = u, prevY = y
      for (let j = 1; j <= 9; j++) {
        const f = j / 9
        const a = u + dx * f - bow * f * (1 - f), b = y + dy * f * (1.37 - .37 * f)
        const bearing = Math.atan2(b - prevY, a - prevX) + curl * f * .27
        stroke(c, prevX, prevY, a, b, distant ? 3.5 - f * 2 : 2.7 - f * 1.6, '#40382b')
        prevX = a
        prevY = b
        const angle = bearing + (j === 9 ? 0 : (j % 2 ? 1 : -1) * (.34 + rng() * .63))
        const length = (21 + rng() * 34) * (1 - .52 * t) * (1 - .16 * curl)
        const light = 12 + 9 * t + 9 * rng() + f * 8 + (j === 9 ? 5 : 0)
        const vx = Math.cos(angle), vy = Math.sin(angle)
        stroke(c, a, b, a + vx * length, b + vy * length, distant ? 2.7 : 1.8, '#303d26')
        for (const sign of [-1, 1]) {
          c.beginPath()
          c.lineWidth = distant ? 2.65 : black ? 1.77 : 1.5
          const shade = black ? (light + sign * 4) * 0.86 : light + sign * 5
          c.strokeStyle = `hsl(${hue + rng() * 12} ${sat}% ${shade}%)`
          for (let k = 0; k < 18; k++) {
            const fraction = (k + rng()) / 18
            const p = a + vx * fraction * length, q = b + vy * fraction * length
            const tilt = angle + sign * (.48 + rng() * .84) * (1 - .5 * fraction)
            const reach = (7 + rng() * 11) * (distant ? 1 - .4 * fraction : 1.18 - .65 * fraction)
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
  // Birch sprays are light and open. Alder carries dense, dark foliage.
  const alder = id === tile.alder
  const birch = id === tile.birch
  const cluster = birch ? 3 : alder ? 5 : 4
  const bark = birch ? '#594731' : '#645039'
  // Individual aspen blades use the reserved upper right corner.
  if (id === tile.aspen) {
    leaf(c, 448, 122, 0, 95, 116, '#e4b544')
    c.translate(0, 132)
    c.scale(1, 0.74)
  }
  const spine = (t: number) => 256 - Math.sin(t * 2.7) * 39
  for (let i = 0; i < 19; i++) {
    const t = i / 19,
      x = 454 * t,
      y = spine(t)
    stroke(c, x, y, x + 25, spine(t + 1 / 19), birch ? 1.4 + (1 - t) * 5.5 : 2 + (1 - t) * 8, bark)
    if (i === 0) continue
    for (const sign of [-1, 1]) {
      const dx = (48 + rng() * 108) * (1 - t * 0.82)
      const dy = sign * (48 + rng() * 145) * (1 - t * t) * (sign < 0 ? 0.82 : 1.15)
      // The flexible sprays bow under their leaves. Keep each little
      // side shoot attached to the same quadratic as the main twig.
      const bow = birch ? .31 + Math.sin(4.2 * i + sign) * .23 : 0
      if (birch) {
        c.beginPath()
        c.moveTo(x, y)
        c.quadraticCurveTo(x + dx * (.5 - .5 * bow), y + dy * (.5 + .5 * bow), x + dx, y + dy)
        c.lineWidth = 1.9
        c.strokeStyle = bark
        c.stroke()
      } else stroke(c, x, y, x + dx, y + dy, 2.7, bark)
      const hue = yellow ? 37 + rng() * 25 : willow ? 36 + rng() * 32 : alder ? 80 + rng() * 22 : 65 + rng() * 22
      for (let j = 1; j < 8; j++) {
        const f = j / (birch ? 7 : 8)
        const bend = bow * f * (1 - f)
        const u = x + (f - bend) * dx, v = y + (f + bend) * dy
        const bud = birch && j === 7
        const a = u + (12 + rng() * 36) * (bud ? 0 : birch ? .92 : 1),
          b = v + (rng() - 0.46) * (bud ? 0 : birch ? 61 : 77)
        if (!bud) stroke(c, u, v, a, b, birch ? 1.1 : 1.5, bark)
        for (let k = 0; k < cluster; k++) {
          const size = (9 + rng() * 13) * (birch ? 0.904 : alder ? 1.14 : 1)
          const l = ((birch ? 17.4 : 19) + t * 9 + f * 8 + rng() * 19) * (alder ? 0.8 : 1)
          leaf(
            c,
            a,
            b,
            willow ? 1.4 + rng() * 2.2 : rng() * tau,
            size * (willow ? 0.24 : id === tile.aspen ? 0.84 : 0.62),
            size * (willow ? 1.65 : 1),
            `hsl(${hue} ${yellow || willow ? 60 : 35}% ${l}%)`,
          )
        }
      }
    }
  }
}

export function tuft(c: Pen, rng: Dice, sedge: boolean, view: 'close' | 'plot' = 'plot') {
  // Narrow fans arch to either side of tussock centres. Each group
  // shares a fold and a colour, keeping the gaps between bunches open.
  for (let group = 0; group < 12; group++) {
    // Separate root knots with air between them. Only the tips span
    // the full clump, so a cut through the base cannot leave a fence.
    const knot = [142, 277, 344][group % 3]
    const center = knot + (rng() - 0.5) * 65
    const bend = (center - 256) * 0.49 + (rng() - 0.5) * 114
    const crest = 76 + Math.abs(center - 256) * 0.77 + rng() * 137
    const hue = 36 + rng() * (sedge ? 30 : 40)
    for (let i = 0; i < 17; i++) {
      const root = center + (rng() - 0.5) * 26
      const spread = (rng() - 0.5) * 158
      const x = 256 + 233 * Math.tanh((root + bend + spread - 256) / 212)
      const y = crest + Math.abs(spread) * 1.35 + rng() * 114
      const fold = root + (x - root) * (0.22 + rng() * 0.39)
      const arc = y - Math.abs(x - root) * (sedge ? 0.64 : 0.38)
      const w = 0.98 + rng() * (sedge ? 2.3 : 1.95)
      const l = 24 + rng() * 32
      // Let soil show through at the base of the close sprays. The plot
      // atlas needs broader roots to survive its much smaller mip levels.
      const foot = view === 'close' ? (knot + root) / 2 : root
      const stem = view === 'close' ? w * 0.35 : w
      c.fillStyle = `hsl(${hue} 31% ${l}%)`
      c.beginPath()
      c.moveTo(foot - stem, 512)
      c.quadraticCurveTo(fold - w, arc, x, y)
      c.quadraticCurveTo(fold + w, arc, foot + stem, 512)
      c.fill()
    }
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

export function shrub(c: Pen, rng: Dice, id: number) {
  const flower = id === tile.fireweed
  for (let i = 0; i < (flower ? 6 : 17); i++) {
    const x = 61 + rng() * 390,
      y = 42 + rng() * 247 + Math.abs(x - 256) * 0.52
    const base = 256 + (x - 256) * 0.36 + (rng() - 0.5) * 72
    const bow = (rng() - 0.5) * (flower ? 43 : 91)
    const stem = (t: number) => base + (x - base) * t + bow * t * (1 - t)
    c.beginPath()
    c.strokeStyle = flower ? '#9f4938' : '#603923'
    c.lineWidth = flower ? 2.6 : 3
    c.moveTo(base, 512)
    c.quadraticCurveTo((base + x + bow) / 2, (512 + y) / 2, x, y)
    c.stroke()
    // Each stem turns together, leaving a few green shoots in the clump.
    const autumn = id === tile.dwarf ? i % 4 !== 1 : id === tile.berry && i % 4 === 0
    const hue = autumn ? (i % 3 ? 14 : 350) + rng() * 24 : 59 + rng() * 31
    for (let j = 0; j < 34; j++) {
      const f = (j + rng() * 0.72) / 34,
        u = stem(f),
        v = 512 + (y - 512) * f
      const sign = j % 2 ? 1 : -1
      if (flower && f > 0.68) {
        // The lowest flowers are fully open below a taper of violet buds.
        const r = 4 + 33 * (1 - f)
        stroke(c, u, v, u + sign * r, v - 5, 2.5, '#9c3954')
        for (let k = 0; k < 4; k++)
          leaf(c, u + sign * r, v - 5, k * 1.57 + f * 9, r * 0.86, r, f > 0.9 ? '#9d3981' : k % 2 ? '#d84291' : '#fa8aba')
        if (f < 0.88) {
          c.fillStyle = '#ffd6be'
          c.fillRect(u + sign * r - 2, v - 7, 4, 4)
        }
      } else {
        // Small sprays branch off the woody stems, leaving visible
        // silhouettes and air between neighbouring clumps.
        const size = flower ? 12 + rng() * 21 : 7 + rng() * 13
        const dx = flower ? 0 : sign * (10 + rng() * 41) * (1 - f * 0.62)
        const dy = -Math.abs(dx) * (0.26 + rng() * 0.62)
        if (!flower) {
          stroke(c, u, v, u + dx, v + dy, 2, '#6a482c')
          leaf(c, u + dx * 0.65, v + dy * 0.65, -sign * 0.18, size * 0.57, size * 0.88,
            `hsl(${hue + 12} 33% ${19 + f * 12 + rng() * 10}%)`)
        }
        leaf(
          c,
          u + dx,
          v + dy,
          sign * (0.43 + rng() * 1.36),
          size * (flower ? 0.24 : 0.77),
          size * (flower ? 2.1 : 1),
          `hsl(${hue} ${autumn ? 41 : 32}% ${19 + f * 14 + rng() * 17}%)`,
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
  const count = id === tile.reindeer ? 720 : moss ? 960 : 860
  for (let i = 0; i < count; i++) {
    const x = 38 + rng() * 436,
      y = 512 - rng() * (412 - (x - 256) ** 2 * 0.0052)
    const l = 21 + rng() * 26 + (512 - y) * 0.05
    const color = `hsl(${moss ? 66 + rng() * 20 : 61 + rng() * 12} ${moss ? 33 : 14}% ${l + (moss ? 0 : 12)}%)`
    if (id === tile.reindeer) {
      stroke(c, x, y, x + 3, y - 32, 5, color)
      for (let j = 0; j < 5; j++)
        stroke(c, x + 2, y - j * 7, x + rng() * 36 - 18, y - j * 7 - 16, 3, color)
    } else if (moss) {
      // Fine tufted bryophyte fronds and feathery shoots instead of solid ovals.
      const lean = (rng() - 0.5) * 14
      const tall = 11 + rng() * 14
      stroke(c, x, y, x + lean, y - tall, 2.2, color)
      for (let j = 1; j <= 3; j++) {
        const f = j / 3.4
        const sx = x + lean * f,
          sy = y - tall * f
        const dir = j % 2 ? 1 : -1
        stroke(c, sx, sy, sx + dir * (4.5 + rng() * 6.5), sy - (3.5 + rng() * 5.5), 1.6, color)
      }
      c.fillStyle = `hsl(${69 + rng() * 18} 35% ${Math.min(58, l + 6)}%)`
      c.beginPath()
      c.ellipse(x + lean, y - tall, 2.2 + rng() * 2.6, 2.8 + rng() * 3.2, rng() * 3, 0, tau)
      c.fill()
    } else {
      // Crisp branching foliose lichen lobes and stippled tufts.
      const a = rng() * tau
      const r = 4 + rng() * 7
      stroke(c, x, y, x + Math.cos(a) * r, y + Math.sin(a) * r - 4, 2.4, color)
      stroke(c, x, y, x + Math.cos(a + 1.1) * r * 0.8, y + Math.sin(a + 1.1) * r * 0.8 - 3, 1.9, color)
      c.fillStyle = color
      c.beginPath()
      c.ellipse(x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6 - 3, 2.4 + rng() * 3.4, 3 + rng() * 4.2, a, 0, tau)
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
    if (id <= tile.black) needles(c, id === tile.black)
    else if (id === tile.paper || id === tile.bark) bark(c, rng, id === tile.paper)
    else if (id <= tile.willow) leaves(c, rng, id)
    else if (id <= tile.sedge) tuft(c, rng, id === tile.sedge, 'close')
    else if (id <= tile.fireweed) shrub(c, rng, id)
    else cushion(c, rng, id)
    c.restore()
  }
  const map = new T.CanvasTexture(canvas)
  map.anisotropy = 4
  map.colorSpace = T.SRGBColorSpace
  return { map }
}
