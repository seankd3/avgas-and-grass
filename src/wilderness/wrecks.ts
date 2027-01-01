import * as T from 'three'
import { altitude, random } from '../land'
import { drums } from '../places/buildings'
import { finish as f } from '../places/materials'
import { wreck } from '../places/vehicles'
import { black, cream, iron, red, sides, timber, Yard } from '../places/yard'
import type { Obstacle } from '../world'
import { worldComplete, worldFullyLoaded, worldReady } from '../worldsim'
import { generateSites, type SiteDiscovery } from './sites'

const ochre = 0xe9ae42,
  oxide = 0x9e5636

function crate(y: Yard, x: number, z: number, base = 0, open = false) {
  for (const k of sides) {
    y.box(timber, x, base + 0.29, z + k * 0.34, 0.94, 0.58, 0.05, f.boards)
    y.box(timber, x + k * 0.45, base + 0.29, z, 0.05, 0.58, 0.68, f.ply)
    for (const j of sides) y.box(0xb18d61, x + k * 0.36, base + 0.29, z + j * 0.38, 0.09, 0.61, 0.04, f.ply)
  }
  y.box(timber, x, base + (open ? 0.025 : 0.6), z, 0.96, 0.05, 0.7, f.boards)
  y.solid(x, z, 0.96, 0.63, 0.78, base)
}

// The Split Tail atlas carries a different registration. Lay these faded
// strokes on both cheeks of the tapered tail in the same opaque batch.
function registration(y: Yard) {
  // Each pair is a column and row on a four-by-six stencil.
  const letters = {
    N: ['06004640'],
    4: ['000444', '4046'],
    1: ['022026', '0646'],
    8: ['0040460600', '0343'],
    2: ['004043030646'],
    C: ['40000646'],
  }
  for (const k of sides) {
    const panel = y.box(ochre, -1.41, 0.965, k * 0.385, 1.78, 0.42, 0.024, f.paint)
    panel.rotation.y = -k * 0.078
    for (const [index, letter] of [...'N4182C'].entries()) {
      for (const path of letters[letter as keyof typeof letters]) {
        const point = (i: number): [number, number, number] => {
          const x = (index - 2.5) * 0.271 + (Number(path[i]) - 2) * 0.044
          return [-1.41 + k * x, 1.111 - Number(path[i + 1]) * 0.049, k * 0.408 + x * 0.078]
        }
        for (let i = 2; i < path.length; i += 2) y.rod(0x56382a, point(i - 2), point(i), 0.019)
      }
    }
  }
}

function woods(y: Yard) {
  wreck(y, 0, 0, ochre)
  registration(y)
  // Bent lift truss and bare ribs where the fabric tore at the wing root.
  for (const x of [0.36, 1.87]) {
    y.rod(oxide, [x, 0.43, 0.32], [x - 0.23, 1.66, 1.12], 0.042)
    y.rod(cream, [x - 0.23, 1.66, 1.12], [x - 0.81, 0.24, 1.73], 0.032)
  }
  for (let i = 0; i < 4; i++) {
    const t = i / 4
    y.rod(
      timber,
      [0.13 - 0.58 * t, 1.66 - 1.42 * t, 1.12 + 0.61 * t],
      [1.64 - 0.58 * t, 1.66 - 1.42 * t, 1.12 + 0.61 * t],
      0.018,
    )
  }
  y.solid(1, 0.89, 1.78, 1.64, 1.16)
  y.shape(black, new T.TorusGeometry(0.317, 0.145, 10, 24), 2.2, 0.26, 1.33, f.rubber).rotation.x = 0.32
  y.rod(oxide, [2.2, 0.32, 1.14], [2.2, 0.2, 1.52], 0.19, 0.19, 16, f.rust)
  y.rod(iron, [1.4, 0.62, 0.3], [2.2, 0.26, 1.33], 0.064)
  y.solid(2.2, 1.33, 0.94, 0.73, 0.47)
  crate(y, -2.94, 2.45, -0.12, true)
  y.box(timber, -3.27, 0.02, 3.24, 0.87, 0.054, 0.64, f.boards).rotation.y = -0.38
  y.box(oxide, -2.44, 0.105, 3.42, 0.45, 0.29, 0.57, f.rust).rotation.y = 0.29
  y.rod(iron, [-2.49, 0.12, 3.69], [-2.42, 0.12, 3.8], 0.058)
  y.solid(-2.44, 3.42, 0.5, 0.31, 0.64, -0.12)
  const rng = random(4182)
  for (let i = 0; i < 26; i++) {
    const x = -1 + rng() * 1.34,
      z = 1.2 + rng() * 4.4
    y.shape(
      i % 2 ? 0x647039 : 0x808046,
      new T.SphereGeometry(0.14 + rng() * 0.19, 7, 5),
      x - (z - 3.52) * 0.37,
      0.22,
      z,
      f.bark,
    ).scale.y = 0.37
  }
  for (const [x, z, h] of [
    [-3.8, -1, 2.4],
    [2.7, -3.1, 1.7],
    [-0.6, 5.9, 1.2],
  ]) {
    y.rod(timber, [x, -0.25, z], [x, h, z], 0.077, 0.016, 6, f.bark)
    for (let j = 0; j < 6; j++) {
      const size = h * (1 - j * 0.115)
      y.shape(
        j % 2 ? 0x394932 : 0x4c603a,
        new T.ConeGeometry(size * 0.23, size * 0.54, 9),
        x,
        h * (0.36 + j * 0.112),
        z,
        f.bark,
      ).rotation.y = j
    }
    y.solid(x, z, 0.22, h, 0.22, -0.1)
  }
}

