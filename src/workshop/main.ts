import R from '@dimforge/rapier3d-compat'
import {
  MAX_WORKSHOP_PARTS,
  MAX_WORKSHOP_CONNECTIONS,
  WORKSHOP_KEY as saveKey,
  type WorkshopFile,
} from '../build/workshop'
import * as E from '../engineering'
import { Xbox, button, controllers } from '../gamepad'
import { presets, resize, stock, unique, type Course } from './design'
import { fillHoles, pattern } from './pattern'
import { join, pullTest } from './joins'
import { Trial, step } from './trial'
import { drill, drillPlan, saw } from './tools'
import type { Field } from './ground'
import { equipment, requirements, workList } from '../build/equipment'
import { inspectDrive, describe } from '../build/homebuilt'
import { dynamometer } from './dynamometer'
import { elevation } from './elevation'
import { viewport } from './view'

const $ = (id: string) => document.getElementById(id)!
const panel = $('inspect'),
  search = $('search') as HTMLInputElement,
  site = $('course') as HTMLSelectElement
const open = $('drawing') as HTMLSelectElement
const slots = new Map<string, E.Assembly>()
let a = presets['Trail buggy'](),
  runtime = E.createMachineRuntime(a),
  trial: Trial | undefined
let ids: string[] = [],
  catalog = false,
  testing = false,
  playing = false,
  tool: 'select' | 'translate' | 'rotate' = 'select'
const env = { ...E.defaultEnv() }
let stand: ReturnType<typeof dynamometer> | undefined
let status: HTMLElement, display: HTMLElement
const undo: E.Assembly[] = [],
  redo: E.Assembly[] = []
const keys = new Set<string>(),
  pad = new Xbox()
