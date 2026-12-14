import * as T from 'three'
import { random } from '../land'
import { closeAtlas, tile } from './flora/atlas'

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

// A single branch runs out from the left edge. Secondary shoots hang from
// the spruce boughs and fork upwards on the broadleaves.
function spray(c: Context, tile: number) {
  const rng = random(924 + tile)
  const leafy = tile >= 2
  const bark = leafy ? '#65513b' : '#463932'
  let x = 0,
    y = 256
  for (let i = 1; i <= 32; i++) {
    const t = i / 32,
      u = 452 * t,
      v = 256 + (leafy ? -85 : 55) * Math.sin(t * 2.65) + rng() * 7
    line(c, x, y, u, v, 2 + 9 * (1 - t), bark)
    x = u
    y = v
    if (i < 3) continue
    for (const side of [-1, 1]) {
      const len = (0.3 + 0.7 * rng()) * (1 - t * 0.9)
      const dx = len * (45 + rng() * 97),
        dy = side * len * (side > 0 && !leafy ? 217 : 157)
      line(c, x, y, x + dx, y + dy, 2.5, bark)
      const light = 12 + t * 6 + rng() * 13 + (side < 0 ? 6 : 0)
      for (let j = 0; j < 12; j++) {
        const f = rng(),
          a = x + dx * f,
          b = y + dy * f
        const endX = a + 9 + rng() * 38,
          endY = b + (rng() - 0.43) * 78
        line(c, a, b, endX, endY, 1.6, leafy ? bark : '#303e2e')
        if (leafy) {
          for (let k = 0; k < 6; k++) {
            c.fillStyle =
              'hsl(' +
              (tile === 2 ? 55 + rng() * 23 : 69 + rng() * 22) +
              ' 37% ' +
              (light + 3 + rng() * 14) +
              '%)'
            c.beginPath()
            c.ellipse(
              endX + rng() * 26 - 13,
              endY + rng() * 32 - 16,
              3 + rng() * 4,
              7 + rng() * 6,
              rng() * 3,
              0,
              Math.PI * 2,
            )
            c.fill()
          }
        } else {
          c.beginPath()
          c.lineWidth = 2.5
          c.strokeStyle = 'hsl(' + (tile ? 118 : 97) + ' 18% ' + (light + f * 6 + rng() * 7) + '%)'
          for (let k = 0; k < 16; k++) {
            const s = rng(),
              px = a + (endX - a) * s,
              py = b + (endY - b) * s
            c.moveTo(px, py)
            c.lineTo(px + rng() * 14 - 3, py + rng() * 23 - 11)
          }
          c.stroke()
        }
      }
    }
  }
}

