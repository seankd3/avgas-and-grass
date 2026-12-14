// A test pilot that flies only from what the HUD shows, the way a player reads it: airspeed (kt),
// height (ft), vertical speed (ft/s), power (%), heading (°), and the bearing (°, relative) and
// distance (m) to the destination. It returns stick, throttle, rudder and brake inputs from -1 to 1.
// It must stay self-contained: the browser tests inject its source into the page.
export function createPilot(runwayHalf) {
  const tan4 = Math.tan((4 * Math.PI) / 180)
  let phase = 'roll',
    runway = 0,
    elevatorSum = 0,
    powerSum = 0,
    lastClimb = 0,
    lastHeading = 0,
    rate = 0,
    started = false
  const clamp = (n, lo = -1, hi = 1) => Math.max(lo, Math.min(n, hi))
  const turn = (a) => ((((a + 180) % 360) + 360) % 360) - 180
  return {
    get phase() {
      return phase
    },
    step(h, dt) {
      const ground = h.height <= 0 && Math.abs(h.climb) < 1
      if (!started) {
        started = true
        runway = h.heading
        lastHeading = h.heading
        lastClimb = h.climb
        if (!ground) phase = 'approach'
      }
      // The heading shows whole degrees, so smooth the turn rate over about a second.
      rate += (turn(h.heading - lastHeading) / dt - rate) * Math.min(1, dt / 0.6)
      const climbRate = (h.climb - lastClimb) / dt
      lastHeading = h.heading
      lastClimb = h.climb
      const c = { power: 0, pitch: 0, roll: 0, rudder: 0, brake: false }
      const lever = (target) => clamp((target - h.power / 100) * 8)
      const steer = (heading) => clamp(0.06 * turn(heading - h.heading) - 0.11 * rate)
      // Ailerons set the turn rate: a few degrees a second toward the course, wings level on it.
      const bank = (heading) => clamp(0.04 * (clamp(0.4 * turn(heading - h.heading), -3, 3) - rate))
      const climb = (target) => {
        const error = target - h.climb
        elevatorSum = clamp(elevatorSum + error * dt * 0.012, -0.6, 0.6)
        return clamp(0.05 * error - 0.012 * climbRate + elevatorSum)
      }
      if (phase === 'roll') {
        c.power = 1
        c.rudder = steer(runway)
        c.pitch = h.airspeed > 40 ? 0.35 : 0
        if (h.height > 3) phase = 'climb'
        return c
      }
      if (phase === 'rollout' || (ground && phase !== 'roll')) {
        phase = 'rollout'
        // Hold the tail down with full back stick so the brakes can't put it on its nose. Braking
        // with rudder held brakes only that wheel, which steers hard, so steer gently.
        c.pitch = ground ? 1 : climb(-1)
        c.roll = ground ? 0 : bank(runway)
        c.rudder = clamp(0.03 * turn(runway - h.heading) - 0.08 * rate)
        c.brake = ground
        return c
      }
      // Join the runway's centreline: the farther off it, the steeper the intercept.
      const off = h.distance * Math.sin((turn(h.heading + h.bearing - runway) * Math.PI) / 180)
      // Climb out straight ahead over the trees before turning toward the destination.
      const straight = phase === 'flare' || (phase === 'climb' && h.height < 200)
      c.roll = bank(straight ? runway : runway + clamp(0.12 * off, -20, 20))
      if (phase === 'climb' || phase === 'cruise') {
        if (h.distance < 1400) phase = 'approach'
        else if (h.height > 280) phase = 'cruise'
      }
      if (phase === 'climb') {
        c.power = 1
        c.pitch = climb(h.height < 30 ? 4 : clamp((h.airspeed - 58) * 1.5, -2, 15))
      } else if (phase === 'cruise') {
        c.pitch = climb(clamp((300 - h.height) * 0.15, -6, 6))
        powerSum = clamp(powerSum + (75 - h.airspeed) * dt * 0.004, -0.3, 0.3)
        c.power = lever(0.6 + 0.03 * (75 - h.airspeed) + powerSum)
      } else if (phase === 'approach') {
        const path = Math.max(0, h.distance - runwayHalf + 60) * tan4 * 3.28
        c.pitch = climb(-h.airspeed * 1.688 * tan4 + 0.25 * (path - h.height))
        powerSum = clamp(powerSum + (50 - h.airspeed) * dt * 0.004, -0.15, 0.3)
        c.power = lever(0.14 + 0.04 * (50 - h.airspeed) + powerSum)
        if (h.height < 15) phase = 'flare'
      } else {
        // Round out, then hold it off a foot up while the speed bleeds away, and let it settle.
        c.pitch = climb(h.height > 3 ? -1.5 - 0.12 * h.height : h.airspeed > 43 ? clamp(1.5 * (1 - h.height), -1.5, 1) : -1)
        c.power = -1
      }
      return c
    },
  }
}

// On-off keys (or bumpers) for the pilot's requests. The plane's control surfaces follow a held
// key at a fixed rate per simulation tick, so each frame press whichever key brings the surface
// closest to the request over the ticks that frame will run. The throttle keys set the lever's rate,
// so they are pressed for a share of the ticks.
export function createKeys() {
  const step = 1 / 120
  const rates = { pitch: 6, roll: 6, rudder: 2.5 }
  const surface = { pitch: 0, roll: 0, rudder: 0 }
  const carry = { pitch: 0, roll: 0, rudder: 0 }
  let throttle = 0
  return (c, ticks) => {
    const out = { power: 0, pitch: 0, roll: 0, rudder: 0, brake: c.brake }
    for (const axis of ['pitch', 'roll', 'rudder']) {
      const move = rates[axis] * step * ticks
      const after = (key) => surface[axis] + Math.max(-move, Math.min(move, key - surface[axis]))
      // Carry what a frame could not deliver into the next, so small requests still add up.
      const want = c[axis] + carry[axis]
      let best = 0
      for (const key of [-1, 1]) if (Math.abs(after(key) - want) < Math.abs(after(best) - want)) best = key
      surface[axis] = after(best)
      if (ticks) carry[axis] = Math.max(-1, Math.min(1, want - surface[axis]))
      out[axis] = best
    }
    throttle += c.power * ticks
    out.power = ticks && Math.abs(throttle) >= ticks / 2 ? Math.sign(throttle) : 0
    throttle -= out.power * ticks
    return out
  }
}
