// Ammunition and the action of the two bear guns, as a pure state machine. The view model reads
// the phase and its progress to animate; the events drive sounds, the shot itself and the shells.
//
// Pump shotgun: a five-round tube plus the chamber. Each shot is followed by a pump that chambers
// the next shell. Reloading feeds the tube one shell at a time and can be cut short by firing.
// Revolver: six chambers, double action. Reloading swings the cylinder out, drops the empties and
// fills every chamber from a speedloader, then closes; a pull of the trigger closes it early.
//
// A pull while the action is still cycling is remembered for `buffer` seconds and fires the
// moment the gun is ready again, so a fast shooter never loses a press to the pump.
export type GunKind = 'shotgun' | 'revolver'
export type GunEvent = 'fire' | 'dry' | 'pump' | 'insert' | 'open' | 'eject' | 'load' | 'close'

export const specs = {
  shotgun: { capacity: 5, pellets: 9, spread: 0.032, damage: 11, range: 90, kick: 1 },
  revolver: { capacity: 6, pellets: 1, spread: 0.0035, damage: 70, range: 160, kick: 0.75 },
}
export const buffer = 0.45 // seconds a pull waits for the action: a whole pump cycle

type ShotgunPhase = 'ready' | 'recoil' | 'pump' | 'reloadIn' | 'insert' | 'reloadOut'
type RevolverPhase = 'ready' | 'recoil' | 'open' | 'eject' | 'load' | 'close'
export type Shotgun = {
  kind: 'shotgun'
  tube: number
  chambered: boolean
  reserve: number
  phase: ShotgunPhase
  t: number // seconds left in the phase
  queued?: number // seconds left on a buffered trigger pull
}
export type Revolver = {
  kind: 'revolver'
  live: number
  spent: number // fired cases still in the cylinder, until the next reload
  reserve: number
  phase: RevolverPhase
  t: number
  queued?: number
}
export type Gun = Shotgun | Revolver

// Quick, practised hands: a fast pump stroke, a double-action split and a speedloader reload.
export const durations: Record<GunKind, Record<string, number>> = {
  shotgun: { ready: 0, recoil: 0.09, pump: 0.3, reloadIn: 0.22, insert: 0.4, reloadOut: 0.2 },
  revolver: { ready: 0, recoil: 0.2, open: 0.25, eject: 0.3, load: 0.55, close: 0.22 },
}
// The speedloader has the rounds in the chambers from this far through the load phase.
const seated = 0.64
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

// `fire` is a fresh pull this frame. `raised` is false while the gun cannot be fired yet (still
// coming up, or the binoculars are up): a pull then waits in the buffer.
export type Trigger = { fire: boolean; reload: boolean; raised?: boolean }

export function update(gun: Gun, input: Trigger, dt: number): { gun: Gun; events: GunEvent[] } {
  const events: GunEvent[] = []
  const g = { ...gun } as Gun
  const raised = input.raised ?? true
  let queued = input.fire ? buffer : Math.max(0, (g.queued ?? 0) - dt)
  let reload = input.reload,
    left = dt
  // Advance through as many phase ends as this frame covers, then handle the buttons once ready.
  for (let guard = 0; guard < 16; guard++) {
    if (g.phase !== 'ready' && g.t > left) {
      g.t -= left
      // A pull cuts a reload short. Nothing to fire yet: keep loading and forget the pull.
      if (queued && raised && reloading(g) && g.phase !== 'close') {
        if (rounds(g) === 0 && !(g.kind === 'revolver' && g.phase === 'load' && progress(g) >= seated)) queued = 0
        else {
          // This frame's time went to the reload; what follows starts now.
          interrupt(g, events)
          left = 0
          continue
        }
      }
      break
    }
    if (g.phase !== 'ready') {
      left -= g.t
      g.t = 0
      finish(g, events)
      // An empty gun that starts reloading on its own drops the pull that emptied it.
      if (reloading(g) && rounds(g) === 0) queued = 0
      continue
    }
    if (queued && raised) {
      queued = 0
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
  if (queued) g.queued = queued
  else delete g.queued
  return { gun: g, events }
}

// Ends a reload early so the gun can fire: the shotgun keeps the shells already in the tube, the
// revolver closes on whatever the speedloader has already seated.
function interrupt(g: Gun, events: GunEvent[]) {
  if (g.kind === 'shotgun') return begin(g, g.chambered ? 'ready' : 'pump', events)
  if (g.phase === 'load' && progress(g) >= seated) seat(g, events)
  // Swing the cylinder back from wherever it has got to.
  const out = g.phase === 'open' ? progress(g) : 1
  begin(g, 'close', events)
  g.t = durations.revolver.close * out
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
      case 'load':
        seat(g, events)
        return begin(g, 'close', events)
      case 'close':
        return begin(g, 'ready', events)
    }
  }
  begin(g, 'ready', events)
}

function seat(g: Revolver, events: GunEvent[]) {
  const n = Math.min(specs.revolver.capacity - g.live, g.reserve)
  g.live += n
  g.reserve -= n
  events.push('load')
}
