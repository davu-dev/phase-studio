// Worker bindings and score translation use the Strudel 507c85a Csound
// p-field conventions. Only plain objects cross the scheduler boundary.
const instrumentName = /^[a-zA-Z_][a-zA-Z_0-9]{0,63}$/
export const builtInInstruments = ['organ', 'triangle', 'pad', 'bow', 'Meta']
export function instrumentField(name) {
  if (Number.isFinite(name) && name > 0) return name
  if (typeof name !== 'string' || !instrumentName.test(name)) throw Error('Invalid Csound instrument name.')
  return '"' + name + '"'
}

export function installCsound(core, currentFile, host) {
  let config, remote = false
  // Orchestra definitions are shared like the rest of the Strudel scope.
  // Playback opens independent stereo returns only for files with voices.
  function request() {
    return config ??= { fileIds: new Set(), orchestra: '' }
  }
  function load(code = '') {
    const setup = request()
    if (Array.isArray(code)) code = code.join('')
    if (typeof code !== 'string' || code.length + setup.orchestra.length > 65536)
      throw Error('Use inline Csound orchestra text up to 64 KiB.')
    setup.orchestra += code + '\n'
  }
  function apply(pat, instrument, midi) {
    request().fileIds.add(currentFile())
    if (core.isPattern(instrument)) return instrument.fmap((i) => route(pat, i, midi)).innerJoin()
    return route(pat, instrument, midi)
  }
  function route(pat, instrument, midi) {
    instrumentField(instrument)
    if (
      !remote && !config.orchestra.trim() &&
      typeof instrument === 'string' &&
      !builtInInstruments.includes(instrument)
    )
      throw Error('Unknown Csound instrument “' + instrument + '”. Use loadCsound() to define it first.')
    return pat.withHap((hap) =>
      hap.withContext((ctx) => ({
        ...ctx,
        dominantSchedule: true,
        csound: { instrument, midi, frequency: Number(core.getFrequency(hap)) },
      })),
    )
  }
  core.Pattern.prototype.csound = function (name = 'triangle') {
    return apply(this, name, false)
  }
  core.Pattern.prototype.csoundm = function (name) {
    return apply(this, name, true)
  }
  Object.assign(globalThis, {
    csound: (name, pat) => (pat ? pat.csound(name) : (p) => p.csound(name)),
    csoundm: (name, pat) => (pat ? pat.csoundm(name) : (p) => p.csoundm(name)),
    loadCSound: load,
    loadCsound: load,
    loadcsound: load,
    setCsoundLatency(ms) {
      if (!Number.isFinite(ms) || ms < 0 || ms > 80) throw Error('Choose a Csound return latency from 0 to 80 ms.')
      request().latencyMs = ms
    },
    loadOrc(url) {
      if (!host?.loadOrc) throw Error('This session cannot review remote orchestras.')
      if (typeof url !== 'string' || url.length > 4096) throw Error('Choose one HTTPS orchestra URL.')
      remote = true
      return host.loadOrc(url)
    },
  })
  return () => config?.fileIds.size ? { ...config, fileIds: [...config.fileIds] } : undefined
}

// Ignore impossible samples and use a median to reject warm-up outliers.
export function measuredReturn(sampleRate, frames) {
  const valid = frames.filter(n => Number.isSafeInteger(n) && n >= 0 && n <= sampleRate * .08).sort((a,b) => a-b)
  if (valid.length < 2) return
  return { sampleRate, latencyFrames: valid[Math.floor(valid.length / 2)] }
}

export function liveOffset(offset, { latencyFrames, sampleRate, latencyMs }) {
  if (latencyMs == null && Number.isInteger(latencyFrames) && sampleRate > 0)
    return Math.max(0, Math.round(offset * sampleRate) - latencyFrames) / sampleRate
  return Math.max(0, offset - (latencyMs ?? 20) / 1000)
}

function fieldsFor({ csound: { instrument, frequency, midi }, value, gate, cps, elapsed = 0, gateLimit = Infinity }, offset) {
  const p1 = instrumentField(instrument)
  const p3 = Math.min(gate * cps - elapsed, gateLimit)
  if (elapsed > 0 && p3 <= 0) return null
  const p4 = midi ? 60 + 12 * Math.log2(frequency / 261.62558) : Math.round(frequency)
  const p5 = midi ? 127 * ((value.gain ?? 1) * (value.velocity ?? 0.9)) : (value.gain ?? 0.8) * 0.2
  if (![offset, p3, p4, p5].every(Number.isFinite) || frequency <= 0 || p3 <= 0)
    throw Error('Csound expects finite pitch, duration and gain.')
  const fields = Object.entries({ ...value, [midi ? 'frequency' : 'freq']: midi ? frequency : p4 })
    .flat()
    .join('/')
    .replace(/["\\\x00-\x1f]/g, '')
    .slice(0, 2048)
  return [p1, p3, p4, p5, '"' + fields + '"']
}

export function scoreLine(event, offset) {
  const values = fieldsFor(event, offset)
  if (!values) return null
  const [p1, ...fields] = values
  return ['i', p1, Math.max(0, offset), ...fields].join(' ')
}

// Csound 6.18 schedules a realtime event in the nearest k-period, then
// applies its within-block sample offset. Select the preceding period for
// offsets in the second half. A quarter sample avoids truncation on a
// floating-point boundary when translating frame numbers to seconds.
export function timedScore(event, frame, rate) {
  const target = (frame + .25 - (frame % 64 >= 32 ? 64 : 0)) / rate
  const values = fieldsFor(event, target)
  if (!values) return null
  const [p1, ...fields] = values
  const dispatcher = typeof p1 === 'string' ? 'PhaseNamedEvent' : 'PhaseNumberedEvent'
  return ['i', '"' + dispatcher + '"', 0, .002, p1, target, ...fields].join(' ')
}

// A tagged template keeps an imported orchestra readable. Escape both JS
// delimiters and interpolation so only the reviewed text reaches Csound.
export function orchestraSource(text) {
  if (!text.trim() || text.includes('\0') || new TextEncoder().encode(text).length > 65536)
    throw Error('Choose a plain text .orc file up to 64 KiB.')
  return 'loadCsound`' + text.replace(/[\\`]|\$\{/g, '\\$&') + '`\n'
}