const view = viewport($('scene'), pick, (id, pose) => guard(() => edit(E.setPose(a, id, pose), [id])))
function pretty(k: string) {
  return k
    .replace(
      /(Mm|Nm|Kg|Mm2|M|V|W|Ah|A|Ohm|MPa|N|S|C)$/,
      (unit) => ' · ' + ({ Mm: 'mm', Nm: 'N·m', Kg: 'kg', M: 'm', Ohm: 'Ω', S: 's', C: '°C' }[unit] ?? unit),
    )
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (x) => x.toUpperCase())
}
function message(value: string, warn = false) {
  $('message').textContent = value
  $('message').classList.toggle('warn', warn)
}
function guard(f: () => void) {
  try {
    f()
  } catch (e) {
    message(e instanceof Error ? e.message : String(e), true)
  }
}
function click(id: string, f: () => void) {
  $(id).onclick = () => guard(f)
}
function el<K extends keyof HTMLElementTagNameMap>(k: K, text = '', parent: HTMLElement = panel) {
  const e = document.createElement(k)
  e.textContent = text
  parent.append(e)
  return e
}
function cmd(text: string, f: () => void, parent = panel) {
  const b = el('button', text, parent)
  b.onclick = () => guard(f)
  return b
}
function row() {
  const r = el('div')
  r.className = 'row'
  return r
}
function options(list: readonly string[], value?: string, label?: string) {
  const s = el('select', '', label ? el('label', label) : panel)
  s.ariaLabel = label ?? list[0] ?? 'Pick'
  for (const v of list) s.add(new Option(v, v))
  if (value !== undefined) s.value = value
  return s
}
function field(label: string, value: number, onchange?: (n: number) => void) {
  const e = el('input', '', el('label', label))
  e.type = 'number'
  e.step = 'any'
  e.value = String(+value.toFixed(6))
  if (onchange)
    e.onchange = () =>
      guard(() => {
        if (!Number.isFinite(e.valueAsNumber)) throw Error('Enter a number')
        onchange(e.valueAsNumber)
      })
  return e
}
function check(text: string, value: boolean, change?: (on: boolean) => void) {
  const e = el('input', '', el('label', text))
  e.type = 'checkbox'
  e.checked = value
  e.onchange = () => guard(() => change?.(e.checked))
  return e
}
function drawings() {
  open.replaceChildren(new Option('Open drawing…', ''))
  for (const k of Object.keys(presets)) open.add(new Option(k, k))
  for (const k of slots.keys()) open.add(new Option('Saved · ' + k, '/' + k))
}
function remember() {
  try {
    const file: WorkshopFile = {
      draft: E.toDocument(a),
      slots: Array.from(slots, ([k, v]) => [k, E.toDocument(v)]),
      course: site.value,
    }
    localStorage.setItem(saveKey, JSON.stringify(file))
    $('state').textContent = 'Saved locally'
  } catch {
    $('state').textContent = 'Unsaved · export to file'
  }
}
function refresh(reframe = false) {
  runtime = E.createMachineRuntime(a, { env })
  view.build(a, runtime.compiled, reframe, trial)
  const c = runtime.compiled
  $('name').textContent = a.name
  $('stats').textContent =
    c.parts.length +
    ' PCS   /   ' +
    c.massKg.toFixed(2) +
    ' kg   /   ' +
    c.connections.length +
    (c.connections.length === 1 ? ' JOINT' : ' JOINTS')
  const drive = inspectDrive(runtime)
  const errors = [...c.issues.map((i) => i.message), ...runtime.model.issues]
  message(
    errors.join(' · ') ||
      (typeof drive === 'string'
        ? drive
        : drive
          ? equipment[drive.tool].name + '   /   ' + describe(drive)
          : 'Ready   /   Select a part to inspect it. Shift-click several to group them.'),
    !!errors.length || typeof drive === 'string',
  )
  ;($('undo') as HTMLButtonElement).disabled = !undo.length
  ;($('redo') as HTMLButtonElement).disabled = !redo.length
  ;($('valley') as HTMLButtonElement).disabled = !c.parts.length || site.value === 'bench'
  ;($('run') as HTMLButtonElement).disabled = !c.parts.length
  select(ids)
}
function edit(next: E.Assembly, selection: string[] = [], reframe = false, record = true) {
  if (testing || loading) return
  const c = E.compileAssembly(next)
  if (c.parts.length > MAX_WORKSHOP_PARTS || c.connections.length > MAX_WORKSHOP_CONNECTIONS)
    throw Error(
      `Workshop capacity is ${MAX_WORKSHOP_PARTS} parts and ${MAX_WORKSHOP_CONNECTIONS} connections`,
    )
  if (record) {
    undo.push(a)
    if (undo.length > 80) undo.shift()
    redo.length = 0
  }
  a = next
  ids = selection
  catalog = false
  search.value = ''
  refresh(reframe)
  remember()
}
function load(next: E.Assembly, course: Course = 'bench') {
  site.value = course
  edit(next, [], true)
}
function history(source: E.Assembly[], dest: E.Assembly[]) {
  if (testing || loading || !source.length) return
  dest.push(a)
  edit(source.pop()!, [], true, false)
}
function add(n: E.ComponentNode) {
  const c = runtime.compiled
  const pos: E.Vec3 = [...c.cg]
  if (c.parts.length) pos[1] = Math.max(...c.parts.map((p) => p.com[1])) + 0.25
  edit(E.addNode(a, { ...n, pose: E.pose(pos, n.pose.quaternion) }), [n.id], true)
  choose('translate')
}
function list() {
  const host = $('list')
  host.replaceChildren()
  $('columns').hidden = catalog
  $('tree').classList.toggle('active', !catalog)
  $('stock').classList.toggle('active', catalog)
  const q = search.value.toLowerCase()
  function item(label: string, i: number, f: () => void, tag: string, chosen = false) {
    if (!label.toLowerCase().includes(q)) return
    const b = cmd('', f, host)
    if (chosen) b.className = 'chosen'
    el('b', String(i + 1).padStart(2, '0'), b)
    el('span', label, b)
    el('small', tag, b)
    return b
  }
  if (catalog) {
    E.partTypes().forEach((t, i) =>
      item(t.replaceAll('-', ' '), i, () => add(E.partNode(unique(a, t), stock(t))), '+'),
    )
    for (const [k, v] of slots)
      item(k, host.childElementCount, () => add(E.subAssemblyNode(unique(a, 'module'), v)), '+ KIT')
    item(
      'Tundra wheel',
      host.childElementCount,
      () => add(E.subAssemblyNode(unique(a, 'wheel'), E.wheelAssemblyBlueprint())),
      '+ KIT',
    )
  } else {
    a.nodes.forEach((n, i) => {
      const b = item(
        n.id,
        i,
        () => pick(n.id, false),
        n.kind === 'assembly' ? 'KIT' : n.part.massKg.toFixed(2),
        ids.includes(n.id),
      )
      if (b) b.onclick = (e) => pick(n.id, e.shiftKey)
    })
    if (!a.nodes.length) el('p', 'Add a part or a saved assembly from + Parts.', host)
  }
}
function pick(id: string, more: boolean) {
  select(more && !testing ? (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]) : [id])
}
function choose(t: typeof tool) {
  tool = t
  for (const x of ['select', 'translate', 'rotate']) $(x).classList.toggle('active', x === tool)
  view.select(ids, tool)
}
function select(next: string[]) {
  ids = next
  view.select(ids, testing ? 'select' : tool)
  list()
  $('plan').hidden = true
  $('plan').replaceChildren()
  panel.replaceChildren()
  panel.scrollTop = 0
  const node = a.nodes.find((n) => n.id === ids[0])
  if (testing) {
    instrument(node)
    return
  }
  $('hint').textContent = 'Drag to orbit   ·   Right-drag to pan   ·   Scroll to zoom   ·   F to focus'
  if (!node) {
    el('small', 'Spruce Creek   /   1997')
    el('h2', 'Build sheet')
    if (runtime.compiled.parts.length) panel.append(elevation(runtime.compiled))
    const drive = inspectDrive(runtime)
    if (drive) {
      el('h3', 'Workshop machine')
      el('p', typeof drive === 'string' ? drive : equipment[drive.tool].name + ' · ' + describe(drive))
      if (typeof drive !== 'string' && !drive.ram)
        el('p', 'Test on the bench under load. Save a named copy to use it in the field.')
    }
    el('p', 'Pick a part to inspect it. Join matching ports or place parts by hand.')
    cmd('+ Add component', () => changeList(true))
    cmd('Select all parts', () => select(a.nodes.map((n) => n.id))).disabled = a.nodes.length < 2
    el('h3', 'Centre of mass · m')
    el('output', runtime.compiled.cg.map((x, i) => 'XYZ'[i] + ' ' + x.toFixed(3)).join('    '))
    if (runtime.compiled.parts.length) {
      el('h3', 'Field fabrication')
      el('p', workList(requirements(runtime.compiled)))
      el(
        'p',
        'Save as a named drawing. On foot, press O to fabricate it or order a packed kit at Spruce Creek.',
      )
    }
    el('h3', 'Field trials')
    el(
      'p',
      'Use Test for the range or bench. Choose Field run to take this build into the valley. Hold W for power.',
    )
    el('small', '+X forward   /   +Y up   /   +Z right')
    return
  }
  el(
    'small',
    ids.length > 1
      ? ids.length + ' SELECTED'
      : node.kind === 'part'
        ? node.part.type.toUpperCase()
        : 'SUBASSEMBLY',
  )
  el('h2', node.id)
  const layout = row()
  cmd('Repeat', () => patternPanel(false), layout)
  cmd('Mirror', () => patternPanel(true), layout)
  if (ids.length > 1) {
    cmd('Pack assembly', () => {
      const id = unique(a, 'module')
      edit(E.packSubAssembly(a, ids, id, { origin: node.pose }), [id])
    })
    el('p', 'Pack these parts to move or duplicate them as a unit. Internal wiring stays connected.')
    cmd('Clear selection', () => select([]))
    return
  }
  const bar = row()
  cmd(
    'Duplicate',
    () => {
      const id = unique(a, node.kind === 'part' ? node.part.type : 'module')
      edit(
        E.addNode(a, {
          ...node,
          id,
          pose: E.pose(E.add(node.pose.position, [0, 0.1, 0]), node.pose.quaternion),
        }),
        [id],
      )
      choose('translate')
    },
    bar,
  )
  cmd('Remove', () => edit(E.removeNode(a, node.id)), bar)
  if (node.kind === 'assembly') {
    cmd('Unpack', () => edit(E.unpackSubAssembly(a, node.id)))
    cmd('Save module', () => save(node.assembly))
  }
  if (node.kind === 'part') {
    const part = node.part
    el('p', part.name + ' · ' + part.massKg.toFixed(3) + ' kg')
    handTools(node)
    const update = (key: string, v: E.ParamValue) => {
      try {
        edit(resize(a, node.id, { [key]: v }), ids)
      } catch (e) {
        select(ids)
        throw e
      }
    }
    for (const [k, f] of Object.entries(E.partSchema(part.type))) {
      const v = part.params[k],
        label = pretty(k)
      if (f.kind === 'bores') continue
      if (f.kind === 'num') {
        const e = field(label, Number(v), (n) => update(k, n))
        e.min = String(f.min)
        e.max = String(f.max)
        e.title = f.min + ' … ' + f.max
      } else if (f.kind === 'bool') check(k, Boolean(v), (n) => update(k, n))
      else {
        const values =
          f.kind === 'enum'
            ? f.values
            : E.MATERIAL_IDS.filter((i) => !f.families?.length || f.families.includes(E.material(i).family))
        const s = options(values, String(v), label)
        s.onchange = () => guard(() => update(k, s.value))
      }
    }
  }
  const links = a.connections.filter((c) => c.a.node === node.id || c.b.node === node.id)
  el('h3', 'Connections · ' + links.length)
  if (E.nodePorts(node).length && a.nodes.length > 1) cmd('+ Join ports', () => connect(node))
  for (const link of links) {
    const to = link.a.node === node.id ? link.b : link.a
    cmd('×  ' + link.behavior + '   /   ' + to.node + ' · ' + to.port, () =>
      edit(E.disconnect(a, link.id), ids),
    ).title = 'Disconnect'
    if (link.fastener) {
      const f = link.fastener,
        bolt = f.bolt.fastener!
      const adjust = (k: string, n: number) => {
        const fastener = { ...f, bolt: E.hexBolt({ ...f.bolt.params, [k]: n }) }
        const scroll = panel.scrollTop
        const updated = { ...link, fastener }
        E.validateConnection(a, updated)
        edit({ ...a, connections: a.connections.map((c) => (c.id === link.id ? updated : c)) }, ids)
        panel.scrollTop = scroll
      }
      cmd('Fill matching holes', () => {
        const next = fillHoles(a, link)
        const added = next.connections.length - a.connections.length
        if (!added) return message('No other empty holes fit this bolt between these two parts.')
        edit(next, ids)
        message('Fitted ' + added + ' more bolts at ' + bolt.torqueNm + ' N·m')
      })
      el('h3', 'Torque wrench')
      const wrench = row()
      cmd('− 1 N·m', () => adjust('torqueNm', Math.max(0, bolt.torqueNm - 1)), wrench)
      cmd('+ 1 N·m', () => adjust('torqueNm', bolt.torqueNm + 1), wrench)
      for (const k of ['torqueNm', 'diameterMm', 'lengthMm'] as const)
        field(pretty(k), bolt[k], (n) => adjust(k, n))
      el('output', bolt.preloadN.toFixed(0) + ' N clamp · ' + bolt.pitchMm + ' mm pitch')
    }
  }
  el('h3', 'Position · m')
  node.pose.position.forEach((n, i) =>
    field('XYZ'[i], n, (x) => {
      const position: E.Vec3 = [...node.pose.position]
      position[i] = x
      edit(E.setPose(a, node.id, { ...node.pose, position }), ids)
    }),
  )
}
function patternPanel(mirror: boolean) {
  panel.replaceChildren()
  panel.scrollTop = 0
  el('small', ids.length + ' selected')
  el('h2', mirror ? 'Mirror placement' : 'Repeat selection')
  el(
    'p',
    mirror
      ? 'Reflect positions and orientations about a plane. Parts keep their original handedness.'
      : 'Copies keep internal joints and wiring. Enter a negative pitch to reverse the row.',
  )
  const axis = options(['X', 'Y', 'Z'], mirror ? 'Z' : 'X', 'Axis')
  const distance = field(mirror ? 'Plane · mm' : 'Pitch · mm', mirror ? 0 : 250)
  const count = mirror ? null : field('Additional copies', 2)
  cmd(mirror ? 'Mirror selection' : 'Make row', () => {
    const k = axis.selectedIndex as 0 | 1 | 2
    const m = distance.valueAsNumber / 1000
    const result = pattern(
      a,
      ids,
      count
        ? { mode: 'row', axis: k, step: m, copies: count.valueAsNumber }
        : { mode: 'mirror', axis: k, plane: m },
    )
    edit(result.next, result.selection)
  }).className = 'key'
  cmd('Cancel', () => select(ids))
}
function handTools(node: E.PartNode) {
  const part = node.part
  const bar = row()
  function begin(name: string) {
    panel.replaceChildren()
    panel.scrollTop = 0
    el('small', node.id)
    el('h2', name)
    choose('select')
  }
  const done = () => cmd('Done', () => select(ids))
  if (part.type === 'sheet-plate')
    cmd(
      'Drill',
      () => {
        begin('Hand drill')
        $('hint').textContent =
          'Click to mark   ·   Enter exact dimensions in the inspector   ·   Esc to close'
        el('p', 'Mark the plate or enter millimetres from centre. +X runs right and +Z runs down.')
        const x = field('X · mm', 0),
          z = field('Z · mm', 0),
          bit = field('Bit Ø · mm', 8.5)
        drillPlan($('plan'), part, x, z, bit)
        cmd('Drill through', () => {
          edit(drill(a, node, x.valueAsNumber, z.valueAsNumber, bit.valueAsNumber), ids)
          message(
            'Drilled ' + bit.value + ' mm through ' + node.id + '   /   Use Join ports to fit hardware.',
          )
        }).className = 'key'
        done()
        el('h3', 'Hole centres · mm')
        for (const p of part.ports)
          if (p.kind === 'bolt-hole')
            el(
              'output',
              p.id + '   ' + (p.position[0] * 1000).toFixed(2) + '   ' + (p.position[2] * 1000).toFixed(2),
            )
      },
      bar,
    )
  if (['square-tube', 'round-tube', 'shaft', 'lumber'].includes(part.type))
    cmd(
      'Saw',
      () => {
        begin(part.type === 'lumber' ? 'Hand saw' : 'Hacksaw')
        const mm = Number(part.params.lengthM) * 1000
        el('p', 'Measure from the −X end. Trim the far end and discard the offcut.')
        el('output', 'Stock   ' + mm.toFixed(1) + ' mm')
        const cut = field('Keep · mm', mm / 2)
        const result = el('output')
        const show = () => {
          result.textContent =
            'Removed   ' + (part.massKg * (1 - cut.valueAsNumber / mm) * 1000).toFixed(1) + ' g'
        }
        cut.oninput = show
        show()
        cmd('Cut stock', () => edit(saw(a, node, cut.valueAsNumber), ids)).className = 'key'
        done()
      },
      bar,
    )
  if (part.ports.length)
    cmd(
      'Measure',
      () => {
        begin('Calipers')
        const ends = runtime.compiled.parts.flatMap((p) =>
          p.spec.ports.map((port) => ({
            name: p.path + ' · ' + port.id,
            at: E.worldPort(p, port.id).position,
          })),
        )
        const names = ends.map((e) => e.name)
        const first = ends.findIndex((e) => e.name === node.id + ' · ' + part.ports[0].id)
        const from = options(names, names[first], 'From')
        const to = options(names, names[(first + 1) % names.length], 'To')
        const output = el('output')
        function read() {
          const delta = E.sub(ends[to.selectedIndex].at, ends[from.selectedIndex].at)
          output.textContent =
            'Span   ' +
            (E.length(delta) * 1000).toFixed(2) +
            ' mm\n' +
            delta.map((v, i) => 'XYZ'[i] + '   ' + (v * 1000).toFixed(2)).join('\n')
        }
        from.onchange = to.onchange = read
        read()
        done()
      },
      bar,
    )
  if (!bar.childElementCount) bar.remove()
}

