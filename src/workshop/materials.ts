import * as T from 'three'
import { carryShape, dress, unworn } from '../render/wear'

// Base tint, roughness and metalness multiply the family maps. All maps
// share UVs. Green and blue pack roughness and metalness into one sampler,
// and red the scores or rust that the part's own shape brings out (marked).
const finishes = {
  'al-6061-t6': ['brush', 0xd6d8d4, 0.53, 0.89],
  'al-2024-t3': ['brush', 0xd6dfe5, 0.45, 0.9],
  'al-7075-t6': ['brush', 0xbac1bf, 0.49, 0.92],
  'steel-4130': ['scale', 0x818988, 0.72, 0.83],
  'steel-grade5': ['scale', 0xccba95, 0.59, 0.83],
  'steel-304': ['brush', 0xc9cfcd, 0.43, 0.91],
  'steel-52100': ['brush', 0x999e9e, 0.38, 0.91],
  'cast-iron': ['scale', 0x655f58, 0.95, 0.65],
  'ti-6al-4v': ['brush', 0xaea9a4, 0.55, 0.83],
  lead: ['scale', 0x99969c, 0.85, 0.6],
  copper: ['brush', 0xea8c54, 0.49, 0.89],
  'birch-ply': ['grain', 0xe7b678, 0.8, 0],
  'sitka-spruce': ['grain', 0xefc58a, 0.88, 0],
  'cotton-canvas': ['weave', 0xac945d, 1, 0],
  'mineral-wool': ['weave', 0xdecfa9, 1, 0],
  'natural-rubber': ['rubber', 0x343538, 0.94, 0],
  ptfe: ['mould', 0xede9d9, 0.61, 0],
  acrylic: ['mould', 0x9dc3c6, 0.2, 0],
  laminate: ['ply', 0xe0ad71, 0.92, 0],
  endgrain: ['saw', 0xe2af70, 0.98, 0],
  cut: ['brush', 0xe5e4d9, 0.61, 0.77],
  bore: ['brush', 0x403b34, 0.8, 0.5],
  bronze: ['brush', 0xd69849, 0.5, 0.8],
  chrome: ['brush', 0xe5eff8, 0.19, 0.96],
  heat: ['temper', 0xc0b5a1, 0.64, 0.79],
  casing: ['mould', 0x232828, 0.66, 0],
  ochre: ['mould', 0xd38328, 0.62, 0.09],
  nylon: ['mould', 0x16191b, 0.54, 0],
  insert: ['mould', 0x376295, 0.65, 0],
  red: ['mould', 0xc13720, 0.55, 0],
  signal: ['mould', 0x58a896, 0.6, 0],
  groove: ['rubber', 0x665948, 0.99, 0],
  solar: ['cells', 0x435678, 0.19, 0.28],
} as const

type Finish = keyof typeof finishes
type Surface = (typeof finishes)[Finish][0] | 'bench'
const tau = 2 * Math.PI
const clamp = (x: number) => Math.min(1, Math.max(0, x))

// Periodic value noise, independent of part order, wall clock and DOM.
function hash(x: number, y: number) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
function noise(u: number, v: number, nx: number, ny = nx) {
  const x = Math.floor(u * nx),
    y = Math.floor(v * ny)
  const xx = (x + 1) % nx,
    yy = (y + 1) % ny
  const a = u * nx - x,
    b = v * ny - y
  const top = hash(x, y) * (1 - a) + hash(xx, y) * a
  return top * (1 - b) + (hash(x, yy) * (1 - a) + hash(xx, yy) * a) * b
}

