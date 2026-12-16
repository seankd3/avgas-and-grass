import * as T from 'three'

// Base tint, roughness and metalness multiply the family maps. All maps
// share UVs. Green and blue pack roughness and metalness into one sampler.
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
type Surface = (typeof finishes)[Finish][0]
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

function maps(surface: Surface) {
  const size = surface === 'grain' ? 512 : 256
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
        metal = 1
      let red = 1,
        green = 1,
        blue = 1,
        h = grit * 0.055
      switch (surface) {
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
        case 'brush':
          tone += 0.08 * streak - cloud * 0.065
          rough += 0.22 * streak + 0.22 * (cloud - 0.5)
          metal -= cloud * 0.14
          h += streak * 0.095
          break
        case 'scale': {
          const rust = clamp((cloud + grit * 0.27 - 0.7) * 5)
          tone -= 0.22 * cloud
          red += rust * 0.55
          green -= rust * 0.27
          blue -= rust * 0.63
          metal -= rust * 0.84
          rough += rust * 0.2 - 0.22 * cloud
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
      packed.set([255, 255 * rough, 255 * metal, 255], 4 * i)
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

// One cache per viewport. Materials belong to one selectable part so its
// emissive highlight can never bleed into other users of the same maps.
export class WorkshopMaterials {
  private textures = new Map<Surface, ReturnType<typeof maps>>()

  palette() {
    const local = new Map<Finish, T.MeshStandardMaterial>()
    return (name: Finish) => {
      let m = local.get(name)
      if (m) return m
      const [surface, color, roughness, metalness] = finishes[name]
      let textures = this.textures.get(surface)
      if (!textures) this.textures.set(surface, (textures = maps(surface)))
      m = new T.MeshStandardMaterial({ color, roughness, metalness, ...textures })
      m.name = name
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
