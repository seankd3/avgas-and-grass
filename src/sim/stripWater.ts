import { clamp, noise, smooth, type Strip } from '../land'

// The terrain stores the material in the thousands of the fourth airfield coordinate.
export const stripKinds = { gravel: 1, grass: 2, sand: 3, ice: 4, rock: 5 } as const
const drainage: Record<Strip['surface'], number> = { gravel: .04, rock: 0, sand: .11, grass: 1, ice: 1 }

/** Millimetres of standing rainwater on a made strip. The shallow basins
 * follow the site, with longer depressions along the packed wheel runs.
 * The crown and the open edges drain first. Depths are game estimates. */
export function stripWater(x: number, z: number, across: number, along: number, edge: number, surface: Strip['surface'], wet: number) {
  if (wet <= .2 || edge >= 0 || drainage[surface] === 1) return 0
  const rut = 1 - smooth(.15, .65, Math.abs(Math.abs(across) - 1.07))
  const relief = .57 * noise(x * .38, z * .38) + .31 * noise(across * .91 + 17, along * .24 - 9)
    + .12 * noise(x * 2.3, z * 2.3)
  const level = .93 - .29 * wet + drainage[surface] + .08 * (1 - smooth(0, 3, Math.abs(across)))
  return 12 * clamp((relief + .13 * rut - level) * 3.5) * smooth(.2, .55, wet) * smooth(0, -1.5, edge)
}

// landNoise is the terrain's counterpart of land.noise. Keep the field
// independent of camera range. Only the drawn waterline needs filtering.
export const stripWaterLib = /* glsl */ `
  bool drainedStrip(float kind){
    return kind==${stripKinds.gravel}. || kind==${stripKinds.rock}. || kind==${stripKinds.sand}.;
  }
  float stripWater(vec2 p,vec2 at,float edge,float kind,float wet){
    if(wet<=.2 || edge>=0. || !drainedStrip(kind)) return 0.;
    float drain = kind==${stripKinds.gravel}. ? ${drainage.gravel} : kind==${stripKinds.sand}. ? ${drainage.sand} : 0.;
    float rut = 1.-smoothstep(.15,.65,abs(abs(at.x)-1.07));
    float relief = .57*landNoise(p*.38)+.31*landNoise(at*vec2(.91,.24)+vec2(17.,-9.))+.12*landNoise(p*2.3);
    float level = .93-.29*wet+drain+.08*(1.-smoothstep(0.,3.,abs(at.x)));
    return 12.*clamp((relief+.13*rut-level)*3.5,0.,1.)*smoothstep(.2,.55,wet)*(1.-smoothstep(-1.5,0.,edge));
  }
`
