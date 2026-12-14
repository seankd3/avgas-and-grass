import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { kneeboard as jobs } from '../career/kneeboard'
import { kneeboard as sectional } from '../nav/kneeboard'
import * as charts from '../nav/chart'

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
