import * as T from 'three'
import { smooth } from '../../land'
import { shadeSpan } from '../shade'

// What a fragment shader draws on the flat pieces that scrub.ts bends into
// plants. Every kind is cut out along its true edge and has veins with relief
// between them. Whatever is finer than a pixel runs together into a smaller solid shape.

/** Kinds of piece, as `sprig.z` names them. */
export const piece = { spray: 1, frond: 2, palm: 3, blade: 4, cane: 5, palms: 6 } as const

export const leafShapes = /* glsl */ `
  float leafLot(float a, float b) { return fract(sin(a*12.99+b*78.2)*43758.5); }

  // One leaf of devil's club, seven lobes about the stalk, one unit to the tip of
  // the middle lobe. Gives how far inside the edge a point lies, the height of the
  // blade between its veins, and how close to a vein it is.
  vec3 palmLeaf(vec2 p, float own, float pixel) {
    // No leaf is quite even.
    p+=vec2(.05*sin(4.*p.y+9.*own),.07*sin(3.4*p.x+17.*own));
    float side=abs(p.y), inside=-1., ahead=0., beside=0., scale=1.;
    const vec3 lobes[4]=vec3[4](vec3(1.,0.,1.),vec3(.697,.717,.91),vec3(.02,1.,.72),vec3(-.63,.777,.5));
    float seen=1.-smoothstep(.025,.07,pixel);
    for(int k=0;k<4;k++) {
      vec2 way=lobes[k].xy;
      float size=lobes[k].z, t=(p.x*way.x+side*way.y)/size, s=abs(side*way.x-p.x*way.y)/size;
      float wide=1.32*t*(1.-t)*(1.-.34*t);
      // Teeth point to the tip of their lobe, with small ones on the large.
      wide+=seen*(.055*(.5-fract(9.*t))+.022*(.5-fract(27.*t+.3)))*smoothstep(.12,.4,t)*(1.-smoothstep(.85,1.02,t));
      float here=(wide-s)*size;
      if(here>inside) { inside=here; ahead=t; beside=s; scale=size; }
    }
    // Side veins leave the rib of each lobe at an angle and the blade puffs up between them.
    float row=7.5*ahead-5.2*beside, puff=fract(row)-.5, small=fract(3.*row+9.*beside)-.5;
    float rib=smoothstep(0.,.06,beside), between=1.-4.*puff*puff;
    float height=(.3+.7*rib)*(.35+.65*between)+.12*(1.-4.*small*small)*seen;
    float vein=max(1.-smoothstep(.012,.035,beside*scale),.6*(1.-smoothstep(.05,.13,.5-abs(puff)))*(1.-smoothstep(.5,.9,ahead)));
    return vec3(inside,height,vein);
  }

  // A leaf too small to show its lobes: a spot that stops as much light.
  float palmSpot(vec2 p) { return .52-length(p-vec2(.12,0.)); }

  // Many leaves over one far piece, two deep and each turned its own way. They
  // end raggedly inside the piece, so that no edge of it is ever seen.
  vec4 palmCrowd(vec2 at, float pixel, float blur) {
    vec4 best=vec4(-1.,.5,0.,.5);
    for(int layer=0;layer<2;layer++) {
      vec2 grid=1.9*at+vec2(5.5)+.5*float(layer), cell=floor(grid);
      float own=leafLot(cell.x+3.*float(layer),cell.y), turn=6.283*fract(own*7.7);
      vec2 p=2.*(grid-cell-.5)-.35*vec2(fract(own*13.3)-.5,fract(own*29.7)-.5);
      if(length(cell-vec2(5.)-.5*float(layer))>1.75-.65*own) continue;
      p=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*p*(1.02+.5*fract(own*3.1))+vec2(.2,0.);
      vec3 leaf=blur<1. ? palmLeaf(p,own,pixel) : vec3(0.,.5,0.);
      leaf.x=mix(leaf.x,palmSpot(p),blur);
      if(leaf.x>best.x) best=vec4(leaf,own-.35*float(layer));
      if(best.x>0.) break;
    }
    return best;
  }

  // Half the width of a frond: bare below, widest a third of the way up.
  float frondReach(float at) {
    float left=max(0.,1.-at);
    return smoothstep(.1,.2,at)*(.52+2.17*min(at,.33))*left*(1.55-.55*left);
  }

  // A whole fern frond: "at" runs along the stalk and out to either side.
  // Leaflets are cut into lobes, and taper to a point as the frond does.
  // Gives how far inside, the height, the tone and how many leaflets a side it is drawn with.
  vec4 fernFrond(vec2 at, vec2 pixel, float own) {
    // Further off it has fewer and larger leaflets, each still a few pixels wide, so the edge stays a comb.
    float side=abs(at.y), raw=24.*pixel.x+3.*pixel.y, rows=max(6.,24./exp2(ceil(max(0.,log2(max(raw,.001)/.36)))));
    // Too far to tell even those apart, only the frond is left, as wide as what its leaflets cover.
    float reached=frondReach(at.x), blur=smoothstep(.5,1.2,raw*rows/24.), whole=2.*(.8*reached-side);
    if(blur>=1.) return vec4(whole,.6,.84,rows);
    float left=at.y>0. ? 1. : 0.;
    float row=rows*(at.x-(1.9+1.6*side)*side/24.)+.5*left, lot=floor(row), across=row-lot-.5;
    float mid=(lot+.5-.5*left)/rows, chance=leafLot(lot+31.*own,left);
    float reach=frondReach(mid)*(.9+.16*chance);
    float out1=side/max(.02,reach), wide=max(0.,.43*(1.-out1)*(1.+1.5*out1));
    float lobe=16.*side/max(.2,reach)-2.2*abs(across), part=fract(lobe);
    float tooth=sqrt(max(0.,4.*part*(1.-part))), cut=1.-smoothstep(.3,.85,16.*pixel.y/max(.2,reach));
    float size=.82+.3*leafLot(floor(lobe),lot+7.*sign(across));
    float edge=wide*mix(.72,.16+.84*tooth*size,cut);
    float inside=out1<1. ? edge-abs(across) : -1.;
    float height=1.-pow(abs(across)/max(.05,wide),2.)*.8+cut*.25*(tooth-.7);
    float tone=1.+.34*(chance-.5)+cut*(.12*(tooth-.75)-.24*(1.-smoothstep(.02,.09,abs(across))));
    // The gaps near the stalk close up into the shade between leaflets, and only the tips stand free.
    float web=mix(-1.,2.*(.66*reached-side),smoothstep(.2,.8,raw));
    if(web>inside && inside<.04) {
      tone=mix(.52,tone,smoothstep(-.12,.04,inside));
      inside=max(inside,min(web,.5));
    }
    inside=mix(inside,whole,blur);
    float stalk=.034*(1.15-at.x)-side;
    if(stalk>0. && blur<.9 && at.x<.985) return vec4(max(inside,24.*stalk),1.2,1.35-.5*own*(1.-at.x),rows);
    return vec4(inside,height,mix(tone,.84,blur),rows);
  }
`

