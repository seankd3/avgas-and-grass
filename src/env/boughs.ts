import * as T from 'three'
import { random } from '../land'
import {
  atlasHeight, atlasWidth, crownHeight, crownWidth, gutter,
  leafHeight, leafRow, leafStride, leafWidth, row, sprayRow, stride, topRow,
} from './crowns'
import { closeAtlas, coneBud, needles, scarRect, shrub, tile, tuft } from './flora/atlas'
import { type Limb, type Scar, treeForm } from './flora/treeForm'

// Each row is a family of silhouettes. Width is crown diameter / height.
export const species = {
  white: { start: 0, count: 4, width: 0.32 },
  black: { start: 4, count: 4, width: 0.21 },
  birch: { start: 8, count: 2, width: 0.61 },
  aspen: { start: 10, count: 1, width: 0.44 },
  poplar: { start: 11, count: 1, width: 0.51 },
  alder: { start: 12, count: 1, width: 1.3 },
  willow: { start: 13, count: 1, width: 1.12 },
  snag: { start: 14, count: 2, width: 0.21 },
}
type Kind = keyof typeof species
type Context = CanvasRenderingContext2D

function sheet(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d')!
}

function line(c: Context, x: number, y: number, u: number, v: number, w: number, color: string) {
  c.lineWidth = w
  c.strokeStyle = color
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(u, v)
  c.stroke()
}

// A single branch runs out from the left edge.
function spray(c: Context, tile: number) {
  if (tile < 2) return needles(c, tile === 1, true)
  const rng = random(924 + tile)
  const bark = '#65513b'
  // Branchlets in broken groups. Leave sky between the shoots even
  // after filtering down to the small crown cells. The upper leaves of
  // each group see open sky, the hanging twigs below sit in their shade.
  line(c, 0, 256, 210, 225, 10, bark)
  line(c, 210, 225, 414, 191, 6, bark)
  for (const [x, y, radius] of [
    [112, 311, 69], [174, 201, 69], [224, 405, 54], [236, 306, 78],
    [244, 138, 78], [326, 292, 70], [353, 212, 64], [416, 149, 60],
    [455, 61, 37],
  ]) {
    const root = x * .59
    line(c, root, 256 - root * .155, x, y, 5, bark)
    const hue = (tile === 2 ? 54 : 68) + rng() * 19
    for (let i = 0; i < 12; i++) {
      const a = i * 2.4, reach = radius * (.33 + rng() * .4)
      const u = x + Math.cos(a) * reach, v = y + Math.sin(a) * reach
      line(c, x, y, u, v, 3, bark)
      const light = 21 + (340 - v) * .029 + (y - v) * .12 + rng() * 9
      for (let j = 0; j < 12; j++) {
        const angle = rng() * 6.28, r = rng() * radius * .51
        const dy = Math.sin(angle) * r
        c.fillStyle = `hsl(${hue} 40% ${light - dy * .16 + rng() * 11}%)`
        c.beginPath()
        c.ellipse(u + Math.cos(angle) * r, v + dy, 4 + rng() * 6, 9 + rng() * 7, rng() * 3, 0, Math.PI * 2)
        c.fill()
      }
    }
  }
}

// The plot cards extend the walking vegetation out to 285 m. Reuse its
// species artwork at a different seed so the two layers agree in scale.
function understory(c: Context, cell: number) {
  const rng = random(448 + cell)
  c.beginPath()
  c.rect(0, 0, 512, 512)
  c.clip()
  // The same plot footprint can hold a tall willow or two shorter
  // tussocks. Keep the original roots and the full shoreline clearance.
  if (cell === 1) {
    c.translate(28, 240)
    c.scale(228 / 512, 272 / 512)
    tuft(c, rng, true)
    c.translate(512, 0)
    tuft(c, rng, false)
  } else {
    const inset = cell === 2 ? 50 : 112
    c.translate(0, inset)
    c.scale(1, 1 - inset / 512)
    shrub(c, rng, cell === 2 ? tile.dwarf : tile.fireweed)
  }
}

function branchAtlas() {
  const c = sheet(2048, 1024)
  const rng = random(155)
  for (let i = 0; i < 4; i++) {
    c.save()
    c.translate(i * 512, 0)
    c.beginPath()
    c.rect(0, 0, 512, 512)
    c.clip()
    spray(c, i)
    c.restore()
    c.save()
    c.translate(512 * i, 512)
    if (i === 0) {
      c.fillStyle = '#998675'
      c.fillRect(0, 0, 512, 512)
      for (let j = 0; j < 9000; j++) {
        const x = rng() * 512,
          y = rng() * 512
        line(
          c,
          x,
          y,
          x + rng() * 8 - 4,
          y + rng() * 52,
          rng() * 6,
          'rgba(30,20,16,' + rng() * 0.52 + ')',
        )
      }
    } else understory(c, i)
    c.restore()
  }
  return c.canvas
}

const V = T.Vector3
const needleTip = [.52, .01, .99, .99]
// On the tapered tip the texture spine is offset from its centreline.
// The selected bud is in the triangle on the far side of the diagonal.
const budU = (coneBud.x - needleTip[0]) / (needleTip[2] - needleTip[0])
const budV = (needleTip[3] - coneBud.y) / (needleTip[3] - needleTip[1])

function fanNormals(root: T.Vector3, tip: T.Vector3, span: T.Vector3, bend: number) {
  const curve = span.clone().normalize().multiplyScalar(bend)
  return [root, tip.clone().sub(curve).normalize(), tip.clone().add(curve).normalize(), root]
}

// One mesh per prototype, including its wood and flexible sprays.
class Branches {
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  uv: number[] = []
  indices: number[] = []
  flex: number[] = []

  quad(
    vertices: T.Vector3[],
    normals: T.Vector3[],
    cell: number,
    shade: T.Color,
    tip = 1,
    rect = [0.01, 0.01, 0.99, 0.99],
    flutter = false,
  ) {
    const i = this.positions.length / 3
    const wood = cell === tile.bark || cell === tile.paper
    const u = cell % 4, v = Math.floor(cell / 4)
    for (let j = 0; j < 4; j++) {
      const point = vertices[j], normal = normals[j % normals.length]
      this.positions.push(point.x, point.y, point.z)
      this.normals.push(normal.x, normal.y, normal.z)
      const outer = j === 1 || j === 2
      const light = outer ? tip : 1
      this.colors.push(shade.r * light, shade.g * light, shade.b * light)
      // Wood is rigid, needles transmit little light, broad leaves more.
      // Only the free end of an aspen blade receives the flutter animation.
      this.flex.push(wood ? -1 : cell <= tile.black ? 0 : flutter && j >= 2 ? 1 : 0.5)
      this.uv.push((u + rect[outer ? 2 : 0]) / 4, 1 - (v + rect[j < 2 ? 3 : 1]) / 4)
    }
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }

