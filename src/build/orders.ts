import { compileAssembly } from '../engineering'
import type { Field } from './index'
import { label, range, type Action } from './plant'
import { describe, rpm } from './homebuilt'
import { fuelled, leads, manual, off, reach, stage, steps, tankL, type Station } from './power'
import { equipment, needsMachining, requirements, tools, workList, type Job } from './equipment'
import { atPlane, homeFuelPrice, orderInfo, parcels, shortage, type Order, type Outfit } from './outfit'

type Choice = [string, () => void]
type Show = (title: string, copy: string, choices: Choice[]) => void

/** The pilot's work order. Read location, cargo and the actual saved drawings
 * on each visit. The only way to erect a machine is through the normal ghost. */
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
  const plane = atPlane(out, at)
  const total = account.sheet()
  const stock = site.kg + ' kg stock'
  const plant = desk.plant
  const localMachines = plant.local(at)
  const panels = localMachines.filter((s) => s.tool === 'bench')
  const power = site.home
    ? 'Mains'
    : panels.length
      ? panels.length + ' panel' + (panels.length === 1 ? '' : 's')
      : 'No panel'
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
  function batchText(s: Station) {
    const b = s.drive.batch
    if (!b) return ''
    const op = stage(b)
    const done = Math.floor((b.done / op.work) * 100)
    return (
      b.name +
      ' · ' +
      (b.stage + 1) +
      '/' +
      steps(b).length +
      ' · ' +
      equipment[op.tool].name +
      ' ' +
      done +
      '% · ' +
      plant.status(s)
    )
  }
  function panel() {
    const summary = panels.map((s) => {
      const r = plant.readings.get(s.id) ?? off()
      return [
        label(s) +
          ' · ' +
          r.volts.toFixed(1) +
          ' V / ' +
          r.amps.toFixed(1) +
          ' A / ' +
          Math.round(r.watts) +
          ' W',
        batchText(s),
      ]
        .filter(Boolean)
        .join('\n')
    })
    page(
      'Power & machinery',
      [
        ...summary,
        'Connect each tool and generator to the same bench. Start the generator, then return to the field to run time.',
      ].join('\n'),
      localMachines.map((s) => [label(s) + ' · ' + plant.status(s), () => machine(s)]),
    )
  }
  function machine(s: Station) {
    const d = s.drive
    const r = plant.readings.get(s.id) ?? off()
    const parent = plant.panelOf(s)
    const active = plant.workpiece(s)
    const line = [plant.status(s), message]
    if (s.custom) {
      const h = s.custom
      line.push(equipment[s.tool].name + ' · ' + describe(h))
      if (!h.ram) line.push(h.driver.spec.name + ' · ' + Math.round(rpm(h, h.driver)) + ' rpm')
      if (h.rt.state.slipping.some(Boolean)) line.push('Belt slipping')
      if (h.rt.state.broken.some(Boolean)) line.push('Broken gear train')
    }
    const buttons: Choice[] = []
    const act = (action: Action) => () => orders(field, out, show, close, desk.operate(s.id, action), s.id)
    if (!manual(s.tool)) {
      line.push(
        r.volts.toFixed(1) +
          ' V  /  ' +
          r.amps.toFixed(2) +
          ' A  /  ' +
          Math.round(r.watts) +
          ' W  /  ' +
          Math.round(d.tempC) +
          ' °C',
      )
      if (s.tool !== 'bench')
        line.push(
          (s.tool === 'welder' && !s.custom ? '' : Math.round(d.rpm) + ' rpm · ') +
            Math.round(d.overload * 100) +
            '% breaker heat · ' +
            r.loss.toFixed(1) +
            ' W lead loss',
        )
    }
    if (fuelled(s)) {
      line.push('Tank ' + d.fuelL.toFixed(3) + ' / ' + tankL + ' L' + (s.custom ? '' : ' · 1.5 kW inverter'))
      if (!d.on)
        buttons.push([
          site.home
            ? 'Fill from can or buy fuel · $' + homeFuelPrice(account).toFixed(2) + '/L'
            : 'Fill from held can',
          act('refuel'),
        ])
    }
    if (d.trip) buttons.push(['Reset breaker', act('operate')])
    else if (manual(s.tool)) {
      if (active)
        buttons.push(active.paused ? ['Resume feed', act('pause')] : ['Pump one stroke', act('operate')])
    } else if (s.tool === 'bench' || active) {
      if (active) buttons.push([active.paused ? 'Resume feed' : 'Pause feed', act('pause')])
    } else
      buttons.push([d.on ? 'Stop' : s.tool === 'generator' ? 'Start generator' : 'Test run', act('operate')])
    if (s.tool === 'bench') {
      line.push(batchText(s), ...plant.panels.get(s.id)!.map((v) => label(v) + ' · ' + plant.status(v)))
    } else if (parent) {
      line.push(
        'To ' + label(parent) + (manual(s.tool) ? '' : ' · ' + leads[d.lead!.kind].awg + ' AWG'),
        batchText(parent),
      )
      if (!s.fixed) buttons.push([manual(s.tool) ? 'Unassign' : 'Unplug', act('unplug')])
    } else {
      for (const b of panels.filter((p) => !p.fixed)) {
        const dist = range(s.pose, b.pose).toFixed(1) + ' m'
        if (manual(s.tool)) {
          if (reach(s, b, 'heavy'))
            buttons.push(['Assign to ' + label(b), act({ bench: b.id, kind: 'heavy' })])
          continue
        }
        if (plant.outlet(s, b) === undefined) {
          line.push(
            label(b) + (s.tool === 'generator' ? ' · both inlets occupied' : ' · all outlets occupied'),
          )
          continue
        }
        for (const kind of ['heavy', 'light'] as const) {
          const l = leads[kind]
          if (reach(s, b, kind))
            buttons.push([
              'Connect ' + label(b) + ' · ' + l.awg + ' AWG / ' + l.length + ' m / ' + l.amps + ' A',
              act({ bench: b.id, kind }),
            ])
        }
        line.push(label(b) + ' · ' + dist + ' away')
      }
      line.push(
        manual(s.tool)
          ? 'Place within 12 m of a portable bench.'
          : 'Keep 1.5 m of cord for the drops. Both leads come with the machine.',
      )
    }
    buttons.push(['Power & machinery', panel], ['Return to field', close])
    page(label(s), line.filter(Boolean).join('\n'), buttons)
  }
  const focused = localMachines.find((s) => s.id === focus)
  if (focused) return machine(focused)
  function machining(bp: NonNullable<(typeof desk.swaps)[number]['order']>, job: Job) {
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
    if (localMachines.length) choices.push(['Power & machinery', panel])
    if (site.home) choices.push(['Order as a packed kit', () => purchase(bp)])
    lines.push(
      'Stock is charged once at start. Collect your finished kit beside the bench. Time runs in the field.',
    )
    page(bp.name, lines.join('\n'), choices)
  }
  const actions: Choice[] = []
  if (localMachines.length) actions.push(['Power & machinery', panel])
  const target = localMachines.find((s) => s.id === desk.inspect?.build)
  if (target) actions.unshift(['Operate · ' + label(target), () => machine(target)])
  if (desk.inspect && (!target || target.custom)) {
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
          if (needsMachining(s.job!)) {
            service.push(['Machine spare · ' + s.name, () => machining(s.order!, s.job!)])
            continue
          }
          if (!s.why) service.push(['Make and fit · ' + s.name + ' · ' + workList(s.job!), swap(s.id)])
          else readings.push(s.name + ' · ' + s.why)
          if (site.home)
            service.push([
              'Order made · ' + s.name + ' · ' + item.kg + ' kg / $' + item.price,
              () => purchase(s.order!),
            ])
        }
        if (desk.brace) {
          const b = desk.brace
          readings.push(
            "A temporary brace of raw stock carries a third of the sound part's load · braced SF " +
              b.safetyFactor.toFixed(2) +
              ' in this weather' +
              (b.why ? ' · ' + b.why : ''),
          )
          if (!b.why)
            service.push([
              'Improvise a temporary brace · ' + b.kg + ' kg stock · no drawing',
              () => orders(field, out, show, close, desk.fitBrace()),
            ])
        }
        if (r.damaged && !desk.swaps.length && !desk.spare)
          readings.push(
            'No Workshop drawing fits here. Draw the part with the same size and holes, or draw the whole build again.',
          )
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
            if (needsMachining(job)) return machining(bp, job)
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
      for (const b of desk.all) if (b.drive) list.push(b.name + '   /   ' + here(b.pose))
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
    : 'Wire a generator and tools to a bench under Power & machinery. Keep stock within 12 m.'
  const used = panels.map(batchText).filter(Boolean).join('\n')
  show('Field workshop', [status, message, used, note].filter(Boolean).join('\n'), actions)
}