function connect(node: E.ComponentNode) {
  panel.replaceChildren()
  panel.scrollTop = 0
  el('h2', 'Join ports')
  el('p', node.id + ' moves to the target. Clear Align to keep the current pose.')
  const start = options(
    E.nodePorts(node).map((p) => p.id),
    undefined,
    'From',
  )
  const targets = a.nodes.filter((n) => n !== node && E.nodePorts(n).length)
  const end = options(
    targets.map((n) => n.id),
    undefined,
    'Target',
  )
  const port = options([], undefined, 'Port'),
    method = options([], undefined, 'Joint')
  const snap = check('Align', true)
  const fields = el('div')
  const details = () => {
    fields.replaceChildren()
    const add = (k: string, x: number) => {
      const e = field(k, x)
      fields.append(e.parentElement!)
    }
    if (method.value === 'fastened') {
      add('Diameter mm', E.resolveNodePort(node, start.value)?.port.boltDiameterMm ?? 6.35)
      add('Length mm', 38)
      add('Torque N·m', 10)
    }
    if (method.value === 'slider' || method.value === 'hinge')
      el(
        'p',
        'The From part and its fixed connections move together. Choose the stationary support as Target.',
        fields,
      )
    if (method.value === 'wire') add('Wire AWG', 12)
  }
  function methods() {
    const k1 = E.resolveNodePort(node, start.value)!.port.kind
    const k2 = E.resolveNodePort(targets[end.selectedIndex], port.value)!.port.kind
    method.replaceChildren()
    for (const t of E.BEHAVIORS)
      if (E.compatible(t, k1, k2) || (t === 'signal' && E.compatible(t, k2, k1))) method.add(new Option(t, t))
    if (k1 === 'bolt-hole' && k2 === 'bolt-hole') method.value = 'fastened'
    details()
  }
  const ports = () => {
    port.replaceChildren()
    for (const p of E.nodePorts(targets[end.selectedIndex])) port.add(new Option(p.id, p.id))
    methods()
  }
  if (targets.length) {
    ports()
    end.onchange = ports
    start.onchange = port.onchange = methods
    method.onchange = details
    cmd('Make joint', () => {
      if (!method.value) throw Error('Incompatible ports. Choose matching features.')
      const [diameterMm, lengthMm, torqueNm] = Array.from(
        fields.querySelectorAll('input'),
        (e) => e.valueAsNumber,
      )
      edit(
        join(
          a,
          { node: node.id, port: start.value },
          { node: end.value, port: port.value },
          method.value as E.Behavior,
          snap.checked,
          method.value === 'fastened' ? E.hexBolt({ diameterMm, lengthMm, torqueNm }) : undefined,
          diameterMm,
        ),
        ids,
      )
    }).className = 'key'
  }
  cmd('Cancel', () => select(ids))
}
function instrument(n?: E.ComponentNode) {
  el(
    'h2',
    trial?.field ? (trial.site === 'water' ? 'Loon Lake' : 'Spruce Creek') : site.selectedOptions[0].text,
  )
  const bar = row()
  cmd(
    playing ? 'Pause' : 'Resume',
    () => {
      playing = !playing
      select(ids)
    },
    bar,
  )
  cmd(
    'Reset test',
    () => {
      const field = trial?.field
      stop()
      start(field)
    },
    bar,
  )
  if (trial?.field) cmd('Full view · H', toggleFull).disabled = !playing
  status = el('output')
  if (stand) {
    const rig = stand
    if (rig.source) {
      const load = field('Load bank · W', rig.loadW, (v) => {
        rig.loadW = E.clamp(v, 0, 6000)
        load.value = String(rig.loadW)
      })
    } else
      check(rig.welding ? 'Strike arc' : 'Engage cutter', rig.cut, (on) => {
        rig.cut = on
      })
    cmd('Reset breaker', () => rig.reset())
  }
  el('h3', 'Live probe')
  display = el('output')
  el('h3', 'Conditions')
  field('Air °C', env.ambientTempC, (v) => (env.ambientTempC = E.clamp(v, -70, 60)))
  field('Wind m/s', env.windSpeedMs, (v) => (env.windSpeedMs = E.clamp(v, 0, 65)))
  field('Sun W/m²', env.sunIrradiance, (v) => (env.sunIrradiance = E.clamp(v, 0, 1500)))
  field('Snow Pa', env.snowLoadPa, (v) => (env.snowLoadPa = E.clamp(v, 0, 20000)))
  if (!trial)
    for (const e of runtime.model.elements)
      if (e.spec.kind === 'switch') {
        const p = runtime.probe(e.part) as E.Probe
        check(e.part, !!p.closed, (on) => runtime.setSwitch(e.part, on))
      }
  if (!trial && n) {
    el('h3', 'Static pull test')
    const fixture = options(
      runtime.compiled.parts.map((p) => p.path),
      undefined,
      'Clamp',
    )
    const target = options(
      runtime.compiled.parts.map((p) => p.path),
      undefined,
      'Pull',
    )
    if (runtime.compiled.byPath.has(n.id)) target.value = n.id
    if (fixture.value === target.value && fixture.length > 1) fixture.selectedIndex = 1
    const load = field('Force N', 500)
    const axis = options(['X', 'Y', 'Z'], 'X', 'Axis')
    const result = el('output')
    cmd('Apply load', () => {
      if (fixture.value === target.value) throw Error('Clamp one part and pull another')
      const force: E.Vec3 = [0, 0, 0]
      force[axis.selectedIndex] = load.valueAsNumber
      result.textContent = pullTest(runtime.compiled, fixture.value, target.value, force, env)
    })
  }
  $('hint').textContent = trial
    ? 'W power   A/D steer   ↑/↓ pitch   Space brake   ' +
      (trial.rig.lifts.length ? 'E lift   Q lower   ' : '') +
      (trial.field ? 'H view   ' : '') +
      'Esc stop'
    : 'Select any part to probe it. Flip switches under Conditions.'
  probe()
}
function probe() {
  status.textContent = '\n' + runtime.time.toFixed(1) + ' s'
  if (stand) status.textContent += '\n' + stand.read()
  if (trial) {
    const v = trial.body.linvel()
    status.textContent +=
      '   ' +
      Math.hypot(v.x, v.y, v.z).toFixed(2) +
      ' m/s\n' +
      trial.distance.toFixed(1) +
      ' m travelled\n' +
      trial.body.worldCom().y.toFixed(2) +
      ' m elevation'
    for (const lift of trial.rig.lifts)
      status.textContent +=
        '\n' +
        (lift.stroke * 1000).toFixed(0) +
        ' mm   ' +
        (lift.connected ? lift.pressure.toFixed(2) + ' MPa' : 'Uncoupled')
    $('gauges').textContent = status.textContent.trim()
  }
  const id = ids[0]
  const probeable = id && runtime.compiled.parts.some((p) => p.path === id || p.path.startsWith(id + '/'))
  display.textContent = probeable
    ? Object.entries(runtime.probe(ids[0]))
        .map(([k, v]) =>
          typeof v === 'number'
            ? pretty(k) + '   ' + (Number.isFinite(v) ? v.toFixed(2) : '—')
            : k === 'signal'
              ? JSON.stringify(v)
              : k === 'parts'
                ? 'Unpack to probe children'
                : String(v),
        )
        .join('\n')
    : 'Select a component'
  if (runtime.failures.length)
    message(runtime.failures.map((f) => f.part + ' · ' + f.cause).join(' / '), true)
}
function changeList(parts: boolean) {
  catalog = parts
  search.value = ''
  list()
  $('list').scrollTop = 0
}
let sequence = 0,
  loading = 0
