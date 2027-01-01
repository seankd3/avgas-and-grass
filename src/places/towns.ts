import * as T from 'three'
import type { Street } from '../clearings'
import { surveyAltitude } from '../land'
import type { Obstacle } from '../world'
import { landAt, region, towns as settled } from '../worldsim'
import { smokePlumes } from './destinations'
import harbors from './harbors.json'
import { solid, solidCells, type Solid } from './solid'
import { berths, harborStreet, type Harbor } from './village/harbor'
import { mix } from './village/site'
import { open, patchOf, unpack, type Afloat, type Patch, type Raised } from './village/raise'
import type { Marks } from './marks'
import { lookAbout } from './mirror'
import { dress, layMarks } from './yard'

// Houses are raised while they are still smaller than a pixel, and kept a little longer.
const seen = 8000, kept = 9200, joinery = 230
/** What towns are drawn with, and what stands at the other places. */
type Look = { material: T.Material; trim: T.Material; marks: Marks; solids: readonly Solid[] }

/** Boats lie off the beach where nets and skiffs are kept, on the sea only: a river's flood would leave them behind. */
function moorings({ lots, site }: Street): Afloat[] {
  const out: Afloat[] = []
  for (const { building, tanks, props: [p] } of lots) {
    if (building || tanks || !p || out.length >= 9) continue
    const cos = Math.cos(p.heading), sin = Math.sin(p.heading), seed = mix(p.seed, 5), large = site.kind === 'port' && seed % 4 > 0
    const spot = (d: number) => ({ x: p.x + d * cos, z: p.z + d * sin })
    let d = 6
    while (d < 110 && surveyAltitude(spot(d).x, spot(d).z) > (large ? -1.7 : -0.7)) d += 4
    d += 8 + seed % 13
    const at = spot(d)
    if (d > 110 || surveyAltitude(at.x, at.z) > (large ? -1.5 : -0.6) || out.some(o => Math.hypot(o.x - at.x, o.z - at.z) < 17)) continue
    // One wind swings them all alike, give or take.
    out.push({ ...at, y: 0, heading: 0.7 + (seed % 100) / 160, seed, kind: large ? 'gillnetter' : 'skiff' })
  }
  return out
}

