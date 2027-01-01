import { seat } from './close/seat'
import { bury, sunkSolid, trodLib, trodUniforms } from './snowCover'
import { lastSoil } from './ecology'
import * as T from 'three'
import { cardTransmission, crownHue, crownShelter, standLight, transmission } from './flora/transmission'
import { stemHeight, stemLean, stemMatrix } from './flora/standForm'
import { crownColor, crownGeometry, crownHeight, crownSampling, crownUV, row, sprayRow } from './crowns'
import { scatter } from './scatter'
import { capacity, coverReach, groundPlots } from './flora/cover'
import { treeIndex } from '../render/plots'
import { temporalSurface } from '../render/post/surface'
import { reflectLayer } from '../render/reflection'
import { random } from '../land'
import { crownRange, felled, flyway, streamStands } from './stands'
import { brokenStems } from '../trees/broken'
import type { Obstacle } from '../world'
import { bakeCrowns } from './flora/crownBake'
import { PlantWind, plantMotion } from './flora/wind'
import { coarsest, obliqueUV, obliqueViews, obliqueWidth, tileHeight, tileWidth } from './flora/oblique'
import { groundModels, reachShoots, species, treeModels } from './boughs'
import { sampleStem, type Stem } from './plant'
import { shadeField, shadeSpan } from './shade'
import { sunlight } from './weather'

type Surface = (x: number, z: number) => number
const cellSize = 600
const farBase = 280,
  metresPerHeight = 88
// The shader fades out before the edge of the candidate ring.
const nearStart = 30, nearEnd = 52,
  nearRadius = nearEnd + 1
// Within the first span the photographed boughs of a spruce give way to its
// own shoots. The shoots let go over the second, once the boughs are whole.
const boughsIn = [5.5, 7.5], shootsOut = [7.8, 9.8]
const span = (metres: number[]) => metres.map((m) => m.toFixed(2)).join(',')
type Stand = { x: number; z: number; trees: Stem[] }

function populate(surface: Surface, obstacles: Obstacle[]) {
  const rng = random(235),
    stands = new Map<string, Stand>()
  scatter(flyway.left, flyway.top, flyway.right, flyway.bottom, 9, (x, z) => {
    const stem = sampleStem(x, z, surface, rng)
    if (!stem) return
    stem.h = stemHeight(stem.y, stem.z, stem.id, stem.angle, stem.h)
    const a = Math.floor(x / cellSize),
      b = Math.floor(z / cellSize),
      key = a + ',' + b
    if (!stands.has(key))
      stands.set(key, { x: (a + 0.5) * cellSize, z: (b + 0.5) * cellSize, trees: [] })
    stands.get(key)!.trees.push(stem)
    stem.lean = stemLean(stem.y, stem.z, stem.width, stem.id, stem.angle)
    obstacles.push(stem)
  })
  return [...stands.values()]
}

// Let each LOD reach full MSAA coverage before its neighbour recedes.
// Both write depth, so the overlap cannot reveal the ground through a crown.
const fade = `smoothstep(${nearStart}., ${nearEnd}., distance(cameraPosition, instanceMatrix[3].xyz))`
// Close to, one texel of a photograph spans a hand's breadth. Hang the scanned
// shoots of the mesh over it again, in rows that sweep out from the trunk.
const shootDetail = /* glsl */ `
  uniform sampler2D leafSheet;
  // Coverage and brightness of the shoots at a point in the tree, in metres,
  // both about zero.
  vec2 shootLayer(vec2 p, float needle, float size, float lod) {
    float side=p.x<0. ? -1. : 1.;
    vec2 q=vec2(abs(p.x),p.y+mix(.1,.42,needle)*abs(p.x))/(size*vec2(1.,.5));
    float line=floor(q.y);
    q.x+=fract(sin(line*12.9898+side*4.1)*43758.5453);
    float along=fract(q.x+.5*floor(q.y));
    // Rows 0.2 to 0.8 of the cell are full of leaves in every shoot used here.
    vec2 at=vec2(mix(.5,0.,needle)+.25*(.06+.86*along),.75+.25*(.26+.48*fract(q.y)));
    vec4 shoot=textureLod(leafSheet,at,lod);
    return vec2(shoot.a-.55,dot(shoot.rgb,vec3(.3,.6,.1))*mix(4.6,13.,needle)-1.);
  }
`
/** The light on a card, in the units of a Lambert surface: the beam, the open sky and the ground below. */
export class CardLight {
  readonly uniforms = {
    cardBeam: { value: new T.Color() },
    cardSky: { value: new T.Color() },
    cardSoil: { value: new T.Color() },
  }
  private sun?: T.DirectionalLight
  private hemi?: T.HemisphereLight

  /** Read the lights that fall on the meshes. */
  update(scene: T.Scene) {
    this.sun ??= scene.children.find(o => o instanceof T.DirectionalLight)
    this.hemi ??= scene.children.find(o => o instanceof T.HemisphereLight)
    const { sun, hemi } = this
    if (!sun || !hemi) return
    const { cardBeam, cardSky, cardSoil } = this.uniforms
    // The probe adds its own sky and ground to the hemisphere's.
    const probe = scene.environmentIntensity
    cardBeam.value.copy(sun.color).multiplyScalar(sun.intensity / Math.PI)
    cardSky.value.copy(hemi.color).multiplyScalar(hemi.intensity / Math.PI + probe / Math.max(1e-4, hemi.color.g))
    cardSoil.value.copy(hemi.groundColor).multiplyScalar(hemi.intensity / Math.PI + .16)
  }
}

