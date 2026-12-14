import * as T from 'three'
import { altitude, apron, bank, noise, smooth, strips } from '../land'

export const shadowBounds = new T.Vector4(0, -1200, 3584, 6144)

// The river corridor needs seven metre cells, while a summit eight kilometres
// away occupies only a few pixels. Share the axes so patch edges always match.
function axis(center: number, inner: number) {
  const half = [0]
  for (let i = 0; i < 9700; ) {
    i += i < inner ? 7 : i < inner + 650 ? 19 : i < inner + 2250 ? 38 : i < inner + 4600 ? 65 : 130
    half.push(i)
  }
  return half
    .slice(1)
    .reverse()
    .map((x) => center - x)
    .concat(half.map((x) => center + x))
}

export function canopy(x: number, z: number) {
  return smooth(0.19, 0.56, noise(x / 138, z / 138) * 0.8 + noise(x / 41, z / 41) * 0.2)
}

function cell(axis: number[], value: number) {
  let lo = 0,
    hi = axis.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (axis[mid] <= value) lo = mid
    else hi = mid
  }
  return lo
}

export function heightField() {
  const xs = axis(218, 322),
    zs = axis(-1200, 1760)
  const nx = xs.length,
    nz = zs.length
  const positions = new Float32Array(nx * nz * 3)
  const biome = new Float32Array(nx * nz * 3)
  const normals = new Float32Array(nx * nz * 3)
  for (let j = 0; j < nz; j++) {
    const z = zs[j]
    for (let i = 0; i < nx; i++) {
      const x = xs[i],
        k = (j * nx + i) * 3,
        y = altitude(x, z)
      positions[k] = x
      positions[k + 1] = y
      positions[k + 2] = z
      biome[k] = bank(x, z)
      biome[k + 1] = Math.min(100, apron(x, z))
      biome[k + 2] = y < 520 ? canopy(x, z) : 0
    }
  }
  // Central differences across patch borders. Use real spacing on both sides
  // where the grid transitions to a lower resolution.
  const normal = new T.Vector3()
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = Math.max(0, i - 1),
        b = Math.min(nx - 1, i + 1)
      const c = Math.max(0, j - 1),
        d = Math.min(nz - 1, j + 1)
      const dx =
        (positions[(j * nx + a) * 3 + 1] - positions[(j * nx + b) * 3 + 1]) / (xs[b] - xs[a])
      const dz =
        (positions[(c * nx + i) * 3 + 1] - positions[(d * nx + i) * 3 + 1]) / (zs[d] - zs[c])
      normal
        .set(dx, 1, dz)
        .normalize()
        .toArray(normals, (j * nx + i) * 3)
    }
  // Use the same diagonal as the mesh. Sparse mountain samples can otherwise
  // leave tree trunks suspended above the face or swallowed by the hillside.
  function surface(x: number, z: number) {
    const i = cell(xs, x),
      j = cell(zs, z),
      k = (j * nx + i) * 3 + 1
    const u = (x - xs[i]) / (xs[i + 1] - xs[i]),
      v = (z - zs[j]) / (zs[j + 1] - zs[j])
    const near = positions[k],
      far = positions[k + 3 * nx + 3]
    return u > v
      ? near * (1 - u) + positions[k + 3] * (u - v) + far * v
      : near * (1 - v) + positions[k + 3 * nx] * (v - u) + far * u
  }
  return { nx, nz, positions, normals, biome, surface }
}

