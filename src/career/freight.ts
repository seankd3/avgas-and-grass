// Job freight as the on-foot player handles it. The career keeps the one record of where each
// load is (state.cargo); picking a load up and carrying it is the on-foot layer's business. The
// career hears the two moments that matter: a load goes aboard, and a load is set down off the
// airplane (which delivers it at the destination). Passengers are not freight: they follow the
// pilot and board through the career's own flow.
import type { Station } from './loadsheet'
import type { Career } from './model'

export type Load = {
  id: string
  at: 'ground' | 'aboard' | 'delivered'
  x: number
  z: number
  kg: number
  label: string
  to: string // the destination's name, as on the tag
  station?: Station
}

const where = { pad: 'ground', ground: 'ground', aboard: 'aboard', delivered: 'delivered' } as const

export function freight(model: () => Career, after: () => void) {
  const carriable = (id: string) => {
    const c = model().state.cargo[id]
    return c && !c.spec.passenger ? c : undefined
  }
  return {
    // Every load a person can carry that is out on a strip or in the airplane.
    list(): Load[] {
      const m = model()
      const out: Load[] = []
      for (const c of Object.values(m.state.cargo)) {
        const at = where[c.at as keyof typeof where]
        if (c.spec.passenger || !at) continue
        const job = m.activeJob(c.spec.job)?.job
        out.push({ id: c.spec.id, at, x: c.x, z: c.z, kg: c.spec.kg, label: c.spec.label, to: (job && m.place(job.to)?.name) ?? '', station: c.station })
      }
      return out
    },
    // Stowed through the doorway: a reason comes back when it can't go aboard.
    load(id: string): true | string {
      if (!carriable(id)) return 'Not here'
      const r = model().load(id)
      after()
      return r
    },
    // Set down off the airplane, here.
    unload(id: string, x: number, z: number): true | string {
      if (!carriable(id)) return 'Not aboard'
      const r = model().unload(id, x, z)
      after()
      return r
    },
    // Carried or set down somewhere on the ground.
    moved(id: string, x: number, z: number) {
      if (carriable(id)) model().moved(id, x, z)
    },
  }
}