type CrownSheet = { color: T.Texture; relief: T.Texture }
export function crownsMaterial(
  { color, relief, oblique, leaves }: CrownSheet & { oblique: CrownSheet; leaves?: T.Texture }, wind = new PlantWind(),
  shade?: T.IUniform<T.Texture | null>, light = new CardLight(),
) {
  const mat = new T.MeshBasicMaterial({ map: color, alphaToCoverage: true, side: T.DoubleSide })
  temporalSurface(mat, { previousPosition: 'priorCrown', reactive: .015 })
  mat.onBeforeRender = wind.measure
  mat.customProgramCacheKey = () => (shade ? 'stand-crowns' : 'crowns')
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.crownRelief = { value: relief }
    shader.uniforms.leafSheet = { value: leaves ?? color }
    shader.uniforms.obliqueColor = { value: oblique.color }
    shader.uniforms.obliqueRelief = { value: oblique.relief }
    Object.assign(shader.uniforms, wind.uniforms, light.uniforms)
    shader.uniforms.sun = { value: sunlight }
    if (shade) shader.uniforms.treeShade = shade
    const vars = cardTransmission + 'varying vec2 secondUV; varying vec2 weights; varying vec4 obliqueAB; varying vec4 obliqueC; flat varying vec3 obliqueWeights; flat varying vec4 obliqueTiles; flat varying vec2 lastTile; flat varying float kind; varying float visibility; flat varying vec2 heading; flat varying vec3 leafTint; flat varying float slender; varying float standBeam; varying vec2 inTree;\n'
    shader.vertexShader =
      vars +
      'uniform sampler2D treeShade;\n' + crownHue + standLight +
      crownUV + obliqueViews + obliqueUV + plantMotion + `
      // Upright, the card is a side of the tree. Seen from above it faces the
      // eye and spans the height and the breadth of the crown together.
      vec3 cardOffset(vec3 view, vec3 right, float w, float h, bool tilted) {
        if(!tilted) return right*position.x*w+vec3(0.,h*(position.y+.49),0.);
        vec3 up=cross(view,right);
        return right*position.x*w*1.04+up*position.y*(1.03*h*up.y+1.04*w*view.y)+vec3(0.,.5*h,0.);
      }
      vec3 cardRight(vec3 eye) {
        return normalize(vec3(eye.z,0.,-eye.x)+vec3(.0001,0.,0.));
      }
      ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      vec3 root=instanceMatrix[3].xyz;
      vec3 eye=cameraPosition-root;
      float dist=length(eye);
      float id=floor(instanceColor.r);
      float w=instanceMatrix[0].x, h=instanceMatrix[1].y;
      float reach=min(${crownRange}.,${farBase}.+h*${metresPerHeight}.);
      // Trees leave one by one over a third of the way, not as a front.
      reach*=.64+.36*fract(instanceColor.g*17.31+instanceColor.b*29.7);
      bool spray=normal.y<.5;
      if(dist<=${nearStart}. || dist>=reach || (spray && (dist>=168. || id>=14.))) {
        gl_Position=vec4(2.,2.,2.,1.);
        return;
      }
      // Match the real tree's rotation through the close transition.
      float angle=fract(instanceColor.r)*8.;
      mat2 rotate=mat2(cos(angle),-sin(angle),sin(angle),cos(angle));
      float relief=1.-smoothstep(86.,168.,dist);
      float fade=${fade};
      visibility=smoothstep(0.,.56,fade)*(1.-smoothstep(.86*reach,reach,dist));
      if(visibility<.03) {
        gl_Position=vec4(2.,2.,2.,1.);
        return;
      }
      vec3 offset, outward;
      kind=id;
      secondUV=vec2(0.);
      obliqueAB=vec4(0.);
      obliqueC=vec4(0.);
      obliqueWeights=vec3(0.);
      obliqueTiles=vec4(0.);
      lastTile=vec2(0.);
      bool tilted=false;
      if(spray) {
        vec2 radial=rotate*normal.xz;
        vec2 tangent=vec2(radial.y,-radial.x);
        float u, facing;
        // World bearing of the photographed +X axis.
        heading=id<8. ? (normal.x<0. ? -radial : radial) : tangent;
        if(id<8.) {
          // A spruce fan extends from the trunk out along its bearing.
          // Keep the whole plane parallel to its stem, including the lean.
          // Its outer tips are free to turn without a detached silhouette.
          float extent=.46+.04*normal.x;
          float y=uv.y*(.984+.016*normal.z);
          offset=vec3(radial.x,0.,radial.y)*uv.x*w*extent;
          offset.y=y*h;
          u=.5+(normal.x<0.?-.5:.5)*uv.x;
          facing=abs(dot(tangent,eye.xz-instanceMatrix[1].xz*eye.y/h))/dist;
          outward=vec3(radial.x,.34+.48*y,radial.y);
        } else {
          // Hardwood sprays sit on the outer forks of a broader crown.
          float y=.64+normal.x*.067+position.y*.55;
          offset.xz=(radial*(.25-.13*position.y)+tangent*position.x*.62)*w;
          offset.y=y*h;
          outward=normalize(vec3(radial.x,.47+position.y,radial.y)+vec3(tangent.x,0.,tangent.y)*position.x*1.9);
          u=uv.x;
          facing=abs(dot(radial,eye.xz)+(.13/.55)*w/h*eye.y)/dist;
        }
        vMapUv=crownUV(id,${sprayRow}.,vec2(u,uv.y),${crownHeight}.);
        weights=vec2(1.,0.);
        // Avoid blade-like streaks from vertical sprays viewed from
        // above. The overhead layer takes over as their footprint shrinks.
        float overhead=smoothstep(.54,.92,eye.y/dist);
        visibility*=relief*(.69+.31*uv.y)*smoothstep(.12,.42,facing)*(1.-.88*overhead);
      } else {
        vec3 view=eye/dist;
        vec3 right=cardRight(eye);
        heading=rotate[0];
        // Squared direction cosines favour the nearest projection.
        // Equal weights at the seam keep both sides of a turn continuous.
        vec2 local=view.xz*rotate;
        weights=local*local;
        weights=weights.yx/max(.00001,weights.x+weights.y);
        // Drop negligible (<4.5%) faces continuously so most fragments
        // execute one or two atlas fetches.
        weights=max(vec2(0.),weights-.045);
        weights/=max(.00001,weights.x+weights.y);
        // The line of sight, in the proportions of the photographs.
        float girth=girths[int(id)];
        vec3 seen=normalize(vec3(eye.xz*rotate*girth/w,(eye.y-.5*h)/h).xzy);
        float overhead=smoothstep(.12,.29,seen.y);
        tilted=overhead>0.;
        offset=cardOffset(view,right,w,h,tilted);
        vec2 side=uv;
        if(tilted) {
          side=.5+position.xy*vec2(1.04,1.03+1.04*w*view.y/max(.05*h,h*length(view.xz)));
          vec3 at=vec3(offset.xz*rotate*girth/w,offset.y/h-.5).xzy;
          vec2 a, b, c;
          nearestViews(seen,a,b,c,obliqueWeights);
          // One photograph should lead. Equal shares show three trees.
          obliqueWeights=max(vec3(0.),obliqueWeights-.12);
          obliqueWeights*=overhead/dot(obliqueWeights,vec3(1.));
          obliqueAB=vec4(onPhotograph(a,at,seen,girth),onPhotograph(b,at,seen,girth));
          obliqueC=vec4(onPhotograph(c,at,seen,girth),side);
          obliqueTiles=vec4(obliqueTile(id,a),obliqueTile(id,b));
          lastTile=obliqueTile(id,c);
          weights*=1.-overhead;
        }
        vMapUv=crownUV(id,local.y>=0.?0.:${row * 2}.,side,${crownHeight}.);
        secondUV=crownUV(id,local.x>=0.?${row}.:${row * 3}.,side,${crownHeight}.);
        vec3 up=vec3(0.,1.,0.), screenUp=cross(view,right);
        float pitch=smoothstep(.54,.98,view.y);
        // Interpolate the unnormalised spruce surface, so the middle
        // faces the eye while the silhouette rolls around the trunk.
        if(id<8.) outward=view*.53+right*position.x*2.3+up*(.34+position.y*.56);
        else outward=normalize(view*.64+right*position.x*2.+up*position.y);
        // A dome faces the sky, with the same curvature around both
        // horizontal axes even on slender spruce.
        vec3 dome=view*.72+2.1*(right*position.x+screenUp*position.y);
        outward=mix(outward,dome,pitch);
      }
      #ifdef TEMPORAL_COVERAGE
        // Sprays are fixed to the trunk. Impostors also turn with the eye.
        vec3 priorCrown=offset;
        if (!spray) {
          vec3 oldEye=taaEye-root;
          priorCrown=cardOffset(normalize(oldEye),cardRight(oldEye),w,h,tilted);
        }
        float oldDist=length(taaEye-root);
        float oldSway=swaySeen(plantAirBefore,id,h,oldDist);
        if(oldSway>0.) priorCrown.xz+=oldSway*trunkSway(plantAirBefore,plantWind(plantAirBefore,root,0.),id,root,h,priorCrown.y/h);
        priorCrown.xz+=instanceMatrix[1].xz*(priorCrown.y/h);
        priorCrown+=root;
      #endif
      float seenSway=swaySeen(plantAir,id,h,dist);
      if(seenSway>0.) offset.xz+=seenSway*trunkSway(plantAir,plantWind(plantAir,root,0.),id,root,h,offset.y/h);
      inTree=spray ? vec2((id<8. ? uv.x : position.x)*w*.5,offset.y) : vec2(position.x*w,h*(position.y+.5)*(tilted ? max(.4,cross(eye/dist,cardRight(eye)).y) : 1.));
      vec3 transformed=offset/vec3(w,h,w);
      // The weather's own boost for cards is off. The beam below has it.
      leafGlow=vec3(0.);
      // The blue of the stem was left out of the instance. It follows from
      // the other two: autumn leaves lose it as they turn.
      vec2 hue=instanceColor.gb;
      float ratio=hue.x/max(.001,hue.y), turned=clamp((.8*ratio-1.02)/(.58+.13*ratio),0.,1.);
      float blue=id>=8. && id<14. ? (.45-.24*turned)/(.8-.13*turned) : .88;
      leafTint=vec3(hue,hue.y*blue)*crownHue(id,angle,hue);
      slender=w/h;
      vColor.rgb=vec3(1.);
      standBeam=1.;
      ${shade ? `
      vec2 cover=textureLod(treeShade,root.xz/${shadeSpan}.,0.).rg;
      float up=offset.y/h, sheltered=1.-smoothstep(340.,460.,dist);
      vColor.rgb*=mix(1.,standLight(cover.g,up),sheltered);
      standBeam=mix(1.,standLight(cover.r,up),sheltered);
      ` : ''}
    `,
      )
    shader.fragmentShader =
      vars +
      transmission + crownUV + obliqueUV + crownSampling + `
      uniform vec3 sun, cardBeam, cardSky, cardSoil;
      uniform sampler2D crownRelief, obliqueColor, obliqueRelief;
      // Add one photograph from above. Nothing lies outside its frame.
      void addOblique(vec2 uv, vec2 tile, float weight, float share, inout vec4 color, inout vec4 surface, inout float covered) {
        if(weight<=0.) return;
        vec2 at=obliqueAt(tile,clamp(uv,0.,1.));
        vec2 rim=abs(uv-.5);
        if(max(rim.x,rim.y)>.5) return;
        vec4 texel=crownLevel(obliqueColor,at,${coarsest}.);
        color+=texel*weight;
        if(share<=0.) return;
        surface+=crownLevel(obliqueRelief,at,${coarsest}.)*share;
        covered+=texel.a*share;
      }
      ` + shootDetail +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec4 sampleColor=vec4(0.), surface=vec4(0.), texel;
      float covered=0.;
      // Shape comes from the nearest projections alone. A neighbour fades
      // in continuously once it carries a real share of the crown.
      float leading=max(max(weights.x,weights.y),max(obliqueWeights.x,max(obliqueWeights.y,obliqueWeights.z)));
      vec2 share=max(vec2(0.),weights-.5*leading);
      vec3 shareAbove=max(vec3(0.),obliqueWeights-.5*leading);
      float shares=share.x+share.y+dot(shareAbove,vec3(1.));
      share/=shares;
      shareAbove/=shares;
      // A tilted card reaches past both ends of the upright photographs.
      bool framed=obliqueWeights==vec3(0.) || max(abs(obliqueC.z-.5),abs(obliqueC.w-.5))<=.5;
      if(framed && weights.x>0.) {
        texel=crown(map,vMapUv);
        sampleColor+=texel*weights.x;
        if(share.x>0.) {
          surface+=crown(crownRelief,vMapUv)*share.x;
          covered+=texel.a*share.x;
        }
      }
      if(framed && weights.y>0.) {
        texel=crown(map,secondUV);
        sampleColor+=texel*weights.y;
        if(share.y>0.) {
          surface+=crown(crownRelief,secondUV)*share.y;
          covered+=texel.a*share.y;
        }
      }
      addOblique(obliqueAB.xy,obliqueTiles.xy,obliqueWeights.x,shareAbove.x,sampleColor,surface,covered);
      addOblique(obliqueAB.zw,obliqueTiles.zw,obliqueWeights.y,shareAbove.y,sampleColor,surface,covered);
      addOblique(obliqueC.xy,lastTile,obliqueWeights.z,shareAbove.z,sampleColor,surface,covered);
      // Restore dense interior coverage across blended projections, then
      // sharpen alpha-to-coverage with screen-space derivatives and drive
      // LOD fades via cutoff erosion so partial MSAA coverage stays on a 1px edge.
      float baseCoverage=min(1.,sampleColor.a*(1.35-.35*sampleColor.a));
      float rawAlpha=clamp(baseCoverage+.50*baseCoverage*(1.-baseCoverage),0.,1.);
      float isConifer=step(kind,7.5);
      float baseCut=mix(.24,.34,isConifer);
      float cutoff=mix(baseCut,.94,1.-clamp(visibility,0.,1.));
      // Texels of the leading photograph under one pixel.
      vec2 step2=obliqueWeights==vec3(0.) ? fwidth(vMapUv*vec2(textureSize(map,0)))
        : fwidth(obliqueC.zw)*vec2(${tileWidth}.,${tileHeight}.)*float(textureSize(obliqueColor,0).x)/${obliqueWidth}.;
      float texels=length(step2);
      float solid=rawAlpha, magnified=1.-smoothstep(1.2,3.2,texels);
      if(magnified>0. && kind<13.5) {
        float metre=length(fwidth(inTree));
        float cell=float(textureSize(leafSheet,0).x)*.25;
        vec2 shoots=shootLayer(inTree,isConifer,1.15,log2(max(1.,metre*cell*.8)))
          +.6*shootLayer(inTree.xy*vec2(1.,-1.)+vec2(.31,7.7),isConifer,.7,log2(max(1.,metre*cell*1.3)));
        solid=rawAlpha;
        rawAlpha+=shoots.x*magnified*1.9*rawAlpha*(1.2-rawAlpha);
        sampleColor*=1.+clamp(shoots.y,-.55,.8)*magnified*vec4(vec3(.75),0.);
      }
      float width=max(fwidth(rawAlpha),mix(.09,.0001,isConifer));
      float coverage=clamp((rawAlpha-cutoff)/width+.5,0.,1.);
      // Near the walking ring each texel is a hand's breadth of twigs and sky.
      // Give multisampling its share of both instead of a hard paper edge.
      // A hard edge fuses small leaves into large ones, so broadleaved crowns
      // stay open at every distance.
      float openness=.85*mix(1.,magnified,isConifer);
      float airy=clamp((sampleColor.a+.8*(rawAlpha-solid)-.26)*2.+.5,0.,1.)*smoothstep(0.,.6,visibility);
      coverage=mix(coverage,airy,openness);
      coverage=floor(4.*coverage+.5)*.25;
      // Magnified, a single sample is the haze around a shoot and hangs in the sky as a fleck.
      if(visibility<.03 || coverage<mix(.1,.3,magnified)) discard;
      diffuseColor*=vec4(sampleColor.rgb/max(.23,sampleColor.a),coverage);
      surface/=max(.02,covered);
      // Leaves carry the season and the tree's own hue. Bark carries neither.
      diffuseColor.rgb*=mix(vec3(1.),leafTint,clamp(surface.a,0.,1.));
      // Light the photographed branches where they stand in the world.
      vec3 bough=surface.rgb*2.-1.;
      bough.xz=bough.x*heading+bough.z*vec2(-heading.y,heading.x);
      // The photograph was taken in the proportions of the prototype.
      bough.y*=slender;
      bough=normalize(bough+vec3(0.,.0001,0.));
      #ifdef WX_CLOUD_LIGHT
        // Boughs in the photograph hold snow on their backs, as the mesh does.
        // What lies under another one is dark there and stays bare.
        float load=max(wxSnow,.85*smoothstep(0.,.12,wxLying.x));
        float open=smoothstep(.028,.095,dot(diffuseColor.rgb,vec3(.25,.65,.1)));
        snowSeat=load*mix(.55*smoothstep(.45,.9,bough.y),smoothstep(.3,.75,bough.y)*open,isConifer);
      #endif
    `,
      ).replace('#include <alphatest_fragment>', `
        #ifdef WX_CLOUD_LIGHT
          // The light of the mesh this card stands in for. A leaf on the far
          // side of the crown has the whole depth of it between it and the sun.
          float incidence=dot(bough,sun), needle=1.-step(7.5,kind);
          float through=leafTransmission(incidence,dot(normalize(wxRay),sun))*smoothstep(0.,.12,wxSun.y);
          vec3 reflectance=max(0.,incidence)+vec3(.88,.75,.47)*(through*clamp(surface.a,0.,1.)*mix(1.,.13,needle));
          float buried=mix(1.,mix(.74,.66,needle)*exp(-mix(1.1,2.2,needle)*max(0.,-incidence)),clamp(surface.a,0.,1.));
          vec3 light=cardBeam*reflectance*(buried*standBeam*cloud)+mix(cardSoil,cardSky,.5+.5*bough.y);
          // The weather lights every card evenly. Take that back out.
          diffuseColor.rgb*=light/(max(wxLight,vec3(.0001))*mix(.45,1.,mix(cloud,1.,wxDeck.w)));
        #endif
      `)
  }
  // Stand on the close ground like the mesh, or the tree jumps as it changes.
  return seat(mat, 'instanceMatrix[3].xyz')
}

// The scanned relief of each leaf, in view space. The frame comes from screen
// derivatives, so take it before any fragment is discarded.
const sprigRelief = /* glsl */ `
  uniform sampler2D leafRelief;
  vec3 sprigNormal = vec3(0.);
  vec3 sprigBump(vec3 px, vec3 py, vec2 uv, vec2 dx, vec2 dy, float strength) {
    float det=dx.x*dy.y-dx.y*dy.x;
    vec3 across=(px*dy.y-py*dx.y)*sign(det), up=(py*dx.x-px*dy.x)*sign(det);
    float a=dot(across,across), b=dot(up,up);
    if(a<1e-14 || b<1e-14) return vec3(0.);
    vec2 n=textureGrad(leafRelief,uv,dx,dy).rg*2.-1.;
    return (across*inversesqrt(a)*n.x+up*inversesqrt(b)*n.y)*strength;
  }
