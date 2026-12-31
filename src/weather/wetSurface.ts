import { roofed } from './shelter'

// Rain on boards, tin, fabric and coats. Every lit surface that is not ground, water or leaves
// goes through here, so all of them wet and dry on the one clock the weather keeps.
/** How much water darkens a surface, and what is left of its roughness. */
export const wetLook = { darken: 0.24, roughness: 0.68 }

export const wetFilm = /* glsl */ `
  ${roofed}
  // 0 dry to 1 streaming. up is the world height of the surface normal: undersides stay dry.
  float wxFilm(float wetness,float up,float covered){
    return smoothstep(0.,.55,wetness)*smoothstep(-.35,.45,up)*(1.-covered);
  }
  float wxWetTone(float film,float metal){ return 1.-${wetLook.darken}*film*(1.-metal); }
  float wxWetRough(float rough,float film){ return min(rough,mix(rough,max(.09,rough*${wetLook.roughness}),film)); }
`

/** Wets a standard or Lambert fragment shader. `at` is the world place to ask the roofs about. */
export function wetSurface(fragment: string, at: string, standard: boolean) {
  const hook = '#include <normal_fragment_maps>'
  if (!fragment.includes(hook)) return fragment
  return fragment.replace(hook, `${hook}
    if(wxHaze.z>0.){
      float film=wxFilm(wxHaze.z,inverseTransformDirection(normal,viewMatrix).y,wxRoofed(${at}));
      diffuseColor.rgb*=wxWetTone(film,${standard ? 'metalnessFactor' : '0.'});
      ${standard ? 'roughnessFactor=wxWetRough(roughnessFactor,film);' : ''}
    }`)
}

/** Seconds of weather, for the drops that run. */
export const dropClock = { value: 0 }

/** Rain on waxed paint and acrylic does not lie flat. It stands in beads, and runs down whatever leans. */
export const dropLib = /* glsl */ `
  uniform float wxClock;
  vec3 dropHash(vec2 id){
    vec3 h=fract(id.xyx*vec3(.1031,.1030,.0973));
    h+=dot(h,h.yzx+33.33);
    return fract((h.xxy+h.yzz)*h.zyx);
  }
  // One bead at most in each cell: which way its skin leans here, and how much of the pixel it covers.
  vec3 dropBead(vec2 st,float per,float much,float wide){
    float foot=wide*per;
    if(foot>.5) return vec3(0.);
    vec2 cell=floor(st*per);
    vec3 h=dropHash(cell);
    if(h.x>much) return vec3(0.);
    float r=.13+.3*h.y*h.y;
    vec2 q=fract(st*per)-.5-(vec2(h.z,fract(h.z*7.3))-.5)*(.96-2.*r);
    q.x*=1.+.45*(fract(h.x*9.1)-.5);
    q.y*=1.+.3*(fract(h.x*5.7)-.5);
    float away=length(q)/r, soft=min(.7,foot/r);
    return vec3(q/r,1.-smoothstep(1.-soft,1.+soft,away))*vec3(1.,1.,1.-smoothstep(.25,.5,foot));
  }
  // A drop working its way down, and the wet thread it leaves behind it.
  vec3 dropRun(vec2 st,float per,float much,float wide){
    float foot=wide*per;
    if(foot>.5) return vec3(0.);
    st.x+=.0035*sin(st.y*31.)+.0018*sin(st.y*87.+2.);
    float lane=floor(st.x*per);
    vec3 h=dropHash(vec2(lane,71.));
    if(h.x>much) return vec3(0.);
    float x=fract(st.x*per)-.5-.5*(h.z-.5), fall=st.y*(2.+2.*h.y)+wxClock*(.03+.12*h.z*h.z)+h.y;
    vec3 own=dropHash(vec2(lane,floor(fall)));
    float at=fract(fall)-.1; // above the drop, in lengths of its lane
    float r=.12+.08*own.x, tall=r/per*(2.+2.*h.y)*1.5;
    vec2 q=vec2(x/r,at/tall);
    float soft=min(.7,foot/r), bead=1.-smoothstep(1.-soft,1.+soft,length(q));
    float thin=r*.55*(1.-smoothstep(.0,.62,at)), thread=at>0. ? (1.-smoothstep(thin-foot,thin+foot,abs(x)))*step(.001,thin) : 0.;
    return bead>=thread ? vec3(q,bead) : vec3(x/max(thin,.01)*.8,0.,.7*thread);
  }
  // At a place on the airplane, in its own axes: how the water's skin leans off the surface, and its cover.
  // \`wide\` is how much of the airplane a pixel spans, m.
  vec4 wxDrops(vec3 at,vec3 n,float wetness,float wide){
    float much=smoothstep(.02,.5,wetness)*smoothstep(-.3,.1,n.y);
    if(much<=0.) return vec4(0.);
    vec3 side=abs(n);
    bool top=side.y>max(side.x,side.z), across=side.x>side.z;
    vec2 st=top ? at.xz : across ? at.zy : at.xy;
    float steep=1.-smoothstep(.55,.95,side.y);
    vec3 drop=dropBead(st,105.,much*mix(.62,.4,steep),wide);
    if(steep>0. && drop.z<.5){ vec3 run=dropRun(st,46.,much*.6*steep,wide); if(run.z>drop.z) drop=run; }
    if(drop.z<.5){ vec3 small=dropBead(st+.37,240.,much*.7,wide); if(small.z>drop.z) drop=small; }
    vec2 lean=drop.xy;
    return vec4(top ? vec3(lean.x,0.,lean.y) : across ? vec3(0.,lean.y,lean.x) : vec3(lean,0.),drop.z);
  }
`

/** Stands the rain in beads on an outer paint of the airplane. The weather pass (src/weather/sky.ts) gives it the airplane's axes. */
export const beads = (fragment: string) => `
  #ifdef WX_CLOUD_LIGHT
    ${dropLib}
  #endif
  ` + fragment.replace('#include <lights_physical_fragment>', `
    float wxBeaded=0.;
    #ifdef WX_CLOUD_LIGHT
      if(wxHaze.z>.02){
        mat3 axes=mat3(wxMudFrame);
        vec3 spot=(cameraPosition-wxMudFrame[3].xyz+wxRay)*axes;
        float wide=length(fwidth(spot));
        #ifdef SKIN_LINED
          if(!gl_FrontFacing) wide=1.;
        #endif
        if(wide<.006){
          vec4 drop=wxDrops(spot,inverseTransformDirection(normal,viewMatrix)*axes,wxHaze.z*(1.-wxRoofed(wxAircraft)),wide);
          wxBeaded=drop.w;
          if(wxBeaded>0.){
            // The light a bead takes in at the top it lays on the paint along its foot.
            float foot=-(axes*drop.xyz).y-.4*drop.z;
            diffuseColor.rgb*=mix(1.,.62+.75*smoothstep(-.1,.9,foot),wxBeaded);
            vec3 lean=wxBeaded*.95*(viewMatrix*vec4(axes*drop.xyz,0.)).xyz;
            normal=normalize(normal+lean);
            #ifdef USE_CLEARCOAT
              clearcoatNormal=normalize(clearcoatNormal+lean);
            #endif
            roughnessFactor=mix(roughnessFactor,.1,wxBeaded);
          }
        }
      }
    #endif
    #include <lights_physical_fragment>
    #ifdef USE_CLEARCOAT
      material.clearcoat=mix(material.clearcoat,1.,wxBeaded);
      material.clearcoatRoughness=mix(material.clearcoatRoughness,.04,wxBeaded);
    #endif`)
