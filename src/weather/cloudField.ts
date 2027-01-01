import * as T from 'three'
import { blend, clamp, random, smooth } from '../land'
import { billowAt } from './clouds'

// One cloud field. The picture, the shadow on the ground, the icing and the reported visibility
// all read these functions. Each one is written twice, in GLSL for the screen and in TypeScript
// for the physics, and cloudField.test.ts runs the shader text against the physics.

const size = 256
/** Width of one cell texture in metres at the smaller of the two scales. */
const period = 10085

// R ranks the cloud cells from 0 to 1, G breaks up their edges. B and A
// bend the smaller cells around broader groups. All four channels tile.
let cells: Uint8Array | undefined
export function cloudCells() {
  if (cells) return cells
  const rng = random(4218)
  function lattice(n: number, write: (i: number, value: number) => void) {
    const grid = Float32Array.from({ length: n * n }, rng)
    for (let y = 0; y < size; y++) {
      const v = (y * n) / size, row = Math.floor(v), a = row * n, b = ((row + 1) % n) * n
      const fy = smooth(0, 1, v - row)
      for (let x = 0; x < size; x++) {
        const u = (x * n) / size, i = Math.floor(u), j = (i + 1) % n, fx = smooth(0, 1, u - i)
        write(y * size + x, blend(blend(grid[a + i], grid[a + j], fx), blend(grid[b + i], grid[b + j], fx), fy))
      }
    }
  }
  const field = new Float32Array(size * size)
  for (let n = 8; n <= size; n *= 2) {
    const amplitude = 0.41 * (8 / n) ** 0.72
    lattice(n, (i, value) => { field[i] += (value - .5) * amplitude })
  }
  const order = Uint32Array.from(field, (_, i) => i).sort((a, b) => field[a] - field[b])
  const data = new Uint8Array(size * size * 4)
  order.forEach((at, i) => {
    data[4 * at] = (256 * i) / order.length
    data[4 * at + 1] = 255 * clamp(0.5 + field[at])
  })
  for (const channel of [2, 3]) lattice(6, (i, value) => { data[4 * i + channel] = 255 * value })
  return (cells = data)
}

