// Origin is an absolute frame in the shared playback context. Keep audio
// position independent of main-thread message latency and animation frames.
class PhaseCapture extends AudioWorkletProcessor {
  constructor({ processorOptions: { startFrame, channels, channel, limit } }) {
    super()
    this.start = startFrame
    this.channels = channels
    this.channel = channel ?? 0
    this.end = this.cap = startFrame + limit
    this.first = this.frames = 0
    this.overlapFrames = 0
    // Count whole frames even if the device reports a fractional rate.
    this.chunkFrames = Math.round(sampleRate)
    this.samples = new Int16Array(channels * this.chunkFrames)
    this.port.onmessage = ({ data }) => {
      this.end = Math.min(this.end, data.endFrame)
      if (currentFrame >= this.end) this.finish()
    }
  }
  flush() {
    if (!this.frames) return
    const pcm = this.samples.slice(0, this.frames * this.channels)
    this.port.postMessage({ frame: this.first, pcm }, [pcm.buffer])
    this.first += this.frames
    this.frames = 0
  }
  finish() {
    if (this.done) return
    this.done = true
    this.flush()
    this.port.postMessage({ done: true, limit: this.end === this.cap, overlapFrames: this.overlapFrames })
  }
  process([input], [output]) {
    // Nothing is written to output. Monitoring is a separate opt-in branch.
    if (this.done) return false
    const length = output[0].length
    const frame = currentFrame
    let from = Math.max(0, this.start - frame)
    const to = Math.min(length, this.end - frame)
    if (from < to && input[this.channel]) {
      const position = frame + from - this.start
      const next = this.first + this.frames
      if (position < next) {
        // Never rewind a checkpoint or overwrite its draft key on a repeated render.
        const skip = Math.min(next - position, to - from)
        from += skip
        this.overlapFrames += skip
      } else if (position > next) {
        // Preserve a discontinuity so recovery can report missing audio.
        this.flush()
        this.first = position
      }
      for (let i = from; i < to; i++) {
        for (let c = 0; c < this.channels; c++) {
          const sample = (input[this.channel + c] ?? input[0])[i]
          this.samples[this.frames * this.channels + c] =
            Math.max(-32768, Math.min(32767, Math.round(sample * 32768)))
        }
        if (++this.frames === this.chunkFrames) this.flush()
      }
    }
    if (frame + length >= this.end) this.finish()
    return !this.done
  }
}
registerProcessor('phase-capture', PhaseCapture)
