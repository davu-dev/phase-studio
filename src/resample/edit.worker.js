import { vocal } from '../workshop/vocals.js'
import { applyEffect, spectrogram } from './effects.js'
import { stripSilence } from './edit.js'

self.onmessage = ({ data:{ audio, edit } }) => {
  try {
    if (edit.type === 'analyze') {
      const { width, height } = edit
      const data = spectrogram(audio, width, height)
      self.postMessage({ width, height, data }, [data.buffer])
    } else {
      const result = edit.type === 'silence'
        ? stripSilence(audio, edit.db, Math.round(audio.rate * edit.ms / 1000))
        : edit.type === 'vocal' ? vocal(audio,edit) : applyEffect(audio, edit)
      self.postMessage(result, [...new Set(result.channels.map(c => c.buffer))])
    }
  } catch (error) {
    self.postMessage({ error:error.message })
  }
}
