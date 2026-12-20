import { Triangle, Vector2, Vector3 } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { coneBud } from './atlas'
import { treeForm } from './treeForm'

// Prototype meshes need a canvas only for their impostor projections.
// A no-op 2D context lets the geometry build under Node.
const any = (): unknown =>
  new Proxy(function () {}, {
    get: (_, p) => (p === Symbol.toPrimitive ? () => 0 : any()),
    apply: () => any(),
    set: () => true,
  })
// Record the source bounds of each canvas copied into the packed atlas.
type Canvas = {
  width: number; height: number; copies: number[][]; cells: Canvas[]
  corners: [number, number][]; strokes: number; radial: boolean
  roots: { path: [number, number][]; stops: string[] }[]
}
function createElement() {
  const canvas: Canvas & { getContext(): unknown } = {
    width: 0, height: 0, copies: [], cells: [], corners: [], roots: [], strokes: 0, radial: false,
    getContext(): unknown {
      let transform: number[] = []
      let path: [number, number][] | undefined
      let stops: string[] | undefined
      const stack: number[][] = []
      return new Proxy({
        canvas,
        save() { stack.push(transform) },
        restore() { transform = stack.pop() ?? [] },
        stroke() { canvas.strokes++ },
        createLinearGradient() {
          const colors: string[] = []
          path = []
          return { colors, addColorStop(_t: number, color: string) { colors.push(color) } }
        },
        set fillStyle(value: { colors?: string[] }) { stops = value.colors },
        beginPath() { if (path) path = [] },
        lineTo(x: number, y: number) { path?.push([x, y]) },
        fill() {
          if (stops && path?.some(([, y]) => y >= 512)) canvas.roots.push({ path, stops })
        },
        transform(...args: number[]) { transform = args },
        createRadialGradient() { canvas.radial = true; return any() },
        drawImage(source: Canvas, ...args: number[]) {
          if (args.length === 2) {
            const transpose = transform[0] === 0 && transform[1] === 1 && transform[2] === 1 && transform[3] === 0
            canvas.copies.push(transpose
              ? [args[1], args[0], source.height, source.width]
              : [...args, source.width, source.height])
            canvas.cells.push(source)
          } else if (transform.length) {
            // Hardwood sprays use one affine transform on each image.
            const [a, b, c, d, x, y] = transform
            const [u, v, w, h] = args.slice(-4)
            for (const s of [u, u + w])
              for (const t of [v, v + h]) canvas.corners.push([a * s + c * t + x, b * s + d * t + y])
          }
        },
      }, { get: (target, p) => Reflect.get(target, p) ?? any() })
    },
  }
  return canvas
}
afterEach(() => vi.unstubAllGlobals())

// Measured on the art04 base: triangles per prototype, and the widest
// radial extent of each species in prototype units.
const triangles = [1042, 1022, 1006, 1030, 740, 766, 766, 766, 846, 846, 1640, 770, 310, 310, 430, 430]
const envelope = [0.527, 0.527, 0.527, 0.527, 0.515, 0.515, 0.515, 0.515, 0.659, 0.659, 0.743, 0.64, 0.734, 0.72, 0.513, 0.513]
// Balsam poplar and both snags keep their exact geometry.
const unchanged: Record<number, number> = { 11: 92770105, 14: 276824058, 15: 719415342 }