  // Two crossed stalk faces and a closed cone. Stagger the two
  // three-point rings to round out the silhouette in eight quads.
  cone(root: T.Vector3, radial: T.Vector3, size: number) {
    const side = new V(-radial.z, 0, radial.x)
    const top = root.clone().addScaledVector(radial, size * .52).addScaledVector(side, size * .74)
    top.y -= size * .36
    const bottom = top.clone().addScaledVector(side, size * .27)
    bottom.y -= size
    const neck = top.clone().lerp(bottom, .08)
    const wood = new T.Color(0xa18a71)
    for (const axis of [side, radial]) {
      const r = axis.clone().multiplyScalar(.00035)
      this.quad([root.clone().sub(r), root.clone().add(r), neck.clone().add(r), neck.clone().sub(r)],
        [radial], tile.bark, wood, 1, [.23, .23, .27, .54])
    }
    const outward = (a: number) => radial.clone().multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a))
    const ring = [0, 1, 2].map(i => {
      const angle = i * 2 * Math.PI / 3
      const n = outward(angle), m = outward(angle + Math.PI / 3)
      return {
        upper: top.clone().lerp(bottom, .24).addScaledVector(n, .00225),
        lower: top.clone().lerp(bottom, .7).addScaledVector(m, .002),
        upperN: n.setY(.76), lowerN: m.setY(-.62),
      }
    })
    const tint = new T.Color(0xe1b476)
    const up = new V(0, 1, 0), down = new V(0, -1, 0)
    for (let i = 0; i < 3; i++) {
      const a = ring[i], b = ring[(i + 1) % 3]
      const u = .1 + .09 * i, v = u + .09
      this.quad([a.upper, top, b.upper, a.lower], [a.upperN, up, b.upperN, a.lowerN], tile.bark, tint, 1, [u, .12, v, .8])
      this.quad([b.lower, bottom, a.lower, b.upper], [b.lowerN, down, a.lowerN, b.upperN], tile.bark, tint, 1, [v, .8, u, .12])
    }
  }

  stem(
    base: T.Vector3,
    top: T.Vector3,
    radius: number,
    taper: number,
    tint: T.Color,
    sides = 7,
    surface: number = tile.bark,
    widthRatio = 1,
    trunk?: { scars: Scar[]; close: boolean; seed: number },
  ) {
    // Transverse branches need round sections after the instance is
    // stretched to tree height. Build in crown-width units, then undo
    // that stretch on the vertices and its inverse on the normals.
    // Keep the same horizontal ring at both sides of a trunk joint. A
    // new perpendicular cut for each bend leaves daylight in the seam.
    const axis = trunk ? new V(0, 1, 0) : top.clone().sub(base)
    axis.y /= widthRatio
    axis.normalize()
    const s = new V().crossVectors(axis, new V(0, 0, 1)).normalize(),
      t = new V().crossVectors(axis, s)
    const ring = (i: number) =>
      s
        .clone()
        .multiplyScalar(Math.cos((i * 2 * Math.PI) / sides))
        .addScaledVector(t, Math.sin((i * 2 * Math.PI) / sides))
    // The lowest ring sinks into the soil. Widen alternating ridges of
    // that ring to form buttress roots without another strip of faces.
    // Compute before cutting scars so the cut edges stay on the stem.
    const startVertex = this.flex.length
    const basal = trunk && base.y < 0
    const foot = (side: number) => {
      if (!basal) return radius
      const angle = (side % sides) * 2 * Math.PI / sides
      const ridge = 0.5 + 0.5 * Math.cos(angle * 3 + trunk.seed * 1.41 + base.x * 42)
      return radius * (1.06 + 0.53 * ridge * ridge)
    }
    // Unwrap each wound across the two bark facets nearest the branch.
    // Splitting those facets leaves no overlapping or floating decal.
    const wounds = trunk?.scars.map(mark => {
      const dir = new V(Math.cos(mark.angle), 0, Math.sin(mark.angle))
      const phase = Math.atan2(t.dot(dir), s.dot(dir)) * sides / (2 * Math.PI)
      return { mark, center: (Math.round(phase) + sides) % sides }
    })
    // Adjacent bark facets share a physical edge, even where a wound
    // or the UV seam requires distinct vertices in the finished mesh.
    const edge = (i: number) => {
      const normal = ring(i)
      const radial = normal.clone().setY(normal.y * widthRatio)
      normal.y /= widthRatio
      return {
        normal,
        root: base.clone().addScaledVector(radial, foot(i)),
        tip: top.clone().addScaledVector(radial, taper),
      }
    }
    const first = edge(0)
    const width = surface === tile.paper ? scarRect[0] - 0.04 : 0.96
    let current = first
    for (let i = 0; i < sides; i++) {
      const { normal: a, root: left, tip: lTip } = current
      current = i + 1 === sides ? first : edge(i + 1)
      const { normal: b, root: right, tip: rTip } = current
      const u = 0.02 + (width * i) / sides
      const wound = wounds?.find(({ center }) => center === i || center === (i + 1) % sides)
      if (!wound) {
        this.quad([left, right, rTip, lTip], [a, b, b, a], surface, tint, 1, [u, 0.01, u + width / sides, 0.99])
        continue
      }
      const strip = (from: number, to: number, rect: number[]) => {
        if (from >= to) return
        this.quad([
          left.clone().lerp(lTip, from), right.clone().lerp(rTip, from),
          right.clone().lerp(rTip, to), left.clone().lerp(lTip, to),
        ], [a, b, b, a], surface, tint, 1, rect)
      }
      const { t: end, height } = wound.mark
      const start = end - height
      const [x0, y0, x1, y1] = scarRect, middle = (x0 + x1) / 2
      strip(0, start, [u, 0.99 - 0.98 * start, u + width / sides, 0.99])
      strip(start, end, wound.center === i ? [middle, y0, x1, y1] : [x0, y0, middle, y1])
      strip(end, 1, [u, 0.01, u + width / sides, 0.99 - 0.98 * end])
    }
    if (basal) {
      // Stain the lower bark where the roots meet the damp forest floor.
      for (let k = startVertex * 3; k < this.positions.length; k += 3) {
        const h = (this.positions[k + 1] - base.y) / (top.y - base.y)
        this.colors[k] *= 0.26 + h * 0.74
        this.colors[k + 1] *= 0.22 + h * 0.78
        this.colors[k + 2] *= 0.18 + h * 0.82
      }
    }
    // At a fork the two thinner leaders do not fill the parent's cross
    // section. Seal its end so the inside never shows from above.
    if (trunk?.close) {
      const start = this.positions.length / 3
      for (let i = 0; i < sides; i++) {
        const n = ring(i)
        this.positions.push(...n.clone().multiplyScalar(taper).add(top).toArray())
        this.normals.push(0, 1, 0)
        this.flex.push(-1)
        this.colors.push(tint.r * 0.62, tint.g * 0.62, tint.b * 0.62)
        this.uv.push((surface % 4 + 0.31 + 0.24 * n.x) / 4, 0.625 + 0.06 * n.z)
        if (i >= 2) this.indices.push(start, start + i - 1, start + i)
      }
    }
  }

  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('flex', new T.Float32BufferAttribute(this.flex, 1))
    g.setIndex(this.indices)
    return g
  }
}

// Camera right on the four equatorial vertices of the upper octahedron,
// viewed from +Z, +X, -Z and -X. The fifth view looks down the trunk.
const axes = [[1, 0], [0, -1], [-1, 0], [0, 1]]

