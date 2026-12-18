// Runs on the receiving audio clock. Never copy calibration audio to output.
class CsoundProbe extends AudioWorkletProcessor {
  constructor() {
    super()
    this.port.onmessage = () => { this.done = true }
  }
  process(inputs) {
    if (this.done) return false
    const samples = inputs[0]?.[0]
    for (let i = 0; i < (samples?.length ?? 0); i++) {
      if (Math.abs(samples[i]) < .02 || currentFrame + i < this.next) continue
      this.port.postMessage(currentFrame + i)
      this.next = currentFrame + i + sampleRate * .03
    }
    return true
  }
}
registerProcessor('phase-csound-probe', CsoundProbe)

// Csound owns a separate context. Preserve its frame numbers across that
// boundary. A MediaStream would resample and adapt its buffer mid-note.
class CsoundSender extends AudioWorkletProcessor {
  constructor() {
    super()
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') {
        this.done = true
        this.link?.close()
      } else this.link = data
    }
  }
  process(inputs) {
    if (this.done) return false
    if (this.link && inputs[0]?.length)
      this.link.postMessage({ frame: currentFrame, channels: inputs[0] })
    return true
  }
}

class CsoundReceiver extends AudioWorkletProcessor {
  constructor() {
    super()
    this.blocks = new Map()
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') {
        this.done = true
        this.link?.close()
        this.blocks.clear()
        return
      }
      this.link = data
      data.onmessage = ({ data: { frame, channels } }) => {
        const size = channels[0].length
        // A fixed 40 ms of headroom lets the two audio threads wake up
        // separately without shifting a note in the receiving timeline.
        this.epoch ??= currentFrame - frame + Math.ceil(sampleRate * .04 / size) * size
        const at = frame + this.epoch
        if (at < currentFrame || this.blocks.size >= 128) {
          if (!this.warned) this.port.postMessage('late')
          this.warned = true
        } else this.blocks.set(at, channels)
      }
    }
  }
  process(_, outputs) {
    if (this.done) return false
    const channels = this.blocks.get(currentFrame)
    if (channels) {
      const output = outputs[0]
      output[0].set(channels[0])
      output[1].set(channels[1] ?? channels[0])
      this.blocks.delete(currentFrame)
    }
    return true
  }
}
registerProcessor('phase-csound-send', CsoundSender)
registerProcessor('phase-csound-receive', CsoundReceiver)