`

// Snow lies in a cushion along the back of a twig, and the twig hangs under it.
const snowedShoot = /* glsl */ `
  vec3 snowedShoot(float load) {
    if(load<=0.) return vec3(0.);
    if(flex<0.) return vec3(0.,.02*load*clamp(.3*normal.y,0.,1.),0.);
    vec2 arm=(mat3(instanceMatrix)*(position-joint)).xz;
    return vec3(0.,load*(.025*(1.-abs(2.*uv.y-1.))-.35*length(arm)),0.);
  }
`
// The mesh, its shadow and its place in the previous frame all move alike.
const treePose = (shoots = false) => /* glsl */ `
  attribute vec4 limb;
  ${shoots ? snowedShoot : ''}
  vec3 plantPose(mat4 air, float near) {
    return treeMotion(air,vec4(limb.xyz,max(0.,limb.w)),instanceMatrix[3].xyz,instanceMatrix[1].y,length(instanceMatrix[0].xyz),position,near)${shoots ? '+snowedShoot(air[3].w)' : ''};
  }
  vec3 plantedBefore() {
    float d=distance(cameraPosition,instanceMatrix[3].xyz);
    return (instanceMatrix*vec4(position,1.)).xyz+plantPose(plantAirBefore,1.-smoothstep(${nearStart}.,${nearEnd}.,d));
  }