// In the side views the exposed bark is only a few atlas texels
// across. Keep the flare, darker foot and rolled edges legible at that
// scale. A cool paper colour compensates for the warm whole-tree tint.
function hardwoodBark(c: Context, limbs: Limb[], dx: number, dz: number, kind: Kind, id: number) {
  const poplar = kind === 'poplar'
  const paper = kind === 'aspen' ? '#6bac87' : id === species.birch.start ? '#7ebe9a' : '#76b792'
  const bark = c.createLinearGradient(0, 512, 0, 256)
  bark.addColorStop(0, '#222925')
  bark.addColorStop(.09, poplar ? '#363e36' : '#4b6c55')
  bark.addColorStop(.32, poplar ? '#435046' : paper)
  bark.addColorStop(.76, poplar ? '#3c493e' : '#669877')
  const seed = random(9217 + 43 * id)
  for (const { points, radii } of limbs) {
    const rings = points.map(([x, y, z], i) => ({
      x: 128 + (x * dx + z * dz) * 256, y: (1 - y) * 512,
      r: radii[i] * (y < .42 ? 205 : 164),
    }))
    const base = rings[0], top = rings[1]
    if (base.y > 512) {
      // Widen only the lowest few percent, following the close model's
      // buttress roots. Keep the centreline on the same tilted axis.
      const t = (base.y - 495) / (base.y - top.y)
      rings.splice(1, 0, {
        x: base.x + t * (top.x - base.x), y: 495, r: base.r + t * (top.r - base.r),
      })
      base.r *= 1.7
    }
    const band = (lo: number, hi: number, fill: CanvasGradient | string) => {
      c.beginPath()
      for (const p of rings) c.lineTo(p.x + lo * p.r, p.y)
      for (let i = rings.length - 1; i >= 0; i--) c.lineTo(rings[i].x + hi * rings[i].r, rings[i].y)
      c.fillStyle = fill
      c.fill()
    }
    band(-1, 1, bark)
    band(-1, -.41, 'rgba(20,30,25,.43)')
    band(.63, 1, 'rgba(27,37,33,.30)')
    if (poplar) continue
    // Short, broken lenticels and old branch scars. Reuse their heights
    // on both bearings so a turn cannot make a second row of marks.
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1], b = rings[i]
      for (let y = a.y - 7 - seed() * 12; y > Math.max(b.y, 276); y -= 14 + seed() * 29) {
        const t = (a.y - y) / (a.y - b.y)
        const x = a.x + t * (b.x - a.x), r = a.r + t * (b.r - a.r)
        const side = seed() < .5 ? -1 : 1
        const w = seed()
        line(c, x + side * .71 * r, y, x - side * w * .58 * r, y + w * 2,
          1.4 + w ** 3 * 3.2, 'rgba(26,33,30,.7)')
      }
    }
  }
}