function toggleFull() {
  if (trial?.field && playing) document.body.classList.toggle('full')
}
function lock(locked: boolean) {
  for (const id of [
    'drawing',
    'import',
    'course',
    'stock',
    'undo',
    'redo',
    'translate',
    'rotate',
    'select',
    'valley',
  ])
    ($(id) as HTMLButtonElement).disabled = locked
}
async function fieldRun() {
  const ticket = (loading = ++sequence)
  lock(true)
  select([])
  panel.replaceChildren()
  el('h2', 'Field run')
  el('p', 'Loading the landscape…')
  $('run').textContent = 'Cancel'
  message('Preparing the valley…')
  try {
    const field = await view.launch(site.value === 'water')
    if (loading !== ticket) return
    start(field)
    loading = 0
  } catch (e) {
    if (ticket !== sequence || (!loading && !testing)) return
    stop()
    message(String(e), true)
  }
}
function start(field?: Field) {
  if (testing) return
  const machine = E.createMachineRuntime(a, { env })
  const course = site.value as Course
  const issue = machine.compiled.issues.find((i) => i.severity === 'error')
  if (issue) throw Error('Repair before testing · ' + issue.message)

  if (!machine.compiled.parts.length) throw Error('Add a part to test')
  acc = 0
  trial = course === 'bench' ? undefined : new Trial(machine, course, field)
  const drive = !trial && inspectDrive(machine, () => env)
  stand = drive && typeof drive !== 'string' && !drive.ram ? dynamometer(drive) : undefined
  runtime = machine
  testing = playing = true
  document.body.classList.add('testing')
  keys.clear()
  $('run').textContent = '■ Stop'
  lock(true)
  changeList(false)
  view.build(a, runtime.compiled, true, trial)
  select(ids.length ? [ids[0]] : [a.nodes[0].id])
  const problem =
    runtime.compiled.issues.find((i) => i.severity === 'error')?.message ?? runtime.model.issues[0]
  if (typeof drive === 'string') message(drive, true)
  else if (problem) message(problem, true)
  else
    message(
      trial
        ? (field
            ? (course === 'water' ? 'Loon Lake' : 'Spruce Creek') + '   /   Field run'
            : 'Proving ground') + '   ·   W closes the switches.'
        : 'Bench running · click a part to inspect live measurements',
    )
}
function stop() {
  loading = 0
  document.body.classList.remove('full', 'testing')
  trial?.dispose()
  trial = undefined
  stand = undefined
  testing = playing = false
  $('run').textContent = '▶ Test'
  lock(false)
  refresh(true)
}
function save(d: E.Assembly) {
  if (!E.compileAssembly(d).parts.length) throw Error('Add a component before saving a kit')
  const name = prompt('Drawing name', d.name)?.trim()
  if (!name || (slots.has(name) && !confirm('Replace ' + name + '?'))) return
  slots.set(name, { ...d, name })
  drawings()
  remember()
  list()
}
click('save', () => save(a))
click('run', () => (testing || loading ? stop() : start()))
site.onchange = () => {
  ;($('valley') as HTMLButtonElement).disabled = !a.nodes.length || site.value === 'bench'
  remember()
}
click('valley', () => void fieldRun())
click('fit', () => view.frame())
click('focus', () => view.frame(ids[0]))
click('undo', () => history(undo, redo))
click('redo', () => history(redo, undo))
click('tree', () => changeList(false))
click('stock', () => changeList(true))
for (const t of ['select', 'translate', 'rotate'] as const) click(t, () => choose(t))
search.oninput = list
open.onchange = () =>
  guard(() => {
    const k = open.value
    open.value = ''
    if (k.startsWith('/')) load(slots.get(k.slice(1))!)
    else if (k)
      load(
        presets[k as keyof typeof presets](),
        k === 'Trail buggy' || k === 'Lift truck' || k === 'Bush trailer' || k === 'Lifter'
          ? 'runway'
          : k === 'Lake skimmer'
            ? 'water'
            : k === 'Survey glider'
              ? 'air'
              : 'bench',
      )
  })