/** The towns of the simulated land. Their walls stand from the start; the meshes come as someone nears. */
export function towns(scene: T.Scene, obstacles: Obstacle[], look: Look, wind: { x: number; z: number }) {
  const list: (Street & { harbor?: Harbor })[] = [...settled.flatMap(t => t.streets), ...harbors.filter(h => settled.some(t => t.name === h.town)).map(harborStreet)]
  for (const s of list) for (const [x, y, z, w, h, d, heading] of s.solids) obstacles.push(solid(x, y, z, w, h, d, heading))
  const worker = typeof Worker === 'undefined' || !list.length ? undefined
    : new Worker(new URL('./towns.worker.ts', import.meta.url), { type: 'module' })
  const streets = list.map((street, id) => ({ id, street, state: 'none' as 'none' | 'asked' | 'up', root: undefined as T.Group | undefined,
    met: [] as Solid[], details: [] as { x: number; z: number; radius: number; group: T.Group }[], smoke: undefined as ReturnType<typeof smokePlumes> | undefined }))
  type Site = (typeof streets)[number]
  /** Boats, and what leans on the houses, in the streets that stand. */
  const loose = solidCells()
  function settle() {
    loose.clear()
    for (const s of streets) s.met.forEach(loose.add)
  }
  /** The street whose ground is being read, a few rows a frame. */
  let reading: { site: Site; patch: Patch; row: number } | undefined

  /** What stands where the eye might see it in a puddle. */
  function* about(eye: T.Vector3) {
    yield look.solids
    for (const { street: { center, radius, solids: walls }, met } of streets) if (Math.hypot(eye.x - center.x, eye.z - center.z) < radius + 50) {
      yield walls.map(([x, y, z, w, h, d, heading]) => solid(x, y, z, w, h, d, heading))
      yield met
    }
  }
  function raised(built: Raised) {
    const site = streets[built.id], { center } = site.street
    if (site.state !== 'asked') return
    const root = new T.Group(), ground = new T.Group()
    root.name = site.street.site.name
    root.position.set(center.x, surveyAltitude(center.x, center.z), center.z)
    dress(root, open(built.shell), look.material, look.trim, true)
    layMarks(ground, { ground: built.marks && unpack(built.marks), pools: built.pools && unpack(built.pools) }, look.marks)
    root.add(ground)
    site.details = built.clusters.map(({ x, z, radius, pieces }) => {
      const group = new T.Group()
      dress(group, open(pieces), look.material, look.trim, false)
      group.visible = false
      root.add(group)
      return { x, z, radius, group }
    })
    if (built.smoke.length) site.smoke = smokePlumes(ground, built.smoke)
    root.updateMatrixWorld(true)
    root.traverse(o => { o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false })
    site.root = root
    site.state = 'up'
    site.met.push(...built.loose)
    settle()
    scene.add(root)
  }
  function drop(site: Site) {
    site.root?.removeFromParent()
    site.root?.traverse(o => {
      if (o instanceof T.Points) {
        o.geometry.dispose()
        o.material.map?.dispose()
        o.material.dispose()
      } else if (o instanceof T.Mesh) o.geometry.dispose()
    })
    Object.assign(site, { root: undefined, details: [], met: [], smoke: undefined, state: 'none' })
    settle()
  }
  if (worker) {
    worker.onmessage = ({ data }: MessageEvent<Raised>) => raised(data)
    // Without its worker a town stays a clearing with walls that cannot be seen: say so.
    worker.onerror = e => console.error('Could not raise a town', e.message)
    look.material.addEventListener('dispose', () => worker.terminate())
  }

  return Object.assign((eye: T.Vector3) => {
    lookAbout(eye, about(eye))
    const t = performance.now() * 0.001
    let nearest: Site | undefined, best = seen
    for (const site of streets) {
      const { center, radius } = site.street, away = Math.hypot(eye.x - center.x, eye.z - center.z) - radius
      // Houses stand on the fine ground, so they wait for it.
      if (site.state === 'none' && away < best && reading?.site !== site && (!region || landAt(center.x, center.z))) {
        nearest = site
        best = away
      }
      if (site.state !== 'up') continue
      if (away > kept) {
        drop(site)
        continue
      }
      const y = eye.y - site.root!.position.y
      // Held a little past its limit, so nothing flickers for someone who walks the line.
      for (const d of site.details) d.group.visible = Math.hypot(eye.x - d.x, y, eye.z - d.z) - d.radius < (d.group.visible ? 1.08 : 1) * joinery
      site.smoke?.(t, wind.x, wind.z)
    }
    if (!worker) return
    if (!reading && nearest) reading = { site: nearest, patch: patchOf(nearest.street), row: 0 }
    if (!reading) return
    const { patch, site } = reading
    for (let k = 0; k < 900 && reading.row < patch.side; k += patch.side, reading.row++)
      for (let i = 0; i < patch.side; i++)
        patch.heights[reading.row * patch.side + i] = surveyAltitude(patch.x + i * patch.cell, patch.z + reading.row * patch.cell)
    if (reading.row < patch.side) return
    site.state = 'asked'
    const { harbor } = site.street, afloat = harbor ? berths(harbor) : moorings(site.street)
    site.met = afloat.map(b => b.kind === 'skiff' ? solid(b.x, b.y - 0.3, b.z, 4.7, 1, 1.6, b.heading) : solid(b.x, b.y - 0.9, b.z, 9.4, 3.4, 3, b.heading))
    settle()
    worker.postMessage({ id: site.id, street: site.street, patch, afloat, harbor }, [patch.heights.buffer])
    reading = undefined
  }, { firm: loose.near })
}
