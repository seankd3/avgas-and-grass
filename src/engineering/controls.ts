// Signals: sensors read the physical state, logic turns readings into commands, and actuators act
// on them. Every signal is a value with a validity flag (Vehicle Build Lab's systems contract): an
// unpowered sensor or controller gives an invalid output, and each actuator falls to its declared
// fail-safe on an invalid command. Electronics run off the machine's own wiring: no volts, no logic.

import type { Env, MachineModel } from './model'
import type { MachineState, Signal } from './state'

const INVALID: Signal = { value: 0, valid: false }

/** Whether an electronics part has enough supply voltage to work. */
export function powered(model: MachineModel, state: MachineState, part: string): boolean {
  const i = model.elementOf.get(part)
  if (i === undefined) return false
  const e = model.elements[i]
  if (e.spec.kind !== 'electronics') return true
  return state.netV[e.pos] - state.netV[e.neg] >= e.spec.minSupplyV
}

/** The signal arriving at an input port, or invalid if nothing drives it. */
export function input(model: MachineModel, state: MachineState, part: string, port: string): Signal | undefined {
  const src = model.signalSource.get(`${part}:${port}`)
  if (src === undefined) return undefined
  return state.signal.get(src) ?? INVALID
}

export function stepControls(model: MachineModel, state: MachineState, dt: number, env: Env) {
  // Sensors first, then logic in a few passes so chains settle within the step.
  for (const pass of [0, 1, 2]) {
    for (const c of model.controls) {
      const s = c.spec
      if (pass > 0 && s.kind === 'sensor') continue
      const on = powered(model, state, c.part)
      if (!on) {
        state.signal.set(c.part, INVALID)
        continue
      }
      switch (s.kind) {
        case 'sensor': {
          let value = 0
          if (s.measures === 'temperature') value = state.temp.get(c.part) ?? env.ambientTempC
          else if (s.measures === 'pressure') value = env.pressurePa ?? 101325
          else if (s.measures === 'wind') value = model.inZone.has(c.part) ? 0 : env.windSpeedMs
          else if (s.measures === 'voltage') {
            const e = model.elements[model.elementOf.get(c.part)!]
            value = state.netV[e.pos] - state.netV[e.neg]
          } else if (s.measures === 'rpm') {
            const g = model.rpmTarget.get(c.part)
            value = g === undefined ? 0 : Math.abs(state.omega[g]) * (30 / Math.PI)
          }
          state.signal.set(c.part, { value, valid: true })
          break
        }
        case 'comparator': {
          const x = input(model, state, c.part, 'in')
          if (!x?.valid) {
            state.signal.set(c.part, INVALID)
            break
          }
          const prev = state.previous.get(c.part) ?? 0
          let high = prev
          if (x.value > s.threshold + s.hysteresis / 2) high = 1
          else if (x.value < s.threshold - s.hysteresis / 2) high = 0
          if (pass === 2) state.previous.set(c.part, high)
          state.signal.set(c.part, { value: s.invert ? 1 - high : high, valid: true })
          break
        }
        case 'timer': {
          if (s.mode === 'interval') {
            state.signal.set(c.part, { value: state.t % s.periodS < s.onS ? 1 : 0, valid: true })
            break
          }
          const x = input(model, state, c.part, 'in')
          if (!x?.valid) {
            state.signal.set(c.part, INVALID)
            break
          }
          const held = x.value > 0.5 ? (state.held.get(c.part) ?? 0) + (pass === 2 ? dt : 0) : 0
          if (pass === 2) state.held.set(c.part, held)
          state.signal.set(c.part, { value: held >= s.onS ? 1 : 0, valid: true })
          break
        }
        case 'pid': {
          const x = input(model, state, c.part, 'pv')
          if (!x?.valid) {
            state.signal.set(c.part, INVALID)
            break
          }
          if (pass !== 2) break
          const err = s.setpoint - x.value
          const prevPv = state.previous.get(c.part) ?? x.value
          const deriv = -(x.value - prevPv) / dt
          // The integral term itself (ki·∫e dt) is the state, so it can be clamped in output units.
          const pd = s.kp * err + s.kd * deriv
          const before = state.integral.get(c.part) ?? 0
          let integral = before + s.ki * err * dt
          // Anti-windup by clamping: integrate only up to where the output saturates (never push it
          // further in), and never let the integral term alone leave the output range.
          if (pd + integral > s.outMax) integral = Math.min(integral, Math.max(before, s.outMax - pd))
          else if (pd + integral < s.outMin) integral = Math.max(integral, Math.min(before, s.outMin - pd))
          integral = Math.max(s.outMin, Math.min(s.outMax, integral))
          const u = Math.max(s.outMin, Math.min(s.outMax, pd + integral))
          state.integral.set(c.part, integral)
          state.previous.set(c.part, x.value)
          state.signal.set(c.part, { value: u, valid: true })
          break
        }
        case 'beacon': {
          const key = input(model, state, c.part, 'key')
          const keyed = key === undefined ? true : key.valid && key.value > 0.5
          state.signal.set(c.part, { value: keyed ? s.transmitW : 0, valid: true })
          break
        }
      }
    }
  }

  // Actuators: relays (threshold or time-proportioning) and stove dampers.
  model.elements.forEach((e, i) => {
    if (e.spec.kind !== 'relay') return
    const cmd = input(model, state, e.part, 'command')
    if (!cmd?.valid) {
      state.closed[i] = e.spec.failSafe === 'closed' ? 1 : 0
      return
    }
    if (e.spec.cycleS > 0) state.closed[i] = state.t % e.spec.cycleS < Math.max(0, Math.min(1, cmd.value)) * e.spec.cycleS ? 1 : 0
    else state.closed[i] = cmd.value > 0.5 ? 1 : 0
  })
  for (const p of model.compiled.parts) {
    if (!p.spec.combustion) continue
    const d = input(model, state, p.path, 'damper')
    if (d) state.signal.set(`${p.path}:damper`, d)
  }
}

