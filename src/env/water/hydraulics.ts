// Shared by the near grid and the optical surface. Flow is in m/s, depth
// in metres, and fall is positive bed drop per metre along the current.
export const hydraulics = /* glsl */ `
  float rapidEnergy(float speed, float depth, float fall, float wake){
    // Shallow-water Froude number. Cap the response as a thin sheet dries
    // out, and allow steep runs and turbulent bar wakes to break earlier.
    float froude = speed*inversesqrt(9.81*max(.12,depth));
    float shoal = smoothstep(.22,.93,froude);
    float chute = smoothstep(.012,.16,fall);
    float run = smoothstep(1.35,3.8,speed);
    // Deep, level runs can be fast but rarely break across their full
    // width. Keep the additional energy local to shoals and steep beds.
    float broken = min(1.,.65*shoal+.68*chute+.42*run*max(shoal,chute)+.48*wake);
    return smoothstep(.06,.32,depth)*smoothstep(.12,1.25,speed)*broken;
  }

  // Interpolate between the two nearest fixed headings. Rotating world
  // coordinates by a per-pixel angle would tear at every bend. Each axis
  // changes only where its weight is zero, including in reversing flow.
  void currentAxes(vec2 velocity, out vec2 axis, out vec2 diagonal, out float blend){
    vec2 a = abs(velocity);
    axis = a.x>a.y ? vec2(1.,0.) : vec2(0.,1.);
    diagonal = vec2(velocity.x*velocity.y<0. ? -1. : 1.,1.)*.70710678;
    blend = smoothstep(0.,1.,min(a.x,a.y)/max(.001,max(a.x,a.y)));
  }

  // Sample a stationary height field stretched across the flow. The slope,
  // displacement, spray and entrained air all follow the same local crest.
  vec3 pillow(vec2 p, vec2 axis, float lod){
    vec2 crossAxis = vec2(axis.y,-axis.x);
    vec2 uv = along(p,axis)*vec2(.010,.031);
    vec3 h = textureLod(field,uv,lod).rgb-.5;
    return vec3(-.82*h.r*crossAxis-2.55*h.g*axis,clamp(4.8*h.b,-1.,1.));
  }
  vec3 standingTrain(vec2 p, vec2 axis, vec2 diagonal, float blend, float reach, float footprint){
    // Warp the noise tile with the much longer reach shared by the banks.
    p += vec2(15.,-22.)*(reach-.5);
    float lod = .5*log2(max(16.,256.*footprint));
    return mix(pillow(p,axis,lod),pillow(p,diagonal,lod),blend);
  }
`
