// A packed machine is ordinary freight. Once erected, the field assembly is
// the only record of it. No global unlocks or second inventory to reconcile.
import { readDrive, suppliedL, type Drive } from './power'
import { avgasKgPerL } from '../player/fuel'
import type { Career, Cargo } from '../career/model'
import { compileAssembly, deserializeAssembly, toDocument, type Assembly } from '../engineering'
import {
  equipment,
  machineType,
  needsMachining,
  stockKg,
  stockPrice,
  toolId,
  tools,
  type Tool,
  type Job,
} from './equipment'
import {
  assemblyOf,
  compiledOf,
  readBuild,
  type Blueprint,
  type PackedCondition,
  type PlacedBuild,
} from './state'
import { drawingTool } from './homebuilt'

type Point = { x: number; z: number }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
const stock = 'outfit:stock'
const kit = 'outfit:kit'
export const isOutfit = (job: string) => job === stock || job === kit || !!machineType(job)
export type Outfit = {
  model: () => Career
  plane: () => Point
  home: Point
  held: () => string | undefined
  toolbox?: () => boolean
  /** Standing on the Spruce Creek hangar floor or at its open door. */
  inHangar?: (at: Point) => boolean
  hangarPose?: (x: number, z: number, turns: number) => import('./state').WorldPose
}
// Without the real floor plan, the bay's half-diagonal from its centre.
export const inHangar = (d: Outfit, at: Point) => d.inHangar?.(at) ?? distance(d.home, at) <= 15
/** The hangar bay's floor plus an apron in front of its open central doorway (+across). */
export function bayFloor(
  strip: { x: number; z: number; cos: number; sin: number },
  bay: { x: number; z: number; width: number; depth: number; doorWidth?: number },
  apron = 2.5,
) {
  const halfDoor = (bay.doorWidth ?? 4.6) / 2
  return (at: Point) => {
    const dx = at.x - strip.x,
      dz = at.z - strip.z
    const across = dx * strip.cos + dz * strip.sin - bay.x
    const along = dz * strip.cos - dx * strip.sin - bay.z
    const inside = Math.abs(along) <= bay.depth / 2 && across >= -bay.width / 2 && across <= bay.width / 2
    const doorway = apron > 0 && Math.abs(along) <= halfDoor && across > bay.width / 2 && across <= bay.width / 2 + apron
    return inside || doorway
  }
}
export const homeFuelPrice = (m: Career) => m.fuelPrice(m.base.id) ?? 1.05
const atPlane = (d: Outfit, at: Point) => distance(d.plane(), at) < 8
export const reachable = (d: Outfit, at: Point, c: Cargo) =>
  c.spec.id !== d.held() && (c.at === 'aboard' ? atPlane(d, at) : c.at === 'ground' && distance(c, at) < 4)
export const parcels = (d: Outfit) => Object.values(d.model().state.cargo).filter((c) => isOutfit(c.spec.job))
export function nearby(d: Outfit, at: Point) {
  return parcels(d).filter((c) => reachable(d, at, c))
}
export function packed(c: Cargo): Blueprint | undefined {
  if (c.spec.job !== kit || !c.drawing) return
  const doc = c.drawing
  return { id: 'packed:' + c.spec.id, name: c.spec.label, make: () => deserializeAssembly(doc) }
}
export function shopAt(d: Outfit, at: Point, builds: readonly PlacedBuild[]) {
  const home = inHangar(d, at)
  const local = builds.filter((b) => b.drive && distance(b.pose, at) <= 12)
  const present = local.map((b) => machineType(b.blueprint) ?? drawingTool(compiledOf(b)))
  const supply = parcels(d).filter(
    (c) =>
      c.spec.job === stock &&
      c.spec.id !== d.held() &&
      (c.at === 'ground' ? distance(at, c) <= 12 : c.at === 'aboard' && atPlane(d, at)),
  )
  const kg = supply.reduce((total, c) => total + c.spec.kg, 0)
  return { home, local, present, supply, kg }
}
export function shortage(job: Job, shop: ReturnType<typeof shopAt>) {
  const missing = shop.home
    ? []
    : job.needed.filter((t) => !shop.present.includes(t)).map((t) => equipment[t].name)
  if (job.kg > shop.kg) missing.push(job.kg - shop.kg + ' kg more stock')
  if (missing.length) return 'Need ' + missing.join(' · ')
  if (needsMachining(job)) return 'Machine a kit first · O → Build from drawings'
}

