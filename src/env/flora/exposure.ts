import { Data3DTexture, DataUtils, HalfFloatType, LinearFilter, Vector4 } from 'three'
import { flowSample, ridgeHeight } from '../../weather/ridge'
import { localFlow } from '../../weather/woodwind'
import { landAt, region } from '../../worldsim'

// A fixed world lattice. Only the window on it follows the view. Keep
// the last two frames for the velocity pass, even on a camera cut.
const pitch = 40, half = 16, size = 2 * half + 1
type Eye = { x: number; z: number }
// The two bearings enclosing the wind are at most 7.2 m apart on the
// 220 m ridge profile. Trilinear interpolation follows a veering wind
// without refreshing the map on every small change of speed or bearing.
const arc = Math.PI / 96
const plane = size * size * 4

export class Exposure {
  private readonly data = new Uint16Array(4 * plane)
  private readonly flow = flowSample()
  private frame = 0
  private pair = 0
  private sector = NaN
  private row = region?.row
  private col = region?.col
  readonly texture = new Data3DTexture(this.data, size, size, 4)
  readonly views = [new Vector4(), new Vector4()]
  readonly depths = new Float32Array(2)

  constructor() {
    this.texture.type = HalfFloatType
    this.texture.minFilter = this.texture.magFilter = LinearFilter
  }

  // Return the one-based frame. Zero means no local field (still air,
  // an unloaded survey or a standalone model without a landscape).
  update(eye: Eye | undefined, wx: number, wz: number) {
    if (!eye || !(wx || wz) || !landAt(eye.x, eye.z)) return 0
    const bearing = Math.atan2(wz, wx) / arc, sector = Math.floor(bearing)
    const x = Math.round(eye.x / pitch) * pitch, z = Math.round(eye.z / pitch) * pitch
    const last = this.views[this.frame]
    const sameLand = this.row === region?.row && this.col === region?.col
    if (!sameLand || x !== last.x || z !== last.y || sector !== this.sector) {
      this.pair = 1 - this.pair
      for (let i = 0; i < 2; i++) {
        const prior = sector + i - this.sector
        const reuse = sameLand && (prior === 0 || prior === 1)
        this.fill(x, z, (sector + i) * arc, 2 * this.pair + i, reuse ? 2 * (1 - this.pair) + prior : -1)
      }
      this.row = region?.row
      this.col = region?.col
      this.sector = sector
      this.texture.needsUpdate = true
    }
    this.frame = 1 - this.frame
    this.views[this.frame].set(x, z, eye.x, eye.z)
    this.depths[this.frame] = (2 * this.pair + .5 + bearing - sector) / 4
    return this.frame + 1
  }

  private fill(x: number, z: number, angle: number, layer: number, old: number) {
    const dx = Math.cos(angle), dz = Math.sin(angle)
    const last = this.views[this.frame]
    const di = (x - last.x) / pitch, dj = (z - last.y) / pitch
    let k = layer * plane
    for (let j = -half; j <= half; j++) for (let i = -half; i <= half; i++) {
      if (old >= 0 && Math.abs(i + di) <= half && Math.abs(j + dj) <= half) {
        // Copy the entire overlap of this row from the previous layer.
        const from = old * plane + ((j + dj + half) * size + i + di + half) * 4
        const count = size - Math.abs(di)
        this.data.copyWithin(k, from, from + 4 * count)
        k += 4 * count
        i += count - 1
        continue
      }
      const a = x + i * pitch, b = z + j * pitch
      const ground = ridgeHeight(a, b)
      const flow = localFlow(a, ground + 4, b, ground, dx, dz, this.flow, false)
      // Store along and across the unit wind. The shader rotates and
      // scales them by the actual wind, including during a lull.
      this.data[k++] = DataUtils.toHalfFloat(dx * flow.x + dz * flow.z)
      this.data[k++] = DataUtils.toHalfFloat(dx * flow.z - dz * flow.x)
      this.data[k++] = DataUtils.toHalfFloat(flow.lee)
      this.data[k++] = DataUtils.toHalfFloat(flow.through)
    }
  }
}

export const localAir = /* glsl */ `
  uniform highp sampler3D plantExposure;
  uniform float plantDepth[2];
  uniform vec4 plantWindow[2];
  float localShare(float d) {
    return 1.-smoothstep(${(half-5)*pitch}.,${(half-1)*pitch}.,d);
  }
  float plantWindLimit(mat4 air, float d) {
    float share=air[3].w>0. ? localShare(d) : 0.;
    return (.5+.5*share)*length(air[0].xy)+(1.5+.5*share)*air[0].z;
  }
  vec4 windAtRoot(mat4 air, vec2 root) {
    vec4 openAir=vec4(.5*air[0].xy,0.,1.);
    float layer=air[3].w-1.;
    if(layer<0.) return openAir;
    vec4 view=plantWindow[int(layer)];
    // Fade from the true eye, not the snapped grid centre. Stop short
    // of the last texel so moving the window never changes a root's wind.
    float share=localShare(distance(root,view.zw));
    if(share<=0.) return openAir;
    vec2 uv=(root-view.xy)/${size*pitch}.+.5;
    vec4 response=textureLod(plantExposure,vec3(uv,plantDepth[int(layer)]),0.);
    vec2 wind=air[0].xy;
    vec2 mean=wind*response.x+vec2(-wind.y,wind.x)*response.y;
    return mix(openAir,vec4(mean,response.zw),share*smoothstep(0.,1.,length(wind)));
  }
`
