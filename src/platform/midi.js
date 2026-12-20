import { chooseMidiPort } from '../strudel/midiPorts.js'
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

// Reject embedded status bytes. Only the host may supply the frame and the
// separate grant, even if the pattern fabricates an entire route descriptor.
function sysexPacket(id, data) {
  const manufacturer = Array.isArray(id) ? id : [id]
  const valid = (n) => Number.isInteger(n) && n >= 0 && n < 128
  const validId = (manufacturer.length === 1 && manufacturer[0] !== 0) ||
    (manufacturer.length === 3 && manufacturer[0] === 0)
  if (!validId || ![...manufacturer].every(valid) ||
      !Array.isArray(data) || data.length > 4096 || ![...data].every(valid))
    throw Error('MIDI SysEx needs a manufacturer ID and up to 4,096 seven-bit data bytes.')
  return [0xf0, ...manufacturer, ...data, 0xf7]
}

// Validate the complete event before submitting any bytes to the port.
export function midiPackets({ value: v, gate }, config = {}, allowSysex = false) {
  const channel = number(v.midichan ?? config.midichannel ?? 1, 1, 16, 'channel') - 1
  if (!Number.isInteger(channel)) throw Error('MIDI channels must be whole numbers.')
  const packets = []
  function send(type, ...data) {
    packets.push([[type + channel, ...data], 0])
  }
  const cc = (index, value) => send(176, byte(index), scaled(value))
  const cmd = v.midicmd
  const hasSysex = v.sysexid != null || v.sysexdata != null
  if ((hasSysex || cmd?.[0] === 'sysex') && !allowSysex)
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
  if (hasSysex) packets.push([sysexPacket(v.sysexid, v.sysexdata), 0])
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
  else if (Array.isArray(cmd) && cmd[0] === 'sysex' && cmd.length === 3)
    packets.push([sysexPacket(cmd[1], cmd[2]), 0])
  else if (cmd != null) throw Error('Unsupported MIDI command.')
  return packets
}

function panicOutput(row) {
  // clear() also drops future note-offs. Try each release independently
  // so one disconnected port or unsupported message cannot strand another.
  const { port, held, channels } = row
  const send = (bytes) => {
    try { port.send(bytes) } catch { /* Unplugged. */ }
  }
  try { port.clear?.() } catch { /* Try note-offs anyway. */ }
  for (const key of held) send([128 + (key >> 7), key & 127, 0])
  for (const channel of channels) {
    send([176 + channel, 64, 0])
    send([176 + channel, 123, 0])
  }
  if (row.transport) send([252])
  held.clear()
  channels.clear()
  row.transport = false
}

// One live keyboard owns the default input while Sound Lab is listening.
// Preserve MIDIEvent timeStamp through note release, even when the browser
// delivers a whole chord or several short notes in the same task.
function directKeyboard(player) {
  const held = new Map()
  const sustain = new Set()
  function release(id, at) {
    if (held.delete(id)) player.up('midi:' + id, at)
  }
  function reset() {
    held.clear()
    sustain.clear()
  }
  return {
    reset,
    stop() {
      reset()
      player.stop()
    },
    receive(type, channel, note, value, timeStamp) {
      const at = Number.isFinite(timeStamp) && timeStamp >= 0 ? timeStamp : performance.now()
      const id = channel * 128 + note
      if (type === 0x90 && value) {
        release(id, at)
        held.set(id, true)
        player.down('midi:' + id, note, value / 127, at)
      } else if (type === 0x80 || type === 0x90) {
        if (held.has(id) && sustain.has(channel)) held.set(id, false)
        else release(id, at)
      } else if (type === 0xb0 && [64, 120, 121, 123].includes(note)) {
        if (note === 64 && value >= 64) return sustain.add(channel)
        sustain.delete(channel)
        for (const [key, pressed] of held)
          if ((key >> 7) === channel && (!pressed || note === 120 || note === 123)) release(key, at)
      }
    },
  }
}

