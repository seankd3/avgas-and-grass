import * as T from 'three'
import { atlasHeight, atlasWidth, crownHeight, crownWidth, gutter, row, sprayRow, stride } from '../crowns'
import { girths, obliqueCamera, obliqueCells, obliqueHeight, obliqueWidth, tileHeight, tileWidth } from './oblique'

// Photograph the walking-distance tree meshes into the distant crown atlas,
// so a tree keeps its branches, leaf clusters and gaps when it becomes a card.
//
// color  RGB: premultiplied linear albedo with crown self-shadowing, A: coverage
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
        else if(flex==0.) vColor*=mix(vec3(.72,.83,1.06),vec3(1.),smoothstep(.08,.36,r));
        vNormal=leaf>0. ? normalize(normal+vec3(p.x,p.y-.43,p.z)*1.35) : normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(p.x*girth,p.y,p.z*girth,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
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
        if(layer==1 && abs(vPoint.z)>.05+.62*abs(vPoint.x)) discard;
        if(layer==2 && (vPoint.z<-.12 || leaf<.5)) discard;
        vec4 texel=texture(map,vUv,-.7);
        // Cut at the true edge of each needle and leaf, so the sky that shows
        // through a branch on foot still shows through its photograph.
        if(leaf>.5 && texel.a<.46) discard;
        // Light reaches the outer shell and the leader. Shoots near the
        // bole, and the lower skirt under them, stay in open shade.
        float r=length(vPoint.xz);
        float depth=conifer
          ? r/(.05+.46*(1.-vPoint.y))
          : length(vec3(vPoint.xz/.5,(vPoint.y-.6)/.4));
        float open=smoothstep(.12,.95,depth);
        // The folds between neighbouring sprays face down or inwards.
        vec3 plane=normalize(cross(dFdx(vPoint),dFdy(vPoint)));
        vec3 n=normalize(vNormal);
        if(dot(plane,n)<0.) plane=-plane;
        vec3 facet=normalize(n+plane*(leaf>.5 ? .55 : 0.));
        float shade=leaf>.5 ? mix(.5,conifer ? 1.04 : 1.22,open)*(.82+.2*facet.y) : .8;
        vec3 tone=texel.rgb*vColor;
        // Needles crowd the upper bole of a spruce from every side. Drawn as
        // bark it reads from afar as a pole nailed to the front of the crown.
        if(conifer && leaf<.5) tone=mix(tone,vec3(.040,.055,.028),smoothstep(.07,.26,vPoint.y));
        albedo=vec4(tone*shade,1.);
        relief=vec4(facet*.5+.5,leaf);
      }
    `,
  })
}

function copyMaterial(color: T.Texture, relief: T.Texture) {
  return new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: { color: { value: color }, relief: { value: relief }, feather: { value: false } },
    vertexShader: 'out vec2 vUv; void main() { vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D color, relief;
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
  camera: T.Camera
  rect: [x: number, y: number, width: number, height: number]
}

export function bakeCrowns(renderer: T.WebGLRenderer, models: T.BufferGeometry[], leaves: T.Texture, highDetail = false) {
  const subject = subjectMaterial(leaves)
  const tree = new T.Mesh(models[0], subject)
  const paper = new T.PlaneGeometry(2, 2)
  tree.frustumCulled = false
  const studio = new T.Scene(), lens = new T.Camera()
  studio.add(tree)

  // Take every photograph several times too large, then print it at the size
  // of its cell. `width` and `height` are the sheet and the plate, in texels.
  function sheet(width: number, height: number, plateWidth: number, plateHeight: number, scale: number, shots: Photograph[]) {
    const atlas = new T.WebGLRenderTarget(width * scale, height * scale, { count: 2, depthBuffer: false })
    const plate = new T.WebGLRenderTarget(plateWidth * scale * supersample, plateHeight * scale * supersample, { count: 2 })
    for (const target of [atlas, plate]) {
      target.textures[0].colorSpace = T.SRGBColorSpace
      for (const texture of target.textures) {
        texture.generateMipmaps = true
        texture.minFilter = T.LinearMipmapLinearFilter
        texture.magFilter = T.LinearFilter
      }
    }
    const copy = copyMaterial(plate.textures[0], plate.textures[1])
    const print = new T.Mesh(paper, copy), darkroom = new T.Scene()
    print.frustumCulled = false
    darkroom.add(print)
    renderer.setRenderTarget(atlas)
    renderer.clear()
    shots.forEach(({ id, layer, girth, feather, camera, rect: [x, y, w, h] }, i) => {
      tree.geometry = models[id]
      subject.uniforms.conifer.value = id < firstHardwood
      subject.uniforms.layer.value = layer
      subject.uniforms.girth.value = girth
      subject.uniformsNeedUpdate = true
      renderer.setRenderTarget(plate)
      renderer.clear()
      renderer.render(studio, camera)
      copy.uniforms.feather.value = feather
      copy.uniformsNeedUpdate = true
      atlas.viewport.set(x * scale, atlas.height - (y + h) * scale, w * scale, h * scale)
      // Build the full mip chain once, after the last cell lands.
      for (const texture of atlas.textures) texture.mipmapsAutoUpdate = i === shots.length - 1
      renderer.setRenderTarget(atlas)
      renderer.render(darkroom, lens)
    })
    plate.dispose()
    copy.dispose()
    const [color, relief] = atlas.textures
    // A live reload releases the material's map. Take the target with it.
    let released = false
    const release = () => {
      if (released) return
      released = true
      atlas.dispose()
    }
    color.addEventListener('dispose', release)
    relief.addEventListener('dispose', release)
    return { color, relief }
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

  const previous = renderer.getRenderTarget()
  const clear = renderer.getClearColor(new T.Color()), clearAlpha = renderer.getClearAlpha()
  const autoClear = renderer.autoClear
  renderer.setClearColor(0, 0)
  renderer.autoClear = false
  try {
    return {
      ...sheet(atlasWidth, atlasHeight, crownWidth, crownHeight, highDetail ? 2 : 1, upright),
      oblique: sheet(obliqueWidth, obliqueHeight, tileWidth, tileHeight, highDetail ? 1.5 : 1, above),
    }
  } finally {
    renderer.setRenderTarget(previous)
    renderer.setClearColor(clear, clearAlpha)
    renderer.autoClear = autoClear
    subject.dispose()
    paper.dispose()
  }
}
