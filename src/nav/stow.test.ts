import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { CockpitControls } from '../cockpit/interaction'
import { lapPose } from '../cockpit/pilot'
import * as charts from './chart'
import { createNavigation } from '.'

it('stows the raised chart from its canvas tab once, while a paper tap still plots', () => {
  // Real meshes and bindings. Canvas drawing is a no-op and no chart is printed.
  const calls: Record<string, unknown> = {}
  const context = new Proxy(calls, { get: (t, k: string) => t[k] ?? (() => ({ addColorStop() {} })) })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  vi.spyOn(charts, 'chart').mockReturnValue(new Promise(() => {}))
  try {
    const aircraft = new T.Group()
    const nav = createNavigation(aircraft)
    const controls = new CockpitControls()
    let toggles = 0
    controls.navigation(nav, () => toggles++)
    const plot = vi.spyOn(nav, 'plotCourse')
    const tab = nav.root.getObjectByName('Chart stow tab')!
    const board = tab.parent as T.Group
    lapPose(board, 1)
    aircraft.updateMatrixWorld(true)
    const camera = new T.PerspectiveCamera(84, 1.6, 0.012, 8)
    camera.position.set(0, 0.795, -0.088)
    function look(local: T.Vector3, part: T.Object3D) {
      camera.lookAt(part.localToWorld(local))
      camera.updateMatrixWorld(true)
      controls.look(camera)
      return controls.target
    }
    function tap() {
      expect(controls.press('key')).toBe(true)
      controls.release('key')
    }

    expect(look(new T.Vector3(0.006, 0, 0), tab)).toBe('stow')
    tap()
    expect(toggles).toBe(1)
    expect(plot).not.toHaveBeenCalled()

    expect(look(new T.Vector3(-0.03, 0.04, 0.0083), board)).toBe('kneeboard')
    tap()
    expect(plot).toHaveBeenCalledTimes(1)
    expect(toggles).toBe(1)

    // Paper edge beside the tab (within the 108 mm paper half-width) must still plot, never stow.
    expect(look(new T.Vector3(0.105, -0.112, 0.0083), board)).toBe('kneeboard')
    tap()
    expect(plot).toHaveBeenCalledTimes(2)
    expect(toggles).toBe(1)

    // Off the tab, past the board's outboard edge, nothing is selected.
    expect(look(new T.Vector3(0.2, -0.112, 0.0083), board)).toBeUndefined()
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
