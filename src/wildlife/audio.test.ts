import { expect, it } from 'vitest'
import { fakeAudio } from '../../tests/fake-audio'
import type { Ear } from '../audio/point'
import { calls } from './audio'

function setup() {
  const fake = fakeAudio(), ctx = fake.ctx as unknown as AudioContext
  const out = ctx.createGain()
  const ear: Ear = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, cabin: false }
  const last = (param: string) => fake.calls.filter((c) => c.param === param).at(-1)!.args[0]
  return { ctx, out, ear, voices: calls(), last }
}
const at = (x: number, z: number) => ({ x, y: 0, z })

it('lets a bear interrupt a sky full of ravens, and no raven interrupt a bear', () => {
  const { ctx, out, ear, voices } = setup()
  for (let i = 0; i < 4; i++) voices.play(ctx, out, 'croak', at(20 + i, 0), false, ear)
  voices.play(ctx, out, 'croak', at(90, 0), false, ear)
  expect(voices.playing).toEqual(['croak', 'croak', 'croak', 'croak'])
  voices.play(ctx, out, 'roar', at(60, 0), true, ear)
  expect(voices.playing).toHaveLength(4)
  expect(voices.playing).toContain('roar')
  for (let i = 0; i < 9; i++) voices.play(ctx, out, 'croak', at(1, 0), false, ear)
  expect(voices.playing).toContain('roar')
  // A closer croak still takes the place of a farther one.
  expect(voices.playing).toHaveLength(4)
})

it('follows the animal and the turning head, and dulls with distance', () => {
  const { ctx, out, ear, voices, last } = setup()
  const bear = at(0, 10)
  voices.play(ctx, out, 'roar', bear, true, ear)
  // Looking down -z with the bear behind.
  expect(last('positionZ')).toBeCloseTo(10)
  const near = last('frequency'), loud = last('gain')
  ear.quaternion = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }
  voices.update(ear)
  expect(Math.abs(last('positionX'))).toBeCloseTo(10)
  expect(last('positionZ')).toBeCloseTo(0)
  bear.z = 120
  voices.update(ear)
  expect(last('frequency')).toBeLessThan(near / 2)
  expect(last('gain')).toBeLessThan(loud / 4)
})

it('leaves out what is too far to hear', () => {
  const { ctx, out, ear, voices } = setup()
  voices.play(ctx, out, 'grunt', at(200, 0), false, ear)
  expect(voices.playing).toEqual([])
  voices.play(ctx, out, 'roar', at(200, 0), true, ear)
  expect(voices.playing).toEqual(['roar'])
})