export function cloudCellTexture() {
  const map = new T.DataTexture(cloudCells(), size, size, T.RGBAFormat)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Bilinear, repeating, as the sampler does it.
function cellAt(u: number, v: number, channel: 0 | 1 | 2 | 3) {
  const data = cloudCells(), mask = size - 1
  const x = u * size - 0.5, y = v * size - 0.5, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j
  const at = (a: number, b: number) => data[4 * ((b & mask) * size + (a & mask)) + channel]
  return blend(blend(at(i, j), at(i + 1, j), fx), blend(at(i, j + 1), at(i + 1, j + 1), fx), fy) / 255
}
// The same tile at two angles and scales. Even on a long approach two
// successive 10 km stretches no longer share a row of identical towers.
// Re-rank the weighted sum using the CDF of U(0,1) + U(0,.6), otherwise
// mixing independent ranks would make clear days too empty.
export function cloudRank(x: number, z: number) {
  const u = x / period, v = z / period
  const a = .371 * u + .193 * v + .43, b = .371 * v - .193 * u + .17
  const local = cellAt(u + .21 * (cellAt(a, b, 2) - .5), v + .21 * (cellAt(a, b, 3) - .5), 0)
  const score = local + .6 * cellAt(a, b, 0)
  const tail = Math.min(score, 1.6 - score)
  const p = tail < .6 ? tail * tail / 1.2 : tail - .3
  return score < .8 ? p : 1 - p
}
export const cloudGrain = (x: number, z: number) => cellAt(x, z, 1)

/** How far a cover fraction has closed from separate cumulus into one sheet. */
export const sheetWeight = (cover: number) => smooth(0.56, 0.91, cover)
/** How ragged the faces of a sheet are, m. */
export const deckRim = (base: number, depth: number, mist: number) =>
  Math.min(240, depth * 0.55, Math.max(16 + 48 * mist * mist, 0.28 * base))
/** Share of the full rain that falls from this part of the cloud. */
export const showerShare = (rank: number) => 0.6 + 0.4 * smooth(0.3, 0.8, rank)

function cumulus(x: number, y: number, z: number, h: number, rank: number, cover: number) {
  const tower = smooth(0.72, 0.96, rank)
  const body = 1.5 * (rank - 1 + cover) + 0.24 * smooth(-0.04, 0.24, cover) - blend(0.3, 0.08, tower) * h * h - 0.16 * (1 - tower) * h
  const solid = blend(0.42, 0.54, tower), erode = blend(0.5, 0.26, tower)
  if (body < -(solid + erode + 0.13) * 0.46) return 0
  const twist = cloudGrain((x + y * 0.63) / 1350, (z - y * 0.47) / 1350) - 0.5
  const px = x / 4740 + 0.036 * twist, py = y / 4740 - 0.016 * twist, pz = z / 4740 + 0.024 * twist
  const qx = pz * 3.17 + 0.17, qy = px * 3.17 + 0.39, qz = py * 3.17 + 0.58
  let density = body + solid * (billowAt(px, py, pz) - 0.54) + erode * (billowAt(qx, qy, qz) - 0.54)
  if (density < -0.0598) return 0
  density += 0.13 * (billowAt(qy * 3.64, qz * 3.64, qx * 3.64) - 0.54)
  if (density <= 0) return 0
  const shell = 1 - smooth(0.16, 0.3, density)
  if (shell > 0)
    density -= 0.21 * shell * Math.max(0, 0.62 - billowAt(qx * 1.83 + 0.41, qz * 1.83 + 0.13, qy * 1.83 + 0.77))
  // Keep the condensation floor relatively level. Weaker cells have a
  // shorter growing column and torn skirts above that common base.
  const edge = 1 - smooth(.02, .42, density)
  const foot = .055 * (.5 - twist) + edge * (.065 + .11 * twist)
  const cap = .58 + .34 * tower + .16 * twist - .21 * edge
  return Math.max(0, density * smooth(foot, foot + blend(.11, .035, tower), h) * (1 - smooth(.68 * cap, cap, h)))
}

function sheet(x: number, y: number, z: number, depth: number, rim: number, rank: number, cover: number) {
  const cell = 0.4 * (rank - 0.5)
  const h = y - 1.32 * rim * cell
  const edge = Math.min(h, depth - h) / rim
  if (edge <= -1.04) return 0
  const curl = cloudGrain(x / 902.8, z / 902.8) - 0.5
  const puff = billowAt(x / 1480, y / 1480, z / 1480) - 0.54
  const breaks = smooth(-0.06, 0.06, rank - 1.02 + 1.08 * cover)
  return Math.max(0, smooth(-0.37, 0.61, edge + 0.74 * puff + 0.65 * curl) * (0.76 + 0.46 * puff + 0.36 * cell) * breaks)
}

export type CloudDeck = { base: number; depth: number; cover: number; mist: number }
/**
 * Extinction of the drawn cloud at a point, per metre. x and z are world metres and `drift` is how
 * far the wind has carried the field.
 */
export function cloudExtinction(c: CloudDeck, x: number, y: number, z: number, driftX = 0, driftZ = 0) {
  if (c.cover <= 0.001) return 0
  const w = sheetWeight(c.cover), rim = deckRim(c.base, c.depth, c.mist), pad = w > 0 ? 1.8 * rim : 0
  const height = y - c.base
  if (height <= -pad || height >= c.depth + pad) return 0
  const u = x - driftX, v = z - driftZ, rank = cloudRank(u, v)
  let extinction = 0
  if (w < 1)
    extinction += (1 - w) * cumulus(u, height, v, clamp(height / c.depth), rank, c.cover) * blend(0.055, 0.08, smooth(0.72, 0.96, rank))
  if (w > 0) extinction += w * sheet(u, height, v, c.depth, rim, rank, c.cover) * blend(0.011, 0.034, c.mist * c.mist)
  return extinction
}
/** 0 in open air, 1 well inside the drawn cloud. */
export const immersion = (extinction: number) => clamp(extinction / 0.005)

// Heights are metres above the local base. Arguments stay separate numbers so the test can run
// this text as it stands.
export const cloudField = /* glsl */ `
  uniform sampler2D wxCells;
  uniform highp sampler3D wxVolume;
  float wxRank(vec2 advected,float lod){
    float u=advected.x/${period}.;
    float v=advected.y/${period}.;
    vec2 uv=vec2(.371*u+.193*v+.43,.371*v-.193*u+.17);
    vec3 group=textureLod(wxCells,uv,max(0.,lod-1.25)).rba;
    float local=textureLod(wxCells,vec2(u+.21*(group.y-.5),v+.21*(group.z-.5)),lod).r;
    float score=local+.6*group.x;
    float tail=min(score,1.6-score);
    float p=tail<.6 ? tail*tail/1.2 : tail-.3;
    return score<.8 ? p : 1.-p;
  }
  float wxGrain(float u,float v,float lod){ return textureLod(wxCells,vec2(u,v),lod).g; }
  // The extra level softens nearby lobes that used to show filter facets.
  float billows(vec3 p,float lod){ return textureLod(wxVolume,p,lod+.45).r; }
  float wxBillow(float x,float y,float z,float lod){ return billows(vec3(x,y,z),lod); }

  float wxSheetWeight(float cover){ return smoothstep(.56,.91,cover); }
  float wxDeckRim(float base,float depth,float mist){
    return min(min(240.,depth*.55),max(16.+48.*mist*mist,.28*base));
  }
  float wxShower(float rank){ return .6+.4*smoothstep(.3,.8,rank); }

  // Two families. Congested towers stack towards the deck top with flat bases. Marginal cover
  // only lets the largest lobes through as low, ragged fragments.
  float wxTower(float rank){ return smoothstep(.72,.96,rank); }
  float wxCrown(float tower,float twist,float edge){
    return .58+.34*tower+.16*twist-.21*edge;
  }
  float wxCumulus(float x,float y,float z,float h,float rank,float cover,float lod,out float body,out float twist){
    float tower=wxTower(rank);
    body=1.5*(rank-1.+cover)+.24*smoothstep(-.04,.24,cover)-mix(.30,.08,tower)*h*h-.16*(1.-tower)*h;
    float solid=mix(.42,.54,tower);
    float erode=mix(.50,.26,tower);
    twist=0.;
    // Exact upper bounds: a billow is at most 1, so skip each volume fetch whenever even the
    // largest remaining noise leaves this sample empty.
    if(body < -(solid+erode+.13)*.46) return 0.;
    // Shear the lobe boundaries with a band-limited field in metres. Oblique slices through it
    // avoid vertical streaks at a cloud edge.
    twist=wxGrain((x+y*.63)/1350.,(z-y*.47)/1350.,max(0.,lod+1.))-.5;
    // Only a little: the field is flat, and a strong shear combs the cloud along its slant.
    float px=x/4740.+.036*twist;
    float py=y/4740.-.016*twist;
    float pz=z/4740.+.024*twist;
    float density=body+solid*(wxBillow(px,py,pz,max(0.,lod-1.35))-.54);
    if(density < -(erode+.13)*.46) return 0.;
    float qx=pz*3.17+.17;
    float qy=px*3.17+.39;
    float qz=py*3.17+.58;
    density+=erode*(wxBillow(qx,qy,qz,max(0.,lod-.24))-.54);
    if(density < -.0598) return 0.;
    density+=.13*(wxBillow(qy*3.64,qz*3.64,qx*3.64,clamp(lod+.84,0.,4.))-.54);
    if(density<=0.) return 0.;
    // Erode with the volume itself. A flat field drags every notch down through the whole cloud
    // and draws vertical streaks along its sides. The dense heart is opaque either way.
    float shell=1.-smoothstep(.16,.3,density);
    if(shell>0.) density-=.21*shell*max(0.,.62-wxBillow(qx*1.83+.41,qz*1.83+.13,qy*1.83+.77,clamp(lod+.6,0.,4.)));
    float edge=1.-smoothstep(.02,.42,density);
    float foot=.055*(.5-twist)+edge*(.065+.11*twist);
    float cap=wxCrown(tower,twist,edge);
    return max(0.,density*smoothstep(foot,foot+mix(.11,.035,tower),h)*(1.-smoothstep(.68*cap,cap,h)));
  }
  float wxCumulusExtinction(float rank){ return mix(.055,.08,wxTower(rank)); }

  float wxSheet(float x,float y,float z,float depth,float rim,float rank,float cover,float lod,out float puff,out float curl){
    puff=0.;
    curl=0.;
    float cell=.4*(rank-.5);
    float h=y-1.32*rim*cell;
    float edge=min(h,depth-h)/rim;
    // The most the billows can add is .67.
    if(edge<=-1.04) return 0.;
    curl=wxGrain(x/902.8,z/902.8,lod)-.5;
    if(edge+.65*curl<=-.7104) return 0.;
    puff=wxBillow(x/1480.,y/1480.,z/1480.,lod)-.54;
    float breaks=smoothstep(-.06,.06,rank-1.02+1.08*cover);
    return max(0.,smoothstep(-.37,.61,edge+.74*puff+.65*curl)*(.76+.46*puff+.36*cell)*breaks);
  }
  float wxSheetExtinction(float mist){ return mix(.011,.034,mist*mist); }
`
