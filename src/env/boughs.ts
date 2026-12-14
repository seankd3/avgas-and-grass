import * as T from 'three'
import { random } from '../land'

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
// All prototypes share one material. Only the stem needs a closed surface.
// The two planes of each spray meet at its woody axis.
class Branches {
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  uv: number[] = []
  indices: number[] = []

  quad(vertices: T.Vector3[], normals: T.Vector3[], tile: number, shade: T.Color, tip = 1) {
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
      this.uv.push(
        ((tile % 4) + (outer ? 0.995 : 0.005)) / 4,
        1 - (Math.floor(tile / 4) + (j < 2 ? 0.995 : 0.005)) / 2,
      )
    }
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }

  stem(base: T.Vector3, top: T.Vector3, radius: number, taper: number, tint: T.Color, sides = 7) {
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
        4,
        tint,
      )
    }
  }

  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setIndex(this.indices)
    return g
  }
}

function prototype(
  kind: Kind,
  id: number,
  atlas: HTMLCanvasElement,
  side: Context,
  overhead: Context,
) {
  const rng = random(4163 + id * 712)
  const tree = new Branches()
  const spruce = kind === 'white' || kind === 'black',
    sparse = kind === 'black',
    dead = kind === 'snag'
  const shrub = kind === 'alder' || kind === 'willow'
  const pale = kind === 'birch' || kind === 'aspen'
  const bark = new T.Color(pale ? 0xfff7dd : dead ? 0x9a9084 : 0x978373).multiplyScalar(
    pale ? 3 : 1,
  )
  const radius = (shrub ? 0.019 : 0.009) / species[kind].width
  const lean = (rng() - 0.5) * (dead ? 0.5 : 0.14)
  const trunk = (y: number) => new V(lean * y * y, y, 0)
  const height = dead ? 1 : spruce ? 0.992 : 0.84
  tree.stem(trunk(-0.03), trunk(0.45), radius * 1.32, radius * 0.77, bark)
  tree.stem(trunk(0.45), trunk(height), radius * 0.77, dead ? radius * 0.37 : 0.004, bark)
  line(side, 128, 512, 128 + lean * 0.2 * 256, 282, radius * 460, pale ? '#b4a992' : '#584537')
  line(
    side,
    128 + lean * 0.2 * 256,
    282,
    128 + lean * height * height * 256,
    512 * (1 - height),
    radius * 185,
    '#534739',
  )
  const count = dead ? 20 : spruce ? (sparse ? 66 : 90) : 35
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
      tree.stem(start, end, 0.012, 0.002, bark, 3)
      line(
        side,
        128 + start.x * 256,
        (1 - y) * 512,
        128 + end.x * 256,
        (1 - end.y) * 512,
        2.6,
        '#604c3b',
      )
      continue
    }
    const tile = spruce ? Number(sparse) : kind === 'birch' || kind === 'aspen' ? 2 : 3
    const spread = spruce ? (0.067 + rng() * 0.075) * length : Math.min(0.17, (1 - end.y) * 1.3)
    const normal = new V(radial.x, 0.57 + t * 0.55, radial.z).normalize()
    const shade = 0.48 + t * 0.52 + rng() * 0.25
    for (const span of [
      new V(-radial.z * 0.21 * length, spread, radial.x * 0.21 * length),
      new V(-radial.z * 0.61 * length, -spread * (0.25 + rng() * 0.7), radial.x * 0.61 * length),
    ]) {
      tree.quad(
        [
          start.clone().sub(span),
          end.clone().sub(span),
          end.clone().add(span),
          start.clone().add(span),
        ],
        [normal],
        tile,
        new T.Color().setScalar(shade * 0.5),
        2.65,
      )
    }
    // Project the same boughs onto the two distant views. Darken the
    // understorey without baking a sun direction into a rotating billboard.
    for (const ctx of [side, overhead]) {
      ctx.save()
      if (ctx === side) {
        ctx.translate(128 + start.x * 256, (1 - y) * 512)
        ctx.transform(256 * length * radial.x, -512 * rise, 0, 1024 * spread, 0, 0)
      } else {
        ctx.translate(64 + start.x * 128, 64)
        ctx.rotate(angle)
        ctx.scale(128 * length, 256 * length)
      }
      ctx.globalAlpha = 0.78 + 0.22 * t
      ctx.drawImage(atlas, tile * 512, 0, 512, 512, 0, -0.5, 1, 1)
      ctx.restore()
    }
  }
  return tree.geometry()
}

export function treeModels() {
  const atlas = branchAtlas()
  const views = sheet(2048, 1152)
  const models: T.BufferGeometry[] = []
  for (const kind of Object.keys(species) as Kind[]) {
    const { start, count } = species[kind]
    for (let id = start; id < start + count; id++) {
      const side = sheet(256, 512),
        top = sheet(128, 128)
      models[id] = prototype(kind, id, atlas, side, top)
      views.drawImage(side.canvas, (id % 8) * 256 + 32, Math.floor(id / 8) * 512 + 64, 192, 384)
      views.drawImage(top.canvas, id * 128 + 16, 1040, 96, 96)
    }
  }
  const branches = new T.CanvasTexture(atlas),
    crowns = new T.CanvasTexture(views.canvas)
  // Weight branch colours by coverage before generating the mip chain.
  crowns.premultiplyAlpha = true
  branches.anisotropy = 2
  branches.colorSpace = crowns.colorSpace = T.SRGBColorSpace
  return { models, branches, crowns }
}

export function groundModels() {
  const log = new Branches()
  // Compress the branched berry stems into low moss and lichen cushions.
  const cover = [5, 6, 7, 6].map((tile, index) => {
    const tint = index === 3 ? new T.Color(0.79, 1.04, 0.89) : new T.Color(0.9, 0.85, 0.7)
    const plant = new Branches()
    for (let i = 0; i < 3; i++) {
      const dx = Math.cos(i * 2.1),
        dz = Math.sin(i * 2.1)
      plant.quad(
        [
          new V(-dx * 0.83, 0, -dz * 0.83),
          new V(dx * 0.83, 0, dz * 0.83),
          new V(dx + 0.23 * dz, 1, dz - 0.23 * dx),
          new V(-dx + 0.23 * dz, 1, -dz - 0.23 * dx),
        ],
        [new V(-dz * 0.17, 1, dx * 0.17).normalize()],
        tile,
        tint,
      )
    }
    return plant.geometry()
  })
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