export async function connectMidi(api, changed, {
  sysex = false, receiveClock, disconnected, revoked, signal,
} = {}) {
  if (!api?.requestMIDIAccess) throw Error('Web MIDI is unavailable. Try a supported browser on HTTPS or localhost.')
  const access = await api.requestMIDIAccess({ sysex })
  if (sysex && access.sysexEnabled !== true) throw Error('System-exclusive MIDI access was denied.')
  const armed = { input: new Map(), output: new Map() }
  const primary = { input: '', output: '' }
  const indexes = { input: new Map(), output: new Map() }
  let closed = false, permission, direct = false, keyboard
  function available(kind) {
    const ids = indexes[kind]
    const entries = []
    for (const port of access[kind + 's'].values()) {
      if (port.state === 'disconnected') continue
      if (!ids.has(port.id)) ids.set(port.id, ids.size)
      entries.push({ id: port.id, index: ids.get(port.id), name: port.name, armed: armed[kind].has(port.id) })
    }
    return entries
  }
  for (const kind of Object.keys(armed)) available(kind)

  function receive(row, { data, timeStamp }) {
    if (armed.input.get(row.port.id) !== row || data?.length > 3 || !data?.length) return
    const [status, key, value] = data
    if (status >= 240) {
      if (row.port.id === primary.input) receiveClock?.(data, timeStamp)
      return
    }
    if (!Number.isInteger(key) || key < 0 || key >= 128 || !Number.isInteger(value) || value < 0 || value >= 128) return
    const channel = 1 + (status & 15), type = status & 240
    if (type === 176) row.cc[channel + '_' + key] = row.cc[key] = value / 127
    if (keyboard && row.port.id === primary.input) {
      keyboard.receive(type, channel, key, value, timeStamp)
      return
    }
    if (type === 144 && value > 0 && row.keys.length < 128)
      row.keys.push({ note: key, velocity: value / 127, midichan: channel })
  }
  function release(kind, id) {
    const row = armed[kind].get(id)
    if (!row) return
    armed[kind].delete(id)
    if (primary[kind] === id) {
      if (kind === 'input') detach()
      primary[kind] = ''
    }
    if (kind === 'input') row.port.onmidimessage = null
    else panicOutput(row)
    try { row.port.close?.()?.catch(() => {}) } catch { /* Already gone. */ }
  }
  function arm(kind, id) {
    const port = access[kind + 's'].get(id)
    if (!port || port.state === 'disconnected') throw Error('MIDI device disconnected.')
    if (armed[kind].has(id)) return
    if (armed[kind].size >= 16) throw Error('Choose up to 16 MIDI ports in each direction.')
    const row = { port, name: port.name, index: indexes[kind].get(id) }
    if (kind === 'input') {
      row.cc = {}
      row.keys = []
      port.onmidimessage = (e) => receive(row, e)
    } else {
      row.held = new Set()
      row.channels = new Set()
    }
    armed[kind].set(id, row)
  }
  function panic() {
    keyboard?.stop()
    for (const row of armed.output.values()) panicOutput(row)
    for (const row of armed.input.values()) row.keys.length = 0
  }
  function detach() {
    keyboard?.stop()
    keyboard = undefined
  }
  function select(kind, id) {
    if (closed || !Object.hasOwn(armed, kind)) return
    if (id) {
      arm(kind, id)
      if (primary[kind] !== id) release(kind, primary[kind])
      primary[kind] = id
    } else {
      for (const key of armed[kind].keys()) release(kind, key)
    }
    changed()
  }
  function stateChange() {
    if (closed) return
    for (const kind of Object.keys(armed)) {
      for (const [id, { port }] of armed[kind]) {
        if (port.state !== 'disconnected' && access[kind + 's'].get(id) === port) continue
        const wasPrimary = id === primary[kind]
        release(kind, id)
        disconnected?.(kind, wasPrimary)
      }
    }
    changed()
  }
  if (!signal?.aborted) {
    access.onstatechange = stateChange
    // Some Web MIDI implementations have no corresponding Permissions API.
    // Port errors and state changes remain authoritative there.
    if (api.permissions?.query) {
      Promise.resolve().then(() => api.permissions.query({ name: 'midi', sysex })).then((status) => {
        if (closed) return
        permission = status
        status.addEventListener('change', checkPermission)
        checkPermission()
      }).catch(() => {})
    }
  } else if (access.onstatechange == null) access.onstatechange = null
  function checkPermission() {
    if (permission.state !== 'denied' || closed) return
    dispose()
    revoked?.('MIDI permission was revoked.')
  }
  function dispose() {
    if (closed) return
    closed = true
    if (access.onstatechange === stateChange) access.onstatechange = null
    permission?.removeEventListener('change', checkPermission)
    for (const kind of Object.keys(armed)) for (const id of armed[kind].keys()) release(kind, id)
  }
  return {
    select,
    setDirect(enabled) {
      if (closed) return
      if (!enabled) detach()
      direct = enabled
      const ports = available('input')
      if (enabled && !primary.input && ports.length === 1) select('input', ports[0].id)
      else changed()
    },
    monitor(player) {
      const input = armed.input.get(primary.input)
      if (!direct || !input || closed) return
      detach()
      input.keys.length = 0
      const active = keyboard = directKeyboard(player)
      return {
        reset: active.reset,
        detach() { if (keyboard === active) detach() },
      }
    },
    togglePort(kind, id, enabled) {
      if (closed || !Object.hasOwn(armed, kind) || id === primary[kind]) return
      if (enabled) arm(kind, id)
      else release(kind, id)
      changed()
    },
    panic,
    snapshot() {
      return { ...primary, sysex, direct, inputs: available('input'), outputs: available('output') }
    },
    read(consume) {
      if (!armed.input.size) return
      const ports = []
      let cc = {}, keys = []
      for (const row of armed.input.values()) {
        const sample = {
          name: row.name, index: row.index, cc: { ...row.cc }, keys: consume ? row.keys.splice(0) : [],
        }
        ports.push(sample)
        if (row.port.id === primary.input) ({ cc, keys } = sample)
      }
      return { cc, keys, ports }
    },
    send(event, time, config = {}) {
      const request = event.value.midiport ?? config.midiport
      const row = request == null
        ? armed.output.get(primary.output)
        : chooseMidiPort([...armed.output.values()], request)
      if (!row) {
        if (request == null) return false
        throw Error('Select the requested MIDI output in Connections.')
      }
      if (row.port.state === 'disconnected') throw Error('MIDI device disconnected.')
      const packets = midiPackets(event, config, sysex)
      try {
        for (const [bytes, delay] of packets) {
          row.port.send(bytes, time + delay)
          const status = bytes[0], channel = status & 15
          if (status < 240) row.channels.add(channel)
          if ((status & 240) === 144) row.held.add(channel * 128 + bytes[1])
          if ([248, 250, 251].includes(status)) row.transport = true
          if (status === 252) row.transport = false
        }
      } catch {
        panicOutput(row)
        throw Error('MIDI send failed. Check the port and permissions.')
      }
      return true
    },
    dispose,
  }
}