function prototype(
  kind: Kind,
  id: number,
  atlas: (tone: number) => HTMLCanvasElement,
  sides: Context[],
  overhead: Context,
  layer: Context,
  spraySize: number,
) {
  const tree = new Branches()
  const spruce = kind === 'white' || kind === 'black',
    sparse = kind === 'black',
    dead = kind === 'snag'
  const shrub = kind === 'alder' || kind === 'willow'
  const pale = kind === 'birch' || kind === 'aspen'
  const bark = new T.Color(pale ? 0xb3ac9e : dead ? 0xaab3be : 0x847769)
  // Separate the close-up detail stream from the original projection seed.
  const detail = random(12345 + 19 * id)
  // Shelves get their own stream so the bough geometry never changes.
  const shelves = random(8191 + 31 * id)
  const radius = (shrub ? 0.019 : 0.009) / species[kind].width
  const { limbs, boughs, marks } = treeForm(kind, id, radius, species[kind].width)
  const skin = pale || dead ? tile.paper : tile.bark
  const branchRatio = spruce || pale ? species[kind].width : 1
  // Aspen bark is the grey of weathered paper, birch nearly white.
  const bole = new T.Color(dead ? 0xb8c3cf : kind === 'aspen' ? 0xc2c4b6 : pale ? 0xfff9ef : 0xc9bfb2)
  for (const limb of limbs) {
    const { points, radii, sides, dark } = limb
    for (let i = 1; i < points.length; i++)
      tree.stem(
        new V(...points[i - 1]),
        new V(...points[i]),
        radii[i - 1],
        radii[i],
        i <= dark ? bark : bole,
        sides,
        skin,
        1,
        spruce || pale ? {
          seed: id,
          scars: marks.filter((m): m is Scar => m.scar && m.limb === limb && m.segment === i),
          close: i === points.length - 1 && limbs.some(child => child.points[0].every((p, k) => p === points[i][k])),
        } : undefined,
      )
  }
  for (const mark of marks) {
    if (mark.scar) continue
    const { at, out: o, size } = mark
    const out = new V(...o), root = new V(...at)
    const edge = new V(-out.z, 0, out.x).multiplyScalar(size * (0.18 + detail() * 0.6))
    const flap = root.clone().addScaledVector(out, size * 0.23)
    flap.y -= 0.001 + detail() * 0.004
    tree.quad(
      [root.clone().sub(edge), root, flap, flap.clone().addScaledVector(edge, -0.83)],
      [out],
      tile.paper,
      bole,
      1,
      [0.2, 0.3, 0.42, 0.32],
    )
  }
  sides.forEach((side, face) => {
    const [dx, dz] = axes[face]
    side.lineCap = 'round'
    if (pale || kind === 'poplar') return hardwoodBark(side, limbs, dx, dz, kind, id)
    for (const { points, radii } of limbs)
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]]
        const low = a[1] < 0.4
        // A constant-width stroke turns the upper half of a spruce
        // into a pole. Taper the projection with its real branch radii.
        const x0 = 128 + (a[0] * dx + a[2] * dz) * 256, y0 = (1 - a[1]) * 512
        const x1 = 128 + (b[0] * dx + b[2] * dz) * 256, y1 = (1 - b[1]) * 512
        if (spruce) {
          const w0 = radii[i - 1] * 186, w1 = radii[i] * 186
          side.beginPath()
          side.moveTo(x0 - w0, y0)
          side.lineTo(x0 + w0, y0)
          side.lineTo(x1 + w1, y1)
          side.lineTo(x1 - w1, y1)
          side.fillStyle = low ? '#584537' : '#534739'
          side.fill()
        } else {
          line(side, x0, y0, x1, y1, (radii[i - 1] + radii[i]) * (low ? 230 : 160),
            dead ? (low ? '#777671' : '#a5aab2') : low ? '#584537' : '#534739')
        }
      }
  })
  boughs.forEach(({ start: from, angle, t, length, rise, spread, shade, slump, bare, cone }, index) => {
    const start = new V(...from),
      y = start.y
    const radial = new V(Math.cos(angle), 0, Math.sin(angle))
    // The terminal shoot grows up the stem. Keep its needle spread
    // and both crossing fans while pulling the tip in over the wood.
    const leader = spruce && index === boughs.length - 1
    const run = leader ? length * .14 : length
    const end = start.clone().addScaledVector(radial, run)
    end.y += rise
    if (bare) {
      const bend = detail()
      const along = spruce ? .39 + .25 * bend : .54
      const elbow = start.clone().lerp(end, along)
      const twig = new V()
      if (spruce) {
        // The remnants of shaded lower whorls are short weathered
        // crotches. The side twig follows the limb before breaking
        // away to either side, instead of repeating a square fork.
        const turn = Math.sin(angle * 4.2)
        const side = new V(-radial.z, 0, radial.x)
        elbow.addScaledVector(side, length * .095 * turn)
        elbow.y -= length * branchRatio * (.05 + .12 * bend)
        const split = length * (.11 + .16 * bend) * Math.sign(turn)
        twig.copy(elbow).lerp(end, .24 + .28 * Math.abs(turn)).addScaledVector(side, split)
        twig.y -= (.29 + .61 * bend) * Math.abs(split) * branchRatio
      } else {
        elbow.addScaledVector(radial, 0.035)
        elbow.y -= bend * 0.011
        twig.copy(elbow).add(new V(-radial.z * 0.09, -0.02, radial.x * 0.09))
      }
      const wood = spruce ? bark.clone().lerp(bole, .26 + .33 * bend) : bark
      tree.stem(start, elbow, spruce ? 0.0052 : 0.0038, 0.0021, wood, 3, skin, branchRatio)
      tree.stem(elbow, end, 0.0021, 0.0005, wood, 3, skin, branchRatio)
      tree.stem(elbow, twig, 0.0018, 0.0005, wood, 3, skin, branchRatio)
      sides.forEach((side, face) => {
        const [dx, dz] = axes[face]
        line(
          side,
          128 + (start.x * dx + start.z * dz) * 256,
          (1 - y) * 512,
          128 + (end.x * dx + end.z * dz) * 256,
          (1 - end.y) * 512,
          2.6,
          dead ? '#9b9b96' : '#604c3b',
        )
      })
      return
    }
    const projection = spruce ? Number(sparse) : pale ? 2 : 3
    const across = new V(-radial.z, 0, radial.x)
    const normal = new V(radial.x, 0.57 + t * 0.55, radial.z).normalize()
    const fork = start.clone().lerp(end, spruce ? 0.54 : 0.43)
    const color = new T.Color().setScalar(shade * (spruce ? 0.73 : 0.81))
    // Broken shelves: more upper fans than lower ones hold a pale upper
    // face. Inner needles and drooping tips stay dark under every fan.
    const shelf = spruce && shelves() < 0.28 + 0.62 * t
    const lift = shelf ? 1.15 : 0.85
    if (spruce) {
      const needle = sparse ? tile.black : tile.white
      // The rachis bows under its old needles before the new growth
      // turns up at the tip. A small sideways bend breaks radial rows.
      const roll = Math.sin(angle * 3.7 + t * 19)
      fork.y -= spread * slump * .53
      fork.addScaledVector(across, length * .09 * roll)
      const span = across.clone().multiplyScalar(length * (.43 + .06 * roll))
      span.y = spread * .66 * roll
      const left = normal.clone().addScaledVector(across, -.58).normalize()
      const right = normal.clone().addScaledVector(across, .58).normalize()
      const innerRatio = .68
      const inner = span.clone().multiplyScalar(innerRatio)
      const outer = span.clone().multiplyScalar(.54)
      tree.quad(
        [
          start.clone().sub(inner),
          fork.clone().sub(span),
          fork.clone().add(span),
          start.clone().add(inner),
        ],
        [left, left, right, right],
        needle,
        color,
        1.65 * lift,
        [0.01, 0.01, needleTip[0], 0.99],
      )
      tree.quad(
        [
          fork.clone().sub(span),
          end.clone().sub(outer),
          end.clone().add(outer),
          fork.clone().add(span),
        ],
        [left, left, right, right],
        needle,
        color.clone().multiplyScalar(1.65 * lift),
        1.21,
        needleTip,
      )
      // Cross the ridge with one young ascending shoot and one older
      // pendant shoot. Roll their transverse axes around the shoot in
      // physical space so at least one fan reads from below or end-on.
      const sunward = roll > 0 ? 1 : -1
      for (const side of [-1, 1]) {
        const young = side === sunward
        // The main spray can vanish edge-on. Root one crossing shoot
        // on the stem itself. The other follows the painted centre of
        // the tapered quad, displaced by its diagonal at the midpoint.
        const station = .25 + detail() * .69
        const u = young ? 0 : station
        const joint = start.clone().lerp(fork, u)
          .addScaledVector(span, (1 - innerRatio) * Math.min(u, 1 - u))
        const tip = joint.clone().lerp(end, .45 + .32 * detail())
          .addScaledVector(across, side * length * (.17 + detail() * .2))
        tip.y += spread * (young ? .46 + detail() * .82 : -.53 - detail() * .65)
        // Keep a second view of the upright shoot when its main face
        // turns edge-on. Offset the tips just enough to split the buds.
        if (leader && young) tip.copy(end).addScaledVector(across, side * length * .08)
        tip.y = Math.min(1, Math.max(.008, tip.y))
        const shoot = tip.clone().sub(joint)
        shoot.y /= branchRatio
        const tangent = new V(-shoot.z, 0, shoot.x).normalize()
        const up = shoot.clone().cross(tangent).normalize().negate()
        const tilt = side * (young ? 1.12 + .36 * detail() : .55 + .46 * detail())
        const fan = tangent.multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt))
        fan.multiplyScalar(length * (.26 + .13 * detail()))
        fan.y *= branchRatio
        // Draw back a shoot near the perimeter, leaving both sides
        // of its fan in the same envelope as the older boughs.
        const radius = Math.max(
          Math.hypot(tip.x + fan.x, tip.z + fan.z),
          Math.hypot(tip.x - fan.x, tip.z - fan.z),
        )
        if (radius > .51) {
          const inward = (.51 - Math.hypot(joint.x, joint.z)) / (radius - Math.hypot(joint.x, joint.z))
          tip.lerp(joint, 1 - inward)
          fan.multiplyScalar(inward)
        }
        const room = Math.min(1.008 - tip.y, tip.y + .02)
        if (Math.abs(fan.y) > room) fan.multiplyScalar(room / Math.abs(fan.y))
        const n = normal.clone().addScaledVector(across, side * .86)
        n.y += young ? .48 : -.39
        n.normalize()
        // The rooted shoot is longer. Trade some width for that reach
        // without shearing either half of the fan.
        fan.multiplyScalar(.93 - (young ? .29 * station : 0))
        tree.quad(
          [
            joint.clone().sub(fan),
            tip.clone().sub(fan),
            tip.clone().add(fan),
            joint.clone().add(fan),
          ],
          fanNormals(normal, n, fan, .39),
          needle,
          color.clone().multiplyScalar(young ? 1.27 : .98),
          young ? 1.35 : .89,
          young ? undefined : [0.01, 0.99, 0.99, 0.01],
        )
      }
      if (cone) {
        const root = fork.clone().lerp(end, budU)
          .addScaledVector(span, budU - 1)
          .addScaledVector(outer, 2 * budV - budU)
        const size = (sparse ? .0028 : .004) * (1 + .14 * Math.sin(angle * 4 + t * 12))
        tree.cone(root, radial, size)
      }
    } else {
      const leaf =
        kind === 'birch'
          ? tile.birch
          : kind === 'aspen'
            ? tile.aspen
            : kind === 'willow'
              ? tile.willow
              : tile.alder
      // Limit the terminal shoots to a plausible length even on the steep
      // leaders. Long straight billboards stretch the shape of each leaf.
      fork.y = end.y - Math.min(rise * 0.67, 0.12)
      const elbow = start
        .clone()
        .lerp(fork, 0.47)
        .addScaledVector(across, (detail() - 0.5) * 0.059)
      elbow.y -= rise * 0.028
      const r = radius * (0.17 + 0.09 * (1 - t)) * (shrub ? 1.85 : 1)
      // Young poplar branches carry the same grey bark as the upper
      // trunk. The darker basal stain crushed the grain on their undersides.
      const wood = kind === 'poplar' ? bole : bark
      tree.stem(start, elbow, r, r * 0.64, wood, 4, skin, branchRatio)
      tree.stem(elbow, fork, r * 0.69, r * 0.26, wood, 3, skin, branchRatio)
      if (!shrub) sides.forEach((side, face) => {
        // Carry the supporting wood through the mesh-to-crown transition.
        // Previously only the leaders survived, with floating leaves above.
        const [dx, dz] = axes[face]
        const x = (p: T.Vector3) => 128 + (p.x * dx + p.z * dz) * 256
        const stem = pale ? '#657375' : '#564438'
        line(side, x(start), (1 - y) * 512, x(elbow), (1 - elbow.y) * 512, 3.4 - t, stem)
        line(side, x(elbow), (1 - elbow.y) * 512, x(fork), (1 - fork.y) * 512, 2.6 - t, stem)
        line(side, x(fork), (1 - fork.y) * 512, x(end), (1 - end.y) * 512, 1.9, '#584334')
      })
      // Distinct forks, each with its own orientation, catch light between
      // clusters instead of intersecting two full-width planes at the trunk.
      for (let j = -1; j <= 1; j++) {
        const tip = end.clone().addScaledVector(across, j * length * (0.24 + detail() * 0.27))
        tip.y += Math.min(0.15, 1 - tip.y) * (detail() - 0.61)
        tip.addScaledVector(radial, (detail() - 0.5) * length * 0.32)
        const span = across.clone().multiplyScalar(length * (0.24 + detail() * 0.26))
        span.addScaledVector(radial, (detail() - 0.5) * length * 0.55)
        span.y = (j === -1 ? -1 : 1) * Math.min(0.1, spread * (0.27 + detail() * 0.43))
        // A span nearly parallel to its shoot stretches a handful of
        // leaves across the entire fork. Square it up in tree proportions.
        if (!shrub) {
          const ratio = species[kind].width
          const shoot = tip.clone().sub(fork)
          shoot.y /= ratio
          span.y /= ratio
          const extent = shoot.lengthSq()
          if (extent > 1e-6) {
            span.addScaledVector(shoot, -span.dot(shoot) / extent)
            span.setLength(Math.min(length * 0.46, Math.sqrt(extent) * 0.55))
            if (kind === 'birch') {
              // Roll the outer shoots apart, keeping each blade planar.
              // A fold along the quad diagonal makes the grazing fade
              // drop one triangle before its neighbour.
              const roll = .21 + .16 * Math.sin(angle * 2.7 + t * 14 + j * 2.1)
              span.applyAxisAngle(shoot.normalize(), roll)
            }
          }
          span.y *= ratio
        }
        const n = normal
          .clone()
          .addScaledVector(across, j * 0.68)
          .normalize()
        // The birch artwork already tapers. Equal spans give its two
        // triangles the same UV scale while retaining the original area.
        const birch = kind === 'birch'
        if (birch) span.multiplyScalar(.795)
        const inner = birch ? span : span.clone().multiplyScalar(.59)
        tree.quad(
          [
            fork.clone().sub(inner),
            tip.clone().sub(span),
            tip.clone().add(span),
            fork.clone().add(inner),
          ],
          birch ? fanNormals(normal, n, span, .41) : [normal, n, n, normal],
          leaf,
          color,
          1.55,
          birch && j === 0 ? [0.005, 0.99, 0.99, 0.01] : [0.005, leaf === tile.aspen ? 0.26 : 0.01, 0.99, 0.99],
        )
        if (kind === 'aspen') {
          for (let k = 0; k < 4; k++) {
            const stem = fork.clone().lerp(tip, 0.67 + detail() * 0.23)
            const blade = stem.clone().addScaledVector(across, (detail() - 0.5) * 0.02)
            blade.y -= 0.007 + detail() * 0.004
            const edge = radial.clone().multiplyScalar(0.009).addScaledVector(across, 0.008)
            tree.quad(
              [
                stem.clone().sub(edge),
                stem.clone().add(edge),
                blade.clone().add(edge),
                blade.clone().sub(edge),
              ],
              [n],
              leaf,
              color,
              1.2,
              [0.75, 0, 1, 0.25],
              true,
            )
          }
        }
      }
    }
    // Each half of the conifer layer projects a different sector from
    // the trunk outwards. A projected shoot starts on the bole even if
    // the camera passes behind that sector. Keep its real branch height.
    if (spruce) {
      // Project two actual segments instead of shearing a single
      // image into a tall wedge. Preserve breadth end-on by turning the
      // transverse axis normal to the branch in world units. This also
      // keeps near-vertical sprays from collapsing into a single streak.
      const paint = (ctx: Context, x: number, y: number, w: number, h: number,
                     extent: number, tone: number) => {
        const size = Math.hypot(w, h / branchRatio)
        if (size < .0001) return
        const cross = extent / size * (w < 0 ? -1 : 1)
        ctx.save()
        ctx.transform(w, h, -h * cross / branchRatio, w * cross * branchRatio, x, y)
        ctx.drawImage(atlas(tone), projection * spraySize, 0, spraySize, spraySize, 0, -.5, 1, 1)
        ctx.restore()
      }
      const tipTaper = sparse ? 1 - 0.52 * Math.max(0, (y - 0.82) / 0.18) ** 1.25 : 1
      const margin = sparse ? 0.88 * tipTaper : 1
      const breadth = Math.min(length, spread * 2.35 / branchRatio) * (sparse ? 0.78 * (0.62 + 0.38 * tipTaper) : 1)
      const drop = y - fork.y
      const tone = shelf ? (sparse ? 1.16 : 1.48) : (sparse ? .80 : .95)
      const py = sparse ? 0.035 + 0.94 * (1 - y) : 1 - y
      const span = run * margin * Math.sign(radial.x) * (.49 + .51 * Math.abs(radial.x))
      layer.save()
      layer.translate(48, 96 * py)
      layer.scale(96, 96)
      paint(layer, 0, 0, span * .63, drop, breadth * .82, .7)
      paint(layer, span * .41, drop * .85, span * .59, -rise - drop * .85, breadth * .78, tone)
      layer.restore()
      sides.forEach((ctx, face) => {
        const [dx, dz] = axes[face]
        const along = radial.x * dx + radial.z * dz
        const across = radial.x * dz - radial.z * dx
        const elbow = ((fork.x - start.x) * dx + (fork.z - start.z) * dz) * margin
        const span = run * along * margin
        const fan = length * across * .28 * margin
        ctx.save()
        ctx.translate(128 + (start.x * dx + start.z * dz) * 256 * (sparse ? 0.9 : 1), py * 512)
        ctx.scale(256, 512)
        // Paired laterals open to either side of the stem when viewed
        // down the branch. Preserve the lit outer shoot above the bow.
        paint(ctx, 0, 0, elbow * 1.28 - fan, drop * 1.28 + spread * .39, breadth, .7)
        paint(ctx, elbow * .48, drop * .51, span - elbow * .48 + fan, -rise - drop * .51, breadth * .87, tone)
        ctx.restore()
      })
    } else if (!shrub) {
      // Two scales of growth per fork. Exposed tips sit above the
      // darker, older laterals. The latter hang on birch, while aspen
      // carries a shorter fan tucked against its upright leader.
      const width = .076 + length * .46
      const height = spread * (.62 + .32 * slump)
      const hang = kind === 'birch' ? .55 : kind === 'aspen' ? .28 : .4
      const exposure = Math.cos(angle + id * 2)
      const tip = 1 - end.y + spread * (.19 + .26 * exposure + .32 * (slump - .6))
      const tone = end.y + slump * .16 > .99 ? 1.48 : shade < .81 ? .7 : .95
      const leaves = (ctx: Context, x: number, y: number, w: number, h: number, tilt: number, light: number) => {
        const edge = ctx === layer ? 96 : 256
        const left = Math.abs(w) * (w < 0 ? .44 : .56)
        x = Math.max(left, Math.min(x, edge - Math.abs(w) + left))
        ctx.save()
        ctx.transform(w, tilt, 0, h, x, y)
        ctx.drawImage(atlas(light), projection * spraySize, 0, spraySize, spraySize, -.56, -.5, 1, 1)
        ctx.restore()
      }
      sides.forEach((side, face) => {
        const [dx, dz] = axes[face]
        const along = radial.x * dx + radial.z * dz
        const across = radial.x * dz - radial.z * dx
        const x = start.x * dx + start.z * dz + .5
        const w = width * Math.sign(along) * 256
        const h = height * 512
        const tilt = Math.min(rise, spread) * 512
        leaves(side, (x + length * (.52 * along + .28 * across)) * 256,
          (1 - end.y + spread * (hang + .42 * (slump - .6))) * 512, w * .9, h * .82, tilt * (slump - .56), .7)
        leaves(side, (x + length * .86 * along) * 256,
          tip * 512, w, h, -tilt * (.59 - slump * .51), tone)
      })
      // Populate the relief cards with just the outer shoots facing
      // the viewer. Keep each shoot inside its cell, leaving air between
      // the forks instead of cutting a disc out of a solid layer.
      if (end.z > .06) {
        const u = .5 + start.x + radial.x * length * .8
        const v = .5 + (tip - .32) * 1.42
        const h = height * 1.42
        if (v + h * .55 < 1)
          leaves(layer, 96 * u, 96 * v, 96 * width * Math.sign(radial.x), 96 * h, 96 * h * (slump - .72) * .81, tone)
      }
    } else if (radial.z > -0.12) {
      // Hardwood leaves grow on the outer forks away from the trunk.
      const u = 0.5 + (start.x + radial.x * length * 0.5) * 1.15
      const v = (0.98 - end.y) / 0.7
      layer.save()
      layer.translate(96 * u, 96 * v)
      layer.transform(96 * length * 1.16 * Math.sign(radial.x), -96 * spread * .38, 0, 96 * spread * 2.3, 0, 0)
      layer.drawImage(atlas(1), projection * spraySize, 0, spraySize, spraySize, -0.5, -0.5, 1, 1)
      layer.restore()
    }
    // Project the same boughs in every view, preserving the fork heights
    // through a turn. A spray seen end-on still has some breadth.
    for (let face = shrub ? 0 : sides.length; face <= sides.length; face++) {
      const ctx = sides[face] ?? overhead
      ctx.save()
      if (ctx !== overhead) {
        const [dx, dz] = axes[face]
        const along = radial.x * dx + radial.z * dz
        ctx.translate(128 + (start.x * dx + start.z * dz) * 256, (1 - y) * 512)
        // Leaf clusters grow on the outer forks. Keep their breadth
        // when looking straight down a branch instead of making a fan
        // of long streaks that all meet at the trunk.
        const lateral = length * along
        const half = Math.min(0.15, length * 0.48)
        const tilt = Math.min(spread * 0.57, rise * 0.72)
        ctx.translate(256 * (lateral * 0.66 - half), -512 * (rise - tilt / 2 - spread * 0.14))
        ctx.transform(512 * half, -512 * tilt, 36 * lateral, 576 * spread, 0, 0)
      } else {
        ctx.translate(64 + start.x * 128, 64 + start.z * 128)
        ctx.rotate(angle)
        // Look down onto exposed forks, not a solid disk of leaves
        // centred on the stem. Tip clusters follow the same outer twigs
        // as the side projection, with gaps between neighbouring leaders.
        if (spruce) {
          const fan = .82 + .37 * Math.cos(angle + t * 7.)
          ctx.transform(128 * length, 0, 26 * length * Math.sin(angle), 128 * length * fan, 0, 0)
        } else {
          const half = Math.min(.16, length * .43)
          ctx.translate(128 * (length * .66 - half), 0)
          ctx.scale(256 * half, 128 * Math.min(.39, length * 1.35))
        }
      }
      ctx.globalAlpha = 0.89 + 0.11 * t
      // Exposed high forks sit above darker, older growth. The same
      // group of leaves receives that value on all four side views.
      const tone = spruce ? (shelf ? (sparse ? 1.16 : 1.48) : .7) : end.y < .68 ? .7 : end.y > .89 ? 1.55 : 1
      ctx.drawImage(atlas(tone), projection * spraySize, 0, spraySize, spraySize, 0, -.5, 1, 1)
      ctx.restore()
    }
  })
  return tree.geometry()
}

