import { airHeight, clean, dustHeight } from './air'

// How many times thicker the air is over the land than in life. Any more shrinks every length of the
// atmosphere by the same factor, which keeps the depth looking straight up equal to the sky table's.
// Alaska is drawn smaller than life, but its clear air is the real thing: a town still reads at five
// kilometres and ridges keep their own tones to the edge of the land.
export const shrink = 1
/** Metres of ground drawn around the eye. Matches `horizon` in env/tiles.ts. */
export const drawnGround = 60000

const float = (n: number) => n.toExponential(6)
const air = `vec3(${clean.rayleigh.map(k => float(k * shrink / 1000))})`
const dust = float(clean.mie * shrink / 1000)
const airTop = float(airHeight * 1000 / shrink), dustTop = float(dustHeight * 1000 / shrink)

// The drawn ground ends below eye level, by more the higher the eye. Lower the foot of the sky onto
// that edge and ease back to the true direction above it, so no bare strip shows between them.
export const skyBend = /* glsl */ `
  #ifndef WX_BEND
  #define WX_BEND
  float wxBend(float slope,float drop){
    float above=slope+drop;
    return slope+drop*(1.-smoothstep(0.,max(8.*drop,1.e-6),above));
  }
  #endif
`

// Uses wxExpSpan, the exact integral of thinning air that also folds
// mirrored rays at the water.
export const clearHaze = /* glsl */ `
  // Red, green and blue light left after a leg of clear air.
  vec3 wxClearAir(float limit,float slope){
    float y=cameraPosition.y, end=y+slope*limit;
    return exp(-(${air}*wxExpSpan(y,end,limit,${airTop})+${dust}*wxExpSpan(y,end,limit,${dustTop})));
  }
  // The share of the sky's own light along this ray that the leg gathers.
  // Dividing by what the whole ray gathers makes it meet the sky exactly at
  // the far end, whatever the direction. Level and falling rays never leave
  // the air, so there the whole ray is opaque.
  vec3 wxClearShare(vec3 trans,float slope){
    if(slope<1e-4) return 1.-trans;
    float y=cameraPosition.y;
    float gas=exp(-abs(y)/${airTop}), dust=exp(-abs(y)/${dustTop});
    if(y<0.){ gas=2.-gas; dust=2.-dust; }
    vec3 beyond=exp(-(${air}*${airTop}*gas+${dust}*${dustTop}*dust)/slope);
    return min((1.-trans)/(1.-beyond),1.);
  }
  // Ground tiles arrive and leave at the edge of the drawn land. Dissolve
  // only that edge into the sky. The air itself has no end.
  float wxDrawnLand(float limit){
    return 1.-smoothstep(${float(drawnGround - 5000)},${float(drawnGround)},limit);
  }
`