click('export', () => {
  const link = document.createElement('a')
  link.download = a.name + '.json'
  link.href = URL.createObjectURL(new Blob([E.serializeAssembly(a)], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
})
const file = $('file') as HTMLInputElement
click('import', () => file.click())
file.onchange = async () => {
  const f = file.files?.[0]
  if (!f) return
  file.value = ''
  if (f.size > 500000) return message('Drawing exceeds 500 kB', true)
  try {
    const d = E.deserializeAssembly(await f.text())
    if (!testing) load(d)
  } catch (e) {
    message(String(e), true)
  }
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return testing || loading ? stop() : select([])
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
  keys.add(e.code)
  if (!e.repeat && e.code === 'KeyH') toggleFull()
  if (testing && e.code === 'Space') e.preventDefault()
  if (e.code === 'KeyF') view.frame(ids[0])
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
    e.preventDefault()
    $(e.shiftKey ? 'redo' : 'undo').click()
  }
})
window.addEventListener('keyup', (e) => keys.delete(e.code))
// A build saved from the field in another tab joins or updates the named drawings, so the next save keeps it.
window.addEventListener('storage', (e) => {
  if (e.key !== saveKey || !e.newValue) return
  guard(() => {
    const parsed = JSON.parse(e.newValue!) as Partial<WorkshopFile>
    if (Array.isArray(parsed.slots)) {
      for (const entry of parsed.slots) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0].trim()) continue
        try {
          slots.set(entry[0], E.deserializeAssembly(entry[1]))
        } catch {
          // Skip one malformed slot so valid field drawings still load.
        }
      }
    }
    drawings()
    list()
  })
})
window.addEventListener('blur', () => {
  keys.clear()
  if (playing) {
    playing = false
    document.body.classList.remove('full')
    select(ids)
  }
})
let last = performance.now(),
  acc = 0,
  lastProbe = 0