export function treeModels(highDetail = false) {
  const scale = highDetail ? 2 : 1
  const spraySize = 64 * scale
  const atlas = branchAtlas()
  // Filter the original artwork before shrinking it down to a few texels.
  // Direct Canvas2D minification otherwise drops entire rows of needles.
  const sprays = sheet(4 * spraySize, spraySize)
  sprays.imageSmoothingQuality = 'high'
  sprays.drawImage(atlas, 0, 0, 2048, 512, 0, 0, 4 * spraySize, spraySize)
  // Copies of the sprays scaled in linear light. Canvas filters act on
  // sRGB values, so convert the factor first.
  const tones = new Map([[1, sprays.canvas]])
  const tone = (linear: number) => {
    let copy = tones.get(linear)
    if (!copy) {
      const c = sheet(4 * spraySize, spraySize)
      c.filter = 'brightness(' + linear ** (1 / 2.2) + ')'
      c.drawImage(sprays.canvas, 0, 0)
      tones.set(linear, (copy = c.canvas))
    }
    return copy
  }
  const views = sheet(atlasWidth * scale, atlasHeight * scale)
  const width = crownWidth * scale, height = crownHeight * scale
  const models: T.BufferGeometry[] = []
  for (const kind of Object.keys(species) as Kind[]) {
    const { start, count } = species[kind]
    for (let id = start; id < start + count; id++) {
      const hardwood = id >= species.birch.start && id < species.alder.start
      const sideWidth = hardwood ? leafWidth * scale : width
      const sideHeight = hardwood ? leafHeight * scale : height
      const sides = (hardwood ? axes.slice(0, 2) : axes).map(() => {
        const side = sheet(sideWidth, sideHeight)
        side.scale(sideWidth / 256, sideHeight / 512)
        return side
      })
      const top = sheet(width, width)
      top.scale(width / 128, width / 128)
      // Retain the full vertical frequency of the branch layer. It spans
      // the whole spruce, so a square cell stretched the sprays twofold.
      const layer = sheet(width, height)
      layer.scale(width / 96, height / 96)
      models[id] = prototype(kind, id, tone, sides, top, layer, spraySize)
      // Only the compact shrub layer needs a feathered perimeter.
      // Black spruce upper clubs get a subtle margin fade so tips never
      // clip squarely against the cell borders into blocky spears.
      if (id >= species.alder.start) {
        const fade = layer.createRadialGradient(48, 48, 28, 48, 48, 48)
        fade.addColorStop(0, '#fff')
        fade.addColorStop(1, 'transparent')
        layer.globalCompositeOperation = 'destination-in'
        layer.fillStyle = fade
        layer.fillRect(0, 0, 96, 96)
      } else if (id >= species.black.start && id < species.birch.start) {
        const soften = (ctx: Context, w: number, h: number) => {
          ctx.save()
          ctx.globalCompositeOperation = 'destination-in'
          const topFade = ctx.createLinearGradient(0, 0, 0, h * 0.06)
          topFade.addColorStop(0, 'transparent')
          topFade.addColorStop(1, '#fff')
          ctx.fillStyle = topFade
          ctx.fillRect(0, 0, w, h)
          const sideFade = ctx.createLinearGradient(0, 0, w, 0)
          sideFade.addColorStop(0, 'transparent')
          sideFade.addColorStop(0.06, '#fff')
          sideFade.addColorStop(0.94, '#fff')
          sideFade.addColorStop(1, 'transparent')
          ctx.fillStyle = sideFade
          ctx.fillRect(0, 0, w, h)
          ctx.restore()
        }
        soften(layer, 96, 96)
        for (const side of sides) soften(side, 256, 512)
      }
      const x = (id * stride + gutter) * scale
      views.drawImage(layer.canvas, x, (sprayRow + gutter) * scale)
      sides.forEach(({ canvas }, face) => {
        if (!hardwood) return views.drawImage(canvas, x, (face * row + gutter) * scale)
        // Fronts down the first column, right sides down the second.
        // The fourth front fits at the foot of the second column.
        const base = species.birch.start * stride + gutter
        const i = id - species.birch.start
        if (face === 0 && id < species.poplar.start) {
          views.drawImage(canvas, base * scale, (i * leafRow + gutter) * scale)
        } else {
          const slot = face === 0 ? species.alder.start - species.birch.start : i
          views.save()
          views.transform(0, 1, 1, 0, 0, 0)
          views.drawImage(canvas, (slot * leafStride + gutter) * scale, (base + leafStride) * scale)
          views.restore()
        }
      })
      views.drawImage(top.canvas, x, (topRow + gutter) * scale)
    }
  }
  const branches = new T.CanvasTexture(atlas),
    crowns = new T.CanvasTexture(views.canvas)
  // Weight branch colours by coverage before generating the mip chain.
  crowns.premultiplyAlpha = true
  branches.anisotropy = 2
  branches.colorSpace = crowns.colorSpace = T.SRGBColorSpace
  return { models, branches, crowns, detail: closeAtlas() }
}

