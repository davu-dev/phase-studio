// Worker bindings and score translation use the Strudel 507c85a Csound
// p-field conventions. Only plain objects cross the scheduler boundary.
const instrumentName = /^[a-zA-Z_][a-zA-Z_0-9]{0,63}$/
function instrumentField(name) {
  if (Number.isFinite(name) && name > 0) return name
  if (typeof name !== 'string' || !instrumentName.test(name)) throw Error('Invalid Csound instrument name.')
  return '"' + name + '"'
}

export function installCsound(core, currentFile) {
  let config
  function request() {
    const fileId = currentFile()
    config ??= { fileId, orchestra: '' }
    if (fileId !== config.fileId) throw Error('Keep Csound instruments in a single file for track routing.')
    return config
  }
  function load(code = '') {
    const setup = request()
    if (Array.isArray(code)) code = code.join('')
    if (typeof code !== 'string' || code.length + setup.orchestra.length > 65536)
      throw Error('Use inline Csound orchestra text up to 64 KiB.')
    setup.orchestra += code + '\n'
  }
  function apply(pat, instrument, midi) {
    request()
    if (core.isPattern(instrument)) return instrument.fmap((i) => route(pat, i, midi)).innerJoin()
    return route(pat, instrument, midi)
  }
  function route(pat, instrument, midi) {
    instrumentField(instrument)
    if (
      !config.orchestra.trim() &&
      typeof instrument === 'string' &&
      !['organ', 'triangle', 'pad', 'bow', 'Meta'].includes(instrument)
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
    loadOrc: () => {
      throw Error('Remote orchestras are disabled. Paste trusted orchestra text into loadCsound().')
    },
  })
  return () => config
}

export function scoreLine({ csound: { instrument, frequency, midi }, value, gate, cps }, offset) {
  const p1 = instrumentField(instrument)
  const p3 = gate * cps
  const p4 = midi ? 60 + 12 * Math.log2(frequency / 261.62558) : Math.round(frequency)
  const p5 = midi ? 127 * ((value.gain ?? 1) * (value.velocity ?? 0.9)) : (value.gain ?? 0.8) * 0.2
  if (![offset, p3, p4, p5].every(Number.isFinite) || frequency <= 0 || p3 <= 0)
    throw Error('Csound expects finite pitch, duration and gain.')
  const fields = Object.entries({ ...value, [midi ? 'frequency' : 'freq']: midi ? frequency : p4 })
    .flat()
    .join('/')
    .replace(/["\\\x00-\x1f]/g, '')
    .slice(0, 2048)
  return ['i', p1, Math.max(0, offset), p3, p4, p5, '"' + fields + '"'].join(' ')
}
