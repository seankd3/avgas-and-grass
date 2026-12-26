import { softBeds } from './softBeds'

self.onmessage = ({ data: rate }: MessageEvent<number>) => {
  const beds = softBeds(rate)
  self.postMessage(beds, { transfer: Object.values(beds).map((bed) => bed.buffer) })
}
