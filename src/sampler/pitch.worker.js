import { estimateRoot } from './pitch.js'

self.onmessage = ({ data: { samples, rate } }) => {
  self.postMessage(estimateRoot(samples, rate))
}
