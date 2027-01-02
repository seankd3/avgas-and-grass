import { describe, expect, it } from 'vitest'
import { Xbox, button } from '../src/gamepad'

function standard(axes = [0, 0, 0, 0], values: Record<number, number> = {}) {
  return {
    index: 1,
    connected: true,
    mapping: 'standard' as const,
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: values[i] > 0.5,
      value: values[i] ?? 0,
      touched: false,
    })),
  }
}

describe('Xbox', () => {
  it('filters stick drift while preserving fine control, signs, and full travel', () => {
    const pad = new Xbox()
    pad.read([null, standard([0.1, -0.12, 0.07, 0], { 7: 0.02 })])
    expect(pad.active).toBe(false)
    pad.read([standard([-0.5, 1, -1, 0.5], { 6: 0.6 })])
    expect(pad.moveX).toBeLessThan(0)
    expect(pad.moveX).toBeGreaterThan(-0.5)
    expect(pad.moveY).toBe(1)
    expect(pad.lookX).toBe(-1)
    expect(pad.lookY).toBeCloseTo(-pad.moveX)
    expect(pad.throttle).toBeLessThan(0)
    expect(pad.throttle).toBeGreaterThan(-1)
    pad.read([standard(undefined, { 7: 1 })])
    expect(pad.throttle).toBe(1)
    pad.read([standard(undefined, { 6: 1 })])
    expect(pad.throttle).toBe(-1)
  })
  it('detects edges in a mutable sample and blocks held Select from braking', () => {
    const pad = new Xbox(),
      device = standard(undefined, { 0: 1 })
    pad.read([device])
    expect(pad.pressed(button.a)).toBe(true)
    pad.consumeSelect()
    pad.read([device])
    expect(pad.pressed(button.a)).toBe(false)
    expect(pad.brake).toBe(false)
    pad.read([standard()])
    pad.read([device])
    expect(pad.brake).toBe(true)
  })
  it('selects the first active pad and retains it until disconnection', () => {
    const pad = new Xbox()
    const idle = { ...standard(), index: 0 }
    pad.read([idle, standard()])
    pad.read([idle, standard(undefined, { 0: 1 })])
    expect(pad.pressed(button.a)).toBe(true)
    pad.read([{ ...standard(undefined, { 7: 1 }), index: 0 }, standard()])
    expect(pad.throttle).toBe(0)
    pad.read([idle, null])
    expect(pad.disconnected).toBe(true)
    pad.read([{ ...standard(undefined, { 7: 0.22 }), index: 0 }])
    expect(pad.throttle).toBeGreaterThan(0)
  })
  it('requires recentering between menu steps', () => {
    const pad = new Xbox()
    const steps = [0.7, 0.8, 0.5, 0.6, 0.1, 0.7, 0, -1].map((y) => {
      pad.read([standard([0, y, 0, 0])])
      return pad.navigate
    })
    expect(steps).toEqual([1, 0, 0, 0, 0, 1, 0, -1])
  })
  it('releases controls on disconnect and ignores unmapped devices', () => {
    const pad = new Xbox()
    pad.read([standard([0, 1, 0, 0], { 7: 1, 4: 1 })])
    pad.read([null])
    expect(pad.disconnected).toBe(true)
    expect(pad.active).toBe(false)
    expect(pad.throttle).toBe(0)
    expect(pad.moveY).toBe(0)
    pad.read([{ ...standard(undefined, { 0: 1 }), mapping: '' }])
    expect(pad.disconnected).toBe(false)
    expect(pad.active).toBe(false)
  })
})

describe('a controller that comes back', () => {
  it('does not press what it is already holding, until let go and pressed again', () => {
    const pad = new Xbox()
    const holding = standard([0, 1, 0, 0], { [button.a]: 1, [button.lb]: 1 })
    pad.read([null, standard(undefined, { [button.a]: 1 })])
    pad.read([null, null])
    expect(pad.disconnected).toBe(true)
    pad.read([null, holding])
    expect(pad.pressed(button.a) || pad.down(button.a) || pad.brake).toBe(false)
    expect(pad.navigate).toBe(0)
    pad.read([null, standard(undefined, { [button.lb]: 1 })])
    expect(pad.released(button.a)).toBe(false)
    pad.read([null, holding])
    expect(pad.pressed(button.a)).toBe(true)
    expect(pad.pressed(button.lb)).toBe(false)
  })
  it('takes a press made after it came back idle', () => {
    const pad = new Xbox()
    pad.read([standard(undefined, { [button.a]: 1 })])
    pad.read([null])
    pad.read([standard()])
    pad.read([standard(undefined, { [button.a]: 1 })])
    expect(pad.pressed(button.a)).toBe(true)
  })
})