`
const brushPose = /* glsl */ `
  float brushOwn() { return fract(dot(instanceMatrix[3].xz,vec2(.15,.21))*81.74); }
  vec3 plantPose(mat4 air) {
    // Fallen timber lies still.
    if(flex<-1.) return vec3(0.);
    vec3 root=instanceMatrix[3].xyz;
    vec3 move=brushMotion(air,root,mat3(instanceMatrix)*position,position.y,brushOwn());
    // A wheel over any part of it breaks the whole plant down along the track.
    float pressed=trodNear(root.xz,min(.35,.35*length(instanceMatrix[0].xyz)));
    if(pressed>0.) {
      float turn=6.2832*brushOwn(), tall=max(0.,position.y)*instanceMatrix[1].y;
      vec2 way=trodWay(root.xz,vec2(cos(turn),sin(turn)));
      move=mix(move,tall*vec3(.8*way.x,-.88,.8*way.y),pressed);
    }
    return move;
  }
  vec3 plantedBefore() { return (instanceMatrix*vec4(position,1.)).xyz+plantPose(plantAirBefore); }
`

// Coverage in whole samples. Between them the card dithers, and the dots show.
const wholeSamples = 'floor(4.*diffuseColor.a+.5)*.25'

// Snow on a leafy surface: it lies in pillows along what faces the sky,
// bridges the gaps between shoots and leaves the needles at the rim bare.
// Boughs droop, so their backs and the thickness of the snow show from below
// too, until the eye is well under them. Single shoots hide it much sooner.
// `mass` is the coverage of the shoots over about a hand's breadth.
const boughSnow = (shoots: boolean) => /* glsl */ `
  float snowClump(vec2 p) {
    vec2 i=floor(p), f=fract(p);
    f*=f*(3.-2.*f);
    vec4 h=fract(sin(dot(i,vec2(12.99,78.23))+vec4(0.,12.99,78.23,91.22))*437.585);
    return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
  }
  // \`p\` counts clumps along the card.
  float boughSnow(float load, vec3 plane, vec3 toward, float mass, vec2 p, float open) {
    float above=dot(toward,mix(plane*sign(plane.y),vec3(0.,1.,0.),.5));
    // Small clumps are gone before they are finer than a pixel.
    float fine=1.-smoothstep(.15,.6,length(fwidth(p))*2.7);
    float clump=.7*snowClump(p*.45)+.3*mix(.5,snowClump(p*2.7+7.),fine);
    return load*smoothstep(.1,.6,abs(plane.y))*smoothstep(${shoots ? '-.3,.15' : '-.62,.02'},above)*open
      *smoothstep(.2,.78,mass-${shoots ? '.95*clump+.3' : '.6*clump+.2'});
  }
