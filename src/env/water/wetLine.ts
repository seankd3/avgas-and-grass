// A single shoreline mesh must span the full seasonal range. Keep its
// bounds tied to the feather, patchiness and swash used in the shader.
const feather = .48, relief = .17, runup = .14
export const wetLineAbove = feather + relief + runup
export const wetLineBelow = .18

export const wetLine = /* glsl */ `
  float beachWetness(float height, float depthPixel, float patchiness, float wash){
    float top = ${feather} - max(0.,.02-.5*depthPixel);
    return 1.-smoothstep(.02,top,height+${relief}*(2.*patchiness-1.)-${runup}*wash);
  }
  float beachCoverage(float height, float dist){
    return smoothstep(-${wetLineBelow},-.02,height)*(1.-smoothstep(16.,64.,dist));
  }
`
