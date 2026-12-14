import * as T from 'three'
import { altitude, bank, random } from '../land'
import { ecology } from './ecology'
import { crownSampling } from './crowns'
import { distantCrown, distantWidth } from './flora/distantMix'

export function treelineMaterial(atlas: T.Texture) {
  const material = new T.PointsMaterial({ map: atlas, size: 1, alphaToCoverage: true })
  material.onBeforeCompile = (shader) => {
    // Shade like the near crown impostors: the same stem tint, height
    // gradient and sunward light, so a grove keeps its colour at handover.
    const vars = 'varying float treeId, visibility, ratio;\nvarying vec3 tint, lit;\n'
    shader.vertexShader =
      vars +
      'attribute vec2 tree;\nuniform vec3 wxSun;\n' +
      distantWidth +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        float d=distance(position,cameraPosition);
        treeId=floor(tree.x);
        float young=fract(tree.x)/.98;
        float seed=fract(sin(dot(position.xz,vec2(12.9898,78.233)))*43758.5453);
        tint=treeId>=8. ? vec3(.94+.95*young,.86-.22*young,.757-.194*young) : vec3(.69+.28*young,.91,.8);
        tint*=.76+.47*seed;
        // Width jitter as in the near stand; the sign mirrors the cell.
        ratio=distantWidth(treeId)*(1.01+.49*fract(seed*7.31))*(fract(seed*3.17)<.5 ? -1. : 1.);
        vec3 view=normalize(cameraPosition-position);
        vec3 right=normalize(vec3(view.z,0.,-view.x)+vec3(.0001,0.,0.));
        vec3 sun=normalize(vec3(wxSun.x,max(.16,wxSun.y),wxSun.z));
        lit=vec3(dot(view,sun),dot(right,sun),sun.y);
        visibility=smoothstep(1050.,1430.,d)*(1.-smoothstep(1850.,2600.,d));
        transformed.y+=tree.y*.48;
      `,
        )
        .replace('gl_PointSize = size;', 'gl_PointSize = tree.y * size * projectionMatrix[1][1];')
        .replace(
          '#include <project_vertex>',
          `
        #include <project_vertex>
        if(visibility<.06) gl_Position=vec4(2.,2.,2.,1.);
      `,
        )
    shader.fragmentShader =
      vars +
      crownSampling +
      shader.fragmentShader.replace(
        '#include <map_particle_fragment>',
        `
      vec2 local=vec2(gl_PointCoord.x-.5,.5-gl_PointCoord.y);
      vec2 card=vec2(local.x/ratio+.5,gl_PointCoord.y);
      vec4 sampleColor=crown(map,sideUV(treeId,0.,vec2(card.x,1.-card.y)));
      if(card.x<0. || card.x>1.) discard;
      diffuseColor=foliage(sampleColor,visibility);
      float light=.92+.55*(.64*lit.x+2.*local.x*lit.y+local.y*lit.z)*inversesqrt(.41+4.*local.x*local.x+local.y*local.y);
      diffuseColor.rgb*=tint*clamp(.38+.69*(local.y+.49),.38,1.07)*light;
    `,
      )
  }
  return material
}

// A 1024 m parent is resident out to at least 2048 * 1.28 m. Own the
// silhouettes here, independently of which terrain children are visible.
// Roots are sampled once, never copied from the regularly spaced vertices.
export function treeline(atlas: T.Texture) {
  const material = treelineMaterial(atlas)
  return (x: number, z: number, prepared?: ReturnType<typeof distantRoots>) => {
    const { roots, trees } = prepared ?? distantRoots(x, z)
    if (!roots.length) return
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(roots, 3))
    geometry.setAttribute('tree', new T.BufferAttribute(trees, 2))
    const points = new T.Points(geometry, material)
    points.renderOrder = 2
    return points
  }
}

export function distantRoots(x: number, z: number) {
  const rng = random(Math.imul(x, 174337) ^ Math.imul(z, 751813) ^ 531)
  const roots: number[] = [],
    trees: number[] = []
  for (let i = 0; i < 400; i++) {
    const u = x + rng() * 1024,
      v = z + rng() * 1024,
      y = altitude(u, v)
    if (y < 2.4 || y > 425) continue
    const shore = bank(u, v)
    // Aspect only splits species; canopy and burn ignore it, so sample south only for accepted roots.
    const cover = ecology(u, v, y, shore, 0, 0)
    if (rng() > cover.canopy * (1 - cover.burn)) continue
    const south = (y - altitude(u, v + 6)) / 6
    const stand = ecology(u, v, y, shore, 0, south)
    roots.push(u, y, v)
    trees.push(...distantCrown(stand, u, v, rng(), rng(), rng()))
  }
  return { roots: new Float32Array(roots), trees: new Float32Array(trees) }
}
