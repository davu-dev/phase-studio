import { encodeStereo } from './engine-encoding.js'

self.onmessage = ({ data }) => {
  try {
    const result = encodeStereo(data, (progress) => self.postMessage({ progress }))
    self.postMessage({ result })
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}
