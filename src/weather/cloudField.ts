import * as T from 'three'
import { blend, clamp, random, smooth } from '../land'
import { billowAt } from './clouds'

// One cloud field. The picture, the shadow on the ground, the icing and the reported visibility
// all read these functions. Each one is written twice, in GLSL for the screen and in TypeScript
// for the physics, and cloudField.test.ts runs the shader text against the physics.

const size = 256
/** Metres before the pattern of cloud groups repeats. */
const period = 10085

// R ranks each place from 0 to 1 by how readily cloud gathers there, so "the top 32%" covers 32%
// of the sky. G keeps the plain fractal for breaking up edges.
let cells: Uint8Array | undefined
export function cloudCells() {
  if (cells) return cells
  const rng = random(4218), field = new Float32Array(size * size)
  for (let n = 8; n <= size; n *= 2) {
    const grid = Float32Array.from({ length: n * n }, rng), amplitude = 0.41 * (8 / n) ** 0.72
    for (let y = 0; y < size; y++) {
      const v = (y * n) / size, row = Math.floor(v), a = row * n, b = ((row + 1) % n) * n
      const fy = smooth(0, 1, v - row)
      for (let x = 0; x < size; x++) {
        const u = (x * n) / size, i = Math.floor(u), j = (i + 1) % n, fx = smooth(0, 1, u - i)
        field[y * size + x] += (blend(blend(grid[a + i], grid[a + j], fx), blend(grid[b + i], grid[b + j], fx), fy) - 0.5) * amplitude
      }
    }
  }
  const order = Uint32Array.from(field, (_, i) => i).sort((a, b) => field[a] - field[b])
  cells = new Uint8Array(size * size * 2)
  order.forEach((at, i) => {
    cells![2 * at] = (256 * i) / order.length
    cells![2 * at + 1] = 255 * clamp(0.5 + field[at])
  })
  return cells
}

