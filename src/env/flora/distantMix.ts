import { noise, smooth } from '../../land'
import { species } from '../boughs'
import { hardwoods, type Ecology } from '../ecology'

// A distant crown stands for a clump of the near stand. Pick the species
// the near forest plants from the same ecology, so a gold patch of birch,
// aspen or poplar keeps its place and colour through the handover.
// Spruce keep their full silhouettes: they carry the dark ridge scallops.
// Thin, exposed cover holds a shorter cohort, stepping the stand's edge down.
export function distantCrown(site: Ecology, x: number, z: number, roll: number, variant: number, size: number) {
  const kind =
    roll < site.balsamPoplar
      ? species.poplar
      : roll < site.balsamPoplar + site.aspen
        ? species.aspen
        : roll < hardwoods(site)
          ? species.birch
          : roll > 1 - site.blackSpruce
            ? species.black
            : species.white
  // The near forest's per-stem vigour field, at the same scale.
  const young = noise(x / 22, z / 31 - 45)
  const leaf = kind.start >= species.birch.start
  const exposed = 1 - smooth(0.16, 0.52, site.canopy)
  const h =
    (14 + size * 9) *
    (1 - site.high * 0.54) *
    (leaf ? 0.8 : 1) *
    (0.82 + 0.36 * young) *
    (1 - 0.34 * exposed)
  const id = kind.start + Math.floor(variant * kind.count)
  // The fraction carries the vigour for the tint. It stays below one.
  return [id + young * 0.98, h] as const
}

// Crown width over height, per atlas cell, for the shader. Spruce keep the
// half-height card the distant ridges were drawn with. Hardwood cells hold
// their real spread, so a birch reads rounder and broader than a spire.
export const distantWidth = /* glsl */ `
  float distantWidth(float id) {
    return id >= ${species.poplar.start}. ? ${species.poplar.width.toFixed(3)}
      : id >= ${species.aspen.start}. ? ${species.aspen.width.toFixed(3)}
      : id >= ${species.birch.start}. ? ${species.birch.width.toFixed(3)} : .4;
  }
`
