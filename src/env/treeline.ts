import * as T from 'three'
import { altitude, bank, random } from '../land'
import { ecology, hardwoods, lastTree, steepest } from './ecology'
import { crownSampling } from './crowns'
import { canopyLift, distantCrown, groveGround, groveSite } from './flora/distantMix'
import { crownArrival, StandCover } from './flora/standCover'
import { groveAtlas, groveSpan, krummholz } from './flora/groves'
import { exteriorTile } from './perimeter'
import { crownRange } from './plant'

export const groveFar = 4900
export const groveVisibleRange = 4950
export const grovePrefetchRange = 5200

// Keep angular grove height constant across DPR, dynamic render scale, and the
// 432 px river reflection pass while respecting the GPU's hardware point limit.
export function groveViewportMetrics(viewportHeight: number, maxPointSize = 64) {
  const height = Math.max(1, viewportHeight)
  const cap = Math.max(1, maxPointSize)
  return {
    halfHeight: height * 0.5,
    maxPx: Math.min(cap, Math.max(1, height * 0.04)),
  }
}

const maxPointCache = new WeakMap<WebGLRenderingContext, number>()
const viewportScratch = new T.Vector4()

function gpuMaxPointSize(renderer: T.WebGLRenderer) {
  const gl = renderer.getContext?.() as WebGLRenderingContext | undefined
  if (!gl) return 64
  let cached = maxPointCache.get(gl)
  if (cached === undefined) {
    const range = gl.getParameter?.(gl.ALIASED_POINT_SIZE_RANGE) as ArrayLike<number> | null | undefined
    cached = range && Number.isFinite(range[1]) && range[1] > 0 ? range[1] : 64
    maxPointCache.set(gl, cached)
  }
  return cached
}

export function bindGroveViewport(points: T.Points, material: T.PointsMaterial) {
  const uniform = material.userData.groveViewport as { value: T.Vector2 } | undefined
  if (!uniform) return
  points.onBeforeRender = (renderer) => {
    renderer.getCurrentViewport(viewportScratch)
    const { halfHeight, maxPx } = groveViewportMetrics(viewportScratch.w, gpuMaxPointSize(renderer))
    uniform.value.set(halfHeight, maxPx)
  }
}