`

// Three fills in the map and its cutoff from the branches themselves. The
// shadow has no eye of its own to fade by, so its boughs always move.
export function branchShadow(wind: PlantWind) {
  const mat = new T.MeshDepthMaterial()
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wind.uniforms)
    shader.vertexShader = plantMotion + treePose() + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      transformed += inverse(mat3(instanceMatrix))*plantPose(plantAir,1.);
    `)
  }
  return seat(mat, 'instanceMatrix[3].xyz')
}

export function branchMaterial(
  detail: { map: T.Texture; relief?: T.Texture },
  wind = new PlantWind(),
  shade?: T.Texture,
  // The light left at the foot of every tree, for the trees themselves.
  stand?: T.IUniform<T.Texture | null>,
  // The shoots of spruce at arm's length, on their own sheet.
  shoots = false,
) {
  const ground = !!shade
  const mat = new T.MeshLambertMaterial({
    // Tangent frames derived after alpha discard produce bright HDR
    // outliers on NVIDIA OpenGL. Both meshes already carry outward normals.
    map: detail.map,
    alphaToCoverage: true,
    alphaTest: ground ? 0 : 0.21,
    vertexColors: true,
    side: T.DoubleSide,
  })
  temporalSurface(mat, { previousPosition: 'plantedBefore()', reactive: .04 })
  mat.customProgramCacheKey = () => (ground ? 'undergrowth' : (stand ? 'stand-' : '') + (shoots ? 'shoots' : 'branches'))
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wind.uniforms)
    shader.uniforms.leafRelief = { value: detail.relief ?? null }
    if (shade) Object.assign(shader.uniforms, trodUniforms, { treeShade: { value: shade } })
    else if (stand) shader.uniforms.treeShade = stand
    const vars = 'varying float fade, leaf;\n' + (ground ? '' : 'varying float barkHeight, held, hem, lodge;\n')
    shader.vertexShader =
      vars + 'uniform sampler2D treeShade; attribute float flex;\n' + (shoots ? 'attribute vec3 joint;\n' : '') + plantMotion + (ground ? trodLib + brushPose : treePose(shoots) + crownHue + crownShelter + standLight) +
      shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        ground ? '#include <beginnormal_vertex>' : `
          #include <beginnormal_vertex>
          if(flex>=0.) {
            vec3 radial=vec3(position.x,position.y-.43,position.z);
            objectNormal=normalize(normal+radial*1.35);
          }
        `,
      ).replace(
        '#include <defaultnormal_vertex>',
        ground ? '#include <defaultnormal_vertex>' : `
          // Three's scale-only normal transform omits stem lean. Solve
          // transpose(instanceMatrix) * n = objectNormal for this basis.
          mat3 basis = mat3(instanceMatrix);
          vec2 lateral = (basis[0].xz*objectNormal.x + basis[2].xz*objectNormal.z)
            / dot(basis[0],basis[0]);
          float up = (objectNormal.y-dot(basis[1].xz,lateral))/basis[1].y;
          vec3 transformedNormal = normalMatrix*vec3(lateral.x,up,lateral.y);
        `,
      ).replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      vec3 root = instanceMatrix[3].xyz;
      vec3 offset = mat3(instanceMatrix)*position;
      leaf = step(0.,flex) * mix(.13,1.,step(.5,flex));
      ${
        ground
          ? `
      float dist = distance(cameraPosition,root);
      // Small tufts and cushions in the inner plots never exceed 37 cm.
      bool fine = instanceMatrix[1].y < .38;
      fade = fine ? smoothstep(9.,${coverReach.inner}.,dist) : smoothstep(21.,${coverReach.outer}.,dist);
      vec2 cover = textureLod(treeShade,root.xz/${shadeSpan}.,0.).rg;
      // The live shadow map casts the direct beam through nearby branches.
      // Retain only the diffuse shelter term there.
      float shade = cover.g;
      #ifndef USE_SHADOWMAP
        shade = mix(shade,cover.r,.61);
      #endif
      float variation = brushOwn();
      bool fallen = flex < -1.;
      float heightLight = fallen ? .87 : .22+.83*max(0.,position.y);
      // Negative marks timber, for the snow that lies on it.
      leaf = fallen ? -1. : leaf*(.68+.32*shade);
      vColor.rgb *= mix(vec3(.82,.87,.96),vec3(1.34,1.09,.88),variation)
        * (fallen ? .8+.2*shade : .62+.38*shade)*heightLight;
      // Three applies the instance matrix. Undo it for a move in metres.
      transformed += inverse(mat3(instanceMatrix))*plantPose(plantAir);
      if (fade >= 1. || (!fallen && snowDepth(root.xz) > 1.1*instanceMatrix[1].y)) {
        gl_Position = vec4(2.,2.,2.,1.);
        return;
      }
      `
          : `
      fade=${shoots ? `smoothstep(${span(shootsOut)},distance(cameraPosition,root+mat3(instanceMatrix)*joint))` : fade};
      if(fade >= 1.) {
        gl_Position = vec4(2.,2.,2.,1.);
        return;
      }
      float reach = length(position.xz);
      hem = max(0.,-limb.w);
      // Snow comes down on the outer boughs. The inner ones lie under a roof.
      lodge = max(smoothstep(.72,.98,crownShelter(position,limb.x<7.5)),smoothstep(.5,.75,position.y));
${shoots ? '' : `      // Needles clothe the upper bole of a spruce, and hold snow as the boughs do.
      if(flex<0.) lodge = limb.x<7.5 && reach<.03 ? smoothstep(.3,.55,position.y) : 0.;`}
      held = ${shoots ? '1.' : `flex==0. ? smoothstep(${span(boughsIn)},distance(cameraPosition,root+offset)) : 1.`};
      ${shoots ? `
        // An old tree carries wide fans of shoots, a young one single sprays.
        float breadth=length(instanceMatrix[0].xyz);
        bool black=limb.x>3.5, wide=black ? breadth>2.4 : breadth>5.4;
        vMapUv = flex<0. ? vec2(uv.x,(4.+56.*uv.y)/1024.)
          : vec2(.5*(uv.x+(wide ? 1. : 0.)),1.-(480.*(uv.y+(black ? 1. : 0.)))/1024.);
      ` : ''}
      // Three applies the instance matrix. Undo it for a move in metres.
      transformed += inverse(mat3(instanceMatrix))*plantPose(plantAir,1.-fade);
      // Loose flaps of bark keep their own strip of the sheet.
      barkHeight = flex<-1.5 ? -1. : offset.y;
      if(flex<0.) vColor.rgb = ${shoots ? 'color.rgb' : 'mix(color.rgb,vec3(1.),lodge)'};
      if(flex>0.) vColor.rgb *= vec3(.91,1.09,1.14);
      if(flex==0.) vColor.rgb *= 1.22*mix(vec3(.84,.86,.88),vec3(1.),smoothstep(.08,.36,reach));
      if(flex>=0.) {
        float angle=mod(atan(-instanceMatrix[0].z,instanceMatrix[0].x),6.2831853);
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= crownHue(limb.x,angle,instanceColor.rg);
        #endif
        vColor.rgb *= crownShelter(position,limb.x<7.5);
      }
      ${stand ? `vColor.rgb *= standLight(textureLod(treeShade,root.xz/${shadeSpan}.,0.).g,position.y);` : ''}
      `
      }
    `,
      )
    shader.fragmentShader =
      vars + transmission + sprigRelief + (ground ? '' : boughSnow(shoots)) +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          ground
            ? `
          vec4 sprig = texture2D(map,vMapUv);
          sprigNormal = sprigBump(-dFdx(vViewPosition),-dFdy(vViewPosition),vMapUv,dFdx(vMapUv),dFdy(vMapUv),1.);
          float rawAlpha = sprig.a;
          // Soften the cut line of the lowest leaves without thinning
          // opaque timber or the small, individually modelled blades.
          if(vMapUv.y < .5) {
            float base = fract(4.*vMapUv.y) + .32*(sprig.g-.1);
            rawAlpha *= mix(.36,1.,smoothstep(.015,.23,base));
          }
          float cutoff = mix(.26,.96,fade);
          diffuseColor.a *= clamp((rawAlpha-cutoff)/max(fwidth(rawAlpha),.0001)+.5,0.,1.);
          diffuseColor.a = ${wholeSamples};
          if(fade > .94 || diffuseColor.a < .1) discard;
          diffuseColor.rgb *= sprig.rgb;
          #ifdef WX_CLOUD_LIGHT
            // Snow lies on moss and lichen, the last three cells, whatever their colour. Gaps between the sprigs stay dark.
            if(vMapUv.x>.25 && vMapUv.y<.25) snowSeat=.85*max(wxSnow,.85*smoothstep(0.,.12,wxLying.x))*smoothstep(.03,.32,sprig.g);
          #endif
        `
            : `
          if(held<=0.) discard;
          // Ease out grazing sprays before the mip footprint stretches a
          // whole leaf cluster into a single streak. Keep opaque bark intact.
          vec2 dx=dFdx(vMapUv), dy=dFdy(vMapUv);
          float area=abs(dx.x*dy.y-dx.y*dy.x);
          float aspect=area/max(1.e-12,dot(dx,dx)+dot(dy,dy));
          vec4 sprig=texture2D(map,vMapUv,-.15);
          float texels=sqrt(area)*float(textureSize(map,0).x);
          // Past the wood a slope ends in shoots of every length, not in a line.
          float strand=vMapUv.x*210.;
          sprig.a*=step(hem,.74+.26*mix(fract(sin(floor(strand)*12.99)*437.58),
            fract(sin((floor(strand)+1.)*12.99)*437.58),smoothstep(0.,1.,fract(strand))));
          // Mip aspect misses foreshortened fans with an elongated UV
          // footprint. Fade those using the actual plane facing as well.
          vec3 plane=cross(dFdx(vViewPosition),dFdy(vViewPosition));
          float range2=dot(vViewPosition,vViewPosition);
          float facing=abs(dot(plane,vViewPosition)) *
            inversesqrt(max(1.e-24,dot(plane,plane)*range2));
          float spray=smoothstep(.04,.19,aspect)*smoothstep(${shoots ? '.01,.07' : '.035,.16'},facing);
          // Ease individual sprays out as the eye brushes through them.
          // Use radial distance so turning in place keeps the same gaps.
          spray*=smoothstep(${shoots ? '.12*.12,.36*.36' : '.28*.28,.84*.84'},range2);
          ${shoots ? '' : `// The atlas row immediately under the needles is opaque bark.
          // A grazing mip can read that row as a straight brown fringe.
          // Attenuate only where its filter crosses the cell boundary.
          float edge=abs(fract(vMapUv.y*4.)-.5);
          float footprint=clamp(4.*max(abs(dx.y),abs(dy.y)),.006,.12);
          spray*=smoothstep(.42*footprint,1.32*footprint,.5-edge);`}
          // Small bark scales track metres up the bole across segment
          // boundaries. Mirror within the bark cell, keeping mip gradients
          // continuous at the folds and clear of the adjacent paper bark.
          vec2 sheetUV=vMapUv;
          ${shoots ? '' : `vec2 grain=vec2(vMapUv.x*9.,barkHeight*1.63+vMapUv.x*.67);
          vec2 gx=dFdx(grain), gy=dFdy(grain);
          if(leaf<.01 && vMapUv.x<.25) {
            grain.x+=.065*sin(barkHeight*5.);
            vec2 uv=vec2(.006,.506)+.238*abs(fract(.5*grain)*2.-1.);
            vec3 scales=textureGrad(map,uv,.238*gx,.238*gy).rgb;
            sprig.rgb=mix(sprig.rgb,scales,.73)*vec3(1.05,1.14,1.22);
            if(lodge>0.) {
              // The needles of the first cell, laid along the bole.
              const vec2 span=.25*vec2(.75,.4);
              vec2 needles=vec2(barkHeight,vMapUv.x*5.+.13*sin(barkHeight*2.3));
              vec4 clad=textureGrad(map,vec2(.025,.825)+span*abs(fract(.5*needles)*2.-1.),span*dFdx(needles),span*dFdy(needles));
              sprig.rgb=mix(sprig.rgb,mix(.4*sprig.rgb,1.1*clad.rgb,clad.a),lodge);
            }
          }
          // Birch paper wraps the bole once and repeats up it in metres.
          if(leaf<.01 && vMapUv.x>.25 && barkHeight>=0.) {
            sheetUV.y=.506+.238*abs(fract(grain.y*.27)*2.-1.);
            sprig.rgb=textureGrad(map,sheetUV,vec2(dx.x,.238*.54*gx.y),vec2(dy.x,.238*.54*gy.y)).rgb;
          }`}
          sprigNormal=sprigBump(-dFdx(vViewPosition),-dFdy(vViewPosition),sheetUV,dx,dy,mix(.75,1.15,step(.01,leaf)));
          diffuseColor.rgb*=sprig.rgb;
          diffuseColor.a*=sprig.a*mix(1.,spray,step(.01,leaf));
          #ifdef WX_CLOUD_LIGHT
            float load=max(wxSnow,.85*smoothstep(0.,.12,wxLying.x));
            if(load>0. && leaf>.01) {
              float mass=texture2D(map,vMapUv,${shoots ? '2.5' : '1.5'}).a;
              // Needles stand through the snow and shade it between them.
              mass=mix(mass,sprig.a*(.55+3.*sprig.g),${shoots ? '.45' : '.2'});
              vec3 sky=(vec4(plane*inversesqrt(max(1.e-24,dot(plane,plane))),0.)*viewMatrix).xyz;
              snowSeat=boughSnow(load,sky,-wxRay*inversesqrt(range2),mass,vMapUv*${shoots ? 'vec2(28.,14.)' : '110.'},lodge);
              diffuseColor.a=max(diffuseColor.a,smoothstep(.35,.8,snowSeat)*mix(1.,spray,.5));
            } else if(load>0.) {
              float upward=(vec4(normalize(vNormal),0.)*viewMatrix).y;
              // A limb carries it in lengths along its back.
              snowSeat=load*${shoots ? `lodge*smoothstep(.05,.4,upward)*smoothstep(.2,.5,snowClump(vec2(vMapUv.x*7.,barkHeight*2.)))`
                : `max(.8*smoothstep(.5,.85,upward),lodge*.8*smoothstep(.2,.6,snowClump(vec2(vMapUv.x*40.,barkHeight*4.))))`};
            }
          #endif
        `,
        )
        .replace(
          '#include <alphatest_fragment>',
          ground
            ? ''
            : `
          float fadeOut = max(smoothstep(.44,1.,fade),1.-held);
          float rawAlpha = diffuseColor.a;
          float cutoff = mix(.4,.94,fadeOut);
          // Sharpen texture alpha edges to 1px AA while letting smooth
          // grazing spray fades (hardwood leaf domes) taper without hard shells.
          float edgeWidth = max(fwidth(sprig.a),.0001);
          float width = mix(max(edgeWidth,.12),edgeWidth,smoothstep(.25,.92,spray));
          // Once a pixel spans several leaves the filtered alpha is the share
          // of them that fill it. Pass it on as coverage: cutting it at a
          // threshold fuses the whole shoot into one solid paddle.
          float crowded = smoothstep(1.2,5.,texels) * step(.01,leaf) * (1.-fadeOut);
          // Boughs that overlap share their samples, so each has to fill a
          // little more than its own share or the sky pricks through.
          width = mix(width,.62,crowded);
          cutoff = mix(cutoff,.35,crowded);
          diffuseColor.a = clamp((rawAlpha-cutoff)/width+.5,0.,1.);
          diffuseColor.a = ${wholeSamples};
          if(fadeOut > .97 || diffuseColor.a < .1) discard;
        `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
          #include <normal_fragment_maps>
          // Cards share an outward canopy normal on both faces.
          normal = normalize(normal*faceDirection+sprigNormal);
          #ifdef WX_CLOUD_LIGHT
            // A cushion of snow is rounder than what it lies on, and open to the sky.
            if(snowSeat>0.) normal=normalize(mix(normal,(viewMatrix*vec4(0.,1.,0.,0.)).xyz+.8*sprigNormal,.7*min(1.,snowSeat)));
          #endif
        `,
        )
        .replace(
          '#include <lights_lambert_pars_fragment>',
          // Feed forward scattering through the same shadow and cloud
          // visibility as the solar beam. Local lamps stay Lambertian.
          T.ShaderChunk.lights_lambert_pars_fragment.replace(
            'vec3 irradiance = dotNL * directLight.color;',
            `
              vec3 reflectance = vec3(dotNL);
              #if NUM_DIR_LIGHTS > 0
                if (leaf>0. && all(equal(directLight.direction,directionalLights[0].direction))) {
                  float through = leafTransmission(dot(geometryNormal,directLight.direction),
                    -dot(geometryViewDir,directLight.direction));
                  #ifdef WX_CLOUD_LIGHT
                    through *= smoothstep(0.,.12,wxSun.y);
                  #endif
                  reflectance += vec3(.88,.75,.47)*(through*leaf);
                }
              #endif
              vec3 irradiance = reflectance * directLight.color;
            `,
          ),
        )
  }
  seat(mat, 'instanceMatrix[3].xyz')
  if (!ground) return mat
  mat.userData.snowCap = 'leaf<0.'
  return bury(mat, 'instanceMatrix[3]', `flex<-1. ? ${sunkSolid()} : depth`)
}