it.each([1, 2])('packs isolated views and preserves the mesh budget at %d×', async scale => {
  vi.stubGlobal('document', { createElement })
  const { species, treeModels } = await import('../boughs')
  const { models, crowns } = treeModels(scale === 2)
  const atlas = crowns.image as unknown as Canvas
  expect([atlas.width, atlas.height]).toEqual([1792 * scale, 1152 * scale])
  expect(crowns.generateMipmaps && crowns.premultiplyAlpha).toBe(true)
  // At the last sampled mip each regular side fills 6×12 texels,
  // each hardwood side 9×16. Leave one texel between neighbours.
  const block = 16 * scale
  expect(atlas.copies).toHaveLength(16 * 6 - 8)
  const packed = atlas.copies.map(rect => rect.map(n => n / block))
  let first = 0
  for (let id = 0; id < 16; id++) {
    const x = id * 7 + .5
    const hardwood = id >= species.birch.start && id < species.alder.start
    const i = id - species.birch.start
    const views = hardwood ? [
      i === 3 ? [66.5, 40.5, 16, 9] : [56.5, 17 * i + .5, 9, 16],
      [66.5, 10 * i + .5, 16, 9],
    ] : [0, 13, 26, 39].map(y => [x, y + .5, 6, 12])
    const count = views.length + 2
    expect(packed.slice(first, first + count)).toEqual([[x, 59.5, 6, 12], ...views, [x, 52.5, 6, 6]])
    if (hardwood) {
      const [relief, ...sides] = atlas.cells.slice(first, first + 3)
      // The older relief image was cut into an obvious circular disc.
      // Its remaining outward shoots should be sparser than a side view.
      expect(relief.radial).toBe(false)
      expect(relief.corners.length).toBeGreaterThan(6 * 4)
      for (const side of sides) {
        expect(side.corners.length).toBeGreaterThan(2 * relief.corners.length)
        // Side projections need supporting branches as well as the bole.
        expect(side.strokes).toBeGreaterThan(30)
        // Preserve each rooted stem in both directions, with a broader,
        // damp base tapering into paler bark above the ground.
        expect(side.roots).toHaveLength(id === species.birch.start + 1 ? 3 : 1)
        for (const { path, stops } of side.roots) {
          const widthAt = (height: number) => {
            const hits: number[] = []
            for (let i = 0; i < path.length; i++) {
              const [x, y] = path[i], [u, v] = path[(i + 1) % path.length]
              if ((y > height) !== (v > height)) hits.push(x + (height - y) * (u - x) / (v - y))
            }
            return Math.max(...hits) - Math.min(...hits)
          }
          expect(widthAt(464)).toBeGreaterThan(2)
          expect(widthAt(511)).toBeGreaterThan(1.2 * widthAt(464))
          const tones = stops.map(color => Number.parseInt(color.slice(3, 5), 16))
          expect(tones[0]).toBeLessThan(.7 * Math.max(...tones))
        }
      }
      // Even the widest poplars and highest aspen tips fit within the
      // cell. Clipping any side introduces a straight edge in flight.
      for (const cell of [relief, ...sides]) {
        const [width, height] = cell === relief ? [96, 96] : [256, 512]
        const edges = cell.corners.flatMap(([x, y]) => [x / width, y / height])
        expect(Math.min(...edges)).toBeGreaterThanOrEqual(-1e-6)
        expect(Math.max(...edges)).toBeLessThanOrEqual(1 + 1e-6)
      }
    }
    first += count
  }
  expect(models).toHaveLength(16)
  models.forEach((g, id) => {
    expect(g.index!.count / 3).toBeLessThanOrEqual(triangles[id])
    const p = g.getAttribute('position')
    let r = 0,
      top = 0,
      low = 0,
      sum = 0
    for (let i = 0; i < p.count; i++) {
      r = Math.max(r, Math.hypot(p.getX(i), p.getZ(i)))
      top = Math.max(top, p.getY(i))
      low = Math.min(low, p.getY(i))
    }
    for (const v of p.array as Float32Array) sum = (sum * 31 + Math.round(v * 1e5)) % 1000000007
    expect(r).toBeLessThanOrEqual(envelope[id] + 0.005)
    expect(top).toBeLessThanOrEqual(1.011)
    // Roots sink 3% into the soil. Nothing hangs further below.
    expect(low).toBeGreaterThan(-0.06)
    if (id in unchanged) expect(sum).toBe(unchanged[id])
    if (id === species.poplar.start) {
      // From below, the horizontal limbs were as dark as the foot of
      // the trunk. Keep bark detail on their downward-facing surfaces.
      const { normal, color, flex } = g.attributes
      const underside: number[] = []
      let upper = 0
      for (let i = 0; i < p.count; i++) {
        if (flex.getX(i) >= 0 || p.getY(i) < .1) continue
        if (normal.getY(i) < -.65) underside.push(color.getY(i))
        upper = Math.max(upper, color.getY(i))
      }
      expect(underside.length).toBeGreaterThan(0)
      expect(Math.min(...underside)).toBeGreaterThan(upper * .6)
    }
    if (id < species.poplar.start) {
      // The buried ring of each close tree has distinct roots and ridges,
      // with matching positions on both sides of the texture seam.
      const foot = new Map<string, number>()
      const color = g.getAttribute('color')
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getY(i) + 0.03) > 1e-6) continue
        const key = [p.getX(i), p.getZ(i)].join(',')
        foot.set(key, (foot.get(key) ?? 0) + 1)
        expect(color.getY(i)).toBeLessThan(color.getY(i + (i % 4 ? 1 : 3)))
      }
      expect(foot.size).toBeGreaterThanOrEqual(6)
      expect([...foot.values()].every(n => n === 2)).toBe(true)
    }
    if (id >= species.aspen.start) return
    const kind = id < species.black.start ? 'white' : id < species.birch.start ? 'black' : 'birch'
    const width = species[kind].width
    const point = (i: number) => new Vector3(p.getX(i) * width, p.getY(i), p.getZ(i) * width)
    const flex = g.getAttribute('flex')
    // Both halves of a spray need matching UV scale and viewing angle.
    // Otherwise the grazing fade cuts off just one triangle.
    const seam = (i: number) => point(i).add(point(i + 2)).distanceTo(point(i + 1).add(point(i + 3)))
    if (kind === 'birch') {
      let worst = 0
      for (let i = 0; i < p.count;) {
        if (flex.getX(i) < 0) { i++; continue }
        worst = Math.max(worst, seam(i))
        i += 4
      }
      expect(worst).toBeLessThan(1e-6)
      return
    }
    // In world space the two lateral fans should cross the folded
    // leader, not shear into a pair of parallel ribbons. Measure the
    // geometry itself because the lighting normals follow the canopy.
    const { limbs, boughs } = treeForm(kind, id, .009 / width, width)
    const live = boughs.filter(b => !b.bare)
    let shoots = 0, upright = 0, shear = 0, worst = 0
    let detached = 0
    for (let i = 0; i < p.count;) {
      if (flex.getX(i) !== 0) {
        i += 4
        continue
      }
      // When the folded spray turns edge-on, one crossing shoot
      // must still start at the stem. At the leader, the two views
      // must both reach beyond the last ring of wood.
      const station = point(i).lerp(point(i + 3), .5)
      const terminal = shoots === live.length - 1
      let closest = Infinity, greenTip = 0
      let steepest = 0
      for (const j of [i + 8, i + 12]) {
        worst = Math.max(worst, seam(j))
        const base = point(j).lerp(point(j + 3), .5)
        const tip = point(j + 1).lerp(point(j + 2), .5)
        const gap = base.distanceTo(station)
        closest = Math.min(closest, gap)
        if (gap < 1e-6) greenTip = Math.max(greenTip, tip.y)
        const axis = tip.sub(base).normalize()
        const across = point(j + 2).sub(point(j + 1)).normalize()
        shear = Math.max(shear, Math.abs(axis.dot(across)))
        steepest = Math.max(steepest, Math.abs(across.y))
      }
      detached = Math.max(detached, closest)
      if (terminal) {
        const wood = limbs[0].points.at(-1)![1]
        expect(point(i + 5).lerp(point(i + 6), .5).y).toBeGreaterThan(wood)
        expect(greenTip).toBeGreaterThan(wood)
      }
      if (steepest > .64) upright++
      if (live[shoots].cone) {
        // Project the stalk back into the actual atlas. On the tapered
        // fan the painted twig is not on the geometric centreline.
        const tip = new Triangle(point(i + 4), point(i + 5), point(i + 6))
        const stem = point(i + 16).lerp(point(i + 17), .5)
        expect(tip.closestPointToPoint(stem, new Vector3()).distanceTo(stem)).toBeLessThan(1e-6)
        const uv = g.getAttribute('uv')
        const local = (j: number) => new Vector2((uv.getX(j) * 4) % 1, (1 - uv.getY(j)) * 4)
        const hit = tip.getInterpolation(stem, local(i + 4), local(i + 5), local(i + 6), new Vector2())
        expect(hit?.x).toBeCloseTo(coneBud.x, 4)
        expect(hit?.y).toBeCloseTo(coneBud.y, 4)
        // Every cone edge needs its opposite, including at the caps.
        const boundary = new Set<string>()
        for (let k = i + 24; k < i + 48; k += 4) {
          const corners = [0, 1, 2, 3].map(j => point(k + j).toArray().join(','))
          for (let j = 0; j < 4; j++) {
            const a = corners[j], b = corners[(j + 1) % 4]
            if (!boundary.delete(b + '>' + a)) boundary.add(a + '>' + b)
          }
        }
        expect(boundary.size).toBe(0)
      }
      shoots++
      i += 16
    }
    expect(shoots).toBe(live.length)
    expect(detached).toBeLessThan(1e-6)
    expect(worst).toBeLessThan(1e-6)
    expect(shear).toBeLessThan(.001)
    expect(upright).toBeGreaterThan(.6 * shoots)
  })
})
