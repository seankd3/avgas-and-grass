import * as T from 'three'
import { altitude, bank, random } from '../land'
import { ecology, hardwoods } from './ecology'
import { crownSampling } from './crowns'

export function treelineMaterial(atlas: T.Texture) {
  const material = new T.PointsMaterial({ map: atlas, size: 1, alphaToCoverage: true })
  material.onBeforeCompile = (shader) => {
    const vars = 'varying float treeId, visibility;\n'
    shader.vertexShader =
      vars +
      'attribute vec2 tree;\n' +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        float d=distance(position,cameraPosition);
        treeId=tree.x;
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
      vec2 card=vec2(gl_PointCoord.x*2.-.5,gl_PointCoord.y);
      vec4 sampleColor=crown(map,sideUV(treeId,0.,vec2(card.x,1.-card.y)));
      if(card.x<0. || card.x>1.) discard;
      diffuseColor=foliage(sampleColor,visibility);
      diffuseColor.rgb*=treeId>=8. ? vec3(.72,.39,.14) : vec3(.46,.52,.48);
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
    const stand = ecology(u, v, y, bank(u, v), 0)
    if (rng() > stand.canopy * (1 - stand.burn)) continue
    roots.push(u, y, v)
    trees.push(
      rng() < hardwoods(stand) ? 8 + Math.floor(rng() * 2) : Math.floor(rng() * 8),
      (14 + rng() * 9) * (1 - stand.high * 0.54),
    )
  }
  return { roots: new Float32Array(roots), trees: new Float32Array(trees) }
}
