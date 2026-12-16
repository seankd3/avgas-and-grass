// A field machine unpacked at an outpost is the same 1997 shop model that stands in the Spruce Creek
// hangar (src/places/machines.ts). Its saved document stays the plain fixture assembly
// (equipment.ts), so the machine runtime and old saves are unchanged. What the pilot sees, aims at,
// walks into and clears ground for is the shop model's outer envelope.

import * as T from 'three'
import { emitShopMachine, shopMachineFootprint, type ShopMachineId } from '../places/machines'
import { Yard } from '../places/yard'
import type { CompiledAssembly, Vec3 } from '../engineering'
import { machineType, type Tool } from './equipment'
import { bounds } from './state'

const models = {
  bench: 'workbench',
  generator: 'generator',
  drill: 'drill-press',
  welder: 'welder',
  lathe: 'lathe',
  mill: 'milling-machine',
  hoist: 'engine-hoist',
  press: 'hydraulic-press',
} as const satisfies Record<Tool, ShopMachineId>

export const shopMachineId = (t: Tool): ShopMachineId => models[t]

export type Extent = { readonly min: Vec3; readonly max: Vec3 }

/** The shop model's box in its build frame: centred on the origin, standing on y = 0, controls to +Z. */
export function machineExtent(t: Tool): Extent {
  const { width, height, depth } = shopMachineFootprint(shopMachineId(t))
  return { min: [-width / 2, 0, -depth / 2], max: [width / 2, height, depth / 2] }
}

/** The box a build occupies in its own frame: a machine's shop model, or the solid parts of anything else. */
export function extentOf(blueprint: string, c: CompiledAssembly): Extent {
  const t = machineType(blueprint)
  return t ? machineExtent(t) : bounds(c)
}

type PlanPose = { readonly x: number; readonly z: number; readonly yaw: number }

// Project a 2D oriented box (local X/Z axes matching toWorld's +Y rotation) onto an axis.
function obbOf(e: Extent, p: PlanPose) {
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw)
  const lx = (e.min[0] + e.max[0]) * 0.5, lz = (e.min[2] + e.max[2]) * 0.5
  const hx = (e.max[0] - e.min[0]) * 0.5, hz = (e.max[2] - e.min[2]) * 0.5
  // toWorld rotates [x, 0, z] about +Y by yaw -> [x*c + z*s, -x*s + z*c]
  return {
    cx: p.x + lx * c + lz * s,
    cz: p.z - lx * s + lz * c,
    ux: c, uz: -s, hx,
    vx: s, vz: c, hz,
  }
}

/** True when two oriented XZ footprints overlap (exact 2D separating-axis test). */
export function footprintsOverlap(a: Extent, poseA: PlanPose, b: Extent, poseB: PlanPose): boolean {
  const A = obbOf(a, poseA), B = obbOf(b, poseB)
  const dx = B.cx - A.cx, dz = B.cz - A.cz
  const axes: readonly [number, number][] = [
    [A.ux, A.uz], [A.vx, A.vz],
    [B.ux, B.uz], [B.vx, B.vz],
  ]
  for (const [ax, az] of axes) {
    const dist = Math.abs(dx * ax + dz * az)
    const rA = A.hx * Math.abs(A.ux * ax + A.uz * az) + A.hz * Math.abs(A.vx * ax + A.vz * az)
    const rB = B.hx * Math.abs(B.ux * ax + B.uz * az) + B.hz * Math.abs(B.vx * ax + B.vz * az)
    if (dist >= rA + rB - 1e-6) return false
  }
  return true
}

// The model's parts in no settlement: an unrotated strip at the origin keeps them in build space.
const origin = { x: 0, y: 0, z: 0, cos: 1, sin: 0, type: 'strip', width: 10, length: 10 }

/**
 * One merged geometry of a machine's shop model, in the settlement atlas (colour, uv and finishId
 * as Yard.bake writes them). The caller owns it.
 */
export function machineGeometry(t: Tool): T.BufferGeometry {
  const yard = new Yard(origin, [])
  emitShopMachine(yard, shopMachineId(t))
  const group = new T.Group()
  const scratch = new T.MeshBasicMaterial()
  yard.bake(group, scratch, scratch, false)
  scratch.dispose()
  const [mesh, ...rest] = group.children as T.Mesh[]
  // An untiled box would bake into a second, instanced mesh and a second draw.
  if (!mesh || rest.length) {
    for (const m of group.children as T.Mesh[]) m.geometry.dispose()
    throw new Error(`machineGeometry: ${t} must bake into one tiled mesh`)
  }
  mesh.geometry.computeBoundingBox()
  mesh.geometry.computeBoundingSphere()
  return mesh.geometry
}

// Read-only raycast meshes per tool, built lazily so aiming tests real geometry without extra draws.
const pickMeshes = new Map<Tool, T.Mesh>()
const pickMaterial = new T.MeshBasicMaterial()
const raycaster = new T.Raycaster()
const rayOrigin = new T.Vector3()
const rayDir = new T.Vector3()

function pickMesh(t: Tool): T.Mesh {
  let m = pickMeshes.get(t)
  if (!m) {
    m = new T.Mesh(machineGeometry(t), pickMaterial)
    m.updateMatrixWorld(true)
    pickMeshes.set(t, m)
  }
  return m
}

/** Ray against a shop machine's real 3D geometry in its build frame (broad-phase box, then mesh). */
export function raycastShopModel(
  t: Tool,
  o: Vec3,
  d: Vec3,
  maxDist: number,
): { t: number; point: Vec3; normal: Vec3 } | undefined {
  const len = Math.hypot(d[0], d[1], d[2])
  if (len < 1e-12 || maxDist < 0) return
  rayOrigin.set(o[0], o[1], o[2])
  rayDir.set(d[0] / len, d[1] / len, d[2] / len)
  raycaster.ray.set(rayOrigin, rayDir)
  raycaster.near = 0
  raycaster.far = maxDist * len
  const hits = raycaster.intersectObject(pickMesh(t), false)
  if (!hits.length) return
  const h = hits[0]
  const n = h.face?.normal
  const nx = n ? n.x : -rayDir.x, ny = n ? n.y : -rayDir.y, nz = n ? n.z : -rayDir.z
  const nLen = Math.hypot(nx, ny, nz) || 1
  return {
    t: h.distance / len,
    point: [h.point.x, h.point.y, h.point.z],
    normal: [nx / nLen, ny / nLen, nz / nLen],
  }
}
