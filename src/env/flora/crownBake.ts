import * as T from 'three'
import { atlasHeight, atlasWidth, crownHeight, crownWidth, gutter, row, sprayRow, stride } from '../crowns'
import { crownShelter } from './transmission'
import { girths, obliqueCamera, obliqueCells, obliqueHeight, obliqueWidth, tileHeight, tileWidth } from './oblique'

// Photograph the walking-distance tree meshes into the distant crown atlas,
// so a tree keeps its branches, leaf clusters and gaps when it becomes a card.
//
// color  RGB: premultiplied linear albedo with the shelter of the crown, A: coverage
// relief RGB: premultiplied normal in prototype space, A: covered leaf fraction

// Cells in pixels, measured from the top left of the atlas at 1×.
export type CrownCell = {
  id: number
  view: 'side' | 'layer'
  face: number
  rect: [x: number, y: number, width: number, height: number]
}

export function crownCells(count: number) {
  const cells: CrownCell[] = []
  for (let id = 0; id < count; id++) {
    const x = id * stride + gutter
    for (let face = 0; face < 4; face++)
      cells.push({ id, view: 'side', face, rect: [x, face * row + gutter, crownWidth, crownHeight] })
    cells.push({ id, view: 'layer', face: 0, rect: [x, sprayRow + gutter, crownWidth, crownHeight] })
  }
  return cells
}

// Camera right for each side view, matching the upper octahedron in the
// crown shader: seen from +Z, +X, -Z and -X.
const axes = [[1, 0], [0, -1], [-1, 0], [0, 1]]
const firstHardwood = 8, firstSnag = 14
const supersample = 4

function viewCamera({ id, view, face }: CrownCell) {
  const camera = new T.OrthographicCamera(-.5, .5, .5, -.5, 0, 4)
  const [dx, dz] = axes[face]
  // Hardwood layers cover only the leafy part of the crown.
  const cluster = view === 'layer' && id >= firstHardwood
  const low = cluster ? .28 : 0, high = cluster ? .98 : 1
  if (cluster) {
    camera.left = -.435
    camera.right = .435
  }
  camera.top = (high - low) / 2
  camera.bottom = -camera.top
  camera.position.set(-dz * 2, (low + high) / 2, dx * 2)
  camera.lookAt(0, camera.position.y, 0)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

function subjectMaterial(map: T.Texture) {
  return new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    side: T.DoubleSide,
    uniforms: { map: { value: map }, layer: { value: 0 }, conifer: { value: false }, girth: { value: 1 } },
    vertexShader: /* glsl */ `
      in float flex;
      in vec3 color;
      out vec2 vUv;
      out vec3 vColor, vNormal, vPoint;
      out float leaf;
      uniform bool conifer;
      uniform float girth;
      void main() {
        vUv=uv;
        vec3 p=position;
        float r=length(p.xz);
        // The longest shoots reach past the card. Draw them in smoothly
        // instead of cutting the silhouette along a vertical line.
        float inside=r<.38 ? r : .38+.115*(1.-exp(-(r-.38)/.115));
        p.xz*=inside/max(r,1e-5);
        vPoint=p;
        leaf=step(0.,flex);
        vColor=color;
        if(flex>0.) vColor*=vec3(.91,1.09,1.14);
        else if(flex==0.) vColor*=1.22*mix(vec3(.72,.83,1.06),vec3(1.),smoothstep(.08,.36,r));
        vNormal=leaf>0. ? normalize(normal+vec3(p.x,p.y-.43,p.z)*1.35) : normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(p.x*girth,p.y,p.z*girth,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      ${crownShelter}
      uniform sampler2D map;
      // 0 whole tree, 1 half a conifer to either side, 2 hardwood clusters.
      uniform int layer;
      uniform bool conifer;
      in vec2 vUv;
      in vec3 vColor, vNormal, vPoint;
      in float leaf;
      layout(location=0) out vec4 albedo;
      layout(location=1) out vec4 relief;
      void main() {
        if(layer==1 && (abs(vPoint.z)>.05+.62*abs(vPoint.x) || leaf<.5)) discard;
        if(layer==2 && (vPoint.z<-.12 || leaf<.5)) discard;
        vec4 texel=texture(map,vUv,-.7);
        // Cut at the true edge of each needle and leaf, so the sky that shows
        // through a branch on foot still shows through its photograph.
        if(leaf>.5 && texel.a<.46) discard;
        // The folds between neighbouring sprays face down or inwards.
        vec3 plane=normalize(cross(dFdx(vPoint),dFdy(vPoint)));
        vec3 n=normalize(vNormal);
        if(dot(plane,n)<0.) plane=-plane;
        vec3 facet=normalize(n+plane*(leaf>.5 ? .55 : 0.));
        // The sun and the sky fall on it when it is drawn, as on the mesh.
        float shade=leaf>.5 ? crownShelter(vPoint,conifer) : 1.;
        vec3 tone=texel.rgb*vColor;
        // Needles crowd the upper bole of a spruce from every side. Drawn as
        // bark it reads from afar as a pole nailed to the front of the crown.
        if(conifer && leaf<.5) tone=mix(tone,vec3(.045,.075,.03),.8*smoothstep(.07,.26,vPoint.y));
        albedo=vec4(tone*shade,1.);
        relief=vec4(facet*.5+.5,leaf);
      }
    `,
  })
}

