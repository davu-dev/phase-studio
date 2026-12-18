// Worker-side bindings carry routing instructions only. The browser owns
// ports and commits output after its audio scheduling window is accepted.
export function midiBindings(core, route) {
  const maps = new Map()
  const { Pattern, Hap, TimeSpan, signal, reify } = core
  function map(name, controls) {
    const mapping = Object.entries(controls).map(([control, value]) => [
      core.getControlName(control),
      typeof value === 'number' ? { ccn: value } : value,
    ])
    if (mapping.length > 128) throw Error('MIDI maps can contain up to 128 controls.')
    maps.set(name, mapping)
  }
  Pattern.prototype.midi = function (port, config = {}) {
    if (core.isPattern(port)) throw Error('Use a single-quoted MIDI output name or .midiport() for patterns.')
    if (port && typeof port === 'object') {
      config = { ...port, ...config }
      port = port.port
    }
    const { isController, noteOffsetMs, midichannel, velocity, gain, midiport = port, midimap = 'default' } = config
    return route(this.sortHapsByPart(), (hap) => ({
      kind: 'midi',
      isController,
      noteOffsetMs,
      midichannel,
      velocity,
      gain,
      midiport,
      mapping: maps.get(hap.value?.midimap ?? midimap),
    }))
  }
  return {
    defaultmidimap: (controls) => map('default', controls),
    async midimaps(definitions) {
      if (typeof definitions === 'string') throw Error('Use inline MIDI maps. Remote maps are disabled.')
      for (const [name, controls] of Object.entries(definitions)) map(name, controls)
    },
    // A single explicitly selected input is visible to this performance.
    async midin() {
      return (cc, channel) =>
        signal((_, controls) => controls._devices?.midi?.cc?.[channel == null ? cc : channel + '_' + cc] ?? 0)
    },
    async midikeys() {
      return (length = 0.5) => {
        const lengths = reify(length)
        // Input batches are consumed in the next accepted query. Repeated
        // subqueries within that window must not retrigger a key.
        let latest
        return new Pattern((state) => {
          const keys = state.controls._devices?.midi?.keys
          if (!keys?.length || latest === keys) return []
          latest = keys
          const start = state.span.begin
          const matches = lengths.query(state.setSpan(new TimeSpan(start, start)))
          return keys.flatMap((key) =>
            matches.map((h) => {
              const whole = new TimeSpan(start, start.add(h.value ?? 0.5))
              return new Hap(whole, whole, key, h.context)
            }),
          )
        })
      }
    },
  }
}
