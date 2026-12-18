// Self-contained static worklet. Its input is a validated, straight-line
// list of numeric operations. No source text, dynamic calls, jumps, object
// lookups from a patch, or per-sample allocations are allowed.
const arity = new Map()
for (const [n, names] of [
  [0, 'time rate frame gate input'],
  [1, 'neg ~ ! sin cos tan tanh abs asin acos atan ceil floor round trunc sqrt exp log log2 log10 sign sinf cosf tanf saw sine triangle square'],
  [2, '+ - * / % ** >> >>> << ^ & | < > <= >= == != && || min max atan2 delay lag lpf hpf'],
  [3, 'if bitC'],
  [4, 'adsr'],
]) for (const name of names.split(' ')) arity.set(name,n)

export function validateProgram(program) {
  const { ops, output, kind, version } = program
  if (kind !== 'program' || version !== 1 || !Array.isArray(ops) || !ops.length || ops.length > 96 ||
      Object.keys(program).some(key => !['version','kind','ops','output','bytebeat'].includes(key)) ||
      (program.bytebeat != null && program.bytebeat !== true) ||
      !Number.isInteger(output) || output < 0 || output >= ops.length)
    throw Error('Use up to 96 operations per audio expression.')
  let delays = 0
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]
    if (!Array.isArray(op) || !op.length || op.length > 5) throw Error('Invalid audio operation.')
    if (op[0] === 'constant') {
      if (op.length !== 2 || !Number.isFinite(op[1]) || Math.abs(op[1]) > 1e12)
        throw Error('Invalid audio constant.')
    } else if (arity.get(op[0]) !== op.length - 1 ||
               Array.from(op).slice(1).some(v => !Number.isInteger(v) || v < 0 || v >= i))
      throw Error('Unsupported operation or feedback in audio expression.')
    if (op[0] === 'delay' && ++delays > 3) throw Error('Use up to three one-second delays per expression.')
  }
  return { cost:ops.length, delays }
}

// Per-note registers and state are allocated once. The graph is mono, like
// Kabelsalat’s Strudel input. Stereo sources feed their first channel.
export function createProcessor(program, rate, gate, elapsed = 0) {
  validateProgram(program)
  const { ops, output } = program
  const state = new Float64Array(ops.length)
  const secondPole = new Float64Array(ops.length)
  const r = new Float64Array(ops.length)
  const delays = ops.map(op => op[0] === 'delay' ? new Float32Array(rate + 1) : null)
  let frame = Math.round(elapsed * rate)
  return function sample(input) {
    const time = frame / rate
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i]
      const x = r[op[1]], y = r[op[2]]
      let v
      switch (op[0]) {
        case 'constant': v = op[1]; break
        case 'time': v = time; break
        case 'rate': v = rate; break
        case 'frame': v = frame; break
        case 'gate': v = +(time < gate); break
        case 'input': v = input; break
        case 'neg': v = -x; break
        case '~': v = ~x; break
        case '!': v = +!x; break
        case '+': v = x + y; break
        case '-': v = x - y; break
        case '*': v = x * y; break
        case '/': v = x / y; break
        case '%': v = x % y; break
        case '**': v = x ** y; break
        case '>>': v = x >> y; break
        case '>>>': v = x >>> y; break
        case '<<': v = x << y; break
        case '^': v = x ^ y; break
        case '&': v = x & y; break
        case '|': v = x | y; break
        case '<': v = +(x < y); break
        case '>': v = +(x > y); break
        case '<=': v = +(x <= y); break
        case '>=': v = +(x >= y); break
        case '==': v = +(x === y); break
        case '!=': v = +(x !== y); break
        case '&&': v = x && y; break
        case '||': v = x || y; break
        case 'min': v = Math.min(x,y); break
        case 'max': v = Math.max(x,y); break
        case 'atan2': v = Math.atan2(x,y); break
        case 'bitC': v = x & y ? r[op[3]] : 0; break
        case 'if': v = x ? y : r[op[3]]; break
        case 'sinf': v = Math.sin(x * Math.PI / 128); break
        case 'cosf': v = Math.cos(x * Math.PI / 128); break
        case 'tanf': v = Math.tan(x * Math.PI / 128); break
        case 'saw':
        case 'sine':
        case 'triangle':
        case 'square': {
          const phase = state[i]
          state[i] = phase + x/rate - Math.floor(phase + x/rate)
          v = op[0] === 'saw' ? 2 * phase - 1
            : op[0] === 'triangle' ? 1 - 4 * Math.abs(phase - 0.5)
            : op[0] === 'square' ? phase < 0.5 ? 1 : -1 : Math.sin(phase * 2 * Math.PI)
          break
        }
        case 'delay': {
          const line = delays[i]
          const shift = Math.max(0, Math.min(rate, Math.floor(y * rate)))
          line[frame % line.length] = x
          v = line[(frame - shift + line.length) % line.length]
          break
        }
        case 'lag': {
          state[i] += (x-state[i]) / Math.max(1,4410*y)
          v = state[i]
          break
        }
        case 'lpf':
        case 'hpf': {
          // Kabelsalat's normalized two-pole cutoff, zero resonance.
          const amount = 2 ** (8 * (Math.min(1,y)-1))
          const decay = 1 - .5 * amount
          state[i] = decay * state[i] + amount * (x-secondPole[i])
          secondPole[i] = decay * secondPole[i] + amount * state[i]
          v = op[0] === 'hpf' ? x - secondPole[i] : secondPole[i]
          break
        }
        case 'adsr': {
          const held = Math.min(time,gate)
          const sustain = r[op[3]], release = r[op[4]]
          const level = held < x ? held/x : held < x+y ? 1 + (sustain-1)*(held-x)/y : sustain
          v = time < gate ? level : release > 0 ? level * Math.max(0,1-(time-gate)/release) : 0
          break
        }
        // Only unary numeric Math functions from the fixed arity table.
        default: v = Math[op[0]](x)
      }
      r[i] = Number.isFinite(v) ? v : 0
    }
    frame++
    return Math.min(1,Math.max(-1,r[output]))
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class PhaseExpression extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      // SuperDough clears this parameter when it disconnects a chain.
      return [{name:'end',defaultValue:1,automationRate:'k-rate'}]
    }
    constructor({processorOptions:{program, start, gate, end, elapsed}}) {
      super()
      this.begin = Math.round(start * sampleRate)
      this.end = Math.round(end * sampleRate)
      this.next = createProcessor(program, sampleRate, gate, elapsed)
      this.port.onmessage = () => { this.end = 0 }
    }
    process(inputs, outputs, parameters) {
      if (currentFrame >= this.end || !parameters.end[0]) return false
      const channels = outputs[0]
      const source = inputs[0]?.[0]
      const stop = Math.min(channels[0].length, this.end - currentFrame)
      for (let i = Math.max(0, this.begin - currentFrame); i < stop; i++) {
        const value = this.next(source?.[i] ?? 0)
        for (let c = 0; c < channels.length; c++) channels[c][i] = value
      }
      return true
    }
  }
  registerProcessor('phase-expression-v1', PhaseExpression)
}