function copyMaterial(color: T.Texture, relief: T.Texture, depth: T.Texture) {
  return new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: { color: { value: color }, relief: { value: relief }, depth: { value: depth }, feather: { value: false }, span: { value: new T.Vector3() } },
    vertexShader: 'out vec2 vUv; void main() { vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D color, relief;
      uniform highp sampler2D depth;
      // The plate in tree heights, and the depth of its view.
      uniform vec3 span;
      uniform bool feather;
      in vec2 vUv;
      layout(location=0) out vec4 a;
      layout(location=1) out vec4 b;
      void main() {
        const float lod=${Math.log2(supersample)}.;
        // Loose clusters taper out before the straight edge of their card.
        vec2 p=(vUv-.5)*2.;
        float keep=feather ? 1.-smoothstep(.62,1.,length(p)) : 1.;
        a=textureLod(color,vUv,lod)*keep;
        // Boughs shade the ones behind them. The mesh has live shadows for
        // that. A card has only what its photograph holds.
        float own=0., seen=0.;
        for(int i=0;i<4;i++) {
          float d=textureLod(depth,vUv+(vec2(i%2,i/2)-.5)*2./vec2(textureSize(depth,0)),0.).r;
          if(d<1.) { own+=d; seen++; }
        }
        if(seen>0.) {
          own*=span.z/seen;
          float shade=0.;
          for(int i=0;i<24;i++) {
            // More of the light comes from above.
            float r=.055*sqrt((float(i)+.5)/24.), turn=2.39996*float(i);
            vec2 at=vUv+(vec2(cos(turn),sin(turn))*r+vec2(0.,.014))/span.xy;
            float d=textureLod(depth,at,0.).r*span.z;
            shade+=smoothstep(.004,.03,own-d)*(1.-smoothstep(.1,.3,own-d));
          }
          a.rgb*=1.12-.62*shade/24.;
        }
        b=textureLod(relief,vUv,lod)*keep;
      }
    `,
  })
}

type Photograph = {
  id: number
  layer: number
  girth: number
  feather: boolean
  camera: T.OrthographicCamera
  rect: [x: number, y: number, width: number, height: number]
}

export function bakeCrowns(
  renderer: T.WebGLRenderer,
  models: T.BufferGeometry[],
  leaves: T.Texture,
  highDetail = false,
  progressiveOblique = false,
) {
  const subject = subjectMaterial(leaves)
  const tree = new T.Mesh(models[0], subject)
  const paper = new T.PlaneGeometry(2, 2)
  tree.frustumCulled = false
  const studio = new T.Scene(), lens = new T.Camera()
  studio.add(tree)

  // Take every photograph several times too large, then print it at the size
  // of its cell. `width` and `height` are the sheet and the plate, in texels.
  function createSheet(width: number, height: number, plateWidth: number, plateHeight: number, scale: number, shots: Photograph[]) {
    const atlas = new T.WebGLRenderTarget(width * scale, height * scale, { count: 2, depthBuffer: false })
    const plate = new T.WebGLRenderTarget(plateWidth * scale * supersample, plateHeight * scale * supersample, {
      count: 2,
      depthTexture: new T.DepthTexture(plateWidth * scale * supersample, plateHeight * scale * supersample, T.UnsignedIntType),
    })
    for (const target of [atlas, plate]) {
      target.textures[0].colorSpace = T.SRGBColorSpace
      for (const texture of target.textures) {
        texture.generateMipmaps = true
        texture.minFilter = T.LinearMipmapLinearFilter
        texture.magFilter = T.LinearFilter
      }
    }
    const copy = copyMaterial(plate.textures[0], plate.textures[1], plate.depthTexture!)
    const print = new T.Mesh(paper, copy), darkroom = new T.Scene()
    print.frustumCulled = false
    darkroom.add(print)

    let index = 0
    let cleaned = false
    let cleared = false
    const cleanupWork = () => {
      if (cleaned) return
      cleaned = true
      plate.depthTexture!.dispose()
      plate.dispose()
      copy.dispose()
    }
    const step = (budgetMs: number) => {
      if (cleaned || index >= shots.length) {
        cleanupWork()
        return true
      }
      const start = budgetMs < Infinity ? performance.now() : 0
      if (!cleared) {
        cleared = true
        renderer.setRenderTarget(atlas)
        renderer.clear()
      }
      while (index < shots.length) {
        const { id, layer, girth, feather, camera, rect: [x, y, w, h] } = shots[index]
        const isLast = index === shots.length - 1
        tree.geometry = models[id]
        subject.uniforms.conifer.value = id < firstHardwood
        subject.uniforms.layer.value = layer
        subject.uniforms.girth.value = girth
        subject.uniformsNeedUpdate = true
        renderer.setRenderTarget(plate)
        renderer.clear()
        renderer.render(studio, camera)
        copy.uniforms.feather.value = feather
        copy.uniforms.span.value.set(camera.right - camera.left, camera.top - camera.bottom, camera.far - camera.near)
        copy.uniformsNeedUpdate = true
        atlas.viewport.set(x * scale, atlas.height - (y + h) * scale, w * scale, h * scale)
        // Build the full mip chain once, after the last cell lands.
        for (const texture of atlas.textures) texture.mipmapsAutoUpdate = isLast
        renderer.setRenderTarget(atlas)
        renderer.render(darkroom, lens)
        index++
        if (budgetMs < Infinity && performance.now() - start >= budgetMs) break
      }
      if (index >= shots.length) {
        cleanupWork()
        return true
      }
      return false
    }

    const [color, relief] = atlas.textures
    // A live reload releases the material's map. Take the target with it.
    let released = false
    const release = () => {
      if (released) return
      released = true
      cleanupWork()
      atlas.dispose()
    }
    color.addEventListener('dispose', release)
    relief.addEventListener('dispose', release)
    return { color, relief, step, remaining: () => (cleaned ? 0 : shots.length - index), cleanupWork }
  }

  const upright = crownCells(models.length).map((cell): Photograph => {
    const { id, view, rect } = cell
    return {
      id, rect, girth: 1, camera: viewCamera(cell),
      layer: view !== 'layer' ? 0 : id < firstHardwood ? 1 : 2,
      feather: view === 'layer' && id >= firstHardwood && id < firstSnag,
    }
  })
  const above = obliqueCells(models.length).map((cell): Photograph =>
    ({ id: cell.id, rect: cell.rect, girth: girths[cell.id], camera: obliqueCamera(cell), layer: 0, feather: false }))

  const scale = highDetail ? 2 : 1
  const sideSheet = createSheet(atlasWidth, atlasHeight, crownWidth, crownHeight, scale, upright)
  const aboveSheet = createSheet(obliqueWidth, obliqueHeight, tileWidth, tileHeight, scale, above)
  let sharedDisposed = false
  const disposeShared = () => {
    if (sharedDisposed) return
    sharedDisposed = true
    subject.dispose()
    paper.dispose()
  }
  const clearColor = new T.Color()
  const runWithState = (fn: () => void) => {
    const previous = renderer.getRenderTarget()
    const clear = renderer.getClearColor(clearColor), clearAlpha = renderer.getClearAlpha()
    const autoClear = renderer.autoClear
    renderer.setClearColor(0, 0)
    renderer.autoClear = false
    try {
      fn()
    } finally {
      renderer.setRenderTarget(previous)
      renderer.setClearColor(clear, clearAlpha)
      renderer.autoClear = autoClear
    }
  }

  // Always bake upright side views immediately so horizontal trees look crisp on Frame 0.
  runWithState(() => {
    sideSheet.step(Infinity)
    if (!progressiveOblique) aboveSheet.step(Infinity)
  })
  if (!progressiveOblique) {
    disposeShared()
  } else {
    // Also clean up shared baker resources if the oblique textures are disposed early.
    aboveSheet.color.addEventListener('dispose', disposeShared)
  }

  return {
    color: sideSheet.color,
    relief: sideSheet.relief,
    oblique: { color: aboveSheet.color, relief: aboveSheet.relief },
    obliquePending: () => aboveSheet.remaining(),
    stepOblique(budgetMs = 3) {
      if (aboveSheet.remaining() <= 0) {
        disposeShared()
        return true
      }
      let done = false
      runWithState(() => {
        done = aboveSheet.step(budgetMs)
      })
      if (done) disposeShared()
      return done
    },
  }
}
