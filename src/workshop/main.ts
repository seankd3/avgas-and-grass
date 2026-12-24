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
import { pullTest } from './joins'
import { Trial, step } from './trial'
import { drill, drillPlan, notch, saw } from './tools'
import type { Field } from './ground'
import { equipment } from '../build/equipment'
import { inspectDrive, describe } from '../build/homebuilt'
import { dynamometer } from './dynamometer'
import { alternatives, cluster, dock, findDock, link, linkTargets, openPort, pullApart, rejoin } from './dock'
import { type Mark, viewport } from './view'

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

// Per-viewer conveniences: the parts tray, X-ray and which sections are open.
const UI_KEY = 'gg-workshop-ui'
const prefs = { parts: innerWidth > 900, xray: false, open: ['Connections'] as string[] }
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem(UI_KEY) ?? '{}'))
} catch {
  // Defaults stand.
}
function keep() {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(prefs))
  } catch {
    // A private window keeps them for this visit only.
  }
}

/** How close a carried port has to come before its seat pulls it in, m. */
const REACH_M = 0.05

const view = viewport(
  $('scene'),
  {
    pick: (id, more) => pick(id, more),
    move: (id, pose) => guard(() => edit(E.setPose(a, id, pose), [id])),
    carried: (id, whole) => (whole ? cluster(a, id) : ids.length > 1 && ids.includes(id) ? ids : [id]),
    dock(lead, moving) {
      const there = a.nodes.some((n) => n.id === lead.id)
      const drawing = there ? E.setPose(a, lead.id, lead.pose) : E.addNode(a, lead)
      return findDock(drawing, lead.id, lead.pose, REACH_M, moving)
    },
    drop(poses, d) {
      const lead = [...poses.keys()][0]
      try {
        let next = a
        for (const [id, pose] of poses) next = E.setPose(next, id, pose)
        if (d) next = dock(next, d)
        const { assembly, detached } = pullApart(next, [...poses.keys()])
        edit(assembly, [lead])
        if (d) message('Joined ' + d.node + ' · ' + d.port + ' to ' + d.target.node + ' · ' + d.target.port)
        else if (detached.length) message('Pulled ' + lead + ' off ' + detached.map((c) => joinedTo(c, poses)).join(', '))
      } catch (e) {
        // Put everything back where the drawing has it.
        refresh()
        message(e instanceof Error ? e.message : String(e), true)
      }
    },
    place: (node, d) =>
      guard(() => {
        let fresh = node
        // A seat takes the part a parts counter would hand you for it.
        const host = d && a.nodes.find((n) => n.id === d.target.node)
        if (d && node.kind === 'part' && host?.kind === 'part' && E.portOf(host.part, d.target.port)?.fits)
          fresh = { ...node, part: E.suitedPart(a, node.part.type, host.part) }
        let next = E.addNode(a, fresh)
        if (d) next = dock(next, d)
        edit(next, [fresh.id])
        if (d) message('Fitted ' + fresh.id + ' to ' + d.target.node + ' · ' + d.target.port)
      }),
    ports: (id) => marks(id),
    targets: (from) => linkTargets(a, from),
    link: (from, to) =>
      guard(() => {
        edit(link(a, from, to), ids)
        const made = a.connections.at(-1)!
        message(cap(made.behavior) + ' · ' + from.node + ' · ' + from.port + ' to ' + to.node + ' · ' + to.port)
      }),
    measure: (from, to) => {
      const at = (r: E.PortRef) => {
        const p = E.resolvePort(a, r)!
        return E.portFrame(p.partPose, p.port).position
      }
      const d = E.sub(at(to), at(from))
      message(
        'Span ' + (E.length(d) * 1000).toFixed(2) + ' mm   ' + d.map((v, i) => 'XYZ'[i] + ' ' + (v * 1000).toFixed(2)).join('   '),
      )
    },
  },
  $('readout'),
)
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const joinedTo = (c: E.Connection, moved: ReadonlyMap<string, E.Pose>) => (moved.has(c.a.node) ? c.b.node : c.a.node)

