import { compileAssembly } from '../engineering'
import type { Field } from './index'
import { label, range, type Action } from './plant'
import { describe } from './homebuilt'
import { fuelled, leads, manual, reach, steps, tankL, type Station } from './power'
import { equipment, needsMachining, requirements, tools, workList, type Job } from './equipment'
import { homeFuelPrice, orderInfo, parcels, shortage, type Order, type Outfit } from './outfit'
import type { Blueprint } from './state'
import { bindings, prompt } from '../ui/bindings'

type Choice = [string, () => void]
/** Shows one page. `back` is where B or Escape goes: the page above, or nothing on the first page. */
export type Show = (title: string, copy: string, choices: Choice[], back?: () => void) => void

// The freight sheet lists what is in arm's reach of the clipboard, not the whole map.
const HERE_M = 15

/** A glance at the sight glass. The dipstick and the meter give the litres. */
function tankNote(litres: number) {
  const f = litres / tankL
  if (f < 0.02) return 'Tank empty'
  if (f < 0.3) return 'Tank low'
  if (f < 0.7) return 'Tank about half'
  return f < 0.98 ? 'Tank nearly full' : 'Tank full'
}

/** The pilot's work orders: what to order, make, cord up or pack here. Machines are started,
 * stopped, pumped and fuelled by hand where they stand. Read again on each visit. */
