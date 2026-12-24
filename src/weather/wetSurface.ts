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
