import { plant } from './plant'

self.onmessage = ({ data: { id, i, j } }) => {
  self.postMessage({ id, trees: plant(i, j) })
}
