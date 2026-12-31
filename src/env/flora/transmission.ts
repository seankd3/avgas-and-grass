// A broad wrap around the terminator and a narrow forward lobe. The two
// cosines must be in the same space as their respective light vectors.
export const transmission = /* glsl */ `
  float leafTransmission(float incidence, float towardSun) {
    float wrap = max(0., (.38 - incidence) / 1.38);
    float forwardScatter = smoothstep(.56, 1., towardSun);
    return .31 * wrap + (.32 + .67 * wrap) * forwardScatter * forwardScatter;
  }
`

// Light that finds its way into a crown, from the shell and the leader down to
// the bole and the lower skirt. `p` is in prototype space. The mesh and the
// photograph of a tree both use it, so its inside is as dark in either.
export const crownShelter = /* glsl */ `
  float crownShelter(vec3 p, bool conifer) {
    float depth=conifer
      ? length(p.xz)/(.05+.46*(1.-p.y))
      : length(vec3(p.xz/.5,(p.y-.6)/.4));
    return mix(.66,conifer ? 1.05 : 1.16,smoothstep(.12,.95,depth));
  }
`

// What sets one tree's colour apart from its neighbour's: blue-green needles
// in the shade of others, warmer growth in the open. `tint` is the red and
// green of the stem and `angle` its yaw.
export const crownHue = /* glsl */ `
  vec3 crownHue(float id, float angle, vec2 tint) {
    float own=fract(1.79*angle+tint.y*7.31);
    if(id>=14.) return vec3(1.);
    if(id>=8.) {
      // The stand sets how far the season has gone. Turn that from green
      // through lemon to the clear gold of birch and poplar, each tree a little ahead or behind.
      float ratio=tint.x/max(.001,tint.y), turned=clamp((ratio-1.27)/1.1,0.,1.);
      float gold=clamp(.16+turned+.7*(own-.5),0.,1.);
      return 1.2*vec3(mix(.8,1.32,gold)/ratio,mix(1.02,.93,gold),mix(.95,1.1,gold));
    }
    vec3 needles=mix(vec3(.88,.93,.99),vec3(1.14,1.06,.82),own);
    return id<4. ? needles : needles*vec3(.88,.92,.96);
  }
`

// Neighbours keep the sky from the lower half of a tree in a stand. `cover` is
// the share of light left at its foot, `up` the height in the tree.
export const standLight = /* glsl */ `
  float standLight(float cover, float up) {
    return mix(.8+.2*cover,1.,smoothstep(.1,.78,up));
  }
`

// Unlit cards pass a relative boost to the weather pass. It applies the
// current direct beam and the same cloud sample used for diffuse shade.
export const cardTransmission = /* glsl */ `
  #define LEAF_TRANSMISSION
  varying vec3 leafGlow;
  uniform float wxSolar;
`