function floatplane(y: Yard) {
  wreck(y, 0, 0, 0xe6e3bd)
  // One float stayed with the wreck. The other tore free at the spreader bars.
  y.rod(0xb4c9bf, [-2.65, 0.26, -1.14], [2.67, 0.27, -1.14], 0.24, 0.36, 12, f.tin)
  y.rod(cream, [2.67, 0.27, -1.14], [3.65, 0.48, -1.14], 0.36, 0.085, 12, f.paint)
  for (const x of [-0.43, 1.74]) {
    y.rod(iron, [x, 0.46, -1.13], [x, 0.82, -0.38], 0.058)
    y.rod(iron, [x, 0.37, -1.14], [x, 0.07, 1.29], 0.053)
  }
  y.solid(0.5, -1.14, 6.3, 0.68, 0.68)
}

function cache(y: Yard) {
  // Weathered gravel remnants follow the sampled bench, toned to blend into recovering tundra.
  const rng = random(67)
  for (let i = 0; i < 42; i++) {
    const x = 1 + rng() * 3,
      z = rng() * 56 - 28
    const h = altitude(y.s.x + x, y.s.z + z) - y.s.y
    y.box(i % 2 ? 0x625a4c : 0x6d6455, x, h - 0.01, z, 2.2 + rng() * 2.4, 0.09, 0.9 + rng() * 2.1, f.gravel).rotation.y =
      rng() * 0.44 - 0.22
  }
  for (const k of sides) {
    y.box(timber, -1.6 + k * 1.98, 1.12, -1.45, 0.17, 2.38, 0.17, f.logs)
    y.box(timber, -1.6 + k * 1.98, 0.59, 1.45, 0.17, 1.26, 0.17, f.logs)
    y.solid(-1.6 + k * 1.98, 1.45, 0.21, 1.23, 0.21)
  }
  y.box(0xab9574, -1.6, 1.1, -1.52, 4.14, 2.24, 0.14, f.boards)
  y.solid(-1.6, -1.52, 4.14, 2.26, 0.19)
  for (let i = 0; i < 9; i++) {
    if (i === 4 || i === 7) continue
    const x = -3.6 + i * 0.5
    y.box(0x978472, x, 1.81 - 0.06 * (i % 3), 0, 0.49, 0.09, 3.7, f.roof).rotation.x = 0.35 + 0.035 * (i % 3)
  }
  y.solid(-1.6, 0, 4.3, 1.18, 3.5, 1.08)
  drums(y, y, -4.62, -1, 3)
  crate(y, -3.24, 2.68)
  crate(y, -2.19, 2.68)
  crate(y, -3.08, 2.65, 0.62)
  // Cast stove, broken flue, DC generator with cooling fins, bundled pipe.
  y.box(iron, -2.82, 0.41, -0.59, 0.68, 0.8, 0.65, f.rust)
  y.box(black, -2.82, 0.41, -0.25, 0.55, 0.52, 0.06, f.tin)
  y.rod(oxide, [-2.82, 0.78, -0.59], [-2.75, 1.64, -0.57], 0.083, 0.08, 12, f.rust)
  y.solid(-2.82, -0.59, 0.73, 1.62, 0.78)
  y.box(iron, -0.99, 0.1, -0.49, 1.52, 0.18, 0.79, f.rust)
  y.rod(0x6c8272, [-1.61, 0.48, -0.49], [-0.39, 0.48, -0.49], 0.32, 0.32, 16, f.paint)
  for (let j = 0; j < 9; j++) {
    const x = -1.54 + j * 0.074
    y.rod(iron, [x, 0.48, -0.49], [x + 0.03, 0.48, -0.49], 0.358, 0.358, 16, f.rust)
  }
  y.solid(-0.99, -0.49, 1.56, 0.86, 0.85)
  for (let j = 0; j < 7; j++) {
    const h = 0.11 + Math.floor(j / 4) * 0.14,
      z = 1 + (j % 4) * 0.15
    y.rod(iron, [-3.24, h, z], [0.04, h, z], 0.074, 0.074, 10, f.rust)
  }
  y.solid(-1.6, 1.22, 3.34, 0.32, 0.62)
  y.rod(oxide, [-5, 0, 6], [-4.68, 5.1, 6], 0.068, 0.038, 10, f.rust)
  y.solid(-4.84, 6, 0.43, 5.14, 0.16)
  y.shape(iron, new T.TorusGeometry(0.31, 0.023, 6, 18), -4.66, 4.81, 6).rotation.y = Math.PI / 2
  for (let j = 0; j < 5; j++) {
    const rag = y.box(
      j === 1 ? cream : red,
      -4.29,
      4.9 - j * 0.1,
      6 + 0.04 * j,
      0.97 - j * 0.06,
      0.087,
      0.028,
      f.cloth,
    )
    rag.rotation.z = -0.41 - j * 0.054
  }
}