export function forest(scene: T.Scene, obstacles: Obstacle[], surface: Surface, wind = new PlantWind(), highDetail = false, renderer?: T.WebGLRenderer) {
  const stands = populate(surface, obstacles)
  const { models, shoots, branches, detail, close: twigs } = treeModels()
  // Tests build the stand without a GPU.
  const crowns = renderer
    ? bakeCrowns(renderer, models, detail.map, highDetail)
    : { color: new T.Texture(), relief: new T.Texture(), oblique: { color: new T.Texture(), relief: new T.Texture() } }
  const cards = crownGeometry()
  const crownShade: T.IUniform<T.Texture | null> = { value: null }
  const light = new CardLight()
  const far = crownsMaterial({ ...crowns, leaves: detail.map }, wind, crownShade, light)
  const close = branchMaterial(detail, wind, undefined, crownShade)
  const closest = branchMaterial(twigs, wind, undefined, crownShade, true)
  const cast = branchShadow(wind)
  close.addEventListener('dispose', () => cast.dispose())
  function batch(g: T.BufferGeometry, mat: T.Material, size: number) {
    const mesh = new T.InstancedMesh(g, mat, size)
    mesh.castShadow = mat === close
    if (mat === close) mesh.customDepthMaterial = cast
    mesh.receiveShadow = mat !== far
    // Nearest first, so what stands behind a bough is never shaded: shoots,
    // then whole trees, then their photographs and the undergrowth.
    mesh.renderOrder = mat === closest ? 1.8 : mat === close ? 1.9 : 2
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    if (mat === far || mat === close) mesh.layers.enable(reflectLayer)
    scene.add(mesh)
    // On live reload main disposes geometries and materials, but instance
    // buffers are owned by the InstancedMesh itself.
    const release = () => {
      mesh.dispose()
      g.removeEventListener('dispose', release)
    }
    g.addEventListener('dispose', release)
    return mesh
  }
  cards.addEventListener('dispose', () => shadows.texture.dispose())
  const matrix = new T.Matrix4(),
    color = new T.Color()
  function plantCards({ trees }: Stand, mesh: T.InstancedMesh, broken?: typeof brokenStems) {
    trees.forEach(({ x, y, z, h, width, id, angle }, i) =>
      mesh.setMatrixAt(i, stemMatrix(matrix, x, broken?.has(x, z) ? felled : y, z, h, width, id, angle, false)))
    mesh.instanceMatrix.needsUpdate = true
  }
  // Sort once. The prefix of taller stems keeps distant ridgelines
  // populated without submitting every sapling in the valley.
  const distant = stands.map((stand) => {
    stand.trees.sort((a, b) => b.h - a.h)
    const mesh = batch(cards, far, stand.trees.length)
    stand.trees.forEach((tree, i) => mesh.setColorAt(i, crownColor(color, tree)))
    plantCards(stand, mesh)
    mesh.computeBoundingSphere()
    return { stand, mesh }
  })
  let brokenAt = -1
  // Allow for displaced plots around the edge of the near ring.
  const near = models.map((g) => batch(g, close, 512))
  // Send all of this to the card now, or the first tree in reach stalls a frame.
  if (renderer) {
    for (const sheet of [detail.relief, twigs.map, twigs.relief]) renderer.initTexture(sheet)
    const bench = new T.Scene(), plain = new T.MeshBasicMaterial(), target = new T.WebGLRenderTarget(1, 1), before = renderer.getRenderTarget()
    for (const g of shoots.filter(Boolean)) {
      g.setDrawRange(0, 3)
      const mesh = new T.Mesh(g, plain)
      mesh.frustumCulled = false
      bench.add(mesh)
    }
    renderer.setRenderTarget(target)
    renderer.render(bench, new T.Camera())
    renderer.setRenderTarget(before)
    target.dispose()
    plain.dispose()
  }
  // The boughs cast the shadow of the shoots that stand in for them.
  const shooting = shoots.map((g) => batch(g, closest, 48))
  const surrounding = streamStands(scene, obstacles, cards, far, near)
  const nearby = treeIndex(stands)
  const shadows = shadeField(nearby, surrounding.stems)
  crownShade.value = shadows.texture
  const ground = branchMaterial(detail, wind, shadows.texture)
  const { cover: plants, log: wood } = groundModels()
  const cover = plants.map((g) => batch(g, ground, capacity))
  const logs = batch(wood, ground, 121)
  // Fallen timber is solid, unlike the crossed leaf sprays. It can cast
  // directly into the existing near map without an alpha-cutout pass.
  logs.castShadow = true
  const alder = batch(models[species.alder.start], ground, 121 * 6)
  const willow = batch(models[species.willow.start], ground, 121 * 6)
  const scatter = groundPlots(surface, cover, logs, alder, willow)
  const floor = [...cover, logs, alder, willow]
  const dynamic = [...near, ...shooting, ...floor]
  const last = new T.Vector3(Infinity, 0, 0)
  return {
    tint(color: number) {
      for (const mat of [far, close, closest, ground]) mat.color.setHex(color)
    },
    pendingGroves: () => surrounding.pending() + shadows.pending(),
    shadows: shadows.texture,
    branches,
    prototypes: { models, map: detail.map },
    update(camera: T.Vector3) {
      light.update(scene)
      if (brokenAt !== brokenStems.version) {
        brokenAt = brokenStems.version
        for (const { stand, mesh } of distant) plantCards(stand, mesh, brokenStems)
        surrounding.fell()
        last.x = Infinity
      }
      surrounding.update(camera)
      shadows.update(camera)
      // All candidate rings extend at least one metre past their shader
      // fades. Reuse instance buffers between steps, including in a turn.
      if (last.distanceToSquared(camera) < 1) return
      last.copy(camera)
      for (const { stand, mesh } of distant) {
        const distance = Math.hypot(camera.x - stand.x, camera.z - stand.z)
        const minHeight = (distance - cellSize * Math.SQRT1_2 - farBase) / metresPerHeight
        let lo = 0,
          hi = stand.trees.length
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (stand.trees[mid].h >= minHeight) lo = mid + 1
          else hi = mid
        }
        mesh.count = lo
        mesh.visible = lo > 0
      }
      // Close 3D trees (<=54 m) and ground cover (<=33 m) are strictly empty above the last soil.
      if (camera.y > lastSoil + 60) {
        for (let i = 0; i < dynamic.length; i++) {
          const mesh = dynamic[i]
          if (mesh.visible) {
            mesh.count = 0
            mesh.visible = false
          }
        }
        return
      }
      for (const mesh of dynamic) mesh.count = 0
      nearby(camera.x, camera.z, nearRadius, ({ x, y, z, h, width, id, angle, tint }) => {
        if ((x - camera.x) ** 2 + (y - camera.y) ** 2 + (z - camera.z) ** 2 > nearRadius ** 2 || brokenStems.has(x, z))
          return
        const mesh = near[id]
        if (mesh.count >= mesh.instanceMatrix.count) return
        mesh.setColorAt(mesh.count, tint)
        mesh.setMatrixAt(mesh.count++, stemMatrix(matrix, x, y, z, h, width, id, angle, true))
      })
      surrounding.close(camera)
      // Any spruce with a bough in reach, allowing for the metre until the next pass.
      shooting.forEach((mesh, id) => {
        const { instanceMatrix: from, instanceColor: hue, count } = near[id], at = from.array
        const reach: [number, number][] = [], limit = shootsOut[1] + 1
        let low = 1, high = 0
        for (let i = 0; i < count; i++) {
          const k = 16 * i, breadth = Math.hypot(at[k], at[k + 2])
          const beside = Math.max(0, Math.hypot(at[k + 12] - camera.x, at[k + 14] - camera.z) - 0.75 * breadth)
          const above = Math.max(0, camera.y - at[k + 13] - at[k + 5])
          const away = Math.hypot(beside, above)
          if (away >= limit) continue
          reach.push([away, i])
          const up = camera.y - at[k + 13], tall = at[k + 5]
          low = Math.min(low, (up - limit) / tall)
          high = Math.max(high, (up + limit) / tall)
        }
        reach.sort((a, b) => a[0] - b[0])
        for (const [, i] of reach.slice(0, mesh.instanceMatrix.count)) {
          mesh.setMatrixAt(mesh.count, matrix.fromArray(at, 16 * i))
          if (hue) mesh.setColorAt(mesh.count, color.fromArray(hue.array, 3 * i))
          mesh.count++
        }
        if (reach.length) reachShoots(mesh.geometry, low, high)
      })
      scatter(camera)
      for (let i = 0; i < dynamic.length; i++) {
        const mesh = dynamic[i]
        mesh.visible = mesh.count > 0
        if (!mesh.visible) continue
        const mat = mesh.instanceMatrix
        mat.clearUpdateRanges()
        mat.addUpdateRange(0, mesh.count * mat.itemSize)
        mat.needsUpdate = true
        const col = mesh.instanceColor
        if (col) {
          col.clearUpdateRanges()
          col.addUpdateRange(0, mesh.count * col.itemSize)
          col.needsUpdate = true
        }
        // Every active instance lies within the camera's near-ring or ground-cover reach.
        // Updating a camera-centered sphere in O(1) avoids per-step full-buffer bounding scans and GC.
        if (!mesh.boundingSphere) mesh.boundingSphere = new T.Sphere()
        mesh.boundingSphere.center.copy(camera)
        mesh.boundingSphere.radius = i < near.length + shooting.length ? nearRadius + 32 : coverReach.outer + 12
      }
    },
  }
}
