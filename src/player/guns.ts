// Ammunition and the action of the two bear guns, as a pure state machine. The view model reads
// the phase and its progress to animate; the events drive sounds, the shot itself and the shells.
//
// Pump shotgun: a five-round tube plus the chamber. Each shot is followed by a pump that chambers
// the next shell. Reloading feeds the tube one shell at a time and can be cut short by firing.
// Revolver: six chambers, double action. Reloading swings the cylinder out, drops the empties and
// fills every chamber from a speedloader, then closes.
export type GunKind = 'shotgun' | 'revolver'
export type GunEvent = 'fire' | 'dry' | 'pump' | 'insert' | 'open' | 'eject' | 'load' | 'close'

export const specs = {
  shotgun: { capacity: 5, pellets: 9, spread: 0.032, damage: 11, range: 90, kick: 1 },
  revolver: { capacity: 6, pellets: 1, spread: 0.0035, damage: 70, range: 160, kick: 0.75 },
}

type ShotgunPhase = 'ready' | 'recoil' | 'pump' | 'reloadIn' | 'insert' | 'reloadOut'
type RevolverPhase = 'ready' | 'recoil' | 'open' | 'eject' | 'load' | 'close'
export type Shotgun = {
  kind: 'shotgun'
  tube: number
  chambered: boolean
  reserve: number
  phase: ShotgunPhase
  t: number // seconds left in the phase
}
export type Revolver = {
  kind: 'revolver'
  live: number
  spent: number // fired cases still in the cylinder, until the next reload
  reserve: number
  phase: RevolverPhase
  t: number
}
export type Gun = Shotgun | Revolver

export const durations: Record<GunKind, Record<string, number>> = {
  shotgun: { ready: 0, recoil: 0.16, pump: 0.42, reloadIn: 0.32, insert: 0.46, reloadOut: 0.28 },
  revolver: { ready: 0, recoil: 0.27, open: 0.34, eject: 0.38, load: 0.72, close: 0.3 },
}
export const progress = (g: Gun) => {
  const d = durations[g.kind][g.phase]
  return d ? 1 - g.t / d : 1
}

export function newGun(kind: GunKind): Gun {
  return kind === 'shotgun'
    ? { kind, tube: 5, chambered: true, reserve: 14, phase: 'ready', t: 0 }
    : { kind, live: 6, spent: 0, reserve: 12, phase: 'ready', t: 0 }
}

// Rounds ready to fire without reloading.
export const rounds = (g: Gun) => (g.kind === 'shotgun' ? g.tube + Number(g.chambered) : g.live)
export const busy = (g: Gun) => g.phase !== 'ready'
export const reloading = (g: Gun) =>
  g.kind === 'shotgun' ? ['reloadIn', 'insert', 'reloadOut'].includes(g.phase) : ['open', 'eject', 'load', 'close'].includes(g.phase)

export type Trigger = { fire: boolean; reload: boolean }

export function update(gun: Gun, input: Trigger, dt: number): { gun: Gun; events: GunEvent[] } {
  const events: GunEvent[] = []
  const g = { ...gun } as Gun
  let fire = input.fire,
    reload = input.reload,
    left = dt
  // Advance through as many phase ends as this frame covers, then handle the buttons once ready.
  for (let guard = 0; guard < 16; guard++) {
    if (g.phase !== 'ready' && g.t > left) {
      g.t -= left
      // Firing cuts a shotgun reload short.
      if (fire && g.kind === 'shotgun' && (g.phase === 'insert' || g.phase === 'reloadIn')) {
        fire = false
        if (g.chambered || g.tube === 0) {
          begin(g, 'ready', events)
          fire = true
          continue
        }
        begin(g, 'pump', events)
      }
      break
    }
    if (g.phase !== 'ready') {
      left -= g.t
      finish(g, events)
      continue
    }
    if (fire) {
      fire = false
      shoot(g, events)
      continue
    }
    if (reload) {
      reload = false
      startReload(g, events)
      continue
    }
    break
  }
  return { gun: g, events }
}

function begin(g: Gun, phase: string, events: GunEvent[]) {
  g.phase = phase as never
  g.t = durations[g.kind][phase]
  if (g.kind === 'shotgun') {
    if (phase === 'pump') {
      events.push('pump')
      g.chambered = g.tube > 0
      if (g.chambered) g.tube--
    }
  } else {
    if (phase === 'open') events.push('open')
    if (phase === 'eject') {
      events.push('eject')
      g.spent = 0
    }
    if (phase === 'close') events.push('close')
  }
}

function canReload(g: Gun) {
  return g.reserve > 0 && (g.kind === 'shotgun' ? g.tube < specs.shotgun.capacity : g.live < specs.revolver.capacity)
}

function startReload(g: Gun, events: GunEvent[]) {
  if (!canReload(g)) return
  begin(g, g.kind === 'shotgun' ? 'reloadIn' : 'open', events)
}

function shoot(g: Gun, events: GunEvent[]) {
  if (g.kind === 'shotgun') {
    if (g.chambered) {
      events.push('fire')
      g.chambered = false
      begin(g, 'recoil', events)
    } else if (g.tube > 0) begin(g, 'pump', events)
    else {
      events.push('dry')
      startReload(g, events)
    }
  } else {
    if (g.live > 0) {
      events.push('fire')
      g.live--
      g.spent++
    } else events.push('dry')
    begin(g, 'recoil', events)
  }
}

// What follows the end of each phase.
function finish(g: Gun, events: GunEvent[]) {
  if (g.kind === 'shotgun') {
    switch (g.phase) {
      case 'recoil':
        return begin(g, 'pump', events)
      case 'pump':
        // An empty gun starts reloading on its own.
        if (!g.chambered && g.tube === 0 && g.reserve > 0) return begin(g, 'reloadIn', events)
        return begin(g, 'ready', events)
      case 'reloadIn':
        return begin(g, 'insert', events)
      case 'insert':
        g.tube++
        g.reserve--
        events.push('insert')
        if (canReload(g)) return begin(g, 'insert', events)
        return begin(g, 'reloadOut', events)
      case 'reloadOut':
        return begin(g, g.chambered || g.tube === 0 ? 'ready' : 'pump', events)
    }
  } else {
    switch (g.phase) {
      case 'recoil':
        if (g.live === 0 && g.reserve > 0) return begin(g, 'open', events)
        return begin(g, 'ready', events)
      case 'open':
        return begin(g, 'eject', events)
      case 'eject':
        return begin(g, 'load', events)
      case 'load': {
        const n = Math.min(specs.revolver.capacity - g.live, g.reserve)
        g.live += n
        g.reserve -= n
        events.push('load')
        return begin(g, 'close', events)
      }
      case 'close':
        return begin(g, 'ready', events)
    }
  }
  begin(g, 'ready', events)
}
