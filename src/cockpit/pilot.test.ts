import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { kneeboard as jobs } from '../career/kneeboard'
import { kneeboard as sectional } from '../nav/kneeboard'
import * as charts from '../nav/chart'
import { outfit } from './outfit'
import { CockpitControls } from './interaction'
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

it('keeps seat geometry within budget and clears shoulder straps outside the seatback vinyl', () => {
  const fixed = new T.Group(), root = new T.Group()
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
  } as unknown as Finishes
  outfit(fixed, root, finishes, () => new T.Mesh(), new CockpitControls())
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

  // Verify every shoulder-harness webbing vertex clears the seatback vinyl pad along the front/back ray.
  const raycaster = new T.Raycaster()
  const dir = new T.Vector3()
  const v = new T.Vector3()
  let penetrations = 0
  for (const s of seats) {
    const back = s.children.find((c) => c.position.y > 0.2) as T.Group
    const pads = back.children.filter((o): o is T.Mesh => o instanceof T.Mesh && o.material === finishes.seat)
    const straps = back.children.filter((o): o is T.Mesh => o instanceof T.Mesh && o.material === finishes.webbing)
    expect(pads.length).toBeGreaterThan(0)
    expect(straps.length).toBeGreaterThan(0)
    for (const pad of pads) (pad.material as T.Material).side = T.DoubleSide
    for (const strap of straps) {
      const pos = strap.geometry.getAttribute('position')
      const nrm = strap.geometry.getAttribute('normal')
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i)
        dir.fromBufferAttribute(nrm, i).normalize()
        // Outer face of webbing (facing away from seatback center at z=0) should not sit inside the pad.
        if (Math.abs(v.z) < 0.01 || dir.z * v.z <= 0.1) continue
        const from = v.clone().addScaledVector(dir, 0.06)
        raycaster.set(from, dir.clone().negate())
        const hit = raycaster.intersectObjects(pads, false)[0]
        if (hit && hit.distance < 0.06 - 0.0005) penetrations++
      }
    }
  }
  expect(penetrations).toBe(0)
})
