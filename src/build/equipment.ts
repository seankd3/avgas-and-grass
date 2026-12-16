// The field and the drawing bench quote the same work, including nested kits.
// Prices, packed sizes and machine ratings are game balance values.
import * as E from '../engineering'

export const equipment = {
  bench: {
    name: 'Folding workbench',
    kg: 14,
    m3: 0.055,
    price: 65,
    watts: 0,
    use: 'Assembly and stock cuts',
  },
  generator: { name: 'Generator', kg: 27, m3: 0.105, price: 270, watts: -1500, use: '1.5 kW supply' },
  drill: { name: 'Drill press', kg: 21, m3: 0.07, price: 125, watts: 450, use: 'Custom plate bores' },
  welder: { name: 'Welder', kg: 22, m3: 0.055, price: 185, watts: 2100, use: 'Fixed metal frames' },
  lathe: { name: 'Bench lathe', kg: 46, m3: 0.14, price: 375, watts: 750, use: 'Shafts and bushings' },
  mill: {
    name: 'Milling machine',
    kg: 64,
    m3: 0.17,
    price: 495,
    watts: 1200,
    use: 'Gears and linear guides',
  },
  hoist: { name: 'Engine hoist', kg: 39, m3: 0.12, price: 160, watts: 0, use: 'Parts over 25 kg' },
  press: { name: 'Hydraulic press', kg: 43, m3: 0.11, price: 220, watts: 0, use: 'Bearing and pulley fits' },
}
export type Tool = keyof typeof equipment
export const tools = Object.keys(equipment) as Tool[]
export const toolId = (tool: Tool) => 'outfit:' + tool
export const machineType = (id: string) => tools.find((t) => toolId(t) === id)
export const stockKg = 25
export const stockPrice = 4

// Work is normalized to seconds at rated spindle power, or joules of ram work
// for a manual stage. The setup allowance and cutting rates compress shop time.
export type Operation = { tool: Tool; work: number }
export function operations(c: E.CompiledAssembly): Operation[] {
  const steps = new Map<Tool, number>()
  function add(t: Tool, work: number) {
    steps.set(t, (steps.get(t) ?? 0) + work)
  }
  for (const { spec: s, massKg } of c.parts) {
    if (massKg > 25) add('hoist', massKg * E.STANDARD_GRAVITY * 0.12)
    const hardness = Math.max(0.4, Math.min(2.5, E.material(s.material).yieldMPa / 250))
    switch (s.type) {
      case 'sheet-plate':
        for (const p of s.ports)
          if (p.id.startsWith('drill-')) {
            const volume = Math.PI * ((p.boltDiameterMm ?? 6) / 2) ** 2 * (p.thicknessMm ?? 4)
            add('drill', 1.2 + (hardness * volume) / 80)
          }
        break
      case 'shaft':
      case 'bushing':
        add('lathe', 3 + hardness * Math.sqrt(massKg) * 2)
        break
      case 'spur-gear':
      case 'linear-rail':
      case 'linear-carriage':
        add('mill', 4 + hardness * Math.sqrt(massKg) * 3)
        break
      case 'ball-bearing':
      case 'pillow-block':
      case 'pulley':
        add('press', 30 + 12 * Math.sqrt(massKg))
        break
    }
  }
  const frame = (path: string) => {
    const { spec } = c.byPath.get(path)!
    return (
      ['square-tube', 'round-tube', 'sheet-plate'].includes(spec.type) &&
      E.material(spec.material).family === 'metal'
    )
  }
  for (const j of c.connections)
    if (j.behavior === 'fixed' && frame(j.a.part) && frame(j.b.part)) add('welder', 3.5)
  return [...steps].map(([tool, work]) => ({ tool, work }))
}

export function requirements(c: E.CompiledAssembly) {
  const needed: Tool[] = ['bench', ...operations(c).map((o) => o.tool)]
  const watts = Math.max(...needed.map((t) => equipment[t].watts))
  return { needed, watts, kg: Math.max(1, Math.ceil(c.massKg)) }
}
export const needsMachining = (job: Job) => job.needed.some((t) => t !== 'bench')
export type Job = ReturnType<typeof requirements>
export function workList({ needed, watts, kg }: Job) {
  return [kg + ' kg stock', ...needed.map((t) => equipment[t].name), ...(watts ? [watts + ' W'] : [])].join(
    ' · ',
  )
}