export function cloudCellTexture() {
  const map = new T.DataTexture(cloudCells(), size, size, T.RGFormat)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Bilinear, repeating, as the sampler does it.
function cellAt(u: number, v: number, channel: 0 | 1) {
  const data = cloudCells(), mask = size - 1
  const x = u * size - 0.5, y = v * size - 0.5, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j
  const at = (a: number, b: number) => data[2 * ((b & mask) * size + (a & mask)) + channel]
  return blend(blend(at(i, j), at(i + 1, j), fx), blend(at(i, j + 1), at(i + 1, j + 1), fx), fy) / 255
}
export const cloudRank = (x: number, z: number) => cellAt(x / period, z / period, 0)
const cloudGrain = (x: number, z: number) => cellAt(x, z, 1)

/** How far a cover fraction has closed from separate cumulus into one sheet. */
export const sheetWeight = (cover: number) => smooth(0.56, 0.91, cover)
/** How ragged the faces of a sheet are, m. */
export const deckRim = (base: number, depth: number, mist: number) =>
  Math.min(120, depth * 0.4, Math.max(16 + 48 * mist * mist, 0.15 * base))
/** Share of the full rain that falls from this part of the cloud. */
export const showerShare = (rank: number) => 0.6 + 0.4 * smooth(0.3, 0.8, rank)

function cumulus(x: number, y: number, z: number, h: number, rank: number, cover: number) {
  const tower = smooth(0.72, 0.96, rank)
  const body = 1.5 * (rank - 1 + cover) + 0.25 * smooth(-0.04, 0.24, cover) - blend(0.34, 0.6, tower) * h * h - 0.16 * (1 - tower) * h
  const solid = blend(0.42, 0.54, tower), erode = blend(0.5, 0.26, tower)
  if (body < -(solid + erode + 0.17) * 0.46) return 0
  const twist = cloudGrain((x + y * 0.63) / 1350, (z - y * 0.47) / 1350) - 0.5
  const px = x / 4740 + 0.036 * twist, py = y / 4740 - 0.016 * twist, pz = z / 4740 + 0.024 * twist
  const qx = pz * 3.17 + 0.17, qy = px * 3.17 + 0.39, qz = py * 3.17 + 0.58
  let density = body + solid * (billowAt(px, py, pz) - 0.54)
  const lobe = billowAt(qx, qy, qz) - 0.54
  density += erode * lobe * (lobe > 0 ? smooth(-0.06, 0.2, density) : 1)
  if (density < -0.0782) return 0
  const floret = billowAt(qy * 3.64, qz * 3.64, qx * 3.64) - 0.54
  density += 0.17 * floret * (floret > 0 ? smooth(-0.07, 0.07, density) : 1)
  if (density <= 0) return 0
  const shell = 1 - smooth(0.16, 0.3, density)
  if (shell > 0)
    density -= 0.21 * shell * Math.max(0, 0.62 - billowAt(qx * 1.83 + 0.41, qz * 1.83 + 0.13, qy * 1.83 + 0.77))
  density = Math.min(3 * density, 0.25 + density)
  return Math.max(0, density * smooth(0, blend(0.11, 0.045, tower), h - 0.16 * Math.max(0, twist + 0.12)) * (1 - smooth(blend(0.58, 0.8, tower), 1, h)))
}

function sheet(x: number, y: number, z: number, depth: number, rim: number, rank: number, cover: number) {
  const cell = 0.4 * (rank - 0.5)
  const h = y - 1.32 * rim * cell
  const edge = Math.min(h, depth - h) / rim
  if (edge <= -1) return 0
  const curl = cloudGrain((x + y * 0.63) / 902.8, (z - y * 0.47) / 902.8) - 0.5
  const u = x / 1480, v = y / 1480, w = z / 1480
  const puff = billowAt(u, v, w) - 0.54, lump = billowAt(w * 3.4 + 0.21, u * 3.4 + 0.47, v * 3.4 + 0.13) - 0.54
  const shred = billowAt(v * 11 + 0.33, w * 11 + 0.71, u * 11 + 0.05) - 0.54
  const breaks = smooth(-0.06, 0.06, rank - 1.08 + 1.14 * cover)
  return Math.max(0, smooth(-0.15, 0.27, edge + 0.62 * puff + 0.42 * curl + 0.46 * lump + 0.28 * shred) * (0.76 + 0.46 * puff + 0.36 * cell) * breaks)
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
    extinction += (1 - w) * cumulus(u, height, v, clamp(height / c.depth), rank, c.cover) * blend(0.08, 0.12, smooth(0.72, 0.96, rank))
  if (w > 0) extinction += w * sheet(u, height, v, c.depth, rim, rank, c.cover) * blend(0.034, 0.045, c.mist * c.mist)
  return extinction
}
/** 0 in open air, 1 well inside the drawn cloud. */
export const immersion = (extinction: number) => clamp(extinction / 0.005)

// Heights are metres above the local base. Arguments stay separate numbers so the test can run
// this text as it stands.
export const cloudField = /* glsl */ `
  uniform sampler2D wxCells;
  uniform highp sampler3D wxVolume;
  float wxRank(vec2 advected,float lod){ return textureLod(wxCells,advected/${period}.,lod).r; }
  float wxGrain(float u,float v,float lod){ return textureLod(wxCells,vec2(u,v),lod).g; }
  // The extra level softens nearby lobes that used to show filter facets.
  float billows(vec3 p,float lod){ return textureLod(wxVolume,p,lod+.45).r; }
  float wxBillow(float x,float y,float z,float lod){ return billows(vec3(x,y,z),lod); }

  float wxSheetWeight(float cover){ return smoothstep(.56,.91,cover); }
  float wxDeckRim(float base,float depth,float mist){
    return min(min(120.,depth*.4),max(16.+48.*mist*mist,.15*base));
  }
  float wxShower(float rank){ return .6+.4*smoothstep(.3,.8,rank); }

  // Two families. Congested towers stack towards the deck top with flat bases, and dome over
  // before they reach it. Marginal cover only lets the largest lobes through as low fragments.
  float wxTower(float rank){ return smoothstep(.72,.96,rank); }
  float wxCumulus(float x,float y,float z,float h,float rank,float cover,float lod,out float body,out float twist){
    float tower=wxTower(rank);
    body=1.5*(rank-1.+cover)+.25*smoothstep(-.04,.24,cover)-mix(.34,.6,tower)*h*h-.16*(1.-tower)*h;
    float solid=mix(.42,.54,tower);
    float erode=mix(.50,.26,tower);
    twist=0.;
    // Exact upper bounds: a billow is at most 1, so skip each volume fetch whenever even the
    // largest remaining noise leaves this sample empty.
    if(body < -(solid+erode+.17)*.46) return 0.;
    // Shear the lobe boundaries with a band-limited field in metres. Oblique slices through it
    // avoid vertical streaks at a cloud edge.
    twist=wxGrain((x+y*.63)/1350.,(z-y*.47)/1350.,max(0.,lod+1.))-.5;
    // Only a little: the field is flat, and a strong shear combs the cloud along its slant.
    float px=x/4740.+.036*twist;
    float py=y/4740.-.016*twist;
    float pz=z/4740.+.024*twist;
    float density=body+solid*(wxBillow(px,py,pz,max(0.,lod-1.35))-.54);
    if(density < -(erode+.17)*.46) return 0.;
    float qx=pz*3.17+.17;
    float qy=px*3.17+.39;
    float qz=py*3.17+.58;
    // Smaller lobes swell the cloud they stand on and carve it freely. On their own in open air
    // they would be crumbs.
    float lobe=wxBillow(qx,qy,qz,max(0.,lod-.24))-.54;
    density+=erode*lobe*(lobe>0. ? smoothstep(-.06,.2,density) : 1.);
    if(density < -.0782) return 0.;
    float floret=wxBillow(qy*3.64,qz*3.64,qx*3.64,clamp(lod+.84,0.,4.))-.54;
    density+=.17*floret*(floret>0. ? smoothstep(-.07,.07,density) : 1.);
    if(density<=0.) return 0.;
    // Erode with the volume itself. A flat field drags every notch down through the whole cloud
    // and draws vertical streaks along its sides. The dense heart is opaque either way.
    float shell=1.-smoothstep(.16,.3,density);
    if(shell>0.) density-=.21*shell*max(0.,.62-wxBillow(qx*1.83+.41,qz*1.83+.13,qy*1.83+.77,clamp(lod+.6,0.,4.)));
    // The skin of a cumulus thickens within a few tens of metres.
    density=min(3.*density,.25+density);
    // Bases are level, but hang in shreds.
    return max(0.,density*smoothstep(0.,mix(.11,.045,tower),h-.16*max(0.,twist+.12))*(1.-smoothstep(mix(.58,.8,tower),1.,h)));
  }
  float wxCumulusExtinction(float rank){ return mix(.08,.12,wxTower(rank)); }

  // Rolls a few hundred metres across, lumps on the rolls and shreds on the lumps.
  float wxSheet(float x,float y,float z,float depth,float rim,float rank,float cover,float lod,out float relief,out float curl){
    relief=0.;
    curl=0.;
    float cell=.4*(rank-.5);
    float h=y-1.32*rim*cell;
    float edge=min(h,depth-h)/rim;
    // The most the noise can add is .84.
    if(edge<=-1.) return 0.;
    curl=wxGrain((x+y*.63)/902.8,(z-y*.47)/902.8,max(0.,lod+1.))-.5;
    if(edge+.42*curl<=-.78) return 0.;
    // The steps along the ray are longer than the shreds, but neighbouring rays still tell them apart.
    float u=x/1480., v=y/1480., w=z/1480.;
    float puff=wxBillow(u,v,w,max(0.,lod))-.54;
    float lump=wxBillow(w*3.4+.21,u*3.4+.47,v*3.4+.13,clamp(lod+1.2,0.,5.))-.54;
    // Well inside, the smallest no longer changes anything.
    float shred=edge>1.3 ? 0. : wxBillow(v*11.+.33,w*11.+.71,u*11.+.05,clamp(lod+2.2,0.,5.))-.54;
    relief=.62*puff+.46*lump+.28*shred;
    float breaks=smoothstep(-.06,.06,rank-1.08+1.14*cover);
    return max(0.,smoothstep(-.15,.27,edge+relief+.42*curl)*(.76+.46*puff+.36*cell)*breaks);
  }
  float wxSheetExtinction(float mist){ return mix(.034,.045,mist*mist); }
`