export function treelineMaterial(stands = new StandCover()) {
  const { map, relief } = groveAtlas()
  const groveViewport = { value: new T.Vector2(540, 42) }
  const material = new T.PointsMaterial({ alphaToCoverage: true })
  material.userData.groveViewport = groveViewport
  function release() {
    material.removeEventListener('dispose', release)
    map.dispose()
    relief.dispose()
  }
  material.addEventListener('dispose', release)
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, stands.uniforms)
    shader.uniforms.groveColor = { value: map }
    shader.uniforms.groveRelief = { value: relief }
    shader.uniforms.groveViewport = groveViewport
    const vars = `
      varying float visibility, elevation, mirrorX, tone, lod, bankSlope, exposure;
      varying vec2 cell, upright, upperAxis;
      varying vec3 lit, upperLight;
    `
    shader.vertexShader =
      vars + canopyLift + groveGround + crownArrival + 'attribute vec2 tree; uniform vec3 wxSun; uniform vec2 groveViewport;\n' +
      shader.vertexShader
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          float d=distance(position,cameraPosition);
          // The single trees of a stand leave by their height (forest.ts), and
          // its groves come in just before they do.
          float reach=min(${crownRange}.,280.+88.*tree.y);
          visibility=smoothstep(max(650.,.62*reach),max(950.,.9*reach),d)*(1.-smoothstep(3700.,${groveFar}.,d));
          // Keep a wooded skyline when the pilot turns towards a stand
          // still being planted. Its own plot releases each grove as the
          // individual crowns come in. Never put clumps in the foreground.
          if(plotOrigin.z>0. && d>300. && d<.9*${crownRange}.) {
            float pending=1.-arrivingCrown(position.xz,fract(tree.x*31.7),d);
            visibility=mix(visibility,1.,pending*smoothstep(300.,650.,d));
          }
          if(visibility<.03) {
            gl_Position=vec4(2.,2.,2.,1.);
            return;
          }
          float id=floor(tree.x);
          float vigour,cover,brush;
          vec2 grade;
          groveGround(tree.x,vigour,grade,cover,brush);
          tone=.84+.33*vigour;
          mirrorX=fract(tree.x*13.)<.5 ? -1. : 1.;
          vec3 eye=(cameraPosition-position)/max(d,.001);
          // Choose adjacent projections. The uppermost view faces north
          // on the ground, independent of the aircraft's bank and heading.
          float angle=asin(clamp(eye.y,0.,1.));
          float upper=step(PI*.25,angle);
          cell=vec2(mod(id,8.),floor(id/8.)+2.*upper);
          elevation=smoothstep(.09,.91,angle*(4./PI)-upper);
          vec3 ray=mat3(viewMatrix)*eye;
          vec2 slope=ray.xy/max(.001,ray.z);
          upright=normalize(viewMatrix[1].xy-slope*viewMatrix[1].z+vec2(0.,.0001));
          vec2 north=normalize(slope*viewMatrix[2].z-viewMatrix[2].xy+vec2(0.,.0001));
          // Each distant stand has its own horizontal orientation.
          // Rotate the overhead relief and light together in world space.
          float bearing=(fract(tree.x*19.37)-.5)*1.48;
          float c=cos(bearing), s=sin(bearing);
          vec2 along=c*north+s*vec2(north.y,-north.x);
          upperAxis=mix(upright,along,upper);
          vec3 right=normalize(vec3(eye.z,0.,-eye.x)+vec3(.0001,0.,0.));
          vec3 sun=normalize(vec3(wxSun.x,max(.16,wxSun.y),wxSun.z));
          // Follow the cross-slope in side projections. Overhead, the
          // ground occupies the screen plane and needs no vertical shear.
          bankSlope=clamp(dot(grade,right.xz),-.5,.5)*(1.-smoothstep(.45,.96,abs(eye.y)));
          exposure=smoothstep(-.08,.54,dot(normalize(vec3(grade.x,1.,grade.y)),sun));
          lit=vec3(mirrorX*dot(right,sun),dot(cross(eye,right),sun),dot(eye,sun));
          upperLight=mix(lit,vec3(mirrorX*(sun.x*c+sun.z*s),sun.x*s-sun.z*c,sun.y),upper);
          // Anchor the visible footprint even where the hardware caps
          // the point diameter. The lowest boughs stay embedded in the
          // raised forest floor as the individual trees disappear.
          float cap=groveViewport.y*d*max(.001,ray.z)/(groveViewport.x*projectionMatrix[1][1]*${groveSpan});
          float h=min(tree.y,cap);
          // Tall stands barely rise with it, so the skyline keeps its height.
          float lift=canopyLift(d,cover,-brush);
          transformed.y+=.5*h+max(.25*lift,lift-.5*h);
        `)
        .replace('gl_PointSize = size;', `gl_PointSize = tree.y * ${groveSpan} * projectionMatrix[1][1];`)
        .replace('gl_PointSize *= ( scale / - mvPosition.z );', 'gl_PointSize *= ( groveViewport.x / - mvPosition.z );')
        .replace('#include <logdepthbuf_vertex>', `
          gl_PointSize=min(groveViewport.y,gl_PointSize);
          lod=clamp(log2(128./max(1.,gl_PointSize)),0.,4.);
          #include <logdepthbuf_vertex>
        `)
    shader.fragmentShader =
      vars + crownSampling + 'uniform sampler2D groveColor, groveRelief; uniform float wxSolar;\n' +
      shader.fragmentShader.replace('#include <map_particle_fragment>', `
        vec2 p=vec2(gl_PointCoord.x-.5,.5-gl_PointCoord.y);
        p+=upright*bankSlope*dot(p,vec2(upright.y,-upright.x));
        // Keep both rotated footprints half a texel inside the cell at mip 4.
        if(dot(p,p)>.4375*.4375) discard;
        vec2 low=vec2(mirrorX*dot(p,vec2(upright.y,-upright.x)),dot(p,upright));
        vec2 high=vec2(mirrorX*dot(p,vec2(upperAxis.y,-upperAxis.x)),dot(p,upperAxis));
        vec2 uv=(cell+low+.5)/vec2(8.,6.);
        vec2 highUV=(cell+high+vec2(.5,2.5))/vec2(8.,6.);
        vec4 a=textureLod(groveColor,uv,lod), b=textureLod(groveColor,highUV,lod);
        vec4 sampleColor=mix(a,b,elevation);
        diffuseColor=foliage(sampleColor,visibility);
        vec4 shape=mix(textureLod(groveRelief,uv,lod),textureLod(groveRelief,highUV,lod),elevation)/sampleColor.a;
        vec2 xy=shape.xy*2.-1.;
        vec3 n=vec3(xy,sqrt(max(0.,1.-dot(xy,xy))));
        float beam=dot(n,mix(lit,upperLight,elevation*b.a/sampleColor.a));
        float direct=smoothstep(-.21,.94,beam)*(.36+.64*exposure);
        #ifdef WX_CLOUD_LIGHT
          direct*=wxSolar*wxDirect(cameraPosition+wxRay);
        #endif
        // Interlocked lower boughs see blue skylight. Exposed leaders
        // and the crowns facing the sun retain the warm direct beam.
        // Kept low, for no hill casts its shadow on them.
        vec3 ambient=mix(vec3(.30,.38,.46),vec3(.58,.64,.66),shape.w);
        vec3 light=ambient+direct*vec3(1.30,1.09,.76)*(.42+.78*shape.z);
        diffuseColor.rgb*=tone*shape.w*light;
      `)
  }
  return material
}

export function treeline() {
  const material = treelineMaterial()
  return (x: number, z: number, prepared?: ReturnType<typeof distantRoots>) => {
    const { roots, trees } = prepared ?? distantRoots(x, z)
    if (!roots.length) return
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(roots, 3))
    geometry.setAttribute('tree', new T.BufferAttribute(trees, 2))
    const points = new T.Points(geometry, material)
    points.renderOrder = 2
    bindGroveViewport(points, material)
    return points
  }
}

const across = 28
export const groveLimit = across * across

// One grove is about as many trees as the near forest grows on 37 m square,
// so the share of sites that carry one is simply the cover of the wood.
function appendGroves(x: number, z: number, roots: number[], trees: number[]) {
  const rng = random(Math.imul(x, 174337) ^ Math.imul(z, 751813) ^ 531)
  const step = 1024 / across
  for (let j = 0; j < across; j++) for (let i = 0; i < across; i++) {
    const u = x + (i + .05 + .9 * rng()) * step, v = z + (j + .05 + .9 * rng()) * step
    const chance = rng(), roll = rng(), variant = rng(), size = rng()
    const y = altitude(u, v)
    if (y < 2.4 || y > lastTree) continue
    const shore = bank(u, v)
    if (shore < 8) continue
    const south = (y - altitude(u, v + 6)) / 6
    const east = (y - altitude(u + 6, v)) / 6
    const slope = Math.max(Math.abs(south), Math.abs(east))
    if (slope > steepest) continue
    const stand = ecology(u, v, y, shore, slope, south)
    if (chance >= stand.canopy * (1 - stand.burn)) continue
    // A third of the crowns in a mixed grove are gold, and all of them in a pure
    // one. Split the two so that together they show the share the near trees have.
    const gold = hardwoods(stand)
    const pure = Math.max(gold * .25, gold * 1.5 - .5)
    const pick = roll < pure ? roll / pure * gold : gold + (roll - pure) / (1 - pure) * (1 - gold)
    const mixed = rng() * (1 - pure) < 3 * (gold - pure)
    const [tree, h] = distantCrown(stand, u, v, pick, variant, size)
    const scrub = stand.willow + stand.alder > .54
    const twisted = stand.high > .48 && tree < 8
    const id = twisted ? krummholz : scrub ? 12 + Math.floor(3 * variant) :
      tree >= 8 ? Math.floor(tree) : (mixed ? 4 : 0) + Math.floor(tree) % 4
    roots.push(u, y, v)
    trees.push(groveSite(id, tree % 1, stand, east, south), twisted || scrub ? Math.max(4.1, h * .62) : h)
  }
}

export function distantRoots(x: number, z: number) {
  const roots: number[] = [], trees: number[] = []
  appendGroves(x, z, roots, trees)
  return { roots: new Float32Array(roots), trees: new Float32Array(trees) }
}

// The 4096 m parent splits by 5243 m. Its 2048 m children therefore
// outlive the entire fade, even when the 1024 m terrain has coarsened.
export function tileGroves(x: number, z: number) {
  const roots: number[] = [], trees: number[] = []
  for (const u of [x, x + 1024]) for (const v of [z, z + 1024]) {
    if (exteriorTile(u, v, 1024)) continue
    appendGroves(u, v, roots, trees)
  }
  return { roots: new Float32Array(roots), trees: new Float32Array(trees) }
}
