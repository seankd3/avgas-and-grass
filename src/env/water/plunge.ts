import { falls } from '../../land'
import { impact } from './cascades'

// The same landing ellipses drive surface agitation, bubbles and fines.
// Keep the broad basin separate from the much smaller aerated footprint.
const sites = falls.map(source => {
  const { x, z, width, length } = impact(source)
  const c = Math.cos(source.heading).toFixed(4), s = Math.sin(source.heading).toFixed(4)
  const centre = `vec2(${source.x.toFixed(2)},${source.z.toFixed(2)})`
  const landing = `vec2(${x.toFixed(2)},${z.toFixed(2)})`
  const radius = source.radius.toFixed(2)
  return `
    offset = p - ${centre};
    if(dot(offset,offset)<2.56*${radius}*${radius}){
      turn = mat2(${c},${s},-(${s}),${c});
      strike = vec4((p-${landing})*turn,${width.toFixed(2)},${length.toFixed(2)});
      return poolInfluence(length(offset)/${radius});
    }`
}).join('')

export const plunge = /* glsl */ `
  float poolInfluence(float distanceFromCentre){
    return 1.-smoothstep(.83,1.52,distanceFromCentre);
  }
  // turn takes the fall's own frame, water leaving along +y, to the world.
  float plungeSite(vec2 p, out vec4 strike, out mat2 turn){
    turn = mat2(1.);
    strike = vec4(0.,0.,1.,1.);
    vec2 offset;
    ${sites}
    return 0.;
  }

  // The falling sheet spreads into a fan. Its faster centre carries
  // fines downstream while the flanks curl back towards the headwall.
  // Distances and the half-width of the impact are in world metres.
  float jetProfile(float crossStream, float distanceDown, float width){
    float run = max(0.,distanceDown);
    float spread = width + run*.31;
    float u = crossStream/spread;
    float feed = smoothstep(-width,-.16*width,distanceDown);
    return feed * inversesqrt(1.+run/width) / (1.+u*u*2.4);
  }

  // Air escapes well before the suspended fines settle. Keep the
  // detached patches near the impact even on a long down-current run.
  float foamTrail(float jet, float radius){
    return jet*jet*(1.-smoothstep(1.1,5.,radius));
  }

  // Limit the shear applied to a sediment parcel. Deep plunge pools
  // otherwise stretch a single streak across several coarse bed triangles.
  float shearFalloff(float depth){
    return 1./(1.+.22*max(0.,depth));
  }
`
