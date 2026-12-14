import { packPart } from '../render/geometry'
import { bird, stature, type Mammal, type Species } from './behavior'
import { silhouette } from './distance'
import { plumage } from './flight'
import { packCoat } from './parts'
import { buildParts } from './rig'

// Prepare every far silhouette before the first expensive mammal coat.
for (const species of Object.keys(stature) as Species[]) {
  for (const detailed of bird(species) ? [false, true] : [false]) {
    const { g, motion } = detailed ? plumage(species === 'eagle') : silhouette(species)
    const transfer: Transferable[] = [motion.buffer]
    const shape = packPart(g, transfer)
    self.postMessage({ species, shape, motion, detailed }, { transfer })
  }
}

self.onmessage = ({ data: species }: MessageEvent<Mammal>) => {
  const transfer: Transferable[] = []
  const parts = buildParts(species).map((g) => packCoat(g, transfer))
  self.postMessage({ species, parts }, { transfer })
}
