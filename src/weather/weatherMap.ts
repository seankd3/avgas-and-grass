import * as T from 'three'
import { blend, clamp, smooth } from '../land'
import { presets, type Atmosphere, type Conditions } from './atmosphere'
import { deckRim, sheetWeight } from './cloudField'
import { frontDepth } from './fronts'

// The weather around the viewer, one texel per kilometre, so a front stands over the next valley
// while this one is still in sun. It is baked from the function that makes the forecast.
//   R  cloud base, m MSL     B  rain or snow falling, 0..1
//   G  cloud cover, 0..1     A  extinction of the air below the cloud, per metre
const size = 64, texel = 1000, span = size * texel
/** Rows baked in one frame, and the seconds a finished map is good for. */
const rows = 4, fresh = 2

/** Falling curtains: rain and snow, or the thin virga under a thick deck. */
export const curtain = (rain: number, snow: number, cover: number) => Math.max(Math.min(1, rain + snow), 0.28 * smooth(0.45, 0.75, cover))
/** Haze below the deck that leaves 2% contrast at `range`, beyond what clear air already takes. */
export const lowHaze = (range: number) => Math.max(0, 2.3 / range - 0.00039)

type Cell = { base: number; cover: number; fall: number; haze: number }

export class WeatherMap {
  private front = new Float32Array(size * size * 4)
  private back = new Float32Array(size * size * 4)
  private readonly half = new Uint16Array(size * size * 4)
  readonly texture = new T.DataTexture(this.half, size, size, T.RGBAFormat, T.HalfFloatType)
  // Wind and sea-level temperature for each curtain. Publish only once
  // all rows are ready so the falling water never leads its cloud.
  private readonly nextFront = new Uint16Array(size * size * 4)
  private readonly column = new Uint16Array(size * size * 4)
  readonly conditions = new T.DataTexture(this.column, size, size, T.RGBAFormat, T.HalfFloatType)
  /** Centre x and z, 1 / width, and whether the weather varies at all. */
  readonly frame = new T.Vector4(0, 0, 0, 0)
  /** Deck thickness as a line in its base, and the frozen share for manual presets. */
  readonly deck = new T.Vector3()
  /** Lowest and highest cloud, highest base, and the heaviest curtain. */
  readonly bounds = new T.Vector4()
  private row = 0
  private x = 0
  private z = 0
  private due = -Infinity
  private readonly sample: Conditions = { ...presets.clear }

  constructor() {
    for (const texture of [this.texture, this.conditions]) {
      texture.minFilter = texture.magFilter = T.LinearFilter
      texture.needsUpdate = true
    }
  }

  update(at: { x: number; y: number; z: number }, weather: Atmosphere) {
    const c = weather.conditions, regional = weather.regional()
    if (!regional) {
      const rim = deckRim(c.base, c.depth, c.mist), pad = sheetWeight(c.cover) > 0 ? 1.8 * rim : 0
      this.frame.w = 0
      this.row = 0
      this.due = -Infinity
      this.deck.set(c.depth, 0, c.snow / Math.max(1e-3, c.rain + c.snow))
      this.bounds.set(c.base - pad, c.base + c.depth + pad, c.base, curtain(c.rain, c.snow, c.cover))
      return
    }
    if (!this.row) {
      const moved = Math.max(Math.abs(at.x - this.frame.x), Math.abs(at.z - this.frame.y)) > 3 * texel
      if (this.frame.w && !moved && weather.time < this.due) return
      this.x = Math.round(at.x / texel) * texel
      this.z = Math.round(at.z / texel) * texel
    }
    // The first map has to be whole before anything is drawn from it.
    const until = this.frame.w ? Math.min(size, this.row + rows) : size
    for (; this.row < until; this.row++)
      for (let i = 0; i < size; i++) {
        const s = regional(this.x + (i + 0.5) * texel - span / 2, this.z + (this.row + 0.5) * texel - span / 2, at.y, this.sample)
        const k = 4 * (this.row * size + i)
        this.back[k] = s.base
        this.back[k + 1] = s.cover
        this.back[k + 2] = curtain(s.rain, s.snow, s.cover)
        this.back[k + 3] = lowHaze(s.range)
        this.nextFront[k] = T.DataUtils.toHalfFloat(s.wx)
        this.nextFront[k + 1] = T.DataUtils.toHalfFloat(s.wz)
        this.nextFront[k + 2] = T.DataUtils.toHalfFloat(s.temp)
      }
    if (this.row < size) return
    this.row = 0
    this.due = weather.time + fresh
    ;[this.front, this.back] = [this.back, this.front]
    this.deck.set(frontDepth.at0, frontDepth.perBase, 0)
    this.frame.set(this.x, this.z, 1 / span, 1)
    this.measure(c.mist)
    this.column.set(this.nextFront)
    this.conditions.needsUpdate = true
    this.texture.needsUpdate = true
  }

  private measure(mist: number) {
    let low = Infinity, high = -Infinity, base = -Infinity, fall = 0
    for (let k = 0; k < this.front.length; k += 4) {
      const b = this.front[k], depth = this.thickness(b)
      const pad = sheetWeight(this.front[k + 1]) > 0 ? 1.8 * deckRim(b, depth, mist) : 0
      low = Math.min(low, b - pad)
      high = Math.max(high, b + depth + pad)
      base = Math.max(base, b)
      fall = Math.max(fall, this.front[k + 2])
      for (let j = 0; j < 4; j++) this.half[k + j] = T.DataUtils.toHalfFloat(this.front[k + j])
    }
    this.bounds.set(low, high, base, fall)
  }

  thickness(base: number) { return this.deck.x + this.deck.y * base }

  /** What the shader reads at a place, once a map has been baked. */
  at(x: number, z: number, out: Cell = { base: 0, cover: 0, fall: 0, haze: 0 }) {
    const u = clamp((x - this.frame.x) / span + 0.5) * size - 0.5, v = clamp((z - this.frame.y) / span + 0.5) * size - 0.5
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fy = v - j
    const edge = (n: number) => Math.min(size - 1, Math.max(0, n))
    const read = (c: number) => {
      const a = (p: number, q: number) => this.front[4 * (edge(q) * size + edge(p)) + c]
      return blend(blend(a(i, j), a(i + 1, j), fx), blend(a(i, j + 1), a(i + 1, j + 1), fx), fy)
    }
    out.base = read(0)
    out.cover = read(1)
    out.fall = read(2)
    out.haze = read(3)
    return out
  }

  dispose() {
    this.texture.dispose()
    this.conditions.dispose()
  }
}

export const regionField = /* glsl */ `
  uniform sampler2D wxMap;
  uniform vec4 wxMapFrame, wxSpan;
  uniform vec3 wxThick;
  // Cloud base, cover, falling curtain and low haze over a place.
  vec4 wxHere(vec2 world){
    if(wxMapFrame.w<.5) return vec4(wxDeck.x,wxDeck.z,wxSpan.w,wxHaze.x);
    return textureLod(wxMap,(world-wxMapFrame.xy)*wxMapFrame.z+.5,0.);
  }
  float wxDepthOver(float base){ return wxThick.x+wxThick.y*base; }
`