/** Every port of one node, or of the whole drawing, where it stands. */
function marks(id?: string): Mark[] {
  const used = new Set(a.connections.flatMap((c) => [c.a.node + '.' + c.a.port, c.b.node + '.' + c.b.port]))
  return a.nodes
    .filter((n) => id === undefined || n.id === id)
    .flatMap((n) =>
      E.nodePorts(n).map((p) => ({
        ref: { node: n.id, port: p.id },
        at: E.portFrame(n.pose, p).position,
        free: openPort(p) || !used.has(n.id + '.' + p.id),
      })),
    )
}

function pretty(k: string) {
  return k
    .replace(
      /(Mm|Nm|Kg|Mm2|M|V|W|Ah|A|Ohm|MPa|N|S|C|Cc|Deg|Rpm)$/,
      (unit) =>
        ' · ' +
        ({ Mm: 'mm', Nm: 'N·m', Kg: 'kg', M: 'm', Ohm: 'Ω', S: 's', C: '°C', Cc: 'cc', Deg: '°', Rpm: 'rpm' }[unit] ??
          unit),
    )
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (x) => x.toUpperCase())
}
function message(value: string, warn = false) {
  $('message').textContent = value
  $('message').title = value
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
function row(parent = panel) {
  const r = el('div', '', parent)
  r.className = 'row'
  return r
}
/** A tucked-away section; it stays open or shut the way the viewer last left it. */
function fold(title: string, parent = panel) {
  const d = el('details', '', parent)
  const s = el('summary', title, d)
  s.className = 'fold'
  d.open = prefs.open.includes(title)
  d.ontoggle = () => {
    prefs.open = prefs.open.filter((t) => t !== title).concat(d.open ? [title] : [])
    keep()
  }
  return d
}
function options(list: readonly string[], value?: string, label?: string, parent = panel) {
  const s = el('select', '', label ? el('label', label, parent) : parent)
  s.ariaLabel = label ?? list[0] ?? 'Pick'
  for (const v of list) s.add(new Option(v, v))
  if (value !== undefined) s.value = value
  return s
}
function field(label: string, value: number, onchange?: (n: number) => void, parent = panel) {
  const e = el('input', '', el('label', label, parent))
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
function check(text: string, value: boolean, change?: (on: boolean) => void, parent = panel) {
  const e = el('input', '', el('label', text, parent))
  e.type = 'checkbox'
  e.checked = value
  e.onchange = () => guard(() => change?.(e.checked))
  return e
}
function slider(text: string, value: number, max: number, change: (v: number) => void, parent = panel) {
  const e = el('input', '', el('label', text, parent))
  e.type = 'range'
  e.min = '0'
  e.max = String(max)
  e.step = String(max / 100)
  e.value = String(value)
  e.oninput = () => change(e.valueAsNumber)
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
function engineLine(e: E.Engine) {
  const n = e.cylinders.length
  const cr = e.cylinders.find((c) => c.compresses)?.compressionRatio
  return [
    Math.round(e.displacementCc) + ' cc ' + (n === 1 ? 'single' : 'twin'),
    cr && Number.isFinite(cr) ? cr.toFixed(1) + ':1' : '',
    Number.isFinite(e.governorRpm) ? 'governed ' + e.governorRpm.toLocaleString('en-US') + ' rpm' : '',
  ]
    .filter(Boolean)
    .join(' · ')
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
  const errors = [...c.issues.filter((i) => i.severity === 'error').map((i) => i.message), ...runtime.model.issues]
  const engine = runtime.engines[0]
  message(
    errors.join(' · ') ||
      (typeof drive === 'string'
        ? drive
        : drive
          ? equipment[drive.tool].name + '   /   ' + describe(drive)
          : engine
            ? 'Engine   /   ' + engineLine(engine) + '   /   Test, then hold S to crank'
            : 'Drag parts onto brass ports to join them. Shift-click to select several.'),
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
  ids = selection.filter((id) => a.nodes.some((n) => n.id === id))
  catalog = false
  search.value = ''
  refresh(reframe)
  remember()
}
function load(next: E.Assembly, course: Course = 'bench') {
  if (testing || loading) return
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
}

// ── the parts tray: click to add, or drag a part straight onto the bench ──
let carrying: { make: () => E.ComponentNode; x: number; y: number } | undefined,
  dragged = false
window.addEventListener('pointermove', (e) => {
  if (!carrying || Math.hypot(e.clientX - carrying.x, e.clientY - carrying.y) < 6) return
  view.carryNew(carrying.make(), e)
  carrying = undefined
  dragged = true
})
window.addEventListener('pointerup', () => {
  carrying = undefined
  setTimeout(() => (dragged = false))
})
function list() {
  const host = $('list')
  host.replaceChildren()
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
  function stocked(label: string, i: number, make: () => E.ComponentNode, tag: string) {
    const b = item(label, i, () => !dragged && add(make()), tag)
    if (!b) return
    b.draggable = true
    b.ondragstart = (e) => e.preventDefault()
    b.onpointerdown = (e) => {
      if (!e.button && !testing) carrying = { make, x: e.clientX, y: e.clientY }
    }
  }
  if (catalog) {
    E.partTypes().forEach((t, i) => stocked(t.replaceAll('-', ' '), i, () => E.partNode(unique(a, t), stock(t)), '+'))
    for (const [k, v] of slots)
      stocked(k, host.childElementCount, () => E.subAssemblyNode(unique(a, 'module'), v), '+ KIT')
    stocked('Tundra wheel', host.childElementCount, () => E.subAssemblyNode(unique(a, 'wheel'), E.wheelAssemblyBlueprint()), '+ KIT')
  } else {
    a.nodes.forEach((n, i) => {
      const b = item(n.id, i, () => pick(n.id, false), n.kind === 'assembly' ? 'KIT' : n.part.massKg.toFixed(2), ids.includes(n.id))
      if (b) b.onclick = (e) => pick(n.id, e.shiftKey)
    })
    if (!a.nodes.length) el('p', 'Drag a part from + Parts onto the bench.', host)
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
const HINT =
  'Drag a part onto a brass port to join it   ·   Alt-drag carries the whole unit   ·   Drag port to port to wire or measure   ·   R turns   ·   Ctrl A selects all'
function heading(kicker: string, title: string) {
  panel.replaceChildren()
  panel.scrollTop = 0
  el('small', kicker)
  el('h2', title)
}
function select(next: string[]) {
  ids = next.filter((id) => a.nodes.some((n) => n.id === id))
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
  $('hint').textContent = HINT
  if (!node) return
  if (ids.length > 1) {
    heading(ids.length + ' selected', 'Selection')
    const bar = row()
    cmd(
      'Pack assembly',
      () => {
        const id = unique(a, 'module')
        edit(E.packSubAssembly(a, ids, id, { origin: node.pose }), [id])
      },
      bar,
    )
    cmd('Repeat', () => patternPanel(false), bar)
    cmd('Mirror', () => patternPanel(true), bar)
    cmd('Clear', () => select([]), bar)
    return
  }
  heading(node.kind === 'part' ? node.part.type.replaceAll('-', ' ') : 'Kit', node.id)
  if (node.kind === 'part') el('p', node.part.name + ' · ' + node.part.massKg.toFixed(3) + ' kg')
  if (node.kind === 'part' && node.part.type === 'petrol-engine')
    cmd('Open into parts', () => {
      const { assembly, ids: made } = E.openEngine(a, node.id)
      edit(assembly, made.filter((id) => id.endsWith('crankcase')).slice(0, 1))
      message('Opened ' + node.id + ' into ' + made.length + ' parts. Its shaft and foot stay joined.')
    }).className = 'key'
  const engine = runtime.engines.find((e) => e.crankcase === node.id)
  if (engine) el('p', engineLine(engine)).className = 'spec'
  const bar = row()
  cmd(
    'Duplicate',
    () => {
      const id = unique(a, node.kind === 'part' ? node.part.type : 'module')
      edit(E.addNode(a, { ...node, id, pose: E.pose(E.add(node.pose.position, [0, 0.1, 0]), node.pose.quaternion) }), [id])
    },
    bar,
  )
  cmd('Remove', () => edit(E.removeNode(a, node.id)), bar)
  cmd('Repeat', () => patternPanel(false), bar)
  cmd('Mirror', () => patternPanel(true), bar)
  if (node.kind === 'assembly') {
    const kit = row()
    cmd('Unpack', () => edit(E.unpackSubAssembly(a, node.id)), kit)
    nameAndSave('Save module', node.assembly.name, (name) => store(node.assembly, name), kit)
  }
  if (node.kind === 'part') {
    const part = node.part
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
      if (f.kind === 'bores' || f.kind === 'cuts') continue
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
  joints(node)
  const where = fold('Position')
  node.pose.position.forEach((n, i) =>
    field(
      'XYZ'[i],
      n,
      (x) => {
        const position: E.Vec3 = [...node.pose.position]
        position[i] = x
        edit(E.setPose(a, node.id, { ...node.pose, position }), ids)
      },
      where,
    ),
  )
}
/** The joints on a node: what each one is, flipped in place, and pulled off with ×. */
function joints(node: E.ComponentNode) {
  const links = a.connections.filter((c) => c.a.node === node.id || c.b.node === node.id)
  if (!links.length) return
  const box = fold('Connections')
  box.querySelector('summary')!.textContent = 'Connections · ' + links.length
  for (const link of links) {
    const to = link.a.node === node.id ? link.b : link.a
    const line = el('div', '', box)
    line.className = 'joint'
    const kinds = alternatives(a, link)
    const kind = cmd(link.behavior, () => {
      const next = kinds[(kinds.indexOf(link.behavior) + 1) % kinds.length]
      edit(rejoin(a, link.id, next), ids)
    }, line)
    kind.disabled = kinds.length < 2 || link.behavior === 'fastened'
    kind.title = kinds.length > 1 ? 'Change to ' + kinds.filter((k) => k !== link.behavior).join(' or ') : ''
    el('span', to.node + ' · ' + to.port, line)
    if (link.fastener) {
      const bolt = link.fastener.bolt.fastener!
      const torque = el('input', '', el('label', 'Torque · N·m', line))
      torque.type = 'number'
      torque.step = 'any'
      torque.value = String(bolt.torqueNm)
      torque.title = bolt.preloadN.toFixed(0) + ' N clamp · ' + bolt.diameterMm + ' × ' + bolt.lengthMm + ' mm'
      torque.onchange = () =>
        guard(() => {
          const updated = { ...link, fastener: { ...link.fastener!, bolt: E.hexBolt({ ...link.fastener!.bolt.params, torqueNm: torque.valueAsNumber }) } }
          E.validateConnection(a, updated)
          edit({ ...a, connections: a.connections.map((c) => (c.id === link.id ? updated : c)) }, ids)
        })
    }
    const off = cmd('×', () => edit(E.disconnect(a, link.id), ids), line)
    off.title = 'Disconnect'
    off.ariaLabel = 'Disconnect ' + to.node + ' · ' + to.port
    if (link.fastener)
      cmd(
        'Fill matching holes',
        () => {
          const next = fillHoles(a, link)
          const added = next.connections.length - a.connections.length
          if (!added) return message('No other empty holes fit this bolt between these two parts.')
          edit(next, ids)
          message('Fitted ' + added + ' more bolts at ' + link.fastener!.bolt.fastener!.torqueNm + ' N·m')
        },
        box,
      )
  }
}
function patternPanel(mirror: boolean) {
  heading(ids.length + ' selected', mirror ? 'Mirror' : 'Repeat')
  el(
    'p',
    mirror
      ? 'Reflect about a plane. Parts keep their handedness.'
      : 'Copies keep internal joints and wiring. A negative pitch reverses the row.',
  )
  const axis = options(['X', 'Y', 'Z'], mirror ? 'Z' : 'X', 'Axis')
  const distance = field(mirror ? 'Plane · mm' : 'Pitch · mm', mirror ? 0 : 250)
  const count = mirror ? null : field('Additional copies', 2)
  const bar = row()
  cmd(
    mirror ? 'Mirror selection' : 'Make row',
    () => {
      const k = axis.selectedIndex as 0 | 1 | 2
      const m = distance.valueAsNumber / 1000
      const result = pattern(
        a,
        ids,
        count ? { mode: 'row', axis: k, step: m, copies: count.valueAsNumber } : { mode: 'mirror', axis: k, plane: m },
      )
      edit(result.next, result.selection)
    },
    bar,
  ).className = 'key'
  cmd('Cancel', () => select(ids), bar)
}
function handTools(node: E.PartNode) {
  const part = node.part
  const bar = row()
  function begin(name: string) {
    heading(node.id, name)
    choose('select')
  }
  if (part.type === 'sheet-plate')
    cmd(
      'Drill',
      () => {
        begin('Hand drill')
        $('hint').textContent = 'Click the plate to mark a centre   ·   Esc to close'
        const x = field('X · mm', 0),
          z = field('Z · mm', 0),
          bit = field('Bit Ø · mm', 8.5)
        drillPlan($('plan'), part, x, z, bit)
        const tools = row()
        cmd(
          'Drill through',
          () => {
            edit(drill(a, node, x.valueAsNumber, z.valueAsNumber, bit.valueAsNumber), ids)
            message('Drilled ' + bit.value + ' mm through ' + node.id + '. Carry a bolted part onto the new hole.')
          },
          tools,
        ).className = 'key'
        cmd('Done', () => select(ids), tools)
      },
      bar,
    )
  if (['square-tube', 'round-tube', 'shaft', 'lumber'].includes(part.type))
    cmd(
      'Saw',
      () => {
        begin(part.type === 'lumber' ? 'Hand saw' : 'Hacksaw')
        const mm = Number(part.params.lengthM) * 1000
        el('p', 'Measure from the −X end. The far end and its offcut go.')
        const cut = field('Keep · mm', mm / 2)
        const angle = part.stock ? field('Blade angle · °', 0) : undefined
        const result = el('output')
        const show = () => {
          // Try the cut on a copy: what it says is what the saw will do.
          try {
            const next = saw(a, node, cut.valueAsNumber, angle?.valueAsNumber).nodes.find((n) => n.id === node.id) as E.PartNode
            result.textContent = mm.toFixed(1) + ' mm stock   ·   ' + ((part.massKg - next.part.massKg) * 1000).toFixed(1) + ' g off'
          } catch (e) {
            result.textContent = (e as Error).message
          }
        }
        cut.oninput = show
        if (angle) angle.oninput = show
        show()
        const tools = row()
        cmd('Cut stock', () => edit(saw(a, node, cut.valueAsNumber, angle?.valueAsNumber), ids), tools).className = 'key'
        cmd('Done', () => select(ids), tools)
      },
      bar,
    )
  if (part.type === 'lumber')
    cmd(
      'Notch',
      () => {
        begin('Saw and chisel')
        el('p', 'Cut a housing across the grain. Measure from the middle of the piece.')
        const x = field('Centre · mm', 0),
          long = field('Length · mm', Number(part.params.widthMm)),
          deep = field('Depth · mm', Math.round(Number(part.params.depthMm) / 6)),
          face = options(['top', 'bottom'], 'top', 'Face')
        const tools = row()
        cmd('Cut notch', () => edit(notch(a, node, x.valueAsNumber, long.valueAsNumber, deep.valueAsNumber, face.value as 'top' | 'bottom'), ids), tools).className =
          'key'
        cmd('Done', () => select(ids), tools)
      },
      bar,
    )
  if (!bar.childElementCount) bar.remove()
}

// ── testing ──
type Gauge = { run: E.EngineRun; engine: E.Engine; set: (k: string, v: string) => void; symptom: HTMLElement; speed: HTMLElement }
let gauges: Gauge[] = []
let cranking = false
function engineCard(engine: E.Engine, run: E.EngineRun, driven: boolean) {
  const card = el('div')
  card.className = 'engine'
  const speed = el('div', '', card)
  speed.className = 'speed'
  const symptom = el('div', '', card)
  symptom.className = 'symptom'
  const dl = el('dl', '', card)
  const cells = new Map<string, HTMLElement>()
  for (const k of ['Torque', 'Power', 'Fuel', 'Head', 'Barrel', 'Throttle']) {
    const cell = el('div', '', dl)
    el('dt', k, cell)
    cells.set(k, el('dd', '—', cell))
  }
  el('div', engineLine(engine), card).className = 'spec'
  if (!driven) {
    const controls = row(card)
    const starter = cmd('Crank · hold S', () => {}, controls)
    starter.className = 'hold'
    const hold = (on: boolean) => () => {
      cranking = on
      starter.classList.toggle('down', on)
    }
    starter.onpointerdown = hold(true)
    starter.onpointerup = starter.onpointerleave = starter.onpointercancel = hold(false)
    check('Ignition', run.on, (on) => (run.on = on), controls)
  }
  slider('Throttle', run.throttle, 1, (v) => (run.throttle = v), card)
  if (!driven) slider('Brake · N·m', run.loadNm, 30, (v) => (run.loadNm = v), card)
  gauges.push({ run, engine, set: (k, v) => (cells.get(k)!.textContent = v), symptom, speed })
}
function instrument(n?: E.ComponentNode) {
  gauges = []
  heading(
    trial?.field ? (trial.site === 'water' ? 'Loon Lake' : 'Spruce Creek') : site.selectedOptions[0].text,
    trial ? (trial.field ? 'Field run' : 'Proving ground') : 'On the stand',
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
  if (trial?.field) cmd('Full view · H', toggleFull, bar).disabled = !playing
  status = el('output')
  if (!trial)
    runtime.engines.forEach((engine, i) => engineCard(engine, runtime.state.engines[i], !!stand))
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
  el('h3', 'Live probe' + (n ? ' · ' + n.id : ''))
  display = el('output')
  const conditions = fold('Conditions')
  field('Air °C', env.ambientTempC, (v) => (env.ambientTempC = E.clamp(v, -70, 60)), conditions)
  field('Wind m/s', env.windSpeedMs, (v) => (env.windSpeedMs = E.clamp(v, 0, 65)), conditions)
  field('Sun W/m²', env.sunIrradiance, (v) => (env.sunIrradiance = E.clamp(v, 0, 1500)), conditions)
  field('Snow Pa', env.snowLoadPa, (v) => (env.snowLoadPa = E.clamp(v, 0, 20000)), conditions)
  if (!trial)
    for (const e of runtime.model.elements)
      if (e.spec.kind === 'switch') {
        const p = runtime.probe(e.part) as E.Probe
        check(e.part, !!p.closed, (on) => runtime.setSwitch(e.part, on), conditions)
      }
  if (!trial && n) {
    const pull = fold('Static pull test')
    const names = runtime.compiled.parts.map((p) => p.path)
    const fixture = options(names, undefined, 'Clamp', pull)
    const target = options(names, undefined, 'Pull', pull)
    if (runtime.compiled.byPath.has(n.id)) target.value = n.id
    if (fixture.value === target.value && fixture.length > 1) fixture.selectedIndex = 1
    const load = field('Force N', 500, undefined, pull)
    const axis = options(['X', 'Y', 'Z'], 'X', 'Axis', pull)
    const result = el('output', '', pull)
    cmd(
      'Apply load',
      () => {
        if (fixture.value === target.value) throw Error('Clamp one part and pull another')
        const force: E.Vec3 = [0, 0, 0]
        force[axis.selectedIndex] = load.valueAsNumber
        result.textContent = pullTest(runtime.compiled, fixture.value, target.value, force, env)
      },
      pull,
    )
  }
  $('hint').textContent = trial
    ? 'W power   A/D steer   ↑/↓ pitch   Space brake   ' +
      (trial.rig.lifts.length ? 'E lift   Q lower   ' : '') +
      (trial.field ? 'H view   ' : '') +
      'Esc stop'
    : (runtime.engines.length && !stand ? 'Hold S to crank   ·   ' : '') + 'Click a part to probe it   ·   X to see inside   ·   Esc stop'
  probe()
}
const fixed = (v: number, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—')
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
        '\n' + (lift.stroke * 1000).toFixed(0) + ' mm   ' + (lift.connected ? lift.pressure.toFixed(2) + ' MPa' : 'Uncoupled')
    $('gauges').textContent = status.textContent.trim()
  }
  for (const g of gauges) {
    const { run, engine } = g
    const temp = (path?: string) => (path ? runtime.state.temp.get(path) : undefined)
    g.speed.replaceChildren(Math.round(run.rpm).toLocaleString('en-US'))
    el('small', 'rpm', g.speed)
    g.symptom.textContent = run.symptom
    g.symptom.classList.toggle('fault', /seized|struck|won’t|no |stalled|lumpy|blowing|misfir|nothing/i.test(run.symptom))
    g.set('Torque', fixed(Math.max(0, run.torqueNm), 1) + ' N·m')
    g.set('Power', run.powerW >= 1000 ? fixed(run.powerW / 1000, 2) + ' kW' : fixed(Math.max(0, run.powerW)) + ' W')
    g.set('Fuel', fixed(run.flowLph, 2) + ' L/h')
    g.set('Head', fixed(temp(engine.cylinders[0]?.head) ?? NaN) + ' °C')
    g.set('Barrel', fixed(temp(engine.cylinders[0]?.barrel) ?? NaN) + ' °C')
    g.set('Throttle', fixed(run.opening * 100) + ' %')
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
    : 'Click a part'
  if (runtime.failures.length) message(runtime.failures.map((f) => f.part + ' · ' + f.cause).join(' / '), true)
}
function changeList(parts: boolean) {
  catalog = parts
  search.value = ''
  if (parts) drawer(true)
  list()
  $('list').scrollTop = 0
}
function drawer(on = !prefs.parts) {
  prefs.parts = on
  document.body.classList.toggle('parts-closed', !on)
  $('drawer').ariaPressed = String(on)
  keep()
}
function xray(on = !prefs.xray, remember = true) {
  if (remember) prefs.xray = on
  view.xray(on)
  $('xray').ariaPressed = String(on)
  keep()
}
let sequence = 0,
  loading = 0
function toggleFull() {
  if (trial?.field && playing) document.body.classList.toggle('full')
}
function lock(locked: boolean) {
  for (const id of ['drawing', 'import', 'course', 'stock', 'undo', 'redo', 'translate', 'rotate', 'select', 'valley', 'save'])
    ($(id) as HTMLButtonElement).disabled = locked
  view.editable(!locked)
}
async function fieldRun() {
  const ticket = (loading = ++sequence)
  lock(true)
  select([])
  heading('Valley', 'Field run')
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
  // Engines on the stand start with the ignition on and the shop's fuel can; the starter is yours.
  for (const run of machine.state.engines) run.on = true
  runtime = machine
  testing = playing = true
  document.body.classList.add('testing')
  keys.clear()
  $('run').textContent = '■ Stop'
  lock(true)
  changeList(false)
  view.build(a, runtime.compiled, true, trial)
  if (machine.engines.length && !trial) xray(true, false)
  select(ids.length ? [ids[0]] : [])
  const problem = runtime.compiled.issues.find((i) => i.severity === 'error')?.message ?? runtime.model.issues[0]
  if (typeof drive === 'string') message(drive, true)
  else if (problem) message(problem, true)
  else
    message(
      trial
        ? (field ? (course === 'water' ? 'Loon Lake' : 'Spruce Creek') + '   /   Field run' : 'Proving ground') +
            '   ·   W closes the switches.'
        : machine.engines.length && !stand
          ? 'On the stand   ·   hold S or the Crank button to turn it over'
          : 'Bench running   ·   click a part to read it',
    )
}
function stop() {
  loading = 0
  document.body.classList.remove('full', 'testing')
  trial?.dispose()
  trial = undefined
  stand = undefined
  gauges = []
  cranking = false
  testing = playing = false
  $('run').textContent = '▶ Test'
  lock(false)
  refresh(true)
  xray(prefs.xray, false)
}

// ── saving, without dialogs ──
/** An inline name and a Save button that asks once more, in place, before replacing a drawing. */
function nameAndSave(label: string, initial: string, save: (name: string) => void, parent = panel) {
  const box = el('form', '', parent)
  box.className = 'row'
  const name = el('input', '', box)
  name.value = initial
  name.ariaLabel = label + ' name'
  const go = el('button', label, box)
  let confirming = ''
  box.onsubmit = (e) => {
    e.preventDefault()
    guard(() => {
      const n = name.value.trim()
      if (!n) throw Error('Name the drawing first')
      if (slots.has(n) && confirming !== n) {
        confirming = n
        go.textContent = 'Replace ' + n + '?'
        return
      }
      save(n)
      go.textContent = label
      confirming = ''
    })
  }
}
function store(d: E.Assembly, name: string) {
  if (!E.compileAssembly(d).parts.length) throw Error('Add a component before saving')
  slots.set(name, { ...d, name })
  drawings()
  remember()
  list()
  message('Saved ' + name)
}
const menu = $('file-menu') as HTMLDetailsElement
const saveName = $('save-name') as HTMLInputElement
let replacing = ''
menu.ontoggle = () => {
  if (!menu.open) return
  saveName.value = a.name
  replacing = ''
  $('save').textContent = 'Save'
}
;($('save-form') as HTMLFormElement).onsubmit = (e) => {
  e.preventDefault()
  guard(() => {
    const name = saveName.value.trim()
    if (!name) throw Error('Name the drawing first')
    if (slots.has(name) && replacing !== name) {
      replacing = name
      $('save').textContent = 'Replace?'
      return
    }
    store(a, name)
    menu.open = false
  })
}
document.addEventListener('pointerdown', (e) => {
  if (menu.open && !menu.contains(e.target as Node)) menu.open = false
})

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
click('drawer', () => drawer())
click('xray', () => xray())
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
  menu.open = false
})
const file = $('file') as HTMLInputElement
click('import', () => {
  menu.open = false
  file.click()
})
file.onchange = async () => {
  const f = file.files?.[0]
  if (!f) return
  file.value = ''
  if (f.size > 500000) return message('Drawing exceeds 500 kB', true)
  try {
    load(E.deserializeAssembly(await f.text()))
  } catch (e) {
    message(String(e), true)
  }
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return testing || loading ? stop() : select([])
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
    e.preventDefault()
    menu.open = true
    saveName.focus()
    saveName.select()
    return
  }
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
  keys.add(e.code)
  if (!e.repeat && e.code === 'KeyH') toggleFull()
  if (!e.repeat && e.code === 'KeyX') xray()
  if (testing && e.code === 'Space') e.preventDefault()
  if (e.code === 'KeyF') view.frame(ids[0])
  if (!testing && (e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
    e.preventDefault()
    select(a.nodes.map((n) => n.id))
  }
  if (!testing && (e.code === 'Delete' || e.code === 'Backspace') && ids.length)
    guard(() => edit(ids.reduce((next, id) => E.removeNode(next, id), a)))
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
  cranking = false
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
    if (!stand) for (const run of runtime.state.engines) run.crank = cranking || keys.has('KeyS')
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
drawer(prefs.parts)
refresh(true)
xray(prefs.xray, false)
requestAnimationFrame(loop)
