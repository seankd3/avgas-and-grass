import { record, type TapeId } from './tape'

// A side takes about a second to play onto tape, so it is recorded off the frame loop.
self.onmessage = ({ data: id }: MessageEvent<TapeId>) => {
  const side = record(id)
  ;(self as unknown as Worker).postMessage(side, [side.buffer])
}