function cutbank(y: Yard) {
  y.box(ochre, 0, 0.042, -0.44, 1.24, 0.17, 1.86, f.rust).rotation.z = 0.27
  y.box(red, 0, 0.045, -1.29, 1.26, 0.18, 0.29, f.paint).rotation.z = 0.27
  y.rod(oxide, [-0.46, -0.16, 0.12], [0.3, 0.42, 1.49], 0.073, 0.058, 10, f.rust)
  y.rod(iron, [0.3, 0.42, 1.49], [0.44, -0.19, 0.15], 0.057)
  y.rod(oxide, [0.03, 0.42, 1.49], [0.63, 0.42, 1.49], 0.087, 0.087, 12, f.rust)
  y.solid(0, -0.44, 1.26, 0.48, 2.02, -0.14)
  y.solid(0.12, 0.98, 1.04, 0.64, 1.24, -0.14)
}

const builders = { woods, lake: floatplane, survey: cache, bank: cutbank }

// Borrow the settlement atlas, weathering and trim. The scene owns these
// materials, while this batch owns its geometries and static footprints.
export function wilderness(
  scene: T.Scene,
  obstacles: Obstacle[],
  materials: { material: T.Material; trim: T.Material },
) {
  const sites: SiteDiscovery[] = []
  const solids: Obstacle[] = []
  const roots: T.Group[] = []
  let disposed = false
  let built = false

  const populate = () => {
    if (disposed || built) return
    built = true
    const list = generateSites()
    sites.push(...list)
    for (const site of list) {
      const root = new T.Group()
      root.name = site.name
      root.position.set(site.x, site.y, site.z)
      const yard = new Yard({ ...site, type: 'wilderness', sin: 0, cos: 1, width: 0, length: 0 }, solids)
      builders[site.kind](yard)
      yard.bake(root, materials.material, materials.trim, true)
      root.visible = false
      scene.add(root)
      roots.push(root)
    }
    obstacles.push(...solids)
  }

  if (!worldReady || worldFullyLoaded()) {
    populate()
  } else {
    void worldComplete?.then(populate).catch(() => {})
  }

  return {
    sites,
    update(eye: T.Vector3) {
      for (const root of roots) root.visible = root.position.distanceToSquared(eye) < 2000 ** 2
    },
    dispose() {
      disposed = true
      for (const root of roots.splice(0)) {
        root.removeFromParent()
        for (const mesh of root.children) if (mesh instanceof T.Mesh) mesh.geometry.dispose()
      }
      for (const o of solids.splice(0)) {
        const i = obstacles.indexOf(o)
        if (i >= 0) obstacles.splice(i, 1)
      }
    },
  }
}