// These are fixtures, made out of the same solid primitives as the other field
// assemblies. The packed weight above includes the working parts inside the housings.
export function fixture(t: Tool) {
  const b = E.blueprint(equipment[t].name)
  const upright = E.quatFromAxisAngle([0, 0, 1], Math.PI / 2)
  function box(id: string, x: number, y: number, z: number, w: number, h: number, d: number, wood = false) {
    const part = wood
      ? E.lumber({ lengthM: w, depthMm: h * 1000, widthMm: d * 1000 })
      : E.sheetPlate({ widthM: w, thicknessMm: h * 1000, heightM: d, material: 'al-6061-t6' })
    b.part(id, part, [x, y, z])
  }
  function post(id: string, x: number, z: number, h: number, width = 0.045, y = 0) {
    b.part(
      id,
      E.squareTube({ sideMm: width * 1000, wallMm: 2, lengthM: h, material: 'steel-4130' }),
      [x, y + h / 2, z],
      upright,
    )
  }
  if (t === 'bench') {
    for (const i of [-1, 1]) {
      for (const j of [-1, 1]) post('leg' + i + '-' + j, i * 0.55, j * 0.23, 0.8)
      box('plank' + i, 0, 0.82, i * 0.165, 1.38, 0.04, 0.325, true)
      box('rail' + i, 0, 0.25, i * 0.23, 1.14, 0.045, 0.032)
    }
    box('vise', 0.48, 0.9, 0.24, 0.16, 0.12, 0.2)
    box('jaw', 0.48, 0.93, 0.39, 0.16, 0.06, 0.05)
  } else if (t === 'hoist' || t === 'press') {
    const lift = t === 'hoist'
    for (const i of [-1, 1]) {
      box('foot' + i, 0, 0.04, i * 0.35, lift ? 1.45 : 0.7, 0.08, 0.075)
      post('pillar' + i, lift ? -0.6 : 0, i * 0.35, 1.58, 0.075)
    }
    box('bridge', lift ? -0.6 : 0, 1.62, 0, 0.15, 0.14, 0.82)
    if (lift) box('boom', 0, 1.73, 0, 1.52, 0.1, 0.09)
    else box('bed', 0, 0.72, 0, 0.24, 0.11, 0.82)
    post('ram', lift ? 0.67 : 0, 0, 0.45, lift ? 0.022 : 0.1, lift ? 1.24 : 1.14)
  } else if (t === 'generator' || t === 'welder') {
    const w = t === 'welder' ? 0.44 : 0.64
    box('case', 0, 0.14, 0, w, 0.2, 0.38)
    box('cover', 0, 0.31, 0, w, 0.14, 0.38)
    for (const i of [-1, 1]) {
      for (const j of [-1, 1]) post('guard' + i + '-' + j, (i * w) / 2, j * 0.2, 0.46, 0.026)
      box('handle' + i, 0, 0.46, i * 0.2, w + 0.03, 0.03, 0.03)
    }
    for (let i = -2; i <= 2; i++) box('vent' + i, i * 0.047, 0.19, 0.2, 0.02, 0.135, 0.021)
    box('panel', 0, 0.32, 0.2, 0.25, 0.085, 0.02, true)
  } else {
    const lathe = t === 'lathe',
      mill = t === 'mill'
    const w = lathe ? 1 : mill ? 0.66 : 0.41
    box('base', 0, 0.05, 0, w, 0.1, 0.52)
    for (const i of [-1, 1]) post('leg' + i, i * (w / 2 - 0.08), 0, 0.59, 0.11)
    box('table', 0, 0.62, 0, w, 0.09, 0.39, true)
    if (lathe) {
      for (const i of [-1, 1]) box('way' + i, 0, 0.7, i * 0.09, w, 0.06, 0.045)
      for (const i of [-1, 1]) box('head' + i, i * 0.38, 0.81, 0, 0.18, 0.2, 0.26)
      b.part('spindle', E.shaft({ diameterMm: 70, lengthM: 0.4 }), [-0.13, 0.83, 0])
    } else {
      post('column', 0, -0.17, 0.68, mill ? 0.14 : 0.06, 0.66)
      box('head', 0, 1.3, 0, mill ? 0.25 : 0.16, 0.15, 0.52)
      box('slide', 0, 0.87, 0.04, w, 0.05, 0.32)
      post('chuck', 0, 0.15, 0.18, 0.06, 1.05)
      post('bit', 0, 0.15, 0.1, 0.012, 0.95)
    }
  }
  return b.assembly
}
