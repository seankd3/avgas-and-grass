// The pilot's body on foot: what a bear's charge, or the deep cold, does to it. Nothing shows a
// number. Each blow knocks the view down and away, and the pilot gets back up slowly if it stops:
// slower chilled and wet in the open, faster warm and dry in a heated cabin or shelter.
export const full = 100
export const recoverDelay = 8 // seconds after the last blow before healing starts
export const recoverRate = 2 // points per second after that, for a comfortable pilot

export type Health = { points: number; since: number }

export const fresh = (): Health => ({ points: full, since: recoverDelay })

// Takes `damage` points. Returns the new state; points at 0 means the pilot is down.
export function wound(h: Health, damage: number): Health {
  if (!(damage > 0) || !Number.isFinite(damage)) return h
  return { points: Math.max(0, h.points - damage), since: 0 }
}

// Heals with time once nothing has hurt the pilot for a while, `factor` times the usual rate (see
// survival's healing()). The dead stay down.
export function recover(h: Health, dt: number, factor = 1): Health {
  if (h.points <= 0 || !(dt > 0) || !Number.isFinite(dt)) return h
  const rate = recoverRate * (Number.isFinite(factor) ? Math.max(0, factor) : 1)
  const since = h.since + dt
  const healing = Math.max(0, since - Math.max(h.since, recoverDelay))
  return { points: Math.min(full, h.points + healing * rate), since }
}
