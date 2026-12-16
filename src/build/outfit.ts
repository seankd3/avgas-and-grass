// A packed machine is ordinary freight. Once erected, the field assembly is
// the only record of it. No global unlocks or second inventory to reconcile.
import { stationFor } from '../career/loadsheet'
import type { Career, Cargo } from '../career/model'
import { compileAssembly, deserializeAssembly, toDocument, type Assembly } from '../engineering'
import { equipment, machineType, stockKg, stockPrice, toolId, tools, type Tool, type Job } from './equipment'
import type { Blueprint, PlacedBuild } from './state'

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
}
export const inHangar = (d: Outfit, at: Point) => distance(d.home, at) < 65
export const atPlane = (d: Outfit, at: Point) => distance(d.plane(), at) < 8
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
  const local = builds.filter((b) => machineType(b.blueprint) && distance(b.pose, at) <= 12)
  const present = local.map((b) => machineType(b.blueprint)!)
  const watts = present.filter((t) => t === 'generator').length * -equipment.generator.watts
  const supply = parcels(d).filter(
    (c) =>
      c.spec.job === stock &&
      c.spec.id !== d.held() &&
      (c.at === 'ground' ? distance(at, c) <= 12 : c.at === 'aboard' && atPlane(d, at)),
  )
  const kg = supply.reduce((total, c) => total + c.spec.kg, 0)
  return { home, local, present, watts, supply, kg }
}
export function shortage(job: Job, shop: ReturnType<typeof shopAt>) {
  const missing = shop.home
    ? []
    : job.needed.filter((t) => !shop.present.includes(t)).map((t) => equipment[t].name)
  if (!shop.home && job.watts > shop.watts) missing.push(job.watts - shop.watts + ' W more power')
  if (job.kg > shop.kg) missing.push(job.kg - shop.kg + ' kg more stock')
  return missing.length ? 'Need ' + missing.join(' · ') : undefined
}

function remove(m: Career, id: string) {
  delete m.state.cargo[id]
  m.events.push({ type: 'remove', id })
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
export function packTool(m: Career, t: Tool, at: Point) {
  const item = equipment[t]
  return crate(m, at, toolId(t), item.name, item.kg, item.m3)
}
export type Order = Tool | 'stock' | Blueprint
export function orderInfo(order: Order) {
  if (order === 'stock')
    return { name: 'Workshop stock', kg: stockKg, price: stockKg * stockPrice, m3: 0.045 }
  if (typeof order === 'string') return equipment[order]
  const kg = Math.max(1, Math.ceil(compileAssembly(order.make()).massKg))
  return { name: order.name.slice(0, 70), kg, price: kg * 6 + 15, m3: Math.max(0.035, kg * 0.003) }
}
// Issue a load already secured at a free station, or collect it on foot.
// Reject a full aircraft before spending anything or publishing a spawn event.
export function issue(d: Outfit, at: Point, drop: Point, order: Order, aboard: boolean) {
  const m = d.model()
  if (!inHangar(d, at)) return 'Order at Spruce Creek'
  if (aboard && !atPlane(d, at)) return 'Move closer to the Cub'
  const item = orderInfo(order)
  if (item.price > m.money) return 'Insufficient funds'
  const job = typeof order === 'string' ? (order === 'stock' ? stock : toolId(order)) : kit
  const station = aboard ? stationFor(m.stowed(), { id: '', kg: item.kg, m3: item.m3 }, m.kit) : undefined
  if (station !== undefined && station !== 'rear' && station !== 'baggage' && station !== 'pod')
    return station
  const c = crate(
    m,
    drop,
    job,
    item.name,
    item.kg,
    item.m3,
    typeof order === 'string' ? undefined : order.make(),
  )
  if (station) m.load(c.spec.id, station)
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
    remove(m, c.spec.id)
    if (rest) {
      const remainder = crate(m, c, stock, c.spec.label, rest, c.spec.m3)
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
  remove(d.model(), c.spec.id)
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
    const plan = packed(c)
    if (!t && !plan && c.spec.job !== stock) return false
    if (plan) {
      const assembly = compileAssembly(plan.make())
      if (!assembly.parts.length || assembly.issues.some((i) => i.severity === 'error')) return false
    }
    const item = orderInfo(t ?? plan ?? 'stock')
    return (
      typeof c.spec.label === 'string' &&
      c.spec.kind === 'crate' &&
      !c.spec.passenger &&
      item.m3 === c.spec.m3 &&
      (c.spec.job === stock
        ? Number.isInteger(c.spec.kg) && c.spec.kg > 0 && c.spec.kg <= stockKg
        : c.spec.kg === item.kg)
    )
  } catch {
    return false
  }
}
