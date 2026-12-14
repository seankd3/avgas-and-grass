import { packPart } from '../render/geometry'
import type { Mammal } from './behavior'
import { buildParts } from './rig'

self.onmessage = ({ data: species }: MessageEvent<Mammal>) => {
  const transfer: Transferable[] = []
  const parts = buildParts(species).map((g) => packPart(g, transfer))
  self.postMessage({ species, parts }, { transfer })
}
