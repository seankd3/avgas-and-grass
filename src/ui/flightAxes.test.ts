import { expect, it } from 'vitest'
import { FlightAxes } from './flightAxes'
import type { Choice } from './settings'

function bench() {
  let saved = ''
  const store = { getItem: () => saved, setItem: (_: string, v: string) => { saved = v }, removeItem() {} }
  const rig = new FlightAxes(store)
  const stick = { id: 'Stick', mapping: '' as const, connected: true, axes: [0.1, -0.12, 0] }
  const pedals = { id: 'Pedals', mapping: '' as const, connected: true, axes: [0, 1, 1] }
  const xbox = { id: 'Xbox', mapping: 'standard' as const, connected: true, axes: [0, 0] }
  const pads = [stick, null, xbox, pedals]
  const read = () => rig.read(pads)
  read()
  let rows: Choice[] = [], copy = ''
  rig.menu((_, text, choices) => { rows = choices; copy = text }, () => {})
  function choose(text: string) {
    read()
    const row = rows.find(r => r[0].startsWith(text))
    expect(row, text).toBeDefined()
    row![1]()
  }
  const assign = (label: string) => { choose(label); choose('Set start') }
  return { rig, stick, pedals, xbox, pads, read, store, choose, assign, get note() { return copy } }
}

it('maps asymmetric reversed axes, ignores Xbox movement and keeps controls across reloads and USB slot changes', () => {
  const { rig, assign, choose, stick, pedals, xbox, store, read } = bench()
  assign('Pitch')
  stick.axes[1] = -0.8
  xbox.axes[0] = 1
  choose('Capture position')
  stick.axes[1] = 0.95
  choose('Capture opposite')
  read()
  expect(rig.input.pitch).toBe(-1)
  stick.axes[1] = -0.13
  read()
  expect(rig.input.pitch).toBe(0)
  assign('Left brake')
  pedals.axes[1] = -1
  choose('Capture position')
  const reload = new FlightAxes(store)
  stick.axes[1] = -0.9
  reload.read([pedals, stick])
  expect(reload.input).toEqual({ pitch: 1, brakeLeft: 1 })
  expect(reload.read([pedals])).toBe(true)
  expect(reload.input).toEqual({ brakeLeft: 1 })
  expect(reload.read([pedals])).toBe(false)
  expect(reload.read([pedals, { ...pedals }])).toBe(true)
  expect(reload.input).toEqual({})
})

it('waits to match the simulated throttle on load, release and reconnect', () => {
  const { rig, assign, choose, stick, read } = bench()
  stick.axes[2] = -1
  assign('Throttle')
  stick.axes[2] = 1
  choose('Capture position')
  read()
  expect(rig.throttle(0.4)).toBeUndefined()
  stick.axes[2] = -1
  read()
  expect(rig.throttle(0.4)).toBe(0)
  rig.releaseThrottle()
  expect(rig.throttle(0.3)).toBeUndefined()
  stick.axes[2] = 1
  read()
  expect(rig.throttle(0.3)).toBe(1)
  rig.read([])
  read()
  expect(rig.throttle(0.7)).toBeUndefined()
  choose('Throttle')
  choose('Unassign')
  read()
  expect(rig.input.throttle).toBeUndefined()
})

it('refuses ambiguous movement, duplicate assignments and broken endpoints', () => {
  const d = bench()
  d.assign('Roll')
  d.stick.axes[0] = d.stick.axes[1] = 1
  d.choose('Capture position')
  expect(d.note).toContain('exactly one')
  d.stick.axes[0] = 0
  d.assign('Roll')
  d.stick.axes[0] = 1
  d.choose('Capture position')
  d.stick.axes[0] = 0.5
  d.choose('Capture opposite')
  expect(d.note).toContain('opposite sides')
  d.stick.axes[0] = 0
  d.assign('Roll')
  d.stick.axes[0] = 1
  d.choose('Capture position')
  d.stick.axes[0] = -1
  d.choose('Capture opposite')
  d.assign('Right brake')
  d.stick.axes[0] = 1
  d.choose('Capture position')
  expect(d.note).toContain('Already assigned')
  d.read()
  expect(d.rig.input).toEqual({ roll: 1 })
})
