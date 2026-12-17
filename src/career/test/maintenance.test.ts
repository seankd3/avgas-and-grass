import { describe, expect, it } from 'vitest'
import { delivered, drumDose, squawks, workOrder, type Condition } from '../economy'
import * as machine from '../machine'
import { Career, freshState } from '../model'
import { squawkSheet, systemsNotes } from '../paper'
import { load, migrate, save, saveKey } from '../save'
import { createSystems, healthy, type SystemsWear } from '../../systems'
import { flat, places } from './fixtures'

class Memory implements Storage {
  data = new Map<string, string>()
  get length() {
    return this.data.size
  }
  clear() {
    this.data.clear()
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
}

const make = (seed = 7) => new Career(places, freshState(seed), { altitude: flat, story: false })
// Every system worn enough to show: fouled plugs (leaded on the left), a glazed belt, a sulfated
// battery, water in the sumps and a part-blocked screen.
const worn = (): SystemsWear => ({
  plugs: { left: { carbon: 0.3, lead: 0.2 }, right: { carbon: 0.25, lead: 0 } },
  belt: 0.6,
  battery: 0.5,
  water: 0.04,
  filter: 0.3,
  hours: 812,
})
const jobs = ['plugs', 'alternator', 'battery', 'fuel-sump', 'fuel-filter'] as const

describe('systems wear in the save', () => {
  it('round-trips the wear through a save', () => {
    const store = new Memory()
    const c = make()
    c.state.plane = { ...c.state.plane, wear: worn() }
    expect(save(store, c.state)).toBe(true)
    const back = load(store, 99)
    expect(back.note).toBe('loaded')
    expect(back.state.plane.wear).toEqual(worn())
  })
  it('loads a version 3 save from before wear was kept as a healthy machine', () => {
    const old = JSON.parse(JSON.stringify(freshState(4)))
    delete old.plane.wear
    const store = new Memory()
    store.setItem(saveKey, JSON.stringify(old))
    const back = load(store, 4)
    expect(back.note).toBe('loaded')
    expect(back.state.version).toBe(3)
    expect(back.state.plane.wear).toEqual(healthy())
    expect(back.state.plane.airframe).toBe(old.plane.airframe)
  })
  it('reads malformed wear back as new, field by field', () => {
    const old = JSON.parse(JSON.stringify(freshState(4)))
    old.plane.wear = { belt: 'slipping', battery: 0.4, water: -3, plugs: null }
    const s = migrate(old, 4)
    expect(s.plane.wear).toEqual({ ...healthy(), battery: 0.4 })
  })
  it('starts each new career with its own healthy machine', () => {
    const a = freshState(1),
      b = freshState(2)
    expect(a.plane.wear).toEqual(healthy())
    expect(a.plane.wear).not.toBe(b.plane.wear)
    expect(a.plane.wear).not.toBe(delivered.wear)
  })
})

describe("Hank's squawk sheet", () => {
  it('lists every diagnosed system and nothing on a healthy one', () => {
    expect(squawks(delivered)).toEqual([])
    const plane: Condition = { ...delivered, wear: worn() }
    const due = squawks(plane)
    for (const j of jobs) expect(due).toContain(j)
    const notes = systemsNotes(plane.wear, 5)
    expect(notes.plugs).toMatch(/^Mag drop L \d+ R \d+ rpm, leaded, pull them$/)
    expect(notes.alternator).toMatch(/Belt/)
    expect(notes.battery).toMatch(/^Holds 6\d%, (\d+\.\d V cranking|starter only clicks)$/)
    expect(notes['fuel-sump']).toBe('40 cc water in the sumps')
    expect(notes['fuel-filter']).toMatch(/^Screen 30% blocked, passes \d+ L\/h$/)
    expect(systemsNotes(healthy(), 5)).toEqual({})
  })
  it('notes water past the gascolator', () => {
    expect(systemsNotes({ ...healthy(), water: 0.25 }, 5)['fuel-sump']).toBe('250 cc water in the sumps, past the gascolator')
  })
  it('prices systems work at shop rates, and nothing when it is in order', () => {
    const plane: Condition = { ...delivered, wear: worn() }
    expect(workOrder(plane, 'battery')).toEqual({ cost: 213, hours: 1 })
    expect(workOrder(plane, 'fuel-sump')).toEqual({ cost: 24, hours: 0.5 })
    for (const j of jobs) expect(workOrder(delivered, j)).toEqual({ cost: 0, hours: 0 })
    // The 100-hour bills the parts of what it finds; on a healthy machine it is the plain inspection.
    const inspection = { ...plane, sinceInspection: 104 }
    expect(workOrder({ ...inspection, wear: healthy() }, 'inspection').cost).toBe(660)
    expect(workOrder(inspection, 'inspection').cost).toBe(660 + 24 + 38 + 165 + 0 + 6)
  })
  it('clears each job, charging money, taking time and leaving the rest', () => {
    const c = make()
    c.state.plane = { ...c.state.plane, wear: worn() }
    for (const j of jobs) {
      const before = c.state.plane.wear
      const m = c.money,
        t = c.state.minutes
      expect(c.repair(j)).toBe(true)
      expect(c.state.plane.wear).not.toBe(before)
      expect(squawks(c.state.plane)).not.toContain(j)
      expect(c.money).toBeLessThan(m)
      expect(c.state.minutes).toBeGreaterThan(t)
      expect(c.repair(j)).toBe(false)
    }
    expect(c.state.plane.wear).toEqual({ ...healthy(), hours: 812 })
    expect(c.state.ledger.at(-1)?.memo).toMatch(/^Hank: gascolator screen cleaned/)
  })
  it('services every worn system at the 100-hour', () => {
    const c = make()
    c.state.plane = { ...c.state.plane, sinceInspection: 104, wear: worn() }
    const m = c.money
    expect(c.repair('inspection')).toBe(true)
    expect(c.money).toBe(m - (660 + 233))
    expect(c.state.plane.sinceInspection).toBe(0)
    expect(squawks(c.state.plane)).toEqual([])
  })
  it('services the live machine with the career, battery charge and line water too', () => {
    const c = make()
    const systems = createSystems()
    systems.wear = worn()
    systems.electrics.charge = 1
    systems.fuel.water = 0.05
    expect(squawks(c.state.plane)).toEqual([])
    expect(machine.repair(c, 'battery', systems)).toBe(true)
    expect(systems.wear.battery).toBe(0)
    expect(systems.electrics.charge).toBeGreaterThan(100)
    expect(c.state.plane.wear).toEqual(systems.wear)
    // The squawk sheet's top line is what the career sees on the live machine.
    machine.pull(c, systems)
    expect(squawks(c.state.plane)).toEqual(expect.arrayContaining(['plugs', 'alternator', 'fuel-sump', 'fuel-filter']))
    c.state.plane = { ...c.state.plane, sinceInspection: 104 }
    expect(machine.repair(c, 'inspection', systems)).toBe(true)
    expect(systems.wear).toEqual({ ...healthy(), hours: 812 })
    expect(systems.fuel.water).toBe(0)
    expect(c.state.plane.wear).toEqual(systems.wear)
    // Airframe work leaves the machine alone.
    systems.wear.belt = 0.4
    c.state.plane = { ...c.state.plane, gear: 0.5 }
    expect(machine.repair(c, 'gear', systems)).toBe(true)
    expect(systems.wear.belt).toBe(0.4)
  })
  it('puts a loaded career on the machine and saves what the flight wore', () => {
    const c = make()
    c.state.plane = { ...c.state.plane, wear: worn() }
    const systems = createSystems()
    machine.push(c, systems)
    expect(systems.wear).toEqual(worn())
    expect(systems.wear).not.toBe(c.state.plane.wear)
    systems.wear.belt = 0.9
    expect(c.state.plane.wear.belt).toBe(0.6)
    machine.pull(c, systems)
    expect(c.state.plane.wear.belt).toBe(0.9)
  })
})

describe('drum fuel', () => {
  it("comes clean from Hank's drums and brings water and dirt from the bush", () => {
    const c = make()
    const systems = createSystems()
    machine.push(c, systems)
    machine.refuel(c, 60, 'spruce-creek', systems)
    expect(systems.wear).toEqual(healthy())
    machine.refuel(c, 60, 'nikolai-village', systems)
    expect(systems.wear.water).toBeCloseTo(0.024)
    expect(systems.wear.filter).toBeCloseTo(0.03)
    expect(c.state.plane.wear).toEqual(systems.wear)
    // One fill shows in the sump; it takes several before water gets past the gascolator.
    expect(squawks(c.state.plane)).toEqual(['fuel-sump'])
    machine.refuel(c, 60, 'kettle-river-lodge', systems)
    expect(systems.wear.water).toBeCloseTo(0.048)
    expect(squawks(c.state.plane)).toEqual(['fuel-sump', 'fuel-filter'])
    expect(systemsNotes(c.state.plane.wear, 10)['fuel-sump']).toBe('48 cc water in the sumps')
  })
  it('doses in proportion to the litres, and nothing where no fuel is sold', () => {
    expect(drumDose('village', 30)).toEqual({ water: 0.012, sediment: 0.015 })
    expect(drumDose('base', 200)).toEqual({ water: 0, sediment: 0 })
    const c = make()
    expect(c.refuel(40, 'caribou-bench-mine')).toBe(0)
    expect(c.state.plane.wear).toEqual(healthy())
    // Without a live machine the career's own record takes the dose.
    c.refuel(50, 'nikolai-village')
    expect(c.state.plane.wear.water).toBeCloseTo(0.02)
  })
})

describe('Pass 1 regressions: annual priority, live charge/line water, persistence and sheet layout', () => {
  it('prioritizes the 100-hour annual ahead of individual systems jobs so signing once gets the annual rate', () => {
    const c = make()
    const systems = createSystems()
    systems.wear = worn()
    c.state.plane = { ...c.state.plane, sinceInspection: 104 }
    machine.pull(c, systems)
    const due = squawks(c.state.plane)
    expect(due[0]).toBe('inspection')
    const moneyBefore = c.money
    const minBefore = c.state.minutes
    expect(machine.repair(c, due[0], systems)).toBe(true)
    expect(moneyBefore - c.money).toBe(660 + 233)
    expect(c.state.minutes - minBefore).toBe(5 * 60)
    expect(squawks(c.state.plane)).toEqual([])
  })

  it('does not bill replacement battery parts for sub-threshold micro-sulfation', () => {
    const plane: Condition = {
      ...delivered,
      sinceInspection: 104,
      wear: { ...healthy(), battery: 7.38e-9 },
    }
    expect(squawks(plane)).toEqual(['inspection'])
    expect(workOrder(plane, 'inspection')).toEqual({ cost: 660, hours: 5 })
  })

  it('diagnoses and services a discharged healthy battery and line-only water', () => {
    const c = make()
    const systems = createSystems()
    systems.electrics.charge = 37.98
    systems.fuel.water = 0.02
    machine.pull(c, systems)
    const due = squawks(c.state.plane)
    expect(due).toContain('battery')
    expect(due).toContain('fuel-sump')
    const notes = systemsNotes(c.state.plane.wear, -10, { charge: c.state.plane.charge, line: c.state.plane.lineWater })
    expect(notes.battery).toMatch(/Discharged.*starter only clicks/)
    expect(notes['fuel-sump']).toBe('20 cc water in the sumps, past the gascolator')
    // Charging a healthy flat battery is labor only ($48), not a $165 replacement.
    expect(workOrder(c.state.plane, 'battery')).toEqual({ cost: 48, hours: 1 })
    expect(machine.repair(c, 'battery', systems)).toBe(true)
    expect(c.state.ledger.at(-1)?.memo).toBe('Hank: battery charged on the shop charger')
    expect(systems.electrics.charge).toBeGreaterThan(200)
    expect(machine.repair(c, 'fuel-sump', systems)).toBe(true)
    expect(systems.fuel.water).toBe(0)
    expect(squawks(c.state.plane)).toEqual([])
  })

  it('persists fuel-line water and battery charge across reload and clears both on career reset', () => {
    const store = new Memory()
    const c = make()
    const systems = createSystems()
    systems.fuel.water = 0.02
    systems.electrics.charge = 37.98
    machine.pull(c, systems)
    expect(save(store, c.state)).toBe(true)

    const loaded = new Career(places, load(store, 99).state, { altitude: flat, story: false })
    const freshSys = createSystems()
    machine.push(loaded, freshSys)
    expect(freshSys.fuel.water).toBeCloseTo(0.02)
    expect(freshSys.electrics.charge).toBeCloseTo(37.98)

    // Career reset delivers a clean plane with dry fuel line and full battery.
    const resetCareer = new Career(places, freshState(100), { altitude: flat, story: false })
    machine.push(resetCareer, freshSys)
    expect(freshSys.fuel.water).toBe(0)
    expect(freshSys.electrics.charge).toBeGreaterThan(200)
  })

  it('persists wing tank fuel across reload, respects longRange tip tank capacity, and resets on new career', () => {
    const store = new Memory()
    const c = make()
    const systems = createSystems()
    systems.fuel.left = 18.5
    systems.fuel.right = 42.25
    machine.pull(c, systems)
    expect(c.state.plane.fuel).toEqual([18.5, 42.25])
    expect(c.state.fuelL).toBeCloseTo(60.75)
    expect(save(store, c.state)).toBe(true)

    const loaded = new Career(places, load(store, 99).state, { altitude: flat, story: false })
    const freshSys = createSystems()
    machine.push(loaded, freshSys)
    expect(freshSys.fuel.left).toBeCloseTo(18.5)
    expect(freshSys.fuel.right).toBeCloseTo(42.25)

    // Long-range tip tanks expand per-wing limit to 94.5 L (189 L total).
    loaded.state.upgrades.push('longRange')
    freshSys.fuel.left = 90
    freshSys.fuel.right = 94.5
    machine.pull(loaded, freshSys)
    expect(save(store, loaded.state)).toBe(true)
    const lrLoaded = new Career(places, load(store, 99).state, { altitude: flat, story: false })
    const lrSys = createSystems()
    machine.push(lrLoaded, lrSys)
    expect(lrSys.fuel.left).toBeCloseTo(90)
    expect(lrSys.fuel.right).toBeCloseTo(94.5)

    // Career reset restores fresh starting fuel.
    const resetCareer = new Career(places, freshState(100), { altitude: flat, story: false })
    machine.push(resetCareer, lrSys)
    expect(lrSys.fuel.left + lrSys.fuel.right).toBeCloseTo(resetCareer.state.fuelL)
  })

  it('keeps crowded squawk sheet entries and overflow clear of the signature and prints 1.5 hrs', () => {
    const c = make()
    c.state.plane = { ...c.state.plane, airframe: 0.7, gear: 0.6, prop: 0.7, wear: worn() }
    const calls: { text: string; y: number }[] = []
    let tx = 0, ty = 0
    const ctx = {
      canvas: { width: 512, height: 704 },
      fillStyle: '',
      strokeStyle: '',
      font: '',
      lineWidth: 1,
      createRadialGradient() { return { addColorStop() {} } },
      save() {},
      restore() {},
      translate(x: number, y: number) { tx += x; ty += y },
      rotate() {},
      fillRect() {},
      strokeRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      fillText(t: string, _x: number, y: number) {
        calls.push({ text: String(t), y: y + ty })
      },
      measureText(t: string) { return { width: t.length * 8 } },
    } as unknown as CanvasRenderingContext2D
    const savedTranslate = ctx.translate
    ctx.save = () => { (ctx as any)._s = [tx, ty] }
    ctx.restore = () => { const s = (ctx as any)._s; if (s) [tx, ty] = s }
    void savedTranslate
    squawkSheet(ctx, c)
    const sig = calls.find((x) => x.text.includes('Sign here'))!
    expect(sig).toBeDefined()
    const body = calls.filter((x) => x !== sig && x.y > 340)
    expect(Math.max(...body.map((x) => x.y))).toBeLessThanOrEqual(sig.y - 24)
    expect(body.some((x) => x.text.includes('+ ') && x.text.includes('more'))).toBe(true)

    // Verify 1.5-hour formatting on plugs.
    calls.length = 0
    tx = ty = 0
    c.state.plane = { ...delivered, wear: { ...healthy(), plugs: worn().plugs } }
    squawkSheet(ctx, c)
    expect(calls.some((x) => x.text.includes('SPARK PLUGS') && x.text.includes('1.5 hrs'))).toBe(true)
  })

  it('refuses to debit a stale squawk quote until Hank redraws the sheet, and resets live charge/line water via career.reset()', async () => {
    const T = await import('three')
    const { createCareer } = await import('../index')
    const { strips } = await import('../../land')
    const stubCanvas = () => {
      const canvas = { width: 512, height: 704 }
      const base: Record<string | symbol, any> = {
        canvas,
        createRadialGradient: () => ({ addColorStop() {} }),
        createLinearGradient: () => ({ addColorStop() {} }),
        measureText: (t: string) => ({ width: String(t).length * 8 }),
      }
      const ctx = new Proxy(base, { get: (t, p) => (p in t ? t[p] : () => {}) })
      return Object.assign(canvas, { getContext: () => ctx })
    }
    const prevDoc = globalThis.document
    const prevAdd = (globalThis as any).addEventListener
    const prevRem = (globalThis as any).removeEventListener
    ;(globalThis as any).document = { createElement: () => stubCanvas() }
    ;(globalThis as any).addEventListener = () => {}
    ;(globalThis as any).removeEventListener = () => {}
    try {
      const store = new Memory()
      const seedState = freshState(7)
      seedState.plane.sinceInspection = 104
      save(store, seedState)
      const systems = createSystems()
      const scene = new T.Scene()
      const api = createCareer(scene, { strips, altitude: flat, storage: store, machine: systems })
      const base = strips[0]
      const officeGroup = scene.getObjectByName('career-office')!
      officeGroup.updateMatrixWorld(true)
      let squawkMesh: InstanceType<typeof T.Mesh> | undefined
      officeGroup.traverse((o) => {
        if (
          o instanceof T.Mesh &&
          o.geometry instanceof T.PlaneGeometry &&
          Math.abs((o.geometry.parameters as any).width - 0.2) < 0.01 &&
          Math.abs((o.geometry.parameters as any).height - 0.275) < 0.01
        )
          squawkMesh = o
      })
      const targetPos = new T.Vector3()
      const targetQuat = new T.Quaternion()
      squawkMesh!.getWorldPosition(targetPos)
      squawkMesh!.getWorldQuaternion(targetQuat)
      const normal = new T.Vector3(0, 0, 1).applyQuaternion(targetQuat)
      const cam = new T.PerspectiveCamera(70, 1, 0.1, 100)
      cam.position.copy(targetPos).addScaledVector(normal, 1.0)
      cam.lookAt(targetPos)
      cam.updateMatrixWorld(true)
      const world = {
        mode: 'walk' as const,
        plane: { x: base.x, y: base.y, z: base.z, heading: 0, speed: 0, ground: true, crash: '', gear: 'tundra' as const, touchdown: 0, throttle: 0, agl: 0 },
        camera: cam,
        eye: cam.position.clone(),
      }
      // Frame 1 paints the corkboard ($660 inspection); frame 2 hovers the squawk sheet.
      api.update(0.1, world)
      api.update(0.1, world)
      const startMoney = api.money()
      // Before the 2-second redraw fires, battery sulfation crosses 0.05 (raising inspection to $825).
      systems.wear.battery = 0.06
      const first = api.interact()
      expect(first).toMatch(/updated the squawk sheet/i)
      expect(api.money()).toBe(startMoney)
      // Signing again accepts the updated $825 quote.
      expect(api.interact()).toBeNull()
      expect(startMoney - api.money()).toBe(825)

      // Actual career.reset() clears live fuel-line water and restores full battery charge.
      systems.fuel.water = 0.02
      systems.electrics.charge = 37.98
      api.reset(123)
      expect(systems.fuel.water).toBe(0)
      expect(systems.electrics.charge).toBeGreaterThan(200)
      api.dispose()
    } finally {
      ;(globalThis as any).document = prevDoc
      ;(globalThis as any).addEventListener = prevAdd
      ;(globalThis as any).removeEventListener = prevRem
    }
  })
})