export function orders(
  field: Field,
  out: Outfit,
  show: Show,
  close: () => void,
  message = '',
  focus?: string,
) {
  const desk = field.orders()
  const { at, site } = desk
  const account = out.model()
  const plant = desk.plant
  const localMachines = plant.local(at)
  const panels = localMachines.filter((s) => s.tool === 'bench')
  const status = [
    site.home ? 'Spruce Creek hangar' : 'Field site',
    site.kg + ' kg stock',
    '$' + Math.floor(account.money),
  ].join('    /    ')
  const root = () => orders(field, out, show, close)
  const again = (note: string, at?: string) => orders(field, out, show, close, note, at)
  const place = (id: string) => {
    close()
    desk.preview(id)
  }
  const page = (title: string, body: string, buttons: Choice[], back: () => void = root) =>
    show(title, body, [...buttons, ['Back', back]], back)

  function purchase(order: Order, back: () => void) {
    const item = orderInfo(order)
    const detail =
      typeof order === 'object'
        ? 'Prefabricated at Spruce Creek. Set it up anywhere without tools or stock.'
        : order === 'stock'
          ? 'Draws by weight. Leave the crate within 12 m of your bench, or work beside the loaded Cub.'
          : equipment[order].use
    const buy = () => {
      const result = desk.buy(order)
      again(result === true ? item.name + ' set down ahead' : result)
    }
    page(
      item.name,
      ['$' + item.price + '   /   ' + item.kg + ' kg   /   ' + Math.round(item.m3 * 1000) + ' L', detail,
        'The crate is set down on the floor ahead. Carry it to the Cub to load it.'].join('\n'),
      [['Order', buy]],
      back,
    )
  }
  function batchText(s: Station) {
    const b = s.drive.batch
    if (!b) return ''
    return b.name + ' · step ' + (b.stage + 1) + ' of ' + steps(b).length + ' · ' + plant.status(s)
  }
  function machinery(back: () => void = root) {
    const here = () => machinery(back)
    page(
      'Power & machinery',
      panels.map((s) => [label(s), batchText(s)].filter(Boolean).join(' · ')).join('\n') ||
        'Run a cord from each tool and generator to one bench.',
      localMachines.map((s) => [label(s) + ' · ' + plant.status(s), () => machine(s, here)]),
      back,
    )
  }
  function machine(s: Station, back: () => void = root) {
    const d = s.drive
    const parent = plant.panelOf(s)
    const line = [plant.status(s), message]
    const buttons: Choice[] = []
    const act = (action: Action) => () => again(desk.operate(s.id, action), s.id)
    if (s.custom) line.push(equipment[s.tool].name + ' · ' + describe(s.custom))
    if (fuelled(s)) {
      line.push(tankNote(d.fuelL))
      if (site.home && !d.on && tankL - d.fuelL >= 0.001)
        buttons.push(['Buy hangar fuel · $' + homeFuelPrice(account).toFixed(2) + '/L', act('refuel')])
    }
    if (s.tool === 'bench') {
      line.push(batchText(s), ...plant.panels.get(s.id)!.map((v) => label(v) + ' · ' + plant.status(v)))
    } else if (parent) {
      line.push(
        'Corded to ' + label(parent) + (manual(s.tool) ? '' : ' · ' + leads[d.lead!.kind].awg + ' AWG'),
        batchText(parent),
      )
      if (!s.fixed) buttons.push([manual(s.tool) ? 'Unassign' : 'Unplug', act('unplug')])
    } else if (s.fixed) {
      line.push('Independent of hangar mains.')
    } else {
      for (const b of panels.filter((p) => !p.fixed)) {
        if (manual(s.tool)) {
          if (reach(s, b, 'heavy')) buttons.push(['Assign to ' + label(b), act({ bench: b.id, kind: 'heavy' })])
          continue
        }
        if (plant.outlet(s, b) === undefined) {
          line.push(label(b) + (s.tool === 'generator' ? ' · both inlets occupied' : ' · all outlets occupied'))
          continue
        }
        for (const kind of ['heavy', 'light'] as const) {
          const l = leads[kind]
          if (reach(s, b, kind))
            buttons.push([
              'Connect ' + label(b) + ' · ' + l.awg + ' AWG / ' + l.length + ' m cord',
              act({ bench: b.id, kind }),
            ])
        }
        line.push(label(b) + ' · ' + range(s.pose, b.pose).toFixed(1) + ' m away')
      }
      line.push(
        manual(s.tool)
          ? 'Place within 12 m of a portable bench.'
          : 'Keep 1.5 m of cord for the drops. Both leads come with the machine.',
      )
    }
    page(label(s), line.filter(Boolean).join('\n'), buttons, back)
  }
  const focused = localMachines.find((s) => s.id === focus)
  if (focused) return machine(focused)

  function machining(bp: Blueprint, job: Job, back: () => void) {
    const here = () => machining(bp, job, back)
    const lines = [workList(job), status]
    const choices: Choice[] = []
    for (const bench of panels) {
      const reason = plant.check(at, bench.id, job)
      if (reason) lines.push(label(bench) + ' · ' + reason)
      else
        choices.push([
          'Start at ' + label(bench),
          () => {
            const result = desk.machine(bench.id, bp)
            close()
            field.notice(result)
          },
        ])
    }
    if (!panels.length) lines.push('Set up a folding workbench first.')
    if (localMachines.length) choices.push(['Power & machinery', () => machinery(here)])
    if (site.home) choices.push(['Order as a packed kit', () => purchase(bp, here)])
    lines.push('Stock is charged once at start. Collect the finished kit beside the bench.')
    page(bp.name, lines.join('\n'), choices, back)
  }
  function inspection(r: NonNullable<typeof desk.inspect>) {
    const here = () => inspection(r)
    const notes = [r.failure ?? (r.damaged ? 'Damaged' : 'No fault to see')]
    const service: Choice[] = []
    if (desk.spare) {
      notes.push('Use a bench or hold a toolbox. The fault can recur if the cause remains.')
      service.push(['Replace part · ' + desk.spare.kg + ' kg stock', () => again(desk.repair())])
    }
    for (const s of desk.swaps) {
      if (s.kind === 'crate') {
        service.push(['Fit from crate · ' + s.name, () => again(desk.swap(s.id))])
        continue
      }
      const item = orderInfo(s.order!)
      if (needsMachining(s.job!)) {
        service.push(['Machine spare · ' + s.name, () => machining(s.order!, s.job!, here)])
        continue
      }
      if (!s.why) service.push(['Make and fit · ' + s.name + ' · ' + workList(s.job!), () => again(desk.swap(s.id))])
      else notes.push(s.name + ' · ' + s.why)
      if (site.home)
        service.push(['Order made · ' + s.name + ' · ' + item.kg + ' kg / $' + item.price, () => purchase(s.order!, here)])
    }
    if (desk.brace) {
      const b = desk.brace
      notes.push(
        "A temporary brace of raw stock carries a third of the sound part's load · braced SF " +
          b.safetyFactor.toFixed(2) +
          ' in this weather' +
          (b.why ? ' · ' + b.why : ''),
      )
      if (!b.why)
        service.push([
          'Improvise a temporary brace · ' + b.kg + ' kg stock · no drawing',
          () => again(desk.fitBrace()),
        ])
    }
    if (r.damaged && !desk.swaps.length && !desk.spare)
      notes.push(
        'No Workshop drawing fits here. Draw the part with the same size and holes, or draw the whole build again.',
      )
    page(r.name, notes.join('\n'), service)
  }
  function stores() {
    page(
      'Spruce Creek stores',
      status + '\nCrates are set down on the hangar floor. The hangar already has every machine.',
      (['stock', ...tools] as const).map((t) => {
        const x = orderInfo(t)
        return [x.name + '   ·   ' + x.kg + ' kg   /   $' + x.price, () => purchase(t, stores)]
      }),
    )
  }
  function drawings() {
    page(
      'Named drawings',
      desk.workshop.length ? status : 'Save a named drawing in Vehicle workshop, or use ' + bindings.name('keys', 'foot', 'KeyK') + ' on a field build in build mode.',
      desk.workshop.map((bp) => [
        bp.name,
        () => {
          const job = requirements(compileAssembly(bp.make()))
          if (needsMachining(job)) return machining(bp, job, drawings)
          const why = shortage(job, site)
          const jobs: Choice[] = []
          if (!why) jobs.push(['Fabricate here', () => place(bp.id)])
          if (site.home) jobs.push(['Order as a packed kit', () => purchase(bp, drawings)])
          page(bp.name, workList(job) + '\n' + (why ?? 'Ready to fabricate') + '\n' + status, jobs, drawings)
        },
      ]),
    )
  }
  // Workshop freight aboard the Cub, and crates or machines standing right here.
  function freight() {
    const list = parcels(out)
      .filter((c) => c.at === 'aboard' || (c.at === 'ground' && range(c, at) <= HERE_M))
      .map((c) => c.spec.label + ' · ' + c.spec.kg + ' kg   /   ' + (c.at === 'aboard' ? 'Cub · ' + c.station : 'Crate here'))
    for (const b of desk.all) if (b.drive && range(b.pose, at) <= HERE_M) list.push(b.name + '   /   Set up here')
    page(
      'Freight',
      'Cub payload · ' + account.sheet().payloadKg.toFixed(1) + ' kg\n' + (list.join('\n') || 'No workshop freight here.'),
      [],
    )
  }

  const actions: Choice[] = []
  const target = localMachines.find((s) => s.id === desk.inspect?.build)
  if (target) actions.push([label(target) + ' · ' + plant.status(target), () => machine(target)])
  if (localMachines.length) actions.push(['Power & machinery', () => machinery()])
  const inspect = desk.inspect
  if (inspect && (!target || target.custom)) actions.push(['Inspect · ' + inspect.name, () => inspection(inspect)])
  if (desk.ready.length)
    actions.push([
      'Set up equipment & kits',
      () =>
        page(
          'Unpack',
          `Turn with ${prompt('foot', false, 'lb', 'KeyQ')} / ${prompt('foot', false, 'rb', 'KeyE')} or ${prompt('foot', true, 'lb', '')} / ${prompt('foot', true, 'rb', '')}. ` +
            `${prompt('foot', false, 'a', 'Enter')} or ${prompt('foot', true, 'a', '')} sets it down. Leave space for the aircraft.`,
          desk.ready.map((item) => [item.name, () => place(item.id)]),
        ),
    ])
  if (site.home) actions.push(['Order equipment & stock', stores])
  actions.push(['Build from drawings', drawings])
  const local = site.local
    .map((b) => ({ b, r: range(b.pose, at) }))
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
              again(result.ok ? b.name + ' packed' : (result.reason ?? ''))
            },
          ]),
        ),
    ])
  actions.push(['Freight', freight], ['Return to field', close])
  const note = site.home
    ? 'Every hangar machine is here. Order crates and stock, or queue a drawing on the bench.'
    : 'Cord a generator and tools to a bench. Keep stock within 12 m.'
  const used = panels.map(batchText).filter(Boolean).join('\n')
  show('Field workshop', [status, message, used, note].filter(Boolean).join('\n'), actions)
}