function understory(c: Context, tile: number) {
  const rng = random(448 + tile)
  const stems = tile === 1 ? 99 : tile === 2 ? 38 : 13
  for (let i = 0; i < stems; i++) {
    const x = 47 + rng() * 418,
      y = 38 + Math.abs(x - 256) * 0.8 + rng() * 246
    const base = x + (256 - x) * rng() * 0.55
    const flower = tile === 3 && i % 4 === 0
    const hue = tile === 2 ? 29 + rng() * 49 : 59 + rng() * 23
    const tone = 12 + rng() * 18
    if (tile === 1) {
      // Bent blades of sedge, paler where the seed heads catch the light.
      c.fillStyle = 'hsl(' + hue + ' 25% ' + (tone + 16) + '%)'
      c.beginPath()
      c.moveTo(base - 2, 512)
      c.quadraticCurveTo(base, y, x, y)
      c.quadraticCurveTo(base + 4, y, base + 2, 512)
      c.fill()
      if (i % 7 === 0) line(c, x, y, x + (x - base) * 0.14, y - 21, 3, '#ac925d')
      continue
    }
    line(c, base, 512, x, y, 3, '#615238')
    for (let j = 0; j < 18; j++) {
      const t = j / 18,
        u = x + (1 - t) * (base - x),
        v = 512 + (y - 512) * t
      const bloom = flower && t > 0.67
      c.fillStyle = bloom ? '#b74976' : 'hsl(' + hue + ' 32% ' + (tone + t * 16 + rng() * 7) + '%)'
      c.beginPath()
      c.ellipse(
        u + ((j % 2) * 2 - 1) * (bloom ? 5 : 10),
        v,
        bloom ? 6 : 3 + rng() * 5,
        bloom ? 7 : 12 + rng() * 11,
        ((j % 2) * 2 - 1) * (0.6 + rng() * 0.75),
        0,
        Math.PI * 2,
      )
      c.fill()
    }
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
    for (let j = 0; j < 4; j++) {
      this.positions.push(...vertices[j].toArray())
      this.normals.push(...normals[j % normals.length].toArray())
      const outer = j === 1 || j === 2
      this.colors.push(
        ...shade
          .clone()
          .multiplyScalar(outer ? tip : 1)
          .toArray(),
      )
      // Negative flex marks the opaque bark tiles. Aspen petioles stay attached while their
      // tips pivot independently, identified by a shared UV region in the atlas.
      this.flex.push(cell === tile.bark || cell === tile.paper ? -1 : flutter && j >= 2 ? 1 : 0)
      this.uv.push(
        ((cell % 4) + rect[outer ? 2 : 0]) / 4,
        1 - (Math.floor(cell / 4) + rect[j < 2 ? 3 : 1]) / 4,
      )
    }
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }

  stem(
    base: T.Vector3,
    top: T.Vector3,
    radius: number,
    taper: number,
    tint: T.Color,
    sides = 7,
    surface: number = tile.bark,
  ) {
    const axis = top.clone().sub(base).normalize()
    const s = new V().crossVectors(axis, new V(0, 0, 1)).normalize(),
      t = new V().crossVectors(axis, s)
    const ring = (i: number) =>
      s
        .clone()
        .multiplyScalar(Math.cos((i * 2 * Math.PI) / sides))
        .addScaledVector(t, Math.sin((i * 2 * Math.PI) / sides))
    for (let i = 0; i < sides; i++) {
      const a = ring(i),
        b = ring(i + 1)
      this.quad(
        [
          base.clone().addScaledVector(a, radius),
          base.clone().addScaledVector(b, radius),
          top.clone().addScaledVector(b, taper),
          top.clone().addScaledVector(a, taper),
        ],
        [a, b, b, a],
        surface,
        tint,
        1,
        [0.02 + (0.96 * i) / sides, 0.01, 0.02 + (0.96 * (i + 1)) / sides, 0.99],
      )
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

function prototype(
  kind: Kind,
  id: number,
  atlas: (tone: number) => HTMLCanvasElement,
  sides: Context[],
  overhead: Context,
) {
  const rng = random(4163 + id * 712)
  const tree = new Branches()
  const spruce = kind === 'white' || kind === 'black',
    sparse = kind === 'black',
    dead = kind === 'snag'
  const shrub = kind === 'alder' || kind === 'willow'
  const pale = kind === 'birch' || kind === 'aspen'
  const bark = new T.Color(pale ? 0x938676 : dead ? 0x9a9084 : 0x847769)
  // Separate the close-up detail stream from the original projection seed.
  const detail = random(12345 + 19 * id)
  // Shelves get their own stream so the bough geometry never changes.
  const shelves = random(8191 + 31 * id)
  const upper: (() => void)[] = []
  const radius = (shrub ? 0.019 : 0.009) / species[kind].width
  const lean = (rng() - 0.5) * (dead ? 0.5 : 0.14)
  const trunk = (y: number) => new V(lean * y * y, y, 0)
  const height = dead ? 1 : spruce ? 0.992 : 0.84
  const skin = pale ? tile.paper : tile.bark
  const bole = new T.Color(pale ? 0xfff9ef : 0xc9bfb2)
  const rings = [-0.03, 0.045, 0.16, 0.29, 0.45, height]
  const widths = [1.65, 1.21, 1.03, 0.93, 0.77, dead ? 0.37 : 0.14]
  for (let i = 1; i < rings.length; i++) {
    tree.stem(
      trunk(rings[i - 1]),
      trunk(rings[i]),
      radius * widths[i - 1],
      radius * widths[i],
      i === 1 && pale ? bark : bole,
      pale ? 10 : 7,
      skin,
    )
  }
  if (kind === 'birch') {
    for (let i = 0; i < 23; i++) {
      const y = 0.05 + detail() * 0.35,
        a = detail() * 6.28
      const out = new V(Math.cos(a), 0, Math.sin(a))
      const edge = new V(-out.z, 0, out.x).multiplyScalar(radius * (0.18 + detail() * 0.6))
      const root = trunk(y).addScaledVector(out, radius * (1.19 - y))
      const flap = root.clone().addScaledVector(out, radius * 0.23)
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
  }
  sides.forEach((side, face) => {
    const bend = lean * axes[face][0] * 256
    const mid = 128 + bend * 0.2
    // The crowns multiply the whole view by the warm autumn tint. Start the
    // pale bark cool so a typical tint leaves it grey white, not salmon.
    line(side, 128, 512, mid, 282, radius * 460, pale ? '#7faab0' : '#584537')
    line(side, mid, 282, 128 + bend * height * height, 512 * (1 - height), radius * 185, '#534739')
  })
  const count = dead ? 20 : shrub ? 12 : spruce ? (sparse ? 66 : 90) : 35
  const base = shrub ? 0.03 : spruce ? 0.07 + rng() * 0.2 : 0.16 + rng() * 0.18
  let angle = 0
  for (let i = 0; i < count; i++) {
    angle += 2.4 + (rng() - 0.5) * 0.91
    const t = (i + rng() * 0.7) / count
    const y = base + t * (height - base)
    const start = trunk(y)
    const radial = new V(Math.cos(angle), 0, Math.sin(angle))
    const length =
      (0.29 + rng() * 0.23) *
      (spruce ? 0.09 + 0.91 * (1 - t) ** 0.72 : 0.21 + 0.79 * Math.sin(0.87 + t * 1.87))
    const rise = spruce
      ? length * (0.134 * t - 0.122 + rng() * 0.11)
      : (1 - y) * (0.1 + rng() * 0.75)
    const end = start.clone().addScaledVector(radial, length)
    end.y += rise
    if (dead || (spruce && t < 0.16 && rng() < 0.46)) {
      end.y = y + (rng() - 0.53) * 0.15
      const elbow = start.clone().lerp(end, 0.54).addScaledVector(radial, 0.035)
      elbow.y -= detail() * 0.011
      tree.stem(start, elbow, 0.0038, 0.0021, bark, 3)
      tree.stem(elbow, end, 0.0021, 0.0005, bark, 3)
      tree.stem(
        elbow,
        elbow.clone().add(new V(-radial.z * 0.09, -0.02, radial.x * 0.09)),
        0.0018,
        0.0005,
        bark,
        3,
      )
      sides.forEach((side, face) => {
        const [dx, dz] = axes[face]
        line(
          side,
          128 + start.x * dx * 256,
          (1 - y) * 512,
          128 + (end.x * dx + end.z * dz) * 256,
          (1 - end.y) * 512,
          2.6,
          '#604c3b',
        )
      })
      continue
    }
    const projection = spruce ? Number(sparse) : pale ? 2 : 3
    const spread = spruce ? (0.067 + rng() * 0.075) * length : Math.min(0.17, (1 - end.y) * 1.3)
    const shade = 0.48 + t * 0.52 + rng() * 0.25
    const slump = 0.25 + rng() * 0.7
    const across = new V(-radial.z, 0, radial.x)
    const normal = new V(radial.x, 0.57 + t * 0.55, radial.z).normalize()
    const fork = start.clone().lerp(end, spruce ? 0.54 : 0.43)
    const color = new T.Color().setScalar(shade * (spruce ? 0.73 : 0.81))
    // Broken shelves: more upper fans than lower ones hold a pale upper
    // face. Inner needles and drooping tips stay dark under every fan.
    const shelf = spruce && shelves() < 0.28 + 0.62 * t
    const lift = shelf ? 1.15 : 0.85
    if (spruce) {
      fork.y -= spread * slump
      const needle = sparse ? tile.black : tile.white
      // Fold the leader at the low point. Two pendant shoots grow out
      // of the elbow on opposite sides, each below the central ridge.
      const span = across.clone().multiplyScalar(length * 0.46)
      span.y = spread * 0.69
      const inner = span.clone().multiplyScalar(0.52)
      const outer = span.clone().multiplyScalar(0.61)
      tree.quad(
        [
          start.clone().sub(inner),
          fork.clone().sub(span),
          fork.clone().add(span),
          start.clone().add(inner),
        ],
        [normal],
        needle,
        color,
        1.65 * lift,
        [0.01, 0.01, 0.52, 0.99],
      )
      tree.quad(
        [
          fork.clone().sub(span),
          end.clone().sub(outer),
          end.clone().add(outer),
          fork.clone().add(span),
        ],
        [normal],
        needle,
        color.clone().multiplyScalar(1.65 * lift),
        1.21,
        [0.52, 0.01, 0.99, 0.99],
      )
      for (const side of [-1, 1]) {
        const joint = start.clone().lerp(fork, 0.47 + detail() * 0.48)
        const droop = joint
          .clone()
          .lerp(end, 0.52 + 0.32 * detail())
          .addScaledVector(across, side * length * (0.21 + detail() * 0.22))
        droop.y -= spread * (0.48 + detail() * 0.59)
        const fan = across.clone().multiplyScalar(length * 0.18)
        fan.y = side * spread * 0.68
        const n = normal
          .clone()
          .addScaledVector(across, side * 0.76)
          .normalize()
        tree.quad(
          [
            joint.clone().sub(fan),
            droop.clone().sub(fan),
            droop.clone().add(fan),
            joint.clone().add(fan),
          ],
          [normal, n, n, normal],
          needle,
          color.clone().multiplyScalar(1.25),
          0.68,
        )
      }
      if (i % 8 === 0) {
        const top = fork.clone().lerp(end, 0.57)
        const belly = top.clone().add(new V(0, -0.003, 0))
        const tip = belly.clone().add(new V(0.002, -0.005, 0))
        const cone = new T.Color(0xf9ba75)
        tree.stem(top, belly, 0.002, 0.006, cone, 4)
        tree.stem(belly, tip, 0.006, 0.001, cone, 4)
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
      tree.stem(start, elbow, r, r * 0.64, bark, 4, skin)
      tree.stem(elbow, fork, r * 0.69, r * 0.26, bark, 3, skin)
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
          }
          span.y *= ratio
        }
        const n = normal
          .clone()
          .addScaledVector(across, j * 0.68)
          .normalize()
        const inner = span.clone().multiplyScalar(0.59)
        tree.quad(
          [
            fork.clone().sub(inner),
            tip.clone().sub(span),
            tip.clone().add(span),
            fork.clone().add(inner),
          ],
          [normal, n, n, normal],
          leaf,
          color,
          1.55,
          [0.005, leaf === tile.aspen ? 0.26 : 0.01, 0.99, 0.99],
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
    // Project the same boughs in every view, preserving the fork heights
    // through a turn. A spray seen end-on still has some breadth.
    for (let face = 0; face <= sides.length; face++) {
      const ctx = sides[face] ?? overhead
      ctx.save()
      if (ctx !== overhead) {
        const [dx, dz] = axes[face]
        const along = radial.x * dx + radial.z * dz
        ctx.translate(128 + start.x * dx * 256, (1 - y) * 512)
        if (spruce) {
          // Include the pendant shoots on both sides of the main bough.
          // A single thin leader disappears almost completely in the mips.
          const span = length * (0.46 + 0.54 * Math.abs(along)) * Math.sign(along)
          const drop = spread * (0.4 + slump) - rise
          ctx.transform(256 * span, 512 * drop, -64 * span, 2048 * spread, 0, 0)
        } else {
          // Leaf clusters grow on the outer forks. Keep their breadth
          // when looking straight down a branch instead of making a fan
          // of long streaks that all meet at the trunk.
          const lateral = length * along
          const half = Math.min(0.15, length * 0.48)
          const tilt = Math.min(spread * 0.57, rise * 0.72)
          ctx.translate(256 * (lateral * 0.66 - half), -512 * (rise - tilt / 2 - spread * 0.14))
          ctx.transform(512 * half, -512 * tilt, 36 * lateral, 576 * spread, 0, 0)
        }
      } else {
        ctx.translate(64 + start.x * 128, 64)
        ctx.rotate(angle)
        ctx.scale(128 * length, 256 * length)
      }
      ctx.globalAlpha = 0.89 + 0.11 * t
      if (spruce && ctx !== overhead) {
        // Shade the whole bough, then light its upper shoots once every
        // tier is in place. Painting atop the existing coverage keeps the
        // silhouette and alpha identical to the single pass.
        ctx.drawImage(atlas(0.7), projection * 64, 0, 64, 64, 0, -0.5, 1, 1)
        const m = ctx.getTransform(),
          alpha = ctx.globalAlpha
        upper.push(() => {
          ctx.setTransform(m)
          ctx.globalAlpha = alpha
          ctx.drawImage(atlas(shelf ? 1.55 : 0.95), projection * 64, 0, 64, 32, 0, -0.5, 1, 0.5)
        })
      } else ctx.drawImage(atlas(spruce ? (shelf ? 1.1 : 0.85) : 1), projection * 64, 0, 64, 64, 0, -0.5, 1, 1)
      ctx.restore()
    }
  }
  for (const side of sides) {
    side.save()
    side.globalCompositeOperation = 'source-atop'
  }
  for (const draw of upper) draw()
  for (const side of sides) side.restore()
  return tree.geometry()
}

export function treeModels() {
  const atlas = branchAtlas()
  // Filter the original artwork before shrinking it down to a few texels.
  // Direct Canvas2D minification otherwise drops entire rows of needles.
  const sprays = sheet(256, 64)
  sprays.imageSmoothingQuality = 'high'
  sprays.drawImage(atlas, 0, 0, 2048, 512, 0, 0, 256, 64)
  // Copies of the sprays scaled in linear light. Canvas filters act on
  // sRGB values, so convert the factor first.
  const tones = new Map([[1, sprays.canvas]])
  const tone = (linear: number) => {
    let copy = tones.get(linear)
    if (!copy) {
      const c = sheet(256, 64)
      c.filter = 'brightness(' + linear ** (1 / 2.2) + ')'
      c.drawImage(sprays.canvas, 0, 0)
      tones.set(linear, (copy = c.canvas))
    }
    return copy
  }
  const views = sheet(2048, 1152)
  const models: T.BufferGeometry[] = []
  for (const kind of Object.keys(species) as Kind[]) {
    const { start, count } = species[kind]
    for (let id = start; id < start + count; id++) {
      const sides = axes.map(() => {
        const side = sheet(96, 192)
        side.scale(96 / 256, 192 / 512)
        return side
      })
      const top = sheet(128, 128)
      models[id] = prototype(kind, id, tone, sides, top)
      sides.forEach(({ canvas }, face) => views.drawImage(canvas, id * 128 + 16, face * 256 + 32))
      views.drawImage(top.canvas, id * 128 + 16, 1040, 96, 96)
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
      const edge = new V(-dz, 0, dx).multiplyScalar(mat ? 0.63 : blades ? 0.54 : 0.47)
      const base = out.clone().multiplyScalar(mat ? -0.23 : blades ? 0 : 0.04)
      const top = out.clone().multiplyScalar(mat ? 0.42 : blades ? 0.19 : 0.28)
      top.y = 1 - 0.15 * (i % 3)
      plant.quad(
        [
          base.clone().sub(edge),
          base.clone().add(edge),
          top.clone().add(edge),
          top.clone().sub(edge),
        ],
        [new V(dx * 0.39, 1, dz * 0.39).normalize()],
        id,
        new T.Color().setScalar(mat ? 0.53 : 0.78),
      )
    }
    return plant.geometry()
  })
  // Thin blades break up the base of the very closest tufts. A small
  // opaque patch of the paper tile supplies subtle grain along each blade.
  const grass = new Branches()
  const rng = random(1561)
  for (let i = 0; i < 22; i++) {
    const a = rng() * 6.28
    const root = new V(rng() - 0.5, 0, rng() - 0.5)
    const top = root.clone().add(new V(0.09 * Math.cos(a), 0.36 + rng() * 0.66, 0.09 * Math.sin(a)))
    const edge = new V(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.009)
    const tint = new T.Color(i % 4 ? 0x98a746 : 0xc5a558)
    grass.quad(
      [
        root.clone().sub(edge),
        root.clone().add(edge),
        top.clone().addScaledVector(edge, 0.09),
        top.clone().addScaledVector(edge, -0.09),
      ],
      [new V(0, 1, 0)],
      tile.paper,
      tint,
      1,
      [0.1, 0.2, 0.11, 0.29],
    )
  }
  cover.push(grass.geometry())
  log.stem(new V(-0.5, 0, 0), new V(0.5, 0, 0), 0.031, 0.019, new T.Color(0.69, 0.62, 0.56))
  for (let j = 0; j < 4; j++) {
    const x = j * 0.18 - 0.31
    log.stem(
      new V(x, 0, 0),
      new V(x + 0.1, 0.05 + 0.04 * Math.sin(j * 7), 0.13 * Math.cos(j * 5)),
      0.012,
      0.004,
      new T.Color(0.49, 0.45, 0.39),
      3,
    )
  }
  return { cover, log: log.geometry() }
}