function loop(now: number) {
  const dt = E.clamp((now - last) / 1000, 0, 0.08)
  last = now
  let elapsed = 0
  if (testing && playing) {
    pad.read(controllers())
    const control = {
      power: keys.has('KeyW') || pad.throttle > 0.1,
      steer: E.clamp(+keys.has('KeyD') - +keys.has('KeyA') + pad.moveX, -1, 1),
      pitch: E.clamp(+keys.has('ArrowUp') - +keys.has('ArrowDown') - pad.moveY, -1, 1),
      valve: +keys.has('KeyE') - +keys.has('KeyQ'),
      brake: keys.has('Space') || pad.down(button.a),
    }
    acc += dt
    try {
      while (acc >= step) {
        if (trial) trial.tick(control, env)
        else if (stand) stand.tick(step, env.ambientTempC)
        else runtime.step(step, env)
        acc -= step
        elapsed += step
      }
      if (now - lastProbe > 100) {
        probe()
        lastProbe = now
      }
    } catch (e) {
      stop()
      message(String(e), true)
    }
  }
  view.draw(elapsed, testing ? runtime : undefined)
  requestAnimationFrame(loop)
}
await R.init()
site.value = 'runway'
guard(() => {
  const raw = localStorage.getItem(saveKey)
  if (raw) {
    const d = JSON.parse(raw)
    if (Array.isArray(d.slots)) {
      for (const entry of d.slots) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0].trim()) continue
        try {
          slots.set(entry[0], E.deserializeAssembly(entry[1]))
        } catch {
          // Skip corrupt slots individually instead of dropping later valid drawings.
        }
      }
    }
    if (d.draft !== undefined) {
      try {
        a = E.deserializeAssembly(d.draft)
      } catch {
        // Keep starter draft if saved draft is malformed.
      }
    }
    if (typeof d.course === 'string') site.value = d.course
  }
})
drawings()
refresh(true)
requestAnimationFrame(loop)
