import { Vector3 } from 'three'
import { crownRange, flyway, size } from '../plant'

// The terrain already draws a distant canopy. Bring that same canopy
// forward where the individual trees have yet to arrive. Keep this small
// window on the vertex side so it needs no extra fragment texture unit.
export const canopyHandoff = 1500
export const crownRing = Math.ceil(crownRange / size)
const half = crownRing + 1, width = 2 * half
const fadeMs = 420

export class StandCover {
  // xy is the first plot, z lets a fully drawn forest skip all lookups.
  readonly origin = new Vector3()
  readonly gaps = new Float32Array(width * width)
  readonly uniforms = { plotOrigin: { value: this.origin }, plotGap: { value: this.gaps } }
  private changing = true
  get fading() { return this.changing }

  update(i: number, j: number, now: number, changed: boolean, arrival: (x: number, z: number) => number | undefined) {
    const left = i - half, top = j - half
    if (!changed && !this.changing && left === this.origin.x && top === this.origin.y) return
    this.origin.set(left, top, 0)
    this.changing = false
    for (let z = 0; z < width; z++) for (let x = 0; x < width; x++) {
      // Ignore the square's far corners. They are outside the tree
      // stream and can never contribute, even across a blended edge.
      if ((x - half) ** 2 + (z - half) ** 2 > crownRing ** 2) continue
      const at = arrival(x + left, z + top)
      const gap = at === undefined ? 1 : Math.max(0, 1 - (now - at) / fadeMs)
      this.gaps[z * width + x] = gap
      if (gap > 0) {
        this.origin.z = 1
        if (at !== undefined) this.changing = true
      }
    }
  }
}

const plots = /* glsl */ `
  uniform vec3 plotOrigin;
  uniform vec4 plotGap[${width * width / 4}];
  float gapAt(int k){ return plotGap[k/4][k%4]; }
`

// Unlike the terrain, each tree belongs to exactly one plot. Sample
// that plot alone so a missing neighbour cannot erase a loaded tree.
export const crownArrival = plots + /* glsl */ `
  float crownShare(float gap, float seed, float range){
    float delay = .46*seed;
    float grown = smoothstep(delay,delay+.54,1.-gap);
    return 1.-(1.-grown)*smoothstep(90.,180.,range);
  }
  float arrivingCrown(vec2 p, float seed, float range){
    if(plotOrigin.z==0. || range<=90.) return 1.;
    // The permanently populated trees share this material.
    if(p.x>=${flyway.left}. && p.x<${flyway.right}. && p.y>=${flyway.top}. && p.y<${flyway.bottom}.) return 1.;
    ivec2 cell=ivec2(floor(p/${size}.)-plotOrigin.xy);
    if(any(lessThan(cell,ivec2(0))) || any(greaterThanEqual(cell,ivec2(${width})))) return 1.;
    return crownShare(gapAt(cell.x+cell.y*${width}),seed,range);
  }
`

export const standCover = plots + /* glsl */ `
  float standGap(vec2 p, float range){
    if(plotOrigin.z==0. || range>=${canopyHandoff}. || range<120.) return 0.;
    // Sample neighbouring plot centres, softening both sides of a boundary.
    vec2 q=clamp(p/${size}.-plotOrigin.xy-.5,0.,${width - 1}.);
    ivec2 cell=min(ivec2(q),ivec2(${width - 2}));
    int k=cell.x+cell.y*${width};
    vec2 t=smoothstep(.24,.76,q-vec2(cell));
    float a=mix(gapAt(k),gapAt(k+1),t.x);
    float b=mix(gapAt(k+${width}),gapAt(k+${width + 1}),t.x);
    return mix(a,b,t.y)*smoothstep(120.,260.,range);
  }
`
