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
