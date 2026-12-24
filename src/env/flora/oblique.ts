import * as T from 'three'
import { species } from '../boughs'

// A pilot looks down on most of the forest. Eight bearings at each of four
// heights photograph every prototype from above, at the proportions of an
// average tree of its species. The crown shader blends the nearest three.
export const bearings = 8
export const heights = [20, 38, 57, 80].map(degrees => degrees * Math.PI / 180)

// Tiles in pixels on low quality. The clear border holds a texel of the
// coarsest sampled mip on either side.
export const tileWidth = 48, tileHeight = 80, border = 8, coarsest = 3
const stepX = tileWidth + 2 * border, stepY = tileHeight + 2 * border
const across = 4
export const obliqueWidth = across * bearings * stepX
export const obliqueHeight = (16 / across) * heights.length * stepY

/** Crown diameter over height, as each prototype is photographed. */
export const girths = Object.values(species).flatMap(({ count, width }) => Array<number>(count).fill(width))

// Half the view, a little wider than the tree it holds.
const halfWidth = (girth: number) => .52 * girth
const halfHeight = (girth: number, height: number) => .515 * Math.cos(height) + .52 * girth * Math.sin(height)

export type ObliqueCell = { id: number; bearing: number; height: number; rect: [x: number, y: number, width: number, height: number] }

export function obliqueCells(count: number) {
  const cells: ObliqueCell[] = []
  for (let id = 0; id < count; id++)
    for (let height = 0; height < heights.length; height++)
      for (let bearing = 0; bearing < bearings; bearing++) {
        const x = ((id % across) * bearings + bearing) * stepX + border
        const y = (Math.floor(id / across) * heights.length + height) * stepY + border
        cells.push({ id, bearing, height, rect: [x, y, tileWidth, tileHeight] })
      }
  return cells
}

/** From the middle of the tree towards the eye. Bearing zero lies on +Z. */
export function obliqueView(bearing: number, height: number, out = new T.Vector3()) {
  const a = bearing * 2 * Math.PI / bearings, e = heights[height]
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
}

export function obliqueCamera({ id, bearing, height }: ObliqueCell) {
  const w = halfWidth(girths[id]), h = halfHeight(girths[id], heights[height])
  const camera = new T.OrthographicCamera(-w, w, h, -h, 0, 6)
  obliqueView(bearing, height, camera.position).multiplyScalar(3)
  camera.position.y += .5
  camera.lookAt(0, .5, 0)
  camera.updateMatrixWorld()
  return camera
}

const list = (values: number[]) => values.map(v => v.toFixed(6)).join(',')

// `eye` and `p` are in the space of the photographs: metres over tree height,
// measured from the middle of the trunk and turned with the tree.
export const obliqueViews = /* glsl */ `
  const float girths[16]=float[16](${list(girths)});
  const float obliqueHeights[${heights.length}]=float[${heights.length}](${list(heights)});

  vec3 triangleWeights(vec2 f) {
    return f.x+f.y<=1. ? vec3(1.-f.x-f.y,f.x,f.y) : vec3(f.x+f.y-1.,1.-f.x,1.-f.y);
  }
  // Bearing and height of the three photographs around this line of sight.
  void nearestViews(vec3 eye, out vec2 a, out vec2 b, out vec2 c, out vec3 weights) {
    float e=asin(clamp(eye.y,-1.,1.));
    float turn=mod(atan(eye.x,eye.z)*${(bearings / (2 * Math.PI)).toFixed(6)},${bearings}.);
    float level=0.;
    for(int i=0;i<${heights.length - 1};i++)
      level+=clamp((e-obliqueHeights[i])/(obliqueHeights[i+1]-obliqueHeights[i]),0.,1.);
    vec2 k=vec2(floor(turn),min(floor(level),${heights.length - 2}.));
    vec2 f=vec2(turn,level)-k;
    weights=triangleWeights(f);
    a=f.x+f.y<=1. ? k : k+1.;
    b=f.x+f.y<=1. ? k+vec2(1.,0.) : k+vec2(0.,1.);
    c=f.x+f.y<=1. ? k+vec2(0.,1.) : k+vec2(1.,0.);
    a.x=mod(a.x,${bearings}.); b.x=mod(b.x,${bearings}.); c.x=mod(c.x,${bearings}.);
  }
  // What the line of sight through p shows in this photograph. Take it to
  // stand upright on the trunk, so stem, tip and foot agree between views and
  // no tree grows two leaders. From nearly overhead there is no such upright
  // plane to meet, so settle for the middle of the crown.
  vec2 onPhotograph(vec2 view, vec3 p, vec3 eye, float girth) {
    float a=view.x*${(2 * Math.PI / bearings).toFixed(6)}, e=obliqueHeights[int(view.y)];
    vec3 d=vec3(sin(a)*cos(e),sin(e),cos(a)*cos(e));
    vec3 right=vec3(cos(a),0.,-sin(a));
    vec3 level=vec3(eye.x,0.,eye.z);
    p-=eye*mix(dot(p,level)/max(.03,dot(level,level)),dot(p,d)/dot(eye,d),smoothstep(.87,.985,eye.y));
    vec2 extent=vec2(1.04*girth,1.03*cos(e)+1.04*girth*sin(e));
    return .5+vec2(dot(p,right),dot(p,cross(d,right)))/extent;
  }
`

export const obliqueUV = /* glsl */ `
  // Top left of a photograph, in tiles.
  vec2 obliqueTile(float id, vec2 view) {
    return vec2(mod(id,${across}.)*${bearings}.+view.x,floor(id/${across}.)*${heights.length}.+view.y);
  }
  vec2 obliqueAt(vec2 tile, vec2 uv) {
    vec2 p=tile*vec2(${stepX}.,${stepY}.)+${border}.+vec2(${tileWidth}.*uv.x,${tileHeight}.*(1.-uv.y));
    return vec2(p.x/${obliqueWidth}.,1.-p.y/${obliqueHeight}.);
  }
`
