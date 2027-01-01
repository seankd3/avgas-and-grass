import { expect, it } from 'vitest'
import { compile, hasCompiler, scalars } from '../render/shaderTest'
import { shadowSampling } from '../weather/cloudShadow'
import { air } from '../weather/fog'
import { sampleFront } from '../weather/fronts'
import { dome } from './dome'
import { bows, curves, spans, type Curve } from './optics'

const all = curves()
const angle = (row: keyof typeof spans, i: number) => spans[row][0] + ((i + 0.5) / 256) * (spans[row][1] - spans[row][0])
const read = (row: keyof typeof spans, channel: Curve, degrees: number) => channel[Math.floor(((degrees - spans[row][0]) / (spans[row][1] - spans[row][0])) * 256)]
const peak = (row: keyof typeof spans, channel: Curve, from: number, to: number) => {
  let best = 0, at = 0
  channel.forEach((v, i) => { const a = angle(row, i); if (a >= from && a <= to && v > best) [best, at] = [v, a] })
  return at
}

it('puts the bow 42 degrees from the shadow of your head, red outside, with a paler reversed one beyond it', () => {
  const [red, green, blue] = all.rain
  expect(peak('rain', red, 30, 46)).toBeCloseTo(42.1, 0)
  expect(peak('rain', blue, 30, 46)).toBeCloseTo(40.6, 0)
  expect(peak('rain', red, 46, 60)).toBeCloseTo(50.6, 0)
  expect(peak('rain', blue, 46, 60)).toBeGreaterThan(peak('rain', red, 46, 60) + 1.5)
  expect(Math.max(...green.slice(184))).toBeLessThan(0.7 * Math.max(...green.slice(0, 184)))
  // The band between the two is darker than the sky inside the bow.
  expect(read('rain', green, 46)).toBeLessThan(0.1 * read('rain', green, 38))
})

it('washes the colour out of the bow in fine mist', () => {
  const spread = (curve: Curve[], at: number, row: 'rain' | 'mist') => {
    const c = curve.map(v => read(row, v, at))
    return (Math.max(...c) - Math.min(...c)) / Math.max(...c)
  }
  expect(spread(all.mist, 39, 'mist')).toBeLessThan(0.25)
  expect(spread(all.rain, 42.3, 'rain')).toBeGreaterThan(0.7)
})

it('leaves the sky inside the ring round the sun dark, with a red inner edge at 22 degrees', () => {
  const [red, green, blue] = all.ice
  expect(read('ice', green, 19)).toBeLessThan(0.05 * Math.max(...green))
  expect(peak('ice', red, 18, 30)).toBeGreaterThan(21)
  expect(peak('ice', red, 18, 30)).toBeLessThan(23)
  expect(read('ice', red, 21.5)).toBeGreaterThan(1.5 * read('ice', blue, 21.5))
  expect(read('ice', green, 30)).toBeLessThan(0.5 * Math.max(...green))
})

it('circles the airplane\'s shadow on cloud with rings that are red on the outside', () => {
  const [red, , blue] = all.glory
  expect(read('glory', red, 0.1)).toBeGreaterThan(0.6)
  expect(peak('glory', red, 1.5, 4)).toBeGreaterThan(peak('glory', blue, 1.2, 4))
})

it('keeps every table finite and white on the whole', () => {
  for (const row of Object.values(all)) for (const channel of row) for (const v of channel) {
    expect(Number.isFinite(v)).toBe(true)
    expect(v).toBeGreaterThanOrEqual(0)
    expect(v).toBeLessThan(30)
  }
})

it.runIf(hasCompiler)('compiles in the cloud pass and in the dome', () => {
  expect(compile(`${air} ${shadowSampling} ${bows} void main(){ gl_FragColor=vec4(wxBow(wxSun,vec2(0.,1.))+wxCloudBow(wxSun,0.,900.),1.); }`, 'frag')).toBe('')
  expect(compile(`${air} ${dome} void main(){ gl_FragColor=vec4(radiance(ray),1.); }`, 'frag', '#define WX_SKY 1')).toBe('')
})

it('rings the sun only ahead of rain or snow, in air that is still fair', () => {
  let ringed = 0
  for (let minute = 0; minute < 20 * 1440; minute += 20) {
    const now = sampleFront(1997, minute, 0, 0, 50)
    if (now.conditions.cirrus < 0.6) continue
    ringed++
    expect(now.visibilityM).toBeGreaterThan(2000)
    const soon = [40, 80, 120, 180].map(later => sampleFront(1997, minute + later, 0, 0, 50))
    expect(Math.max(...soon.map(w => w.rain + w.snow))).toBeGreaterThan(0.05)
  }
  expect(ringed).toBeGreaterThan(20)
})

it('shows the bow on cloud only to an eye above it, in sunlight and out of falling snow', () => {
  const { wxBowSeen } = scalars(bows.match(/float wxBowSeen[^}]+\}/)![0])
  const seen = (over: number, snow = 0, solar = 1) => wxBowSeen(over, snow, 0.4, solar, 0, 300)
  expect(seen(150)).toBeCloseTo(1, 6)
  expect(seen(0)).toBe(0)
  expect(seen(-300)).toBe(0)
  expect(seen(150, 0.1)).toBe(0)
  expect(seen(150, 0, 0.05)).toBe(0)
})