function crate(m: Career, at: Point, job: string, label: string, kg: number, m3: number, drawing?: Assembly) {
  let n = m.state.outfitSerial ?? 0
  while (m.state.cargo['shop-' + ++n]) continue
  m.state.outfitSerial = n
  const id = 'shop-' + n
  const c: Cargo = { at: 'ground', x: at.x, z: at.z, spec: { id, job, label, kg, m3, kind: 'crate' } }
  if (drawing) c.drawing = toDocument(drawing)
  m.state.cargo[id] = c
  m.events.push({ type: 'spawn', cargo: c })
  return c
}
// The generator's catalog weight includes the two litres shipped in its tank.
function weight(t: Tool, d?: Drive) {
  return equipment[t].kg + (t === 'generator' && d ? (d.fuelL - suppliedL) * avgasKgPerL : 0)
}
function transport(t: Tool, d?: Drive) {
  const packed = readDrive(t, d)
  delete packed.batch
  delete packed.lead
  packed.on = false
  packed.rpm = 0
  return packed
}
export function packTool(m: Career, t: Tool, at: Point, drive?: Drive) {
  const item = equipment[t]
  const c = crate(m, at, toolId(t), item.name, weight(t, drive), item.m3)
  c.drive = transport(t, drive)
  return c
}
export function finishedKit(m: Career, at: Point, name: string, drawing: Assembly) {
  const item = orderInfo({ name, id: 'finished', make: () => drawing })
  return crate(m, at, kit, item.name, item.kg, item.m3, drawing)
}
// Recovered workshop equipment keeps the exact drawing and its field wear.
export function packDrawing(m: Career, b: PlacedBuild, condition?: PackedCondition) {
  const t = drawingTool(compiledOf(b))!
  const c = finishedKit(m, b.pose, b.name, assemblyOf(b))
  c.drive = transport(t, b.drive)
  c.condition = condition
  c.spec = { ...c.spec, kg: c.spec.kg + c.drive.fuelL * avgasKgPerL }
  return c
}
export type Order = Tool | 'stock' | Blueprint
const stockM3 = 0.045
const stockVolume = (kg: number) => Math.max(0.002, Math.round(stockM3 * (kg / stockKg) * 10000) / 10000)
export function orderInfo(order: Order) {
  if (order === 'stock')
    return { name: 'Workshop stock', kg: stockKg, price: stockKg * stockPrice, m3: stockM3 }
  if (typeof order === 'string') return equipment[order]
  const kg = Math.max(1, Math.ceil(compileAssembly(order.make()).massKg))
  return { name: order.name.slice(0, 70), kg, price: kg * 6 + 15, m3: Math.max(0.035, kg * 0.003) }
}
// An order is set down on the hangar floor at `drop`. The pilot carries it to the Cub like any freight.
export function issue(d: Outfit, at: Point, drop: Point, order: Order) {
  const m = d.model()
  if (!inHangar(d, at)) return 'Order in the Spruce Creek hangar'
  const item = orderInfo(order)
  if (item.price > m.money) return 'Insufficient funds'
  const job = typeof order === 'string' ? (order === 'stock' ? stock : toolId(order)) : kit
  crate(
    m,
    drop,
    job,
    item.name,
    item.kg,
    item.m3,
    typeof order === 'string' ? undefined : order.make(),
  )
  m.pay(-item.price, 'Spruce Creek · ' + item.name)
  return true
}
export function consume(d: Outfit, at: Point, builds: readonly PlacedBuild[], job: Job) {
  const site = shopAt(d, at, builds)
  const reason = shortage(job, site)
  if (reason) return reason
  const m = d.model()
  let left = job.kg
  for (const c of site.supply) {
    if (!left) break
    const rest = Math.max(0, c.spec.kg - left)
    left -= c.spec.kg - rest
    m.removeCargo(c.spec.id)
    if (rest) {
      const remainder = crate(m, c, stock, c.spec.label, rest, stockVolume(rest))
      if (c.at === 'aboard') {
        remainder.at = 'aboard'
        remainder.station = c.station
        remainder.secured = c.secured
        remainder.shifted = c.shifted
      }
    }
  }
}
export function unpack(d: Outfit, at: Point, blueprint: string) {
  const c = nearby(d, at).find((c) => blueprint === c.spec.job || blueprint === 'packed:' + c.spec.id)
  if (!c) return 'Bring the crate closer and set it down'
  d.model().removeCargo(c.spec.id)
}
export const availableTools = (d: Outfit, at: Point) => {
  const list = nearby(d, at)
  return tools.filter((t) => list.some((c) => c.spec.job === toolId(t)))
}

