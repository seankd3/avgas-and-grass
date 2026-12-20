import { render, type ClipRequest } from './firearms.ts'

self.onmessage = ({ data }: MessageEvent<ClipRequest>) => {
  const clip = render(...data)
  self.postMessage(clip, { transfer: clip.channels.map((channel) => channel.buffer) })
}