/** How far to the side the leaflets of a frond come at `at`, as `fernFrond` draws them. The strip it is drawn on need be no wider. */
export function frondWidth(at: number) {
  for (let side = 1; side > .06; side -= .02) {
    const root = at - (1.9 + 1.6 * side) * side / 24, left = 1 - root
    if (root < 1 && smooth(.1, .2, root) * (.52 + 2.17 * Math.min(root, .33)) * left * (1.55 - .55 * left) * 1.06 >= side) return side
  }
  return .06
}

/** Tilts a normal by the height, in metres, of what is drawn on a surface. */
export const leafBump = /* glsl */ `
  vec3 leafBump(vec3 n, float height) {
    vec3 dx=-dFdx(vViewPosition), dy=-dFdy(vViewPosition), a=cross(dy,n), b=cross(n,dx);
    float area=dot(dx,a);
    vec3 lean=(dFdx(height)*a+dFdy(height)*b)*sign(area)/max(abs(area),1.e-9);
    // At a cut edge the height jumps. That is no slope.
    return normalize(n-lean*min(1.,.95/max(.0001,length(lean))));
  }
`

/**
 * The share of the sun that the trees around leave for a plant. Within the live
 * shadow map that map has it. Beyond, the shade the stands throw on the ground
 * takes over, by the same distances as on the ground itself (terrain.ts).
 * Put this after `<shadowmap_vertex>`, with `shadeHere` what the shade map holds at `root`.
 */
export const standBeam = (root: string) => /* glsl */ `
  #include <shadowmap_vertex>
  {
    float away=distance(cameraPosition,${root}), live=0.;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      vec2 receiver=abs(vDirectionalShadowCoord[0].xy-.5);
      live=(1.-smoothstep(.31,.49,max(receiver.x,receiver.y)))*(1.-smoothstep(17.,40.,away))*directionalLightShadows[0].shadowIntensity;
    #endif
    beamLeft=1.-.93*(1.-live)*(1.-smoothstep(360.,565.,away))*(1.-shadeHere.r);
  }
`
export const shadeAt = (root: string) => `textureLod(treeShade,${root}/${shadeSpan}.,0.).rg`

/** Sunlight on leaves, and through them. Clouds, shadows and the stands around dim both alike. */
export const leafLambert = T.ShaderChunk.lights_lambert_pars_fragment.replace(
  'vec3 irradiance = dotNL * directLight.color;',
  `float through = leafTransmission(dot(geometryNormal,directLight.direction),
                                    -dot(geometryViewDir,directLight.direction));
   vec3 irradiance = (dotNL + through * vec3(.77,.88,.42)) * directLight.color;
   #if NUM_DIR_LIGHTS > 0
     if(all(equal(directLight.direction,directionalLights[0].direction))) irradiance*=beamLeft;
   #endif`,
)
