import * as T from 'three'
import { altitude, bank, random } from '../land'
import { smooth } from '../math'
import { ecology, hardwoods } from './ecology'
import { crownSampling } from './crowns'
import { distantCrown } from './flora/distantMix'
import { groveAtlas, groveSpan, krummholz } from './flora/groves'
import { exteriorTile } from './perimeter'

const groveFar = 3650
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
    const vars = 'varying float visibility, elevation, mirrorX, tone, lod; varying vec2 cell, upright; varying vec3 lit;\n'
    shader.vertexShader =
      vars + 'attribute vec2 tree; uniform vec3 wxSun; uniform vec2 groveViewport;\n' +
      shader.vertexShader
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          float d=distance(position,cameraPosition);
          visibility=smoothstep(780.,1150.,d)*(1.-smoothstep(2850.,${groveFar}.,d));
          if(visibility<.03) {
            gl_Position=vec4(2.,2.,2.,1.);
            return;
          }
          upright=normalize(viewMatrix[1].xy+vec2(0.,.0001));
          float id=floor(tree.x);
          cell=vec2(mod(id,8.),floor(id/8.));
          tone=.81+.38*fract(tree.x);
          mirrorX=fract(tree.x*13.)<.5 ? -1. : 1.;
          vec3 eye=(cameraPosition-position)/max(d,.001);
          elevation=smoothstep(.08,.67,eye.y);
          vec3 right=normalize(vec3(eye.z,0.,-eye.x)+vec3(.0001,0.,0.));
          vec3 sun=normalize(vec3(wxSun.x,max(.16,wxSun.y),wxSun.z));
          lit=vec3(mirrorX*dot(right,sun),dot(cross(eye,right),sun),dot(eye,sun));
          transformed.y+=tree.y*.5;
        `)
        .replace('gl_PointSize = size;', `gl_PointSize = tree.y * ${groveSpan} * projectionMatrix[1][1];`)
        .replace('gl_PointSize *= ( scale / - mvPosition.z );', 'gl_PointSize *= ( groveViewport.x / - mvPosition.z );')
        .replace('#include <logdepthbuf_vertex>', `
          gl_PointSize=min(groveViewport.y,gl_PointSize);
          lod=clamp(log2(128./max(1.,gl_PointSize)),0.,4.);
          #include <logdepthbuf_vertex>
        `)
    shader.fragmentShader =
      vars + crownSampling + 'uniform sampler2D groveColor, groveRelief;\n' +
      shader.fragmentShader.replace('#include <map_particle_fragment>', `
        vec2 p=vec2(gl_PointCoord.x-.5,.5-gl_PointCoord.y);
        vec2 local=vec2(mirrorX*dot(p,vec2(upright.y,-upright.x)),dot(p,upright));
        // Half a texel at the coarsest allowed mip keeps all taps in this cell.
        if(max(abs(local.x),abs(local.y))>.4375) discard;
        local+=.5;
        vec2 uv=(cell+local)/vec2(8.,4.);
        vec2 high=uv+vec2(0.,.5);
        vec4 sampleColor=mix(textureLod(groveColor,uv,lod),textureLod(groveColor,high,lod),elevation);
        vec4 shape=mix(textureLod(groveRelief,uv,lod),textureLod(groveRelief,high,lod),elevation);
        diffuseColor=foliage(sampleColor,visibility);
        shape/=sampleColor.a;
        vec2 xy=shape.xy*2.-1.;
        vec3 n=vec3(xy,sqrt(max(0.,1.-dot(xy,xy))));
        float direct=max(0.,dot(n,lit));
        #ifdef WX_CLOUD_LIGHT
          direct*=wxDirect(cameraPosition+wxRay);
        #endif
        diffuseColor.rgb*=tone*shape.w*(.83+direct*(.36+.60*shape.z));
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
    const shore = y > 2.4 && y < 425 ? bank(u, v) : 0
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
    const edge = site.cover - Math.min(west.cover, east.cover, north.cover, south.cover)
    const crest = site.y - Math.min(Math.max(west.y, east.y), Math.max(north.y, south.y))
    const priority = Math.max(smooth(.14, .55, edge), smooth(2, 10, crest), 1 - smooth(24, 65, site.shore))
    site.score = site.cover * (.29 + .71 * priority) - rng()
  }
  const selected = sites.filter(s => s.score > 0).sort((a, b) => b.score - a.score)
  for (const { u, v, y, shore, cover } of selected.slice(0, groveLimit)) {
    const south = (y - altitude(u, v + 6)) / 6
    const slope = Math.max(Math.abs(south), Math.abs(y - altitude(u + 6, v)) / 6)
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
    trees.push(id + tree % 1, twisted || scrub ? Math.max(4.1, h * .62) : h)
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
