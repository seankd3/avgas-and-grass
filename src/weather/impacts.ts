import type { Vector2 } from 'three'

// Two overlapping grids. The vertex shader visits cells around the camera,
// the terrain shader only the two cells under the pixel. Both see the same
// impact, even across a camera turn or the wrap of the simulation clock.
export const impactSide = 24
export function impactWeather(drops: Vector2, seconds: number, rain: number) {
  drops.set(seconds % 1024, rain > .01 ? Math.min(1, rain) : 0)
}

export const impacts = /* glsl */ `
  uniform vec2 wxDrops;
  float wxPitch(int layer){ return layer==0 ? .5 : .75; }
  uint wxScramble(uint h){
    h=(h^(h>>15u))*2246822519u;
    h=(h^(h>>12u))*3266489917u;
    return h^(h>>15u);
  }
  // Age is a fraction of half a second. A new cycle picks both a site
  // and a drop strength. Light rain admits only a few of these drops.
  vec4 wxImpact(ivec2 cell,int layer,vec2 drops){
    uint h=wxScramble(uint(cell.x)*1597334677u ^ uint(cell.y)*3812015801u ^ uint(layer+1)*747796405u);
    float phase=drops.x*2.+float(h&65535u)/65536.;
    uint seed=wxScramble(h+uint(floor(phase))%2048u*196613u);
    vec2 jitter=vec2(seed&1023u,(seed>>10u)&1023u)/1023.;
    float weight=clamp(drops.y*32.-float(seed>>20u)/128.,0.,1.);
    float pitch=wxPitch(layer);
    // Even the largest wave dies out before reaching a cell boundary.
    vec2 center=vec2(cell)*pitch+.18+(pitch-.36)*jitter;
    return vec4(center,fract(phase),weight);
  }
  float wxRadius(float life){ return .007+.14*life; }
`

export const rainWaves = /* glsl */ `
  ${impacts}
  // A leading crest and a weaker return. Filter both slopes over the
  // pixel footprint before bending the reflected ray.
  vec3 wxSlope(vec2 delta,float life,float foot){
    float r=length(delta), d=r-wxRadius(life);
    float width=.012+.5*foot;
    float wave=(1.-smoothstep(0.,width,abs(d)))-.72*(1.-smoothstep(0.,width,abs(d+.019)));
    float strength=smoothstep(0.,.07,life)*(1.-smoothstep(.18,1.,life));
    // Refraction concentrates light between the two slopes and
    // spreads it out again to either side. Approximate the curvature
    // without another sample of the bed or of the reflected sky.
    float focus=1.-smoothstep(0.,width,abs(d+.0095));
    focus-=.5*((1.-smoothstep(0.,width,abs(d-.0095)))+(1.-smoothstep(0.,width,abs(d+.0285))));
    return vec3(delta/max(.005,r)*(.16*wave),focus)*strength;
  }
  vec3 wxWaves(vec2 p,vec2 drops,float water,float foot){
    if(water<=0. || drops.y<=0. || foot>=.035) return vec3(0.);
    vec3 waves=vec3(0.);
    for(int layer=0;layer<2;layer++){
      ivec2 cell=ivec2(floor(p/wxPitch(layer)));
      vec4 hit=wxImpact(cell,layer,drops);
      if(hit.w>0.) waves+=hit.w*wxSlope(p-hit.xy,hit.z,foot);
    }
    return waves*water*(1.-smoothstep(.006,.035,foot));
  }
`
