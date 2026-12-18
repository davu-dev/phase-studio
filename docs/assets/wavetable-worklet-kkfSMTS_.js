// One oscillator phase for every cycle. Interpolate both within the cycle
// and between its two neighbours, even while crossing a cycle boundary.
function read(frame, phase) {
  const x = phase * frame.length
  const i = Math.floor(x)
  const a = frame[i]
  const b = frame[i + 1 === frame.length ? 0 : i + 1]
  return a + (b - a) * (x - i)
}

function lfo(shape, skew, phase) {
  switch (shape) {
    case 1: return .5 + .5 * Math.sin(2 * Math.PI * phase)
    case 2: return phase
    case 3: return 1 - phase
    case 4: return phase < skew ? 1 : 0
    default: return phase < skew ? phase / skew : (1 - phase) / (1 - skew)
  }
}

function envelope(scan, time) {
  const { gate, attack, decay, sustain, release } = scan
  const held = Math.min(time, gate)
  const level = held < attack ? held / attack : 1 + (sustain - 1) * Math.min(1, (held - attack) / decay)
  return time <= gate ? level : level * Math.max(0, 1 - (time - gate) / release)
}

class Wavetable extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return ['state', 'frequency', 'position', 'detune'].map(name => ({ name, defaultValue: 0 }))
  }

  constructor(options) {
    super()
    this.scan = options.processorOptions
    this.phase = this.scan.phase
    this.played = 0
  }

  process(inputs, outputs, { state, frequency, position, detune }) {
    const out = outputs[0][0]
    const scan = this.scan
    const { frames, loop, reverse, from, to, depth, shape, skew, dc, rate, elapsed, amount } = scan
    for (let i = 0; i < out.length; i++) {
      const active = state[i] ?? state[0]
      if (active < 0 || (!loop && this.phase >= 1)) {
        this.scan = null
        this.port.postMessage('ended')
        return false
      }
      if (!active) continue
      const time = elapsed + this.played++ / sampleRate
      let pos = position[i] ?? position[0]
      if (amount) pos += amount * envelope(scan, time)
      if (depth) {
        const t = rate * time
        pos += depth * (dc + lfo(shape, skew, t - Math.floor(t)))
      }
      const x = Math.max(0, Math.min(1, pos)) * (frames.length - 1)
      const left = Math.floor(x)
      const right = Math.min(frames.length - 1, left + 1)
      const p = reverse ? 1 - 1 / frames[0].length - this.phase : this.phase
      const phase = p - Math.floor(p)
      const a = read(frames[left], phase)
      out[i] = a + (read(frames[right], phase) - a) * (x - left)
      const hz = frequency[i] ?? frequency[0]
      this.phase += hz * 2 ** ((detune[i] ?? detune[0]) / 1200) / sampleRate
      if (loop && this.phase >= to) this.phase = from + (this.phase - to) % (to - from)
    }
    return true
  }
}

registerProcessor('phase-wavetable', Wavetable)
