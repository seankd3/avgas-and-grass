// What a person looks like, from their name alone, so the hunter dropped off on Tuesday is the same
// one waiting on Saturday. The people of the story are written down; everyone else is drawn by seed.
import type { SpeakerId } from '../cast'
import { sexOf } from '../missions'
import { between, mix, pick, rng, weighted } from '../rng'

export interface Look {
  sex: 'f' | 'm'
  height: number // metres, barefoot
  build: number // 0.86 slight to 1.2 heavy, across the body
  skin: number
  hair: number
  style: 'short' | 'long' | 'bun' | 'bald'
  beard: number // 0 none, 0.5 stubble, 1 full
  hat: 'none' | 'cap' | 'knit'
  hatColor: number
  wear: 'coat' | 'flannel' | 'vest' | 'parka'
  coat: number
  shirt: number
  trousers: number
  gloves: boolean
}

const skins = [0xe0b08c, 0xd39f78, 0xb98361, 0xa87250, 0x8d5a3b]
const hairs = [0x211913, 0x33241a, 0x4c3523, 0x73512f, 0x9a7a4d, 0x7a3d22]
const greys = [0x8b8680, 0xb9b4aa]
const canvases = [0x8a6a3c, 0x5c4a30, 0x4a5133, 0x3b4250, 0x6e4a2e]
const wools = [0x8c2a22, 0x2f5a38, 0x2c4a74, 0x8a5a1e, 0x5d2f45]
const nylons = [0x26364e, 0x6b2420, 0x2f4a36, 0xa8561c, 0x4a4a4c]
const denims = [0x3c4c61, 0x2d3646, 0x4a4436, 0x39403a]
const hats = [0x1d2a1d, 0xb8491b, 0x2a2b2e, 0x24344f, 0x6b2420]

type Known = Partial<Look>
const story: Partial<Record<SpeakerId, Known>> = {
  agnes: { sex: 'f', height: 1.6, build: 1.02, skin: 0xb07b56, hair: 0x211913, style: 'bun', wear: 'parka', coat: 0x2c4a74 },
  joe: { sex: 'm', height: 1.72, build: 1.04, skin: 0xa87250, hair: 0x2a211b, style: 'short', beard: 0, hat: 'cap', hatColor: 0x24344f, wear: 'flannel', shirt: 0x8c2a22 },
  hank: { sex: 'm', height: 1.8, build: 1.14, hair: 0x9b958c, beard: 0.5, hat: 'cap', hatColor: 0x2a2b2e, wear: 'coat', coat: 0x3b4250 },
  marge: { sex: 'f', height: 1.65, build: 1.06, hair: 0xb9b4aa, style: 'short', hat: 'none', wear: 'vest', coat: 0x6b2420 },
  lloyd: { sex: 'm', height: 1.84, build: 1.2, hair: 0x8b8680, beard: 1, hat: 'cap', hatColor: 0xb8491b, wear: 'coat', coat: 0x8a6a3c },
  royce: { sex: 'm', height: 1.86, build: 1, hair: 0x4c3523, beard: 0, hat: 'none', wear: 'vest', coat: 0x26364e },
  elsie: { sex: 'f', height: 1.5, build: 0.94, skin: 0xa87250, hair: 0xc4c0b6, style: 'bun', hat: 'none', wear: 'parka', coat: 0x5d2f45 },
  ruth: { sex: 'f', height: 1.68, build: 1.14, hair: 0x73512f, style: 'long', hat: 'none', wear: 'flannel', shirt: 0x2f5a38 },
  sadie: { sex: 'f', height: 1.32, build: 0.9, hair: 0x9a7a4d, style: 'long', hat: 'knit', hatColor: 0xa8561c, wear: 'parka', coat: 0xa8561c },
  vern: { sex: 'm', height: 1.75, build: 1.08, hair: 0x8b8680, beard: 0.5, hat: 'knit', wear: 'coat' },
  elmer: { sex: 'm', height: 1.7, build: 0.92, hair: 0xb9b4aa, beard: 1, hat: 'knit', wear: 'coat', coat: 0x5c4a30 },
  bev: { sex: 'f', height: 1.7, build: 1.1, hair: 0x7a3d22, style: 'long', hat: 'none', wear: 'flannel', shirt: 0x2c4a74 },
  ray: { sex: 'm', height: 1.82, build: 1.04, hair: 0x4c3523, beard: 1, hat: 'cap', wear: 'flannel' },
  dahl: { sex: 'm', height: 1.83, build: 1.06, hair: 0x33241a, beard: 0, hat: 'none', wear: 'coat', coat: 0x24344f },
}
const surnamed: Record<string, SpeakerId> = {
  'Royce Tulley': 'royce', 'Elsie Esai': 'elsie', 'Ruth Haldane': 'ruth', 'Joe Nicolai': 'joe',
}
const others: Record<string, Known> = {
  'Ada Nicolai': { sex: 'f', height: 1.61, skin: 0xa87250, hair: 0x211913, style: 'long', hat: 'none' },
  'Mike Sorensen': { sex: 'm', height: 1.78, hat: 'cap' },
}
export const speakerNamed = (name: string): SpeakerId | undefined => surnamed[name]

export function look(name: string, speaker = surnamed[name]): Look {
  const r = rng(mix('look', speaker ?? name))
  const sex = (speaker && story[speaker]?.sex) ?? sexOf(name) ?? (r() < 0.5 ? 'f' : 'm')
  const old = r() < 0.3
  const f = sex === 'f'
  const drawn: Look = {
    sex,
    height: between(r, f ? 1.57 : 1.69, f ? 1.74 : 1.89),
    build: between(r, 0.88, 1.2),
    skin: pick(r, skins),
    hair: old ? pick(r, greys) : pick(r, hairs),
    style: f ? weighted(r, [['long', 3], ['bun', 2], ['short', 2]]) : weighted(r, [['short', 6], ['bald', old ? 3 : 0.5], ['long', 0.7]]),
    beard: f ? 0 : weighted(r, [[0, 2], [0.5, 2], [1, 3]]),
    hat: weighted(r, [['cap', f ? 1 : 3], ['knit', 2], ['none', 2]]),
    hatColor: pick(r, hats),
    wear: weighted(r, [['coat', 3], ['flannel', 3], ['vest', 2], ['parka', 2]]),
    coat: 0,
    shirt: pick(r, wools),
    trousers: pick(r, denims),
    gloves: r() < 0.45,
  }
  drawn.coat = pick(r, drawn.wear === 'coat' ? canvases : nylons)
  return { ...drawn, ...others[name], ...(speaker && story[speaker]) }
}
