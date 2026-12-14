import * as T from 'three'
import { crownColor } from './crowns'
import { reflectLayer } from '../render/reflection'
import type { Obstacles } from '../world'
import { plant, size, type Stem, crownRange } from './plant'
export { flyway, crownRange, size as plotSize } from './plant'

type Plot = { trees: Stem[]; mesh?: T.InstancedMesh }
export function streamStands(
  scene: T.Scene,
  obstacles: Obstacles,
  cards: T.BufferGeometry,
  far: T.Material,
  near: T.InstancedMesh[],
) {
  const plots = new Map<number, Plot>()
  const matrix = new T.Matrix4(),
    color = new T.Color(),
    obj = new T.Object3D()
  const key = (i: number, j: number) => i * 1024 + j
  // Only the immediate neighbourhood participates in collisions. Prepare
  // outer stands on a bounded queue, consuming finished plots in update().
  let worker = typeof Worker === 'undefined' ? undefined :
    new Worker(new URL('./stands.worker.ts', import.meta.url), {
      type: 'module',
      name: new URLSearchParams(location.search).get('world') === 'sim' ? 'world-sim' : '',
    })
  const waiting = new Set<number>()
  const ready = new Map<number, Stem[]>()
  if (worker) {
    worker.onmessage = ({ data }: MessageEvent<{ id: number; trees: Stem[] }>) => {
      waiting.delete(data.id)
      if (!plots.has(data.id)) ready.set(data.id, data.trees)
    }
    worker.onerror = () => {
      worker?.terminate()
      worker = undefined
      next = 0
      waiting.clear()
    }
  }
  function load(i: number, j: number, trees: Stem[]) {
    const plot: Plot = { trees }
    plots.set(key(i, j), plot)
    if (!trees.length) return
    const mesh = new T.InstancedMesh(cards, far, trees.length)
    mesh.renderOrder = 2
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    mesh.layers.enable(reflectLayer)
    for (const [k, t] of trees.entries()) {
      mesh.setMatrixAt(k, matrix.makeScale(t.width, t.h, t.width).setPosition(t.x, t.y - 0.28, t.z))
      mesh.setColorAt(k, crownColor(color, t))
    }
    mesh.computeBoundingSphere()
    scene.add(mesh)
    plot.mesh = mesh
    visDirty = true
  }
  cards.addEventListener('dispose', () => {
    worker?.terminate()
    for (const plot of plots.values()) plot.mesh?.dispose()
    plots.clear()
  })
  // Rapier's static broad phase is built once. Narrow-phase queries need only
  // test the few solid stems that overlap a wing, cockpit or walking player.
  obstacles.nearby = (p, test) => {
    for (let i = Math.floor((p.x - 9) / size); i <= Math.floor((p.x + 9) / size); i++)
      for (let j = Math.floor((p.z - 9) / size); j <= Math.floor((p.z + 9) / size); j++) {
        const plot = plots.get(key(i, j))
        if (!plot) continue
        for (const tree of plot.trees) {
          if (
            Math.abs(p.x - tree.x) > 9 ||
            Math.abs(p.z - tree.z) > 9 ||
            p.y > tree.y + tree.h + 7 ||
            p.y < tree.y - 7
          )
            continue
          if (test(tree)) return true
        }
      }
    return false
  }
  const offsets: { a: number; b: number; d: number }[] = []
  for (let a = -9; a <= 9; a++)
    for (let b = -9; b <= 9; b++) if (a * a + b * b <= 81) offsets.push({ a, b, d: a * a + b * b })
  offsets.sort((a, b) => a.d - b.d)
  let last = Infinity,
    next = 0,
    visDirty = true,
    visX = Infinity,
    visY = Infinity,
    visZ = Infinity
  return {
    stems: (i: number, j: number) => plots.get(key(i, j))?.trees,
    update(p: T.Vector3) {
      const i = Math.floor(p.x / size),
        j = Math.floor(p.z / size)
      if (key(i, j) !== last) {
        last = key(i, j)
        next = 0
        ready.clear()
        for (const [id, plot] of plots) {
          const dx = Math.round((id - last) / 1024),
            dz = id - last - dx * 1024
          if (dx * dx + dz * dz <= 100) continue
          plot.mesh?.removeFromParent()
          plot.mesh?.dispose()
          plots.delete(id)
        }
        visDirty = true
      }
      const end = performance.now() + (worker ? 0.5 : 1.1)
      for (const [id, trees] of ready) {
        ready.delete(id)
        const dx = Math.round((id - last) / 1024)
        const dz = id - last - dx * 1024
        if (dx * dx + dz * dz <= 100 && !plots.has(id)) {
          load(i + dx, j + dz, trees)
        }
        if (performance.now() >= end) break
      }
      while (next < offsets.length && (next < 9 || performance.now() < end)) {
        const { a, b } = offsets[next]
        const id = key(i + a, j + b)
        if (!plots.has(id) && !ready.has(id)) {
          if (next < 9 || !worker) load(i + a, j + b, plant(i + a, j + b))
          else if (!waiting.has(id)) {
            if (waiting.size + ready.size >= 8) break
            waiting.add(id)
            worker.postMessage({ id, i: i + a, j: j + b })
          }
        }
        next++
      }
      // Keep a buffer outside the shader fade. Returning across a plot edge
      // reuses the same matrices, and never draws a fully faded stand.
      // Hysteresis is 48 m, so skipping sweeps until the camera moves >8 m is exact.
      const mdx = p.x - visX,
        mdy = p.y - visY,
        mdz = p.z - visZ
      if (visDirty || mdx * mdx + mdy * mdy + mdz * mdz > 64) {
        visDirty = false
        visX = p.x
        visY = p.y
        visZ = p.z
        for (const { mesh } of plots.values()) {
          if (!mesh?.boundingSphere) continue
          const { center, radius } = mesh.boundingSphere
          const limit = crownRange + radius + (mesh.visible ? 48 : 0)
          mesh.visible = center.distanceToSquared(p) <= limit * limit
        }
      }
    },
    close(p: T.Vector3) {
      for (let i = Math.floor((p.x - 54) / size); i <= Math.floor((p.x + 54) / size); i++)
        for (let j = Math.floor((p.z - 54) / size); j <= Math.floor((p.z + 54) / size); j++) {
          const plot = plots.get(key(i, j))
          if (!plot) continue
          for (const t of plot.trees) {
            if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 + (t.y - p.y) ** 2 > 54 ** 2) continue
            obj.position.set(t.x, t.y - 0.28, t.z)
            obj.rotation.set(0, t.angle, 0)
            obj.scale.set(t.width, t.h, t.width)
            obj.updateMatrix()
            const mesh = near[t.id]
            mesh.setColorAt(mesh.count, color.setRGB(t.tint.r, t.tint.g, t.tint.b))
            mesh.setMatrixAt(mesh.count++, obj.matrix)
          }
        }
    },
  }
}