// Dragging stock leaves small groups of parallel scores. Rasterise just the
// strokes, wrapping their footprints so even long scratches cross tile edges.
function scores(size: number, groups: number) {
  const marks = new Float32Array(size * size)
  function dab(x: number, y: number, amount: number) {
    const i = ((y + size) % size) * size + ((x + size) % size)
    marks[i] = Math.max(marks[i], amount)
  }
  for (let k = 0; k < groups; k++) {
    const angle = Math.PI * hash(k, 47)
    const dx = Math.cos(angle),
      dy = Math.sin(angle)
    const count = 1 + Math.floor(4 * hash(k, 49))
    const length = size * (0.02 + 0.24 * hash(k, 48) ** 2)
    for (let j = 0; j < count; j++) {
      const offset = j * (1 + 2 * hash(k, 50 + j))
      const x0 = size * hash(k, 45) - dy * offset,
        y0 = size * hash(k, 46) + dx * offset
      const strength = hash(k, 60 + j) ** 2
      for (let t = 0; t < length; t += 0.5) {
        const x = x0 + dx * t,
          y = y0 + dy * t
        const a = Math.floor(x),
          b = Math.floor(y)
        const fx = x - a,
          fy = y - b
        const amount = strength * Math.sin((Math.PI * t) / length)
        dab(a, b, amount * (1 - fx) * (1 - fy))
        dab(a + 1, b, amount * fx * (1 - fy))
        dab(a, b + 1, amount * (1 - fx) * fy)
        dab(a + 1, b + 1, amount * fx * fy)
      }
    }
  }
  return marks
}

