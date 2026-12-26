import { buildReliefBytes } from './relief'

self.onmessage = ({ data: { head, water } }: MessageEvent<{ head: Uint16Array; water: Uint8Array }>) => {
  const bytes = buildReliefBytes(head, water)
  self.postMessage(bytes, { transfer: [bytes.buffer] })
}
