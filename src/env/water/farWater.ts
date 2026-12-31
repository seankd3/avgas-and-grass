// Lakes and rivers past the reach of the drawn water, painted into the ground.
//
// The cover map has a texel every 20 m, and water has a node every 10. One byte
// of each texel says which of its four nodes lie under water. The sixteen cases
// are ranked by how many are wet, so that the average of a few bytes, which is
// all a distant mip has, still tells how much of the ground is water.
const ranked = [0, 1, 2, 4, 8, 3, 5, 6, 9, 10, 12, 7, 11, 13, 14, 15]
const step = 255 / 15
/** Bytes by pattern. Bits 0 to 3 stand for the north-west, north-east, south-west and south-east node. */
export const wetByte = Uint8Array.from({ length: 16 }, (_, pattern) => ranked.indexOf(pattern) * step)


export const farWaterLib = /* glsl */ `
  const int wetNodes[16] = int[16](${ranked.join(',')});
  // Four nodes of one texel, weighed by column and row.
  vec4 wetTexel(ivec2 at){
    int nodes = wetNodes[int(texelFetch(cover,ivec3(clamp(at,ivec2(0),ivec2(2200)),2),0).a*15.+.5)];
    return vec4((ivec4(nodes)>>ivec4(0,1,2,3))&1);
  }
  // Smoothed cover of water at p, and how fast it changes per metre.
  vec3 wetCover(vec2 p){
    vec2 g = (p-landMiddle+22000.)/10.;
    ivec2 n = ivec2(floor(g+.5)), corner = (n-1)>>1, odd = (n-1)&1;
    vec2 f = g-vec2(n);
    vec3 u = vec3(.5*(.5-f.x)*(.5-f.x),.75-f.x*f.x,.5*(.5+f.x)*(.5+f.x));
    vec3 v = vec3(.5*(.5-f.y)*(.5-f.y),.75-f.y*f.y,.5*(.5+f.y)*(.5+f.y));
    vec3 du = vec3(f.x-.5,-2.*f.x,.5+f.x)*.1, dv = vec3(f.y-.5,-2.*f.y,.5+f.y)*.1;
    vec4 x = odd.x>0 ? vec4(0.,u) : vec4(u,0.), dx = odd.x>0 ? vec4(0.,du) : vec4(du,0.);
    vec4 y = odd.y>0 ? vec4(0.,v) : vec4(v,0.), dy = odd.y>0 ? vec4(0.,dv) : vec4(dv,0.);
    vec4 a = wetTexel(corner), b = wetTexel(corner+ivec2(1,0));
    vec4 c = wetTexel(corner+ivec2(0,1)), d = wetTexel(corner+1);
    // Columns summed into rows, then the rows.
    vec4 rows = vec4(dot(a.xy,x.xy)+dot(b.xy,x.zw),dot(a.zw,x.xy)+dot(b.zw,x.zw),
                     dot(c.xy,x.xy)+dot(d.xy,x.zw),dot(c.zw,x.xy)+dot(d.zw,x.zw));
    vec4 lean = vec4(dot(a.xy,dx.xy)+dot(b.xy,dx.zw),dot(a.zw,dx.xy)+dot(b.zw,dx.zw),
                     dot(c.xy,dx.xy)+dot(d.xy,dx.zw),dot(c.zw,dx.xy)+dot(d.zw,dx.zw));
    return vec3(dot(rows,y),dot(lean,y),dot(rows,dy));
  }
  // shoreCover of src/worldsim.ts. This cover is a little more smoothed.
  float bankCover(vec2 p){
    return .335+.018*sin(p.x*.127+2.1*sin(p.y*.061))+.016*sin(p.y*.139+2.3*sin(p.x*.053))
      +.011*sin(p.x*.43+p.y*.29+1.9*sin(p.y*.23-p.x*.17));
  }
  // Share of a pixel that is water, and the cover there. The edge is one
  // pixel wide, whatever the slant.
  vec2 shoreEdge(vec2 p, vec2 across, vec2 away){
    vec3 near = wetCover(p);
    // The bank wanders by a set share of the cover. In a narrow braid the cover
    // hardly falls off, and that would throw the bank about by many metres and
    // tear it into teeth, so hold it to the metre or two of a full bank.
    float wander = smoothstep(.0,.05,length(near.yz))*(1.-smoothstep(3.,11.,length(away)));
    float bank = mix(.335,bankCover(p),wander);
    float soft = abs(dot(near.yz,across))+abs(dot(near.yz,away));
    return vec2(clamp((near.x-bank)/max(soft,.003)+.5,0.,1.),near.x);
  }
  // Share of water and how far out from its bank, for a pixel at p. \`mean\` is
  // the filtered cover byte, all there is once a pixel spans many nodes.
  vec2 farWater(vec2 p, vec2 pDx, vec2 pDy, float mean){
    if(mean<.004) return vec2(0.);
    vec2 blurred = vec2(clamp(1.35*mean,0.,1.),mean);
    float foot = max(length(pDx),length(pDy)), coarse = smoothstep(32.,64.,foot);
    if(coarse>=1.) return blurred;
    if(foot<9.) return shoreEdge(p,pDx,pDy);
    // A slanting pixel is long and thin. Look along it three times.
    bool tall = dot(pDy,pDy)>dot(pDx,pDx);
    vec2 away = (tall ? pDy : pDx)/3., side = tall ? pDx : pDy;
    vec2 sharp = (shoreEdge(p-away,side,away)+shoreEdge(p,side,away)+shoreEdge(p+away,side,away))/3.;
    return mix(sharp,blurred,coarse);
  }
`

/**
 * What that water mirrors, once the ground is lit: the sky behind it, and low down the dark
 * hills around. `waterFar` is its share of the pixel. The drawn sheets beside it do the same.
 */
export const farWaterSky = /* glsl */ `
  if(waterFar>0.){
    vec3 look = wxRay/max(dist,.001);
    vec3 away = vec3(look.x,max(-look.y,.02),look.z);
    float edge = 1.-away.y, mirror = .021+.979*edge*edge*edge*edge*edge;
    vec3 above = mix(skyScatter(normalize(away))*gain,wxLight*wxAirColor(0.),wxHaze.w)*lightResponse.x;
    outgoingLight = mix(outgoingLight,above*mix(.5,1.,smoothstep(.03,.25,away.y)),waterFar*mirror);
  }
`