function maps(surface: Surface) {
  const size = surface === 'grain' || surface === 'bench' ? 512 : 256
  const scratches = surface === 'bench' ? scores(size, 490) : surface === 'brush' ? scores(size, 36) : undefined
  const albedo = new Uint8ClampedArray(size * size * 4)
  const packed = new Uint8ClampedArray(albedo.length)
  const normal = new Uint8ClampedArray(albedo.length)
  const height = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size,
        i = y * size + x
      const grit = hash(x, y) - 0.5
      const cloud = noise(u, v, 8) * 0.68 + noise(u, v, 32) * 0.32
      const streak = noise(u, v, 10, size) - 0.5
      let tone = 0.95 + 0.065 * grit,
        rough = 0.84 + grit * 0.16,
        metal = 1,
        mark = 1
      let red = 1,
        green = 1,
        blue = 1,
        h = grit * 0.055
      switch (surface) {
        case 'bench': {
          // A wiped film and an oil ring catch light differently from the
          // dry, pebbled enamel. Deep scratches expose the steel beneath.
          const wear = 0.48 * noise(u, v, 4) + 0.34 * cloud + 0.18 * noise(u, v, 96)
          const rim = Math.abs(Math.hypot(u - 0.69, v - 0.34) - 0.046 + 0.003 * (cloud - 0.5))
          const oil = clamp((wear - 0.63) * 6 + clamp(1 - rim * 310) * (0.8 + grit))
          const cut = scratches![i] * (0.8 + grit * 0.4)
          const pits = clamp((grit + cloud * 0.24 - 0.59) * 24)
          tone = 0.72 + 0.43 * (wear - 0.5) + 0.12 * grit + 0.08 * streak - 0.24 * oil - 0.22 * pits
          red = 0.79 + 0.76 * cut + 0.12 * oil
          green = 0.97 + 0.48 * cut
          blue = 0.96 + 0.4 * cut - 0.16 * oil
          rough = 0.88 - 0.4 * oil - 0.34 * cut + 0.14 * grit - 0.18 * (cloud - 0.5)
          metal = 0.08 + 0.92 * cut
          h = (0.12 * grit + 0.06 * streak) * (1 - oil) - 0.32 * cut - 0.18 * pits
          break
        }
        case 'grain': {
          const dx = (u - 0.38) * 4,
            dy = (v - 0.62) * 7
          const radius = Math.hypot(dx, dy)
          const knot = Math.exp(-radius * radius * 6)
          const warp = v + 0.017 * noise(u, v, 4, 10) + dy * knot * 0.31
          const latewood = (0.5 + 0.5 * Math.cos(tau * (warp * 31 + knot))) ** 6
          const fibre = noise(u, warp, 24, 460)
          tone = 0.95 - latewood * 0.18 + streak * 0.1 - knot * 0.43 + (fibre - 0.5) * 0.15
          blue -= latewood * 0.23 + knot * 0.27
          green -= knot * 0.17
          h += latewood * 0.085 + fibre * 0.14 - knot * 0.3
          rough += 0.13 * streak
          break
        }
        case 'ply': {
          const layer = v * 8 + 0.05 * cloud
          const glue = layer % 1 < 0.08 ? 0.27 : 0
          tone = (Math.floor(layer) % 2 ? 0.71 : 0.99) - glue + grit * 0.08 + streak * 0.09
          h += glue * 0.5 + grit * 0.08
          break
        }
        case 'saw': {
          const rings = Math.sin(tau * (Math.hypot(u + 0.12, v - 0.3) * 21 + cloud * 0.4))
          tone += rings * 0.11 + streak * 0.13
          h += streak * 0.22 + rings * 0.095
          break
        }
        case 'brush': {
          // Long passes of the abrasive leave bands of differing polish
          // underneath the fine grain. Cross-scores interrupt that grain.
          const pass = noise(u, v, 3, 42) - 0.5
          const cut = (mark = scratches![i])
          tone += 0.13 * streak + 0.09 * pass - cloud * 0.065
          rough += 0.27 * streak + 0.34 * pass + 0.26 * (cloud - 0.5)
          metal -= cloud * 0.1
          h += streak * 0.14 + pass * 0.12 - cut * 0.29
          break
        }
        case 'scale': {
          const rust = (mark = clamp((cloud + grit * 0.27 - 0.7) * 5))
          tone -= 0.22 * cloud
          rough -= 0.22 * cloud
          h += grit * 0.13 + rust * 0.14
          break
        }
        case 'temper':
          blue -= 0.38 * Math.cos(tau * v)
          red -= 0.28 * Math.sin(tau * v)
          green -= 0.21 * cloud
          h += 0.28 * Math.sin(tau * (u * 26 + v * v * 0.6))
          break
        case 'rubber':
          tone -= 0.33 * cloud - 0.19 * grit
          blue -= 0.22 * cloud
          h += grit * 0.2
          break
        case 'weave': {
          const yarn = Math.sin(tau * u * 48) * Math.cos(tau * v * 48)
          tone += 0.12 * yarn - cloud * 0.12
          h += yarn * 0.26
          break
        }
        case 'cells': {
          const line = (u * 9) % 1 < 0.04 || (v * 4) % 1 < 0.025
          tone = line ? 1 : 0.62 + 0.16 * cloud + 0.07 * Math.cos(tau * v * 96)
          rough *= line ? 1 : 0.72
          h *= 0.08
          break
        }
        case 'mould':
          tone -= cloud * 0.05
          break
      }
      height[i] = h
      albedo.set([255 * red * tone, 255 * green * tone, 255 * blue * tone, 255], 4 * i)
      packed.set([255 * mark, 255 * rough, 255 * metal, 255], 4 * i)
    }
  const sample = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]
  const n = new T.Vector3()
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      n.set(sample(x - 1, y) - sample(x + 1, y), sample(x, y - 1) - sample(x, y + 1), 1).normalize()
      normal.set([(1 + n.x) * 127.5, (1 + n.y) * 127.5, (1 + n.z) * 127.5, 255], 4 * (y * size + x))
    }
  function texture(bytes: Uint8ClampedArray) {
    const t = new T.DataTexture(new Uint8Array(bytes.buffer), size, size)
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.generateMipmaps = true
    t.minFilter = T.LinearMipmapLinearFilter
    t.magFilter = T.LinearFilter
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  }
  const map = texture(albedo)
  map.colorSpace = T.SRGBColorSpace
  const roughnessMap = texture(packed)
  return { map, normalMap: texture(normal), roughnessMap, metalnessMap: roughnessMap }
}