export function terrain(
  scene: T.Scene,
  grid: ReturnType<typeof heightField>,
  field: T.Texture,
  shadows: T.Texture,
) {
  const { nx, nz, positions, normals, biome } = grid
  const material = new T.MeshLambertMaterial()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.field = { value: field }
    shader.uniforms.shadows = { value: shadows }
    shader.uniforms.shadowBounds = { value: shadowBounds }
    shader.uniforms.strips = {
      value: strips.map((s) => new T.Vector4(s.x, s.z, s.width / 2, s.length / 2)),
    }
    const varyings = 'varying vec3 ground, land, up;\n'
    shader.vertexShader =
      'attribute vec3 biome;\n' +
      varyings +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      ground = position;
      land = biome;
      up = normal;
    `,
      )
    shader.fragmentShader =
      varyings +
      `
      uniform sampler2D field, shadows;
      uniform vec4 shadowBounds;
      uniform vec4 strips[${strips.length}];
    ` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
      vec2 p = ground.xz;
      float slope = normalize(up).y;
      vec2 st = p + vec2(.38,-.69)*ground.y;
      vec4 broad = texture2D(field,st/870.);
      vec4 rough = texture2D(field,st/109.);
      vec4 grain = texture2D(field,st/12.,-.65);
      vec4 grit = texture2D(field,st/5.5,-.7);
      float m = (broad.b-.5)*1.4 + rough.b-.5 + (grain.b-.5)*.52;
      float h = ground.y + 165.*m;
      // The gravel edge and worn wheel tracks live on the ground itself.
      // Coplanar runway decals would flicker on final approach.
      float gravel = 1.-smoothstep(-1.,4.,land.y + 6.*(grain.b-.5));
      float wear = 0.;
      for(int i=0;i<${strips.length};i++){
        vec2 delta = abs(p-strips[i].xy);
        vec2 edge = delta-strips[i].zw;
        float runway = 1.-smoothstep(-.4,1.1,max(edge.x,edge.y)+1.9*(grain.b-.5));
        gravel = max(gravel,runway);
        float track = abs(delta.x-1.07+.15*(rough.b-.5));
        wear += runway*(.21*(1.-smoothstep(.05,.28,track))+.12*(1.-smoothstep(.5,3.8,delta.x)));
      }
      float shore = (1.-smoothstep(9.,26.,land.x+m*23.))*(1.-smoothstep(4.,14.,ground.y));
      vec3 grass = mix(vec3(.067,.084,.034),vec3(.28,.232,.081),smoothstep(-.34,.38,m));
      float woods = land.z * smoothstep(9.,40.,land.x) * (1.-smoothstep(210.,480.,ground.y));
      grass = mix(grass,vec3(.041,.071,.042),woods*.79);
      vec3 stones = mix(vec3(.188,.16,.13),vec3(.37,.32,.244),rough.b);
      vec3 soil = mix(grass,stones*(1.-wear),max(shore,gravel));
      soil *= mix(.39,1.,smoothstep(.0,1.35,ground.y));
      float rock = max(1.-smoothstep(.62,.87,slope+m*.24),smoothstep(240.,590.,h));
      vec3 scree = mix(vec3(.078,.081,.092),vec3(.285,.245,.202),smoothstep(-.33,.46,m));
      soil = mix(soil,scree,rock);
      float snow = smoothstep(670.,870.,h+280.*m-470.*(1.-slope)) * smoothstep(.46,.78,slope+m*.3);
      soil = mix(soil,vec3(.91,.936,.97),snow);
      float detail = .98 + (grain.b-.5)*.64 + (grit.b-.5)*.56 + (grit.a-.5)*.97 + (grain.a-.5)*.73;
      detail += gravel*((rough.a-.5)*.31 + (grain.a-.5)*.33 - (grain.b-.5)*.45);
      vec2 shadowUV = (p-shadowBounds.xy)/shadowBounds.zw+.5;
      float canopyShadow = texture2D(shadows,clamp(shadowUV,0.,1.)).r;
      diffuseColor.rgb = soil * mix(max(.12,detail),1.,snow*.81) * (.12+.88*canopyShadow);
    `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      vec2 relief = (rough.rg-.5)*.78 + (grain.rg-.5)*.48 + (grit.rg-.5)*.51;
      normal = normalize(normal + mat3(viewMatrix)*vec3(relief.x,0.,relief.y)*mix(.54,1.4,rock));
    `,
        )
        .replace(
          '#include <fog_fragment>',
          `
      float dist = length(vViewPosition);
      float haze = 1.-exp(-dist*.00027*exp(-max(ground.y,0.)*.00051));
      vec3 air = mix(vec3(.50,.625,.749),vec3(.86,.817,.775),smoothstep(3500.,10000.,dist));
      gl_FragColor.rgb = mix(gl_FragColor.rgb,air,haze);
    `,
        )
  }
  const position = new T.BufferAttribute(positions, 3)
  const vertexNormal = new T.BufferAttribute(normals, 3)
  const climate = new T.BufferAttribute(biome, 3)
  const step = 112
  for (let row = 0; row < nz - 1; row += step)
    for (let col = 0; col < nx - 1; col += step) {
      const endX = Math.min(nx - 1, col + step),
        endZ = Math.min(nz - 1, row + step)
      const indices = new Uint32Array((endX - col) * (endZ - row) * 6)
      const bounds = new T.Box3()
      const point = new T.Vector3()
      let k = 0
      for (let j = row; j <= endZ; j++)
        for (let i = col; i <= endX; i++) {
          const a = j * nx + i
          bounds.expandByPoint(point.fromArray(positions, 3 * a))
          if (i === endX || j === endZ) continue
          indices[k++] = a
          indices[k++] = a + nx
          indices[k++] = a + nx + 1
          indices[k++] = a
          indices[k++] = a + nx + 1
          indices[k++] = a + 1
        }
      const g = new T.BufferGeometry()
      g.setAttribute('position', position)
      g.setAttribute('normal', vertexNormal)
      g.setAttribute('biome', climate)
      g.setIndex(new T.BufferAttribute(indices, 1))
      g.boundingSphere = bounds.getBoundingSphere(new T.Sphere())
      const mesh = new T.Mesh(g, material)
      mesh.renderOrder = 1
      mesh.receiveShadow = true
      scene.add(mesh)
    }
}
