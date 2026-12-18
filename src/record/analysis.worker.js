import { transcribe } from './transcribe.js'

self.onmessage = ({ data: { channels, rate, bpm, options } }) => {
  try {
    // Analyze copies, never the AudioBuffer used to play the recording.
    // Avoid cancelling a stereo line input wired with inverted polarity.
    const [left, right] = channels
    if (right) {
      let cross = 0
      for (let i = 0; i < left.length; i++) cross += left[i] * right[i]
      const sign = cross < 0 ? -1 : 1
      for (let i = 0; i < left.length; i++) left[i] = .5 * (left[i] + sign * right[i])
    }
    self.postMessage(transcribe(left, rate, bpm, options))
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}
