import { midiMapURL } from './midiMaps.js'
import { chooseMidiPort } from './midiPorts.js'

// Worker-side bindings carry routing instructions only. The browser owns
// ports and commits output after its audio scheduling window is accepted.
export function midiBindings(core, route) {
  const maps = new Map()
  let remote
  const { Pattern, Hap, TimeSpan, signal, reify } = core
  function input(selector) {
    if (selector != null && !(typeof selector === 'string' && selector ||
        Number.isSafeInteger(selector) && selector >= 0))
      throw Error('Choose a MIDI input by number or a single-quoted name.')
    return ({ _devices }) => {
      const midi = _devices?.midi
      return selector == null ? midi : chooseMidiPort(midi?.ports ?? [], selector)
    }
  }
  function normalize(controls) {
    const mapping = Object.entries(controls).map(([control, value]) => [
      core.getControlName(control),
      typeof value === 'number' ? { ccn: value } : value,
    ])
    if (mapping.length > 128) throw Error('MIDI maps can contain up to 128 controls.')
    return mapping
  }
  function resolve(name, selected) {
    if (maps.has(name)) return { mapping: maps.get(name) }
    // The map client has to remain the same between query and commit.
    if (remote) {
      if (selected?.url !== remote) return { missingMap: true }
      if (Object.hasOwn(selected.maps, name))
        return { mapping: normalize(selected.maps[name]), mapVersion: selected.version }
    }
    return name === 'default' ? {} : { missingMap: true }
  }
  Pattern.prototype.midi = function (port, config = {}) {
    if (core.isPattern(port)) throw Error('Use a single-quoted MIDI output name or .midiport() for patterns.')
    if (port && typeof port === 'object') {
      config = { ...port, ...config }
      port = port.port
    }
    const { isController, noteOffsetMs, midichannel, velocity, gain, midiport = port, midimap = 'default' } = config
    return route(this.sortHapsByPart(), (hap, controls) => ({
      kind: 'midi',
      isController,
      noteOffsetMs,
      midichannel,
      velocity,
      gain,
      midiport,
      ...resolve(hap.value?.midimap ?? midimap, controls?._devices?.midiMap),
    }))
  }
  return {
    defaultmidimap: (controls) => maps.set('default', normalize(controls)),
    async midimaps(definitions) {
      if (typeof definitions === 'string') {
        const url = midiMapURL(definitions)
        if (remote && remote !== url) throw Error('Choose one remote MIDI map file per set.')
        remote = url
        return
      }
      for (const [name, controls] of Object.entries(definitions)) maps.set(name, normalize(controls))
    },
    async midin(selector) {
      const read = input(selector)
      return (cc, channel) =>
        signal((_, controls) => read(controls)?.cc?.[channel == null ? cc : channel + '_' + cc] ?? 0)
    },
    async midikeys(selector) {
      const read = input(selector)
      return (length = 0.5) => {
        const lengths = reify(length)
        // Input batches are consumed in the next accepted query. Repeated
        // subqueries within that window must not retrigger a key.
        let latest
        return new Pattern((state) => {
          const keys = read(state.controls)?.keys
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
