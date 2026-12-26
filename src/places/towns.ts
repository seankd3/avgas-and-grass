import * as T from 'three'
import type { Street } from '../clearings'
import { surveyAltitude } from '../land'
import type { Obstacle } from '../world'
import { region } from '../worldsim'
import { smokePlumes } from './destinations'
import { solid } from './solid'
import { open, patchOf, unpack, type Patch, type Raised } from './village/raise'
import { dress, groundMarks } from './yard'

// Houses are raised well before they can be made out, and kept a little longer.
const seen = 5200, kept = 6500, joinery = 230
type Look = { material: T.Material; trim: T.Material; field: T.Texture; afterDark: T.IUniform<number> }

/** The towns of the simulated land. Their walls stand from the start; the meshes come as someone nears. */
export function towns(scene: T.Scene, obstacles: Obstacle[], look: Look, wind: { x: number; z: number }) {
  const list = (region?.towns ?? []).flatMap(t => t.streets)
  for (const s of list) for (const [x, y, z, w, h, d, heading] of s.solids) obstacles.push(solid(x, y, z, w, h, d, heading))
  const worker = typeof Worker === 'undefined' || !list.length ? undefined
    : new Worker(new URL('./towns.worker.ts', import.meta.url), { type: 'module' })
  let marks: T.Material | undefined
  const streets = list.map((street, id) => ({ id, street, state: 'none' as 'none' | 'asked' | 'up', root: undefined as T.Group | undefined,
    details: [] as { x: number; z: number; radius: number; group: T.Group }[], smoke: undefined as ReturnType<typeof smokePlumes> | undefined }))
  type Site = (typeof streets)[number]
  /** The street whose ground is being read, a few rows a frame. */
  let reading: { site: Site; patch: Patch; row: number } | undefined

  function raised(built: Raised) {
    const site = streets[built.id], { center } = site.street
    if (site.state !== 'asked') return
    const root = new T.Group(), ground = new T.Group()
    root.name = site.street.site.name
    root.position.set(center.x, surveyAltitude(center.x, center.z), center.z)
    dress(root, open(built.shell), look.material, look.trim, true)
    if (built.marks) ground.add(new T.Mesh(unpack(built.marks), marks ??= groundMarks(look.field, look.afterDark)))
    root.add(ground)
    site.details = built.clusters.map(({ x, z, radius, pieces }) => {
      const group = new T.Group()
      dress(group, open(pieces), look.material, look.trim, false)
      group.visible = false
      root.add(group)
      return { x, z, radius, group }
    })
    if (built.smoke.length) site.smoke = smokePlumes(ground, built.smoke, look.afterDark)
    root.updateMatrixWorld(true)
    root.traverse(o => { o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false })
    site.root = root
    site.state = 'up'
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
    Object.assign(site, { root: undefined, details: [], smoke: undefined, state: 'none' })
  }
  if (worker) {
    worker.onmessage = ({ data }: MessageEvent<Raised>) => raised(data)
    // Without its worker a town stays a clearing with walls that cannot be seen: say so.
    worker.onerror = e => console.error('Could not raise a town', e.message)
    look.material.addEventListener('dispose', () => worker.terminate())
  }

  return (eye: T.Vector3) => {
    const t = performance.now() * 0.001
    let nearest: Site | undefined, best = seen
    for (const site of streets) {
      const { center, radius } = site.street, away = Math.hypot(eye.x - center.x, eye.z - center.z) - radius
      if (site.state === 'none' && away < best && reading?.site !== site) {
        nearest = site
        best = away
      }
      if (site.state !== 'up') continue
      if (away > kept) {
        drop(site)
        continue
      }
      const y = eye.y - site.root!.position.y
      for (const d of site.details) d.group.visible = Math.hypot(eye.x - d.x, y, eye.z - d.z) - d.radius < joinery
      const smoking = Math.hypot(away, y) < 900
      if (smoking) site.smoke?.(t, wind.x, wind.z)
    }
    if (!worker) return
    if (!reading && nearest) reading = { site: nearest, patch: patchOf(nearest.street), row: 0 }
    if (!reading) return
    const { patch, site } = reading
    for (let k = 0; k < 10 && reading.row < patch.side; k++, reading.row++)
      for (let i = 0; i < patch.side; i++)
        patch.heights[reading.row * patch.side + i] = surveyAltitude(patch.x + i * patch.cell, patch.z + reading.row * patch.cell)
    if (reading.row < patch.side) return
    site.state = 'asked'
    worker.postMessage({ id: site.id, street: site.street, patch }, [patch.heights.buffer])
    reading = undefined
  }
}
