import { compileAssembly } from '../engineering'
import type { Field } from './index'
import { equipment, machineType, requirements, tools, workList } from './equipment'
import { atPlane, orderInfo, parcels, shortage, type Order, type Outfit } from './outfit'

type Choice = [string, () => void]
type Show = (title: string, copy: string, choices: Choice[]) => void

/** The pilot's work order. Read location, cargo and the actual saved drawings
 * on each visit. The only way to erect a machine is through the normal ghost. */
export function orders(field: Field, out: Outfit, show: Show, close: () => void, message = '') {
  const desk = field.orders()
  const { at, site } = desk
  const account = out.model()
  const plane = atPlane(out, at)
  const total = account.sheet()
  const stock = site.kg + ' kg stock'
  const power = site.home ? 'Mains' : site.watts + ' W'
  const status = [
    site.home ? 'Spruce Creek' : 'Field site',
    stock,
    power,
    '$' + Math.floor(account.money),
  ].join('    /    ')
  const back = () => orders(field, out, show, close)
  const place = (id: string) => {
    close()
    desk.preview(id)
  }
  const page = (title: string, body: string, buttons: Choice[]) =>
    show(title, body, [...buttons, ['Back to workshop', back]])
  function purchase(order: Order) {
    const item = orderInfo(order)
    const act = (load: boolean) => {
      const result = desk.buy(order, load)
      orders(
        field,
        out,
        show,
        close,
        result === true ? item.name + (load ? ' secured aboard' : ' set down ahead') : result,
      )
    }
    const actions: Choice[] = []
    if (plane) actions.push(['Load into Cub', () => act(true)])
    actions.push(['Collect on ground', () => act(false)])
    const detail =
      typeof order === 'object'
        ? 'Prefabricated at Spruce Creek. Set it up anywhere without tools or stock.'
        : order === 'stock'
          ? 'Draws by weight. Leave the crate within 12 m of your bench, or work beside the loaded Cub.'
          : equipment[order].use + (equipment[order].watts > 0 ? ' · ' + equipment[order].watts + ' W' : '')
    page(
      item.name,
      '$' +
        item.price +
        '   /   ' +
        item.kg +
        ' kg   /   ' +
        Math.round(item.m3 * 1000) +
        ' L\n' +
        detail +
        '\n' +
        (plane
          ? 'Cub payload · ' + total.payloadKg.toFixed(1) + ' kg'
          : 'Stand beside the Cub for direct loading.'),
      actions,
    )
  }
  const actions: Choice[] = []
  if (desk.inspect) {
    const r = desk.inspect
    actions.push([
      'Inspect · ' + r.name,
      () => {
        const readings = [
          r.failure,
          r.voltageV !== undefined ? r.voltageV.toFixed(1) + ' V' : null,
          r.stateOfCharge !== undefined ? Math.round(r.stateOfCharge * 100) + '% charge' : null,
          r.temperatureC.toFixed(1) + ' °C',
        ].filter(Boolean)
        const service: Choice[] = []
        if (desk.spare) {
          readings.push('Use a bench or hold a toolbox. The fault can recur if the cause remains.')
          service.push([
            'Replace part · ' + desk.spare.kg + ' kg stock',
            () => orders(field, out, show, close, desk.repair()),
          ])
        }
        const swap = (id: string) => () => orders(field, out, show, close, desk.swap(id))
        for (const s of desk.swaps) {
          if (s.kind === 'crate') {
            service.push(['Fit from crate · ' + s.name, swap(s.id)])
            continue
          }
          const item = orderInfo(s.order!)
          if (!s.why) service.push(['Make and fit · ' + s.name + ' · ' + workList(s.job!), swap(s.id)])
          else readings.push(s.name + ' · ' + s.why)
          if (site.home) service.push(['Order made · ' + s.name + ' · ' + item.kg + ' kg / $' + item.price, () => purchase(s.order!)])
        }
        if (desk.brace) {
          const b = desk.brace
          readings.push(
            'A temporary brace of raw stock carries a third of the sound part\'s load · braced SF ' + b.safetyFactor.toFixed(2) + ' in this weather' +
              (b.why ? ' · ' + b.why : ''),
          )
          if (!b.why) service.push(['Improvise a temporary brace · ' + b.kg + ' kg stock · no drawing', () => orders(field, out, show, close, desk.fitBrace())])
        }
        if (r.damaged && !desk.swaps.length && !desk.spare)
          readings.push('No Workshop drawing fits here. Draw the part with the same size and holes, or draw the whole build again.')
        page(r.name, readings.join('\n'), service)
      },
    ])
  }
  if (desk.ready.length)
    actions.push([
      'Set up equipment & kits',
      () =>
        page(
          'Unpack',
          'Turn with Q / E or the bumpers. Enter or A sets it down. Leave space for the aircraft.',
          desk.ready.map((item) => [item.name, () => place(item.id)]),
        ),
    ])
  if (site.home)
    actions.push([
      'Order equipment & stock',
      () =>
        page(
          'Spruce Creek stores',
          status + '\nBuy crates to carry away or load aboard. The hangar already has all machines.',
          (['stock', ...tools] as const).map((t) => {
            const x = orderInfo(t)
            return [x.name + '   ·   ' + x.kg + ' kg   /   $' + x.price, () => purchase(t)]
          }),
        ),
    ])
  actions.push([
    'Build from drawings',
    () =>
      page(
        'Named drawings',
        desk.workshop.length
          ? status
          : 'Save a named drawing in Vehicle workshop, or use K on a field build in build mode.',
        desk.workshop.map((bp) => [
          bp.name,
          () => {
            const job = requirements(compileAssembly(bp.make()))
            const why = shortage(job, site)
            const jobs: Choice[] = []
            if (!why) jobs.push(['Fabricate here', () => place(bp.id)])
            if (site.home) jobs.push(['Order as a packed kit', () => purchase(bp)])
            page(bp.name, workList(job) + '\n' + (why ?? 'Ready to fabricate') + '\n' + status, jobs)
          },
        ]),
      ),
  ])
  const local = site.local
    .map((b) => ({ b, r: Math.hypot(b.pose.x - at.x, b.pose.z - at.z) }))
    .sort((a, b) => a.r - b.r)
  if (local.length)
    actions.push([
      'Pack up a machine',
      () =>
        page(
          'Recover equipment',
          'Move within 4.5 m. The crate stays on the ground where the machine stood.',
          local.map(({ b, r }) => [
            b.name + '   /   ' + r.toFixed(1) + ' m',
            () => {
              const result = desk.pack(b.id)
              orders(field, out, show, close, result.ok ? b.name + ' packed' : result.reason)
            },
          ]),
        ),
    ])
  const manifest = parcels(out).filter((c) => c.at !== 'lost')
  actions.push([
    'Freight & outposts',
    () => {
      const here = (p: { x: number; z: number }) => {
        const dx = p.x - at.x,
          dz = p.z - at.z
        const r = Math.hypot(dx, dz)
        if (r < 1) return 'Here'
        const heading = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360
        return (
          (r > 1000 ? (r / 1000).toFixed(1) + ' km' : Math.round(r) + ' m') +
          ' · ' +
          (Math.round(heading) % 360) +
          '°'
        )
      }
      const list = manifest.map(
        (c) =>
          c.spec.label +
          ' · ' +
          c.spec.kg +
          ' kg   /   ' +
          (c.at === 'aboard' ? 'Cub · ' + c.station : here(c)),
      )
      for (const b of desk.all) if (machineType(b.blueprint)) list.push(b.name + '   /   ' + here(b.pose))
      page(
        'Freight & outposts',
        'Cub payload · ' +
          total.payloadKg.toFixed(1) +
          ' kg\n' +
          (list.join('\n') || 'No workshop freight yet.'),
        [],
      )
    },
  ])
  actions.push(['Return to field', close])
  const note = site.home
    ? 'All shop tools available. Order stock to make a drawing here, or load a kit for the next strip.'
    : 'Set up a bench. Keep machines, generators and stock within 12 m of your work position. Two generators can share the load.'
  const used = site.present.map((t) => equipment[t].name).join(' · ')
  show('Field workshop', [status, message, used, note].filter(Boolean).join('\n'), actions)
}
