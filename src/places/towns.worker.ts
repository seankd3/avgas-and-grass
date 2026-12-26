import { raise, type Order } from './village/raise'

self.onmessage = ({ data }: MessageEvent<Order>) => {
  const built = raise(data)
  self.postMessage(built, { transfer: built.buffers })
}
