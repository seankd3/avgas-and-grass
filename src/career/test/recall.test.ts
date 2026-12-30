import { expect, it } from 'vitest'
import { recall } from '../recall'
import type { Memory } from '../model'

const now = 40 * 1440
const m = (scenario: string, daysAgo: number, place = 'tamarack', saved = true): Memory => ({ at: now - daysAgo * 1440, scenario, saved, text: '', place })
const top = (list: Memory[], o: Partial<Parameters<typeof recall>[1]> = {}) => recall(list, { minutes: now, how: 'radio', ...o })[0]

it('puts a child saved a week ago ahead of a load of traps yesterday', () => {
  expect(top([m('freeze-up', 1), m('pass-antibiotics', 5)])).toMatchObject({ speaker: 'agnes', memory: { scenario: 'pass-antibiotics' } })
})
it('lets the fresher of two equal rescues win', () => {
  expect(top([m('antibiotics', 9), m('pass-antibiotics', 2)]).memory.scenario).toBe('pass-antibiotics')
  expect(top([m('pass-antibiotics', 9), m('antibiotics', 2)]).memory.scenario).toBe('antibiotics')
})
it('brings up what happened here', () => {
  const list = [m('overdue-hunters', 3, 'split-tail'), m('elt-downed-cub', 2.5, 'cape-seal')]
  expect(top(list, { place: 'split-tail' }).memory.place).toBe('split-tail')
  expect(top(list, { place: 'cape-seal' }).memory.place).toBe('cape-seal')
})
it('has each person tell only their own, once', () => {
  const list = [m('pass-antibiotics', 2), m('fish-camp-medevac', 1, 'split-tail')]
  const joe = top(list, { how: 'person', speakers: ['joe'] })
  expect(joe.memory.scenario).toBe('fish-camp-medevac')
  expect(top(list, { how: 'person', speakers: ['joe'], heard: new Set([joe.key]) })).toBeUndefined()
  expect(top(list, { how: 'person', speakers: ['bev'] })).toBeUndefined()
})
it('stays quiet about failures, routine freight and what only just happened', () => {
  expect(top([m('pass-antibiotics', 2, 'tamarack', false), { ...m('wo4', 2), kind: 'freight' }, m('fish-camp-medevac', 0.1)])).toBeUndefined()
})
