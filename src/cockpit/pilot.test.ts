import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { kneeboard as jobs } from '../career/kneeboard'
import { kneeboard as sectional } from '../nav/kneeboard'
import * as charts from '../nav/chart'
import { outfit } from './outfit'
import { instrumentPanel } from './panel'
import { CockpitControls } from './interaction'
import { gps } from '../nav/gps'
import type { Finishes } from './materials'

it('keeps one seated pilot and clears the career clipboard throughout the chart lift', () => {
  // Exercise the real meshes without printing a map in a worker.
  // Any other 2D drawing (the chart's canvas stow tab) is a no-op.
  const calls: Record<string, unknown> = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {},
  }
  const context = new Proxy(calls, { get: (t, k: string) => t[k] ?? (() => ({ addColorStop() {} })) })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  vi.spyOn(charts, 'chart').mockReturnValue(new Promise(() => {}))
  try {
    const root = new T.Group()
    const nav = new T.Group()
    root.add(nav)
    const map = sectional(nav)
    const pad = jobs(root)
    expect(nav.children).toHaveLength(1)
    const [body, clipboard] = pad.group.children
    expect(body.children.length).toBeGreaterThan(0)
    pad.seated(false)
    expect(body.visible).toBe(false)
    expect(clipboard.visible).toBe(false)
    pad.seated(true)
    expect(body.visible).toBe(true)
    expect(clipboard.visible).toBe(true)
    const board = nav.children[0]
    root.updateMatrixWorld()
    const toPad = clipboard.matrixWorld.clone().invert()
    const point = new T.Vector3()
    function extent(part: T.Object3D, sign: number) {
      let edge = -Infinity
      part.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        const matrix = new T.Matrix4().multiplyMatrices(toPad, o.matrixWorld)
        const position = o.geometry.attributes.position
        for (let i = 0; i < position.count; i++)
          edge = Math.max(edge, sign * point.fromBufferAttribute(position, i).applyMatrix4(matrix).z)
      })
      return sign * edge
    }
    const highest = extent(clipboard, 1)
    for (let step = 0; step <= 20; step++) {
      map.pose(step / 20, true)
      root.updateMatrixWorld()
      expect(extent(board, -1)).toBeGreaterThan(highest)
    }
    pad.dispose()
    expect(pad.group.parent).toBeNull()
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('keeps seat geometry watertight within budget, clears shoulder straps from vinyl/piping, and keeps CARB HEAT unobstructed', { timeout: 30_000 }, () => {
  const calls: Record<string, unknown> = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {},
  }
  const context = new Proxy(calls, { get: (t, k: string) => t[k] ?? (() => ({ addColorStop() {} })) })
  vi.stubGlobal('document', { createElement: () => ({ width: 256, height: 256, getContext: () => context }) })
  try {
    const fixed = new T.Group(), root = new T.Group()
    root.add(fixed)
    const mat = (name: string) => new T.MeshStandardMaterial({ name })
    const finishes = {
      seat: mat('seat'),
      webbing: mat('webbing'),
      stitch: mat('stitch'),
      frame: mat('frame'),
      metal: mat('metal'),
      rim: mat('rim'),
      seal: mat('seal'),
      rubber: mat('rubber'),
      fabric: mat('fabric'),
      tube: mat('tube'),
      pad: mat('pad'),
      red: mat('red'),
      dial: mat('dial'),
      glass: mat('glass'),
      needle: mat('needle'),
    } as unknown as Finishes
    const controls = new CockpitControls()
    outfit(fixed, root, finishes, () => new T.Mesh(), controls)
    fixed.updateMatrixWorld(true)

    // Both seats are the first two children of fixed.
    const seats = fixed.children.slice(0, 2)
    let seatTris = 0
    for (const s of seats) {
      s.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        const g = o.geometry
        seatTris += g.index ? g.index.count / 3 : g.attributes.position.count / 3
      })
    }
    expect(seatTris).toBeLessThan(18000)

    // Verify pad seam watertightness (no open edges between upper and lower halves)
    // and zero world-space strap edge intersections with seatback pads or piping.
    const raycaster = new T.Raycaster()
    const a = new T.Vector3(), b = new T.Vector3(), seg = new T.Vector3()
    let checkedEdges = 0
    let intersections = 0
    for (const s of seats) {
      const back = s.children.find((c) => c.position.y > 0.2) as T.Group
      const pads = back.children.filter((o): o is T.Mesh => o instanceof T.Mesh && o.material === finishes.seat)
      const straps = back.children.filter((o): o is T.Mesh => o instanceof T.Mesh && o.material === finishes.webbing)
      expect(pads.length).toBeGreaterThan(0)
      expect(straps.length).toBeGreaterThan(0)
      // Main seatback pad (first mesh) must have zero open boundary edges (every edge shared by 2 triangles).
      const padGeo = pads[0].geometry
      const padPos = padGeo.getAttribute('position')
      const padIdx = padGeo.getIndex()!
      const edgeCounts = new Map<string, number>()
      const keyOf = (vi: number) =>
        `${Math.round(padPos.getX(vi) * 1e4)},${Math.round(padPos.getY(vi) * 1e4)},${Math.round(padPos.getZ(vi) * 1e4)}`
      for (let i = 0; i < padIdx.count; i += 3) {
        const tri = [padIdx.getX(i), padIdx.getX(i + 1), padIdx.getX(i + 2)]
        for (let e = 0; e < 3; e++) {
          const k1 = keyOf(tri[e]), k2 = keyOf(tri[(e + 1) % 3])
          if (k1 === k2) continue
          const ek = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`
          edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1)
        }
      }
      const openEdges = [...edgeCounts.values()].filter((c) => c === 1).length
      expect(openEdges).toBe(0)

      for (const pad of pads) (pad.material as T.Material).side = T.DoubleSide
      for (const strap of straps) {
        const pos = strap.geometry.getAttribute('position')
        const idx = strap.geometry.getIndex()!
        const seen = new Set<string>()
        for (let i = 0; i < idx.count; i += 3) {
          const tri = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)]
          for (let e = 0; e < 3; e++) {
            const u = tri[e], v = tri[(e + 1) % 3]
            const ek = u < v ? `${u}:${v}` : `${v}:${u}`
            if (seen.has(ek)) continue
            seen.add(ek)
            a.fromBufferAttribute(pos, u).applyMatrix4(strap.matrixWorld)
            b.fromBufferAttribute(pos, v).applyMatrix4(strap.matrixWorld)
            seg.subVectors(b, a)
            const len = seg.length()
            if (len < 1e-5) continue
            checkedEdges++
            raycaster.set(a, seg.divideScalar(len))
            raycaster.far = len
            if (raycaster.intersectObjects(pads, false).length > 0) intersections++
          }
        }
      }
    }
    expect(checkedEdges).toBeGreaterThan(200)
    expect(intersections).toBe(0)

    // Verify CARB HEAT legend at (-375, 80) is unobstructed from the seated eye with GPS mounted.
    instrumentPanel(root, fixed, finishes, controls, () => new T.Mesh())
    gps(root)
    const front = fixed.children.find((c) => c.rotation.x < -0.3)!
    const fasciaMesh = front.children.find((c) => (c as T.Mesh).geometry?.type === 'ShapeGeometry') as T.Mesh
    const occluders: T.Object3D[] = []
    root.traverse((o) => { if (o instanceof T.Mesh && o !== fasciaMesh) occluders.push(o) })
    const eye = new T.Vector3(0, 0.795, -0.088)
    const scale = 1024 / 0.78
    let blocked = 0
    for (const ch of [false, true]) {
      controls.state.carbHeat = ch
      controls.pose()
      root.updateMatrixWorld(true)
      for (let dx = -34; dx <= 34; dx += 8) {
        for (let dy = -7; dy <= 7; dy += 3.5) {
          const world = new T.Vector3((-375 + dx) / scale, -(80 + dy) / scale, 0.0005).applyMatrix4(front.matrixWorld)
          const dir = world.clone().sub(eye)
          const dist = dir.length()
          raycaster.set(eye, dir.normalize())
          raycaster.far = dist - 0.001
          if (raycaster.intersectObjects(occluders, false).length > 0) blocked++
        }
      }
    }
    expect(blocked).toBe(0)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
