import * as T from 'three'
import { altitude, bank, random, smooth } from '../land'
import { ecology, hardwoods } from './ecology'
import { crownSampling } from './crowns'
import { canopyLift, distantCrown, groveGround, groveSite } from './flora/distantMix'
import { groveAtlas, groveSpan, krummholz } from './flora/groves'
import { exteriorTile } from './perimeter'

export const groveFar = 3650
export const groveVisibleRange = 3700
export const grovePrefetchRange = 3950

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

export function treelineMaterial() {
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
    shader.uniforms.groveColor = { value: map }
    shader.uniforms.groveRelief = { value: relief }
    shader.uniforms.groveViewport = groveViewport
    const vars = `
      varying float visibility, elevation, mirrorX, tone, lod, bankSlope, exposure;
      varying vec2 cell, upright, upperAxis;
      varying vec3 lit, upperLight;
    `
    shader.vertexShader =
      vars + canopyLift + groveGround + 'attribute vec2 tree; uniform vec3 wxSun; uniform vec2 groveViewport;\n' +
      shader.vertexShader
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          float d=distance(position,cameraPosition);
          visibility=smoothstep(1650.,2150.,d)*(1.-smoothstep(2850.,${groveFar}.,d));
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
          transformed.y+=.5*h+.72*canopyLift(d,cover,-brush);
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
        vec3 ambient=mix(vec3(.48,.62,.79),vec3(.91,.98,1.06),shape.w);
        vec3 light=ambient+direct*vec3(1.32,1.12,.78)*(.42+.78*shape.z);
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

export const groveLimit = 144

// A jittered survey doubles as the candidate set. Compare neighbouring
// samples instead of resampling four more terrain/ecology sites per root.
function appendGroves(x: number, z: number, roots: number[], trees: number[]) {
  const rng = random(Math.imul(x, 174337) ^ Math.imul(z, 751813) ^ 531)
  const sites = Array.from({ length: 256 }, (_, i) => {
    const u = x + ((i % 16) + .1 + .8 * rng()) * 64
    const v = z + ((i >> 4) + .1 + .8 * rng()) * 64
    const y = altitude(u, v)
    const shore = y > 2.4 && y < 600 ? bank(u, v) : 0
    const stand = shore > 5 ? ecology(u, v, y, shore) : undefined
    const cover = stand ? stand.canopy * (1 - stand.burn) : 0
    return { u, v, y, shore, cover, score: 0 }
  })
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i]
    if (site.cover < .08) continue
    const west = i % 16 ? sites[i - 1] : site
    const east = i % 16 < 15 ? sites[i + 1] : site
    const north = sites[i - 16] ?? site, south = sites[i + 16] ?? site
    const barest = Math.min(west.cover, east.cover, north.cover, south.cover)
    // A dip among thick woods is no edge.
    const inside = smooth(.12, .3, barest)
    const edge = (site.cover - barest) * (1 - inside)
    const crest = site.y - Math.min(Math.max(west.y, east.y), Math.max(north.y, south.y))
    const priority = Math.max(smooth(.14, .55, edge), smooth(2, 10, crest), 1 - smooth(24, 65, site.shore))
    // Groves mark edges, crests and scattered woods. Inside a closed forest the
    // painted canopy says enough, and a lone grove would float on top of it.
    site.score = site.cover * (.29 + .71 * priority) * (1 - .96 * inside * (1 - priority)) - rng()
  }
  const selected = sites.filter(s => s.score > 0).sort((a, b) => b.score - a.score)
  for (const { u, v, y, shore, cover } of selected.slice(0, groveLimit)) {
    const south = (y - altitude(u, v + 6)) / 6
    const east = (y - altitude(u + 6, v)) / 6
    const slope = Math.max(Math.abs(south), Math.abs(east))
    if (slope > .72) continue
    const stand = ecology(u, v, y, shore, slope, south)
    const [tree, h] = distantCrown(stand, u, v, rng(), rng(), rng())
    const scrub = cover < .26 || stand.willow + stand.alder > .54
    const gold = hardwoods(stand)
    const mixed = gold > .18 && gold < .65
    const twisted = stand.high > .48 && tree < 8
    const id = twisted ? krummholz : scrub ? 12 + Math.floor(3 * rng()) :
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
