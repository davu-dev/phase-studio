// Stereo PCM follows the audio clock, including live changes and effects.
// Batch messages so collecting a take does not depend on animation frames.
class PhasePrint extends AudioWorkletProcessor {
  constructor() {
    super()
    this.left = Math.min(sampleRate * 180, 16 * 1024 * 1024)
    this.offset = 0
    this.data = new Int16Array(16384)
    this.port.onmessage = () => this.finish()
  }
  flush() {
    const block = this.data.slice(0, this.offset)
    this.port.postMessage(block, [block.buffer])
    this.offset = 0
  }
  finish() {
    if (this.done) return
    this.done = true
    if (this.offset) this.flush()
    this.port.postMessage(null)
  }
  process([input]) {
    if (this.done) return false
    const [left, right = left] = input
    if (!left) return true
    for (let i = 0; i < left.length; i++) {
      this.data[this.offset++] = Math.round(Math.min(1, Math.max(-1, left[i])) * 32767)
      this.data[this.offset++] = Math.round(Math.min(1, Math.max(-1, right[i])) * 32767)
      if (this.offset === this.data.length) this.flush()
      if (!--this.left) {
        this.finish()
        return false
      }
    }
    return true
  }
}
registerProcessor('phase-print', PhasePrint)
