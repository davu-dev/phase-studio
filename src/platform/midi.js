import { isNote, noteToMidi } from '../strudel/upstream/pattern/util.mjs'

function number(value, min, max, label) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw Error('MIDI ' + label + ' must be between ' + min + ' and ' + max + '.')
  return value
}

function byte(value) {
  return Math.round(number(Number(value), 0, 127, 'byte'))
}

const scaled = (v) => Math.round(number(v, 0, 1, 'value') * 127)
const commands = new Map([
  ['clock', 248],
  ['midiClock', 248],
  ['start', 250],
  ['continue', 251],
  ['stop', 252],
])

// Validate the complete event before submitting any bytes to the port.
export function midiPackets({ value: v, gate }, config = {}) {
  const channel = number(v.midichan ?? config.midichannel ?? 1, 1, 16, 'channel') - 1
  if (!Number.isInteger(channel)) throw Error('MIDI channels must be whole numbers.')
  const packets = []
  function send(type, ...data) {
    packets.push([[type + channel, ...data], 0])
  }
  const cc = (index, value) => send(176, byte(index), scaled(value))
  const cmd = v.midicmd
  if (v.sysexid != null || v.sysexdata != null || cmd?.[0] === 'sysex')
    throw Error('System-exclusive MIDI is disabled.')
  for (const [key, { ccn, min = 0, max = 1, exp = 1 }] of config.mapping ?? []) {
    if (v[key] != null) cc(ccn, Math.min(1, Math.max(0, (v[key] - min) / (max - min))) ** exp)
  }
  if (v.note != null && !config.isController) {
    const note = byte(isNote(v.note) ? noteToMidi(v.note) : v.note)
    const velocity = scaled((v.velocity ?? config.velocity ?? 0.9) * (v.gain ?? config.gain ?? 1))
    const ms = number(gate * 1000, 0, 600000, 'duration')
    const offset = Math.min(number(config.noteOffsetMs ?? 1, 0, 1000, 'offset'), ms / 2)
    send(144, note, velocity)
    packets.push([[128 + channel, note, 0], ms - offset])
  }
  if (v.progNum != null) send(192, byte(v.progNum))
  if (v.ccn != null && v.ccv != null) cc(v.ccn, v.ccv)
  if (v.nrpnn != null && v.nrpv != null) {
    const [hi, lo] = Array.isArray(v.nrpnn) ? v.nrpnn : [v.nrpnn >> 7, v.nrpnn & 127]
    const data = number(v.nrpv, 0, 16383, 'NRPN')
    send(176, 99, byte(hi))
    send(176, 98, byte(lo))
    send(176, 6, data >> 7)
    send(176, 38, data & 127)
  }
  if (v.midibend != null) {
    const bend = Math.round((1 + number(v.midibend, -1, 1, 'pitch bend')) * 8191.5)
    send(224, bend & 127, bend >> 7)
  }
  if (v.miditouch != null) send(208, scaled(v.miditouch))
  if (commands.has(cmd)) packets.push([[commands.get(cmd)], 0])
  else if (Array.isArray(cmd) && cmd[0] === 'progNum') send(192, byte(cmd[1]))
  else if (Array.isArray(cmd) && cmd[0] === 'cc') send(176, byte(cmd[1]), byte(cmd[2]))
  else if (cmd != null) throw Error('Unsupported MIDI command.')
  return packets
}

function available(ports) {
  return [...ports.values()].filter((port) => port.state !== 'disconnected')
}

export async function connectMidi(api, changed) {
  if (!api?.requestMIDIAccess) throw Error('Web MIDI is unavailable. Try a supported browser on HTTPS or localhost.')
  const access = await api.requestMIDIAccess({ sysex: false })
  let input,
    output,
    cc = {},
    keys = [],
    transport = false
  const held = new Map()
  const channels = new Set()
  function receive({ data: [status, key, value] }) {
    const channel = 1 + (status & 15)
    if ((status & 240) === 176) cc[channel + '_' + key] = cc[key] = value / 127
    if ((status & 240) === 144 && value > 0 && keys.length < 128) {
      keys.push({ note: key, velocity: value / 127, midichan: channel })
    }
  }
  function panic() {
    // clear() also removes future note-offs. Explicitly release each note
    // and clear sustain on every channel used since the last Stop.
    try {
      output?.clear?.()
      for (const { channel, note } of held.values()) output.send([128 + channel, note, 0])
      for (const channel of channels) {
        output.send([176 + channel, 64, 0])
        output.send([176 + channel, 123, 0])
      }
      if (transport) output.send([252])
    } catch {
      /* The cable may have been unplugged. */
    }
    transport = false
    held.clear()
    channels.clear()
    keys = []
  }
  function select(kind, id) {
    const port = id ? access[kind + 's'].get(id) : undefined
    if (id && (!port || port.state === 'disconnected')) throw Error('MIDI device disconnected.')
    if (kind === 'input') {
      if (input) input.onmidimessage = null
      input = port
      cc = {}
      keys = []
      if (input) input.onmidimessage = receive
    } else {
      panic()
      output = port
    }
    changed()
  }
  access.onstatechange = () => {
    if (input && !available(access.inputs).includes(input)) select('input', '')
    if (output && !available(access.outputs).includes(output)) select('output', '')
    changed()
  }
  return {
    select,
    panic,
    snapshot() {
      const idName = ({ id, name }) => ({ id, name })
      return {
        input: input?.id ?? '',
        output: output?.id ?? '',
        inputs: available(access.inputs).map(idName),
        outputs: available(access.outputs).map(idName),
      }
    },
    read(consume) {
      if (!input) return
      return { cc: { ...cc }, keys: consume ? keys.splice(0) : [] }
    },
    send(event, time, config = {}) {
      if (!output) return false
      const port = event.value.midiport ?? config.midiport
      if (
        port != null &&
        (typeof port === 'number' ? available(access.outputs)[port] !== output : !output.name.includes(String(port)))
      )
        throw Error('Select the requested MIDI output in Connections.')
      const packets = midiPackets(event, config)
      for (const [bytes, delay] of packets) {
        output.send(bytes, time + delay)
        const status = bytes[0],
          channel = status & 15
        if (status < 240) channels.add(channel)
        if ((status & 240) === 144) {
          // Retain one record per channel and key until panic, including
          // those whose note-off may have been cleared by the browser.
          held.set(channel * 128 + bytes[1], { channel, note: bytes[1] })
        }
        if ([248, 250, 251].includes(status)) transport = true
        if (status === 252) transport = false
      }
      return true
    },
    dispose() {
      access.onstatechange = null
      panic()
      if (input) input.onmidimessage = null
      input = output = undefined
    },
  }
}