export function groundModels() {
  const log = new Branches()
  // A spray stands for many narrow blades facing different directions.
  // Favour overhead light so one whole plane cannot read as a black cutout.
  const tuftNormal = (x: number, z: number) => new V(x * 0.26, 1, z * 0.26).normalize()
  const cover = [
    tile.grass,
    tile.sedge,
    tile.dwarf,
    tile.berry,
    tile.fireweed,
    tile.moss,
    tile.lichen,
    tile.reindeer,
  ].map((id) => {
    const plant = new Branches()
    const mat = id >= tile.moss
    const blades = id === tile.sedge || id === tile.grass
    const count = mat ? 5 : 3
    for (let i = 0; i < count; i++) {
      // Three crossed sprays meet at the root, then splay out above the soil.
      const angle = i * (blades ? (2 * Math.PI) / 3 : 2.4)
      const dx = Math.cos(angle),
        dz = Math.sin(angle)
      const out = new V(dx, 0, dz)
      const edge = new V(-dz, 0, dx).multiplyScalar(mat ? 0.56 : blades ? 0.54 : 0.47)
      const plume = id === tile.fireweed
      const base = out.clone().multiplyScalar(mat ? -0.18 : 0.02 + i * 0.035)
      const top = out.clone().multiplyScalar(mat ? 0.32 : plume ? 0.16 : 0.11 + i * 0.09)
      top.y = 1 - (plume ? 0.09 : 0.15) * (i % 3)
      const crown = edge.clone().multiplyScalar(mat ? 1 : blades ? 1.08 : 1.03)
      if (!mat) edge.multiplyScalar(blades ? 0.77 : 0.94)
      plant.quad(
        [
          base.clone().sub(edge),
          base.clone().add(edge),
          top.clone().add(crown).setY(top.y * (i % 2 ? 0.78 : 1)),
          top.clone().sub(crown).setY(top.y * (i % 2 ? 1 : 0.81)),
        ],
        [blades ? tuftNormal(dx, dz) : new V(dx * (mat ? 0.39 : 1), 1, dz * (mat ? 0.39 : 1)).normalize()],
        id,
        new T.Color().setScalar(mat ? 0.72 : 0.92),
      )
    }
    return plant.geometry()
  })
  // Five vertices per arch: an upright green base, a fold catching
  // skylight and a single straw tip. Outer blades bow over the skirt.
  const grass = new Branches()
  // A dense heart of fine grass between the individually modelled blades.
  for (const a of [0, 1.67]) {
    const side = new V(Math.cos(a), 0, Math.sin(a))
    const up = new V(0, 0.71, 0)
    grass.quad(
      [side.clone().multiplyScalar(-0.19), side.clone().multiplyScalar(0.19),
       up.clone().addScaledVector(side, 0.32), up.clone().addScaledVector(side, -0.32)],
      [tuftNormal(-side.z, side.x)], tile.grass, new T.Color(0.78, 0.7, 0.52),
    )
  }
  const rng = random(1561)
  for (let i = 0; i < 12; i++) {
    const a = i * 2.4 + rng() * 0.34
    const radial = new V(Math.cos(a), 0, Math.sin(a))
    const edge = new V(-radial.z, 0, radial.x).multiplyScalar(0.007 + rng() * 0.007)
    const r = (i + rng()) / 12
    const root = radial.clone().multiplyScalar(0.04 + r * 0.12)
    const fold = root.clone().addScaledVector(radial, 0.035 + r * 0.07)
    fold.y = 0.52 + rng() * 0.23 - r * 0.19
    const tip = fold.clone().addScaledVector(radial, 0.05 + r * 0.18)
    tip.y += 0.34 - r * r * 0.52
    const tint = new T.Color(i % 3 ? 0xafb452 : 0xd4a752)
    const start = grass.flex.length
    for (const [j, point] of [root, root, fold, fold, tip].entries()) {
      const p = point.clone().addScaledVector(edge, [-1, 1, -0.65, 0.65, 0][j])
      grass.positions.push(...p.toArray())
      grass.normals.push(...new V(-radial.x, j < 2 ? 0.25 : 1.6, -radial.z).normalize().toArray())
      grass.colors.push(...tint.clone().multiplyScalar(j < 2 ? 0.56 : j < 4 ? 1 : 1.45).toArray())
      // Reuse the pale paper grain, marking these strips as live foliage.
      grass.uv.push((1.1 + 0.01 * (j % 2)) / 4, 1 - (1.29 - 0.04 * (j >> 1)) / 4)
      grass.flex.push(0.5)
    }
    grass.indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3, start + 2, start + 3, start + 4)
  }
  cover.push(grass.geometry())

  // A flattened underside keeps bark in the duff as the scatterer
  // rolls each log about its long axis. Stagger the exposed fibres.
  const rings = [
    [
      new V(-0.45, 0.061, 0.009),
      new V(-0.485, 0.017, 0.052),
      new V(-0.5, -0.035, 0.029),
      new V(-0.49, -0.031, -0.036),
      new V(-0.468, 0.028, -0.046),
    ],
    [
      new V(-0.231, 0.032, 0.002),
      new V(-0.18, 0.009, 0.032),
      new V(-0.257, -0.026, 0.018),
      new V(-0.22, -0.026, -0.021),
      new V(-0.195, 0.012, -0.028),
    ],
    [
      new V(0.498, 0.024, -0.003),
      new V(0.422, 0.006, 0.021),
      new V(0.495, -0.02, 0.011),
      new V(0.455, -0.019, -0.016),
      new V(0.464, 0.009, -0.023),
    ],
  ]
  const radial = rings.map((ring) => ring.map((p) => new V(0, p.y, p.z).normalize()))
  const bark = new T.Color(1.72, 1.57, 1.42)
  const grain = new T.Color(0.49, 0.32, 0.18)
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 5; j++) {
      const k = (j + 1) % 5
      const tint = bark.clone().multiplyScalar([1.21, 0.73, 0.42, 0.82, 1.07][j] * (i ? 1 : 0.77))
      // Restart the bark grain at the crooked shoulder of the root plate.
      log.quad(
        [rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]],
        [radial[i][j], radial[i][k], radial[i + 1][k], radial[i + 1][j]],
        tile.bark,
        tint,
        1,
        [0.02 + 0.19 * j, 0.01, 0.02 + 0.19 * (j + 1), 0.99],
      )
    }

  // Broken end grain and tapered stubs share the existing opaque atlas.
  function facet(a: T.Vector3, b: T.Vector3, c: T.Vector3, end: boolean) {
    const first = log.flex.length
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    const tint = end ? grain : bark
    for (const p of [a, b, c]) {
      log.positions.push(...p.toArray())
      log.normals.push(...normal.toArray())
      log.colors.push(...tint.toArray())
      log.flex.push(-2)
    }
    // Keep exposed fibres in the pale, scar-free strip of the paper tile.
    const cell = end ? tile.paper : tile.bark
    const u = (cell % 4) / 4,
      v = 1 - Math.floor(cell / 4) / 4
    if (end) log.uv.push(u + 0.024, v - 0.08, u + 0.108, v - 0.08, u + 0.07, v - 0.05)
    else log.uv.push(u + 0.03, v - 0.24, u + 0.12, v - 0.24, u + 0.072, v - 0.01)
    log.indices.push(first, first + 1, first + 2)
  }
  for (let j = 1; j < 4; j++) {
    facet(rings[0][0], rings[0][j + 1], rings[0][j], true)
    facet(rings[2][0], rings[2][j], rings[2][j + 1], true)
  }
  function spur(base: T.Vector3, tip: T.Vector3, radius: number, cut = false) {
    const axis = tip.clone().sub(base).normalize()
    const side = new V().crossVectors(axis, new V(1, 0, 0)).normalize()
    const up = new V().crossVectors(axis, side)
    const rays = [0, 1, 2].map((j) => {
      const a = (j * Math.PI * 2) / 3
      return side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a))
    })
    const roots = rays.map((n) => base.clone().addScaledVector(n, radius))
    const ends = rays.map((n, j) => tip.clone()
      .addScaledVector(n, radius * 0.41)
      .addScaledVector(axis, radius * [0.82, -0.76, -0.23][j]))
    for (let j = 0; j < 3; j++) {
      const k = (j + 1) % 3
      if (cut) log.quad([roots[j], roots[k], ends[k], ends[j]], [rays[j], rays[k], rays[k], rays[j]], tile.bark, bark)
      else facet(roots[j], roots[k], tip, false)
    }
    if (cut) facet(ends[0], ends[1], ends[2], true)
  }
  spur(new V(-0.416, 0.014, 0.016), new V(-0.49, -0.027, 0.124), 0.026)
  spur(new V(-0.408, 0.017, -0.012), new V(-0.488, 0.084, -0.085), 0.024)
  spur(new V(-0.047, 0.009, 0.005), new V(0.024, 0.081, 0.031), 0.013, true)
  spur(new V(0.233, 0.003, -0.006), new V(0.316, 0.045, -0.093), 0.012)
  // Lay moss directly on the two triangles of the flared shoulder.
  // Preserve their common diagonal so the patch cannot bridge the bark.
  const pad = [rings[0][0], rings[0][1], rings[1][1], rings[1][0]]
  const center = pad[0].clone().lerp(pad[2], .63)
  log.quad(
    pad.map((p) => p.clone().lerp(center, .28).add(new V(0, .0006, .0006))),
    [radial[0][0], radial[0][1], radial[1][1], radial[1][0]],
    tile.moss,
    new T.Color(0.48, 0.43, 0.32),
  )
  // Damp bark and the undersides of broken fibres near the soil.
  for (let i = 0; i < log.positions.length; i += 3) {
    const light = .3 + .7 * T.MathUtils.smoothstep(log.positions[i + 1], -.022, .017)
    for (let j = 0; j < 3; j++) log.colors[i + j] *= light
  }
  // Fallen wood and its attached moss stay rigid together.
  log.flex.fill(-2)
  return { cover, log: log.geometry() }
}
