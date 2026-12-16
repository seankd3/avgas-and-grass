import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { button, Xbox } from '../gamepad'
import { Controls } from './input'

const target = () => ({ addEventListener() {}, removeEventListener() {} })

function controller() {
  const x = new Xbox()
  const hold = (...ids: number[]) =>
    x.read([{ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: ids.includes(i), value: Number(ids.includes(i)), touched: false })) }])
  return { x, hold }
}

describe('on-foot controller intent with the field-build tool in hand', () => {
  let controls: Controls
  beforeEach(() => {
    vi.stubGlobal('window', target())
    vi.stubGlobal('document', { ...target(), pointerLockElement: null })
    controls = new Controls(target() as unknown as HTMLCanvasElement, () => true, () => {})
  })
  afterEach(() => {
    controls.dispose()
    vi.unstubAllGlobals()
  })

  test('LB, B and Y are the tool’s, not a jump, a crouch or a swap', () => {
    const c = controller()
    for (const id of [button.lb, button.b]) {
      c.hold(id)
      expect(controls.frame(c.x, true)).toMatchObject({ jump: false, crouch: false })
      c.hold()
      controls.frame(c.x, true)
    }
    c.hold(button.y)
    controls.frame(c.x, true)
    c.hold()
    expect(controls.frame(c.x, true).cycle).toBe(false)
    // Without the tool they are the walk's again.
    c.hold(button.lb)
    expect(controls.frame(c.x).jump).toBe(true)
    c.hold(button.b)
    expect(controls.frame(c.x).crouch).toBe(true)
    c.hold(button.y)
    controls.frame(c.x)
    c.hold()
    expect(controls.frame(c.x).cycle).toBe(true)
  })

  test('a Y pressed for the tool and let go after it is put away is not a swap', () => {
    const c = controller()
    c.hold(button.y)
    controls.frame(c.x, true)
    controls.frame(c.x)
    c.hold()
    expect(controls.frame(c.x).cycle).toBe(false)
  })
})