// Scores and rust are drawn where the part's shape puts them, from the mask in the red of the map
// the shader reads anyway. Handling scores what stands proud, an edge most of all, and never
// reaches into a corner. Rust starts where damp sits, and is rubbed off an edge.
const marks = {
  brush: `
    float marked = texelRoughness.r * mix(.4, 1.7, proud) * (1. - hollow);
    diffuseColor.rgb *= 1. - .34 * marked;
    roughnessFactor += .32 * marked;`,
  scale: `
    float marked = clamp(texelRoughness.r * mix(.7, 1.8, hollow) * (1. - proud), 0., 1.);
    diffuseColor.rgb *= 1. + marked * vec3(1.2, -.42, -.8);
    roughnessFactor += .2 * marked;
    metalnessFactor *= 1. - .84 * marked;`,
}
function marked(m: T.MeshStandardMaterial, surface: keyof typeof marks) {
  m.customProgramCacheKey = () => 'marked-' + surface
  m.onBeforeCompile = (shader) => {
    carryShape(shader)
    shader.fragmentShader = shader.fragmentShader.replace('#include <metalnessmap_fragment>', `
      #include <metalnessmap_fragment>
      {
        float bend = 2. * curveAt(length(fwidth(vViewPosition))) - 1.;
        float proud = max(0., bend), hollow = max(0., -bend);
        ${marks[surface]}
      }`)
  }
}
/** Measure the shape of a part's pieces for the materials above. */
export function shaped(part: T.Group) {
  const done = new Map<T.BufferGeometry, T.BufferGeometry>()
  part.traverse((o) => {
    if (!(o instanceof T.Mesh) || ![o.material].flat().some((m) => m.userData.marked)) return
    const source = o.geometry
    if (!done.has(source)) done.set(source, dress(source, unworn))
    o.geometry = done.get(source)!
  })
  return part
}

// One cache per viewport. Materials belong to one selectable part so its
// emissive highlight can never bleed into other users of the same maps.
export class WorkshopMaterials {
  private textures = new Map<Surface, ReturnType<typeof maps>>()

  private surface(name: Surface) {
    let textures = this.textures.get(name)
    if (!textures) this.textures.set(name, (textures = maps(name)))
    return textures
  }

  workbench(radius: number) {
    const textures = this.surface('bench')
    // Change scale only when the assembly roughly doubles in size. Anchor
    // the tile centre at the origin of the viewport's 4000 m plane.
    const span = 4 * 2 ** Math.round(Math.log2(radius))
    for (const t of [textures.map, textures.normalMap, textures.roughnessMap]) {
      t.repeat.setScalar(4000 / span)
      t.offset.setScalar((1 - t.repeat.x) / 2)
    }
    return new T.MeshStandardMaterial({
      ...textures,
      name: 'workbench',
      color: 0x3a4645,
      roughness: 1,
      metalness: 1,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    })
  }

  palette() {
    const local = new Map<Finish, T.MeshStandardMaterial>()
    return (name: Finish) => {
      let m = local.get(name)
      if (m) return m
      const [surface, color, roughness, metalness] = finishes[name]
      m = new T.MeshStandardMaterial({ color, roughness, metalness, ...this.surface(surface) })
      m.name = name
      if (surface === 'brush' || surface === 'scale') {
        marked(m, surface)
        m.userData.marked = true
      }
      if (name === 'chrome') m.normalScale.setScalar(0.22)
      local.set(name, m)
      return m
    }
  }

  dispose() {
    for (const { map, normalMap, roughnessMap } of this.textures.values()) {
      map.dispose()
      normalMap.dispose()
      roughnessMap.dispose()
    }
    this.textures.clear()
  }
}

export type Palette = ReturnType<WorkshopMaterials['palette']>

export function clearMeshes(root: T.Group) {
  const geometries = new Set<T.BufferGeometry>()
  const materials = new Set<T.Material>()
  root.traverse((o) => {
    if (o instanceof T.Mesh || o instanceof T.Line) {
      if (o instanceof T.InstancedMesh) o.dispose()
      geometries.add(o.geometry)
      for (const m of [o.material].flat()) materials.add(m)
    }
  })
  for (const g of geometries) g.dispose()
  for (const m of materials) m.dispose()
  root.clear()
}