export function validParcel(id: string, c: Cargo) {
  try {
    if (
      !/^shop-\d+$/.test(id) ||
      c.spec.id !== id ||
      !Number.isFinite(c.x) ||
      !Number.isFinite(c.z) ||
      !['ground', 'aboard', 'lost'].includes(c.at) ||
      (c.at === 'aboard' && !['rear', 'baggage', 'pod'].includes(c.station ?? ''))
    )
      return false
    const t = machineType(c.spec.job)
    if (t && c.drive) c.drive = transport(t, c.drive)
    const plan = packed(c)
    if (!t && !plan && c.spec.job !== stock) return false
    let fuelKg = 0
    if (plan) {
      const assembly = compileAssembly(plan.make())
      if (!assembly.parts.length || assembly.issues.some((i) => i.severity === 'error')) return false
      if (c.drive || c.condition) {
        const tool = drawingTool(assembly)
        if (!tool || !c.drive) return false
        c.drive = transport(tool, c.drive)
        fuelKg = c.drive.fuelL * avgasKgPerL
        if (c.condition) {
          const saved = readBuild({
            ...c.condition,
            id,
            blueprint: 'packed:' + id,
            name: c.spec.label,
            document: c.drawing,
            pose: { x: 0, y: 0, z: 0, yaw: 0 },
          })
          if (!saved) return false
          const { switches, stoves, structural, electrical } = saved
          c.condition = { switches, stoves, structural, electrical }
        }
      }
    } else if (c.condition || (!t && c.drive)) {
      return false
    }
    const item = orderInfo(t ?? plan ?? 'stock')
    if (
      typeof c.spec.label !== 'string' ||
      c.spec.kind !== 'crate' ||
      c.spec.passenger ||
      !Number.isFinite(c.spec.kg) ||
      c.spec.kg <= 0 ||
      !Number.isFinite(c.spec.m3) ||
      c.spec.m3 <= 0
    )
      return false
    if (c.spec.job === stock) {
      if (!Number.isInteger(c.spec.kg) || c.spec.kg > stockKg) return false
      const m3 = stockVolume(c.spec.kg)
      if (c.spec.m3 !== m3) c.spec = { ...c.spec, m3 }
      return true
    }
    // Recompute weight and volume from the current catalog and tank level so
    // float round-trips or catalog balance tweaks never silently delete saves.
    const kg = t ? weight(t, c.drive) : item.kg + fuelKg
    if (c.spec.kg !== kg || c.spec.m3 !== item.m3) c.spec = { ...c.spec, kg, m3: item.m3 }
    return true
  } catch {
    return false
  }
}
