/** How far off things under the water are looked for, in metres. */
export const sunkenReach = 600

// What stands on the bed is found in a copy of the opaque scene (src/render/solids.ts),
// followed along the ray the surface bends. The bed itself stays painted by the water.
// All positions here are measured from the eye.
export const sunkenSolids = /* glsl */ `
  uniform sampler2D solids;
  uniform mat4 solidClip;
  uniform float solidReach; // zero without a copy

  // The drawn bed, and anything at or above the surface, counts for nothing.
  float solidCover(float height, float top, float bed, float margin){
    return height<top-.003 ? smoothstep(margin,2.*margin,height-bed) : 0.;
  }

  vec4 solidTexel(vec2 p){
    vec2 size = vec2(textureSize(solids,0));
    return texelFetch(solids,ivec2(clamp(p,vec2(0.),size-1.)),0);
  }

  vec2 solidScreen(vec3 q){
    vec4 c = solidClip*vec4(q,1.);
    return .5+.5*c.xy/max(.001,c.w);
  }

  // How far the drawn scene stands above a point of the ray. Something that
  // breaks the surface hides what is behind it, so nothing is found there.
  float solidGap(vec3 q, float top, vec2 from, float bend){
    vec2 uv = from+bend*(solidScreen(q)-from);
    float height = solidTexel(floor(uv*vec2(textureSize(solids,0)))).a;
    return height<top ? height-q.y : -1.;
  }

  // Distance along the ray to the first thing drawn in its way, or -1, and how surely
  // the ray meets it.
  vec2 solidHit(vec3 at, vec3 ray, float path, float slack, vec2 from, float bend){
    float stride = path/8., lo = 0., hi = stride;
    float gap = solidGap(at+ray*hi,at.y,from,bend);
    for(int k=0;k<7;k++){
      if(gap<0.){
        lo = hi;
        hi += stride;
        gap = solidGap(at+ray*hi,at.y,from,bend);
      }
    }
    if(gap<0.) return vec2(-1.,0.);
    for(int k=0;k<5;k++){
      float middle = .5*(lo+hi);
      float g = solidGap(at+ray*middle,at.y,from,bend);
      if(g<0.) lo = middle;
      else {
        hi = middle;
        gap = g;
      }
    }
    // Still above the ray: it passes behind this edge, out of sight. Let the bed show
    // there, or the last row of the edge would smear on behind it.
    return vec2(hi,1.-smoothstep(.25*slack,slack,gap));
  }

  // Colour and depth below the surface of what the ray meets. solidShare
  // tells how much of the pixel it fills. fall is the slope of the bed.
  vec4 solidBelow(vec3 at, vec3 ray, float path, float bed, vec2 fall, float dist){
    solidShare = 0.;
    vec2 from = solidScreen(at);
    // Near the edge of the picture there is less to look at. Bend less there,
    // so that what is in view never drops out.
    vec2 shift = solidScreen(at+ray*path)-from, side = step(vec2(0.),shift);
    vec2 room = (side-from)/(shift+(2.*side-1.)*1.e-6);
    float bend = clamp(min(room.x,room.y),0.,1.);
    vec2 hit = solidHit(at,ray,path,.04+.003*dist,from,bend);
    if(hit.x<0. || hit.y<=0.) return vec4(0.);
    vec3 q = at+ray*hit.x;
    vec2 p = (from+bend*(solidScreen(q)-from))*vec2(textureSize(solids,0))-.5;
    vec2 base = floor(p), f = p-base;
    vec4 a = solidTexel(base), b = solidTexel(base+vec2(1.,0.));
    vec4 c = solidTexel(base+vec2(0.,1.)), d = solidTexel(base+vec2(1.,1.));
    float floorAt = bed+dot(fall,q.xz-at.xz), margin = .05+.0008*dist;
    vec4 w = vec4((1.-f.x)*(1.-f.y),f.x*(1.-f.y),(1.-f.x)*f.y,f.x*f.y)
           * vec4(solidCover(a.a,at.y,floorAt,margin),solidCover(b.a,at.y,floorAt,margin),
                  solidCover(c.a,at.y,floorAt,margin),solidCover(d.a,at.y,floorAt,margin));
    float share = dot(w,vec4(1.));
    if(share<.001) return vec4(0.);
    solidShare = share*hit.y*(1.-smoothstep(.7*solidReach,solidReach,dist));
    vec4 found = (a*w.x+b*w.y+c*w.z+d*w.w)/share;
    return vec4(found.rgb,at.y-found.a);
  }
`