describe('rumble', () => {
  type Effect = { duration: number; strongMagnitude: number; weakMagnitude: number }
  function felt() {
    const pad = new Xbox(),
      played: Effect[] = []
    const vibrationActuator = { playEffect: async (_: string, e: Effect) => (played.push(e), 'complete') }
    pad.read([{ ...standard(undefined, { [button.b]: 1 }), vibrationActuator } as never])
    return { pad, played }
  }
  it('knocks harder for a harder blow, never hard, and lets nothing lighter cut it short', () => {
    const { pad, played } = felt()
    pad.knock(0.3, 0)
    pad.knock(1, 200)
    expect(played[1].strongMagnitude).toBeGreaterThan(played[0].strongMagnitude)
    expect(played[1].strongMagnitude).toBeLessThanOrEqual(0.5)
    pad.feedback([], 250, 1)
    expect(played).toHaveLength(2)
    pad.knock(0.01, 400)
    expect(played).toHaveLength(2)
  })
  it('shudders with the stall buffet, more the deeper it is, and is quiet in smooth air', () => {
    const shake = (buffet: number) => {
      const { pad, played } = felt()
      for (let t = 0; t < 1000; t += 16) pad.feedback([], t, buffet)
      return played.reduce((n, e) => n + e.strongMagnitude, 0)
    }
    expect(shake(0)).toBe(0)
    expect(shake(0.3)).toBeGreaterThan(0)
    expect(shake(1)).toBeGreaterThan(shake(0.3) * 2)
  })
})

describe('Y with the D-pad', () => {
  it('reports a button’s release once, so a held Y can work with the D-pad before its tap counts', () => {
    const pad = new Xbox()
    pad.read([standard([0, 0, 0, 0], { [button.y]: 1 })])
    expect(pad.pressed(button.y)).toBe(true)
    expect(pad.released(button.y)).toBe(false)
    pad.read([standard([0, 0, 0, 0], { [button.y]: 1, [button.down]: 1 })])
    expect(pad.down(button.y) && pad.pressed(button.down)).toBe(true)
    pad.read([standard()])
    expect(pad.released(button.y)).toBe(true)
    pad.read([standard()])
    expect(pad.released(button.y)).toBe(false)
  })
})

describe('source identity isolation', () => {
  it('distinguishes a synthetic source from a physical gamepad sharing index 3', () => {
    const pad = new Xbox()
    const syntheticSource = Symbol('vr-pad')
    const physicalIdle = { ...standard(), index: 3 }
    const physicalHeld = { ...standard(undefined, { [button.a]: 1 }), index: 3 }
    const syntheticHeld = { ...standard(undefined, { [button.a]: 1 }), index: 3, source: syntheticSource }

    // Frame 1 & 2: idle physical pad at index 3 must never steal ownership from active synthetic pad.
    pad.read([null, null, null, physicalIdle, syntheticHeld])
    expect(pad.isOwnedBy(syntheticSource)).toBe(true)
    expect(pad.down(button.a)).toBe(true)
    pad.read([null, null, null, physicalIdle, syntheticHeld])
    expect(pad.isOwnedBy(syntheticSource)).toBe(true)
    expect(pad.down(button.a)).toBe(true)

    // Physical pad at index 3 owning Xbox is never mistaken for synthetic source.
    const pad2 = new Xbox()
    pad2.read([null, null, null, physicalHeld, { ...standard(), index: 3, source: syntheticSource }])
    expect(pad2.deviceIndex).toBe(3)
    expect(pad2.isOwnedBy(syntheticSource)).toBe(false)
    expect(pad2.down(button.a)).toBe(true)
  })
})
