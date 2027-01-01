import { blend, clamp, smooth } from '../land'
import { treeSite } from '../env/ecology'
import { canopyAt, region, type Region } from '../worldsim'
import { flowSample, ridgeFlow, ridgeHeight } from './ridge'

// Effective height of a porous stand. Use the survey that places the trees,
// never the set of meshes currently in view. A dense lowland stand is about
// 18 m tall. Scrub, burnt ground and stunted trees obstruct less air.
const height = 18, pitch = 20
function stand(x: number, z: number, ground: number) {
  const site = treeSite(x, z, ground, ridgeHeight)
  if (!site) return 0
  return height * site.canopy * clamp(1 - site.willow - site.alder) * (1 - site.burn) * (1 - .54 * site.high)
}

// All six aircraft stations and the foliage grid can reuse the same
// samples. A new land survey invalidates them, a change of camera does not.
type Grid = ({ i: number; j: number; base: number; h: number } | undefined)[]
const surveys = new WeakMap<Region, Grid>()
function node(nodes: Grid, i: number, j: number, ground: number) {
  const k = (i & 127) + 128 * (j & 127)
  let n = nodes[k]
  if (!n || n.i !== i || n.j !== j) {
    const x = i * pitch, z = j * pitch
    const base = canopyAt(x, z) > 0 ? ridgeHeight(x, z) : 0
    n = nodes[k] = { i, j, base, h: base > 0 ? stand(x, z, base) : 0 }
  }
  // The ridge model handles a cliff. Trees far above or below the
  // receiver cannot act as a second windbreak at the receiver's height.
  const rise = Math.abs(n.base - ground)
  return rise <= height ? n.h : n.h * (1 - smooth(height, 3 * height, rise))
}

function wood(nodes: Grid, ground: number, x: number, z: number) {
  const i = Math.floor(x / pitch), j = Math.floor(z / pitch)
  const u = smooth(0, 1, x / pitch - i), v = smooth(0, 1, z / pitch - j)
  // Roots sit on survey nodes. With an axial wind their neighbours
  // also lie on grid lines, so leave the unused stands unsurveyed.
  const nw = node(nodes, i, j, ground)
  if (!u) return v ? blend(nw, node(nodes, i, j + 1, ground), v) : nw
  const north = blend(nw, node(nodes, i + 1, j, ground), u)
  if (!v) return north
  return blend(north, blend(node(nodes, i, j + 1, ground), node(nodes, i + 1, j + 1, ground), u), v)
}

/** Mean airflow at the plane, weather masts and moving vegetation. */
export function localFlow(x: number, y: number, z: number, ground: number, wx: number, wz: number, out = flowSample(), vertical = true) {
  ridgeFlow(x, y, z, ground, wx, wz, out, ridgeHeight, vertical)
  const h = Math.max(0, y - ground)
  if (h >= 4 * height || !(wx || wz) || !region) return out
  let nodes = surveys.get(region)
  if (!nodes) {
    nodes = new Array(128 * 128)
    surveys.set(region, nodes)
  }
  const speed = Math.hypot(wx, wz)
  const dx = wx / Math.max(1, speed), dz = wz / Math.max(1, speed)
  const here = wood(nodes, ground, x, z)
  const ahead = wood(nodes, ground, x + 30 * dx, z + 30 * dz)
  const back = wood(nodes, ground, x - 30 * dx, z - 30 * dz)
  const middle = wood(nodes, ground, x - 70 * dx, z - 70 * dz)
  const far = wood(nodes, ground, x - 120 * dx, z - 120 * dz)
  if (!(here || ahead || back || middle || far)) return out
  // Drag builds into the wood and persists across clearings. Air rises
  // over the leading edge, then settles back down over the trailing edge.
  const screen = (.4 * here + .3 * back + .2 * middle + .1 * far) / height
  const transmission = 1 - .54 * screen * (1 - smooth(.3, 2.4, h / height))
  out.through = transmission
  out.x *= transmission
  out.z *= transmission
  const layer = 1 - smooth(1, 4, h / height)
  if (vertical) out.y += .36 * speed * (ahead - back) / 60 * layer
  // Pass the shear to the existing moving gusts. No independent random
  // kicks, and no additional turbulent energy in prescribed steady air.
  const edge = Math.max(0, back - ahead) / height
  const shear = .55 * screen * smooth(.2, 1, h / height) + .45 * edge
  out.lee += (1 - out.lee) * shear * layer * smooth(0, 1, speed)
  return out
}
