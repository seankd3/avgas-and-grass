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
