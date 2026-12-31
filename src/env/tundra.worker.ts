import { growth } from './tundra'

const drawn = growth()
self.postMessage(drawn, { transfer: [drawn.buffer] })
