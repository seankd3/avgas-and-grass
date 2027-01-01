import { Vector3 } from 'three'
import { size } from '../plant'

// The terrain already draws a distant canopy. Bring that same canopy
// forward where the individual trees have yet to arrive. Keep this small
// window on the vertex side so it needs no extra fragment texture unit.
export const canopyHandoff = 1500
const half = Math.ceil(canopyHandoff / size) + 1, width = 2 * half
const fadeMs = 420

export class StandCover {
  // xy is the first plot, z lets a fully drawn forest skip all lookups.
  readonly origin = new Vector3()
  readonly gaps = new Float32Array(width * width)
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
      if ((x - half) ** 2 + (z - half) ** 2 > (half + 1) ** 2) continue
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

export const standCover = /* glsl */ `
  uniform vec3 plotOrigin;
  uniform vec4 plotGap[${width * width / 4}];
  float gapAt(int k){ return plotGap[k/4][k%4]; }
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
