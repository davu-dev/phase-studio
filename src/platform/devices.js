import { commitWindow } from '../strudel/hooks.js'
import { cycleAt, timeAt } from '../strudel/clock.js'
import { connectMidi } from './midi.js'
import { incomingClock } from './midiClock.js'
import { openBridge, socketURL } from './bridges.js'
import { midiMapURL } from '../strudel/midiMaps.js'
import { downloadMidiMaps } from './midiMaps.js'
import { openSensor } from './sensors.js'
import { listReturnInputs, recordReturn } from './audioReturn.js'

const sensors = ['pads', 'motion', 'micLevel']
const bridges = ['osc', 'serial', 'mqtt', 'socket']

// Per-tab capabilities. Neither projects nor workers can open a connection,
// arm a destination, select hardware, or serialize the broker state.
export function createDevices(env) {
  const ports = new Map(),
    armed = new Map(),
    timers = new Map(),
    listeners = new Set(),
    transport = new Set()
  let snapshot,
    follower,
    message = '',
    clock = false,
    clockStarted = false
  function changed() {
    const connections = {}
    for (const [kind, row] of ports) {
      const { client, address, option } = row
      connections[kind] = { ready: !!client, address, option, ...client?.snapshot?.() }
    }
    snapshot = { connections, message, clock, following: !!follower, midiBpm: follower?.bpm() }
    for (const notify of listeners) notify()
  }
  changed()

  function notice(text) {
    if (text === message) return
    message = text
    changed()
  }
  function cancel(kind) {
    for (const [timer, owner] of timers) {
      if (kind && owner !== kind) continue
      clearTimeout(timer)
      timers.delete(timer)
    }
  }
  function close(kind) {
    const row = ports.get(kind)
    if (!row) return
    ports.delete(kind)
    cancel(kind)
    row.control.abort()
    if (kind === 'midi') {
      close('midiMap')
      clock = clockStarted = false
      followClock(false)
    }
    try {
      row.client?.close?.()
      row.client?.dispose?.()
    } catch {
      message = 'Device disconnected.'
    }
    changed()
  }
  function disconnect() {
    releaseInputs('Recording interrupted. Check the partial take.')
    for (const kind of ports.keys()) close(kind)
    notice('')
  }
  // Recorder capabilities stay local to the UI. Never include device IDs,
  // media streams or capture state in a pattern's input snapshot.
  function reserveInput(id, interrupt) {
    if (armed.has(id)) throw Error('That recording input is already armed.')
    if (id !== 'mix' && (ports.has('micLevel') || ports.has('audioReturn')))
      throw Error('Disconnect microphone analysis or the audio return before arming an input.')
    armed.set(id, interrupt)
    return () => {
      if (armed.get(id) === interrupt) armed.delete(id)
    }
  }
  function releaseInputs(reason) {
    const callbacks = [...armed.values()]
    armed.clear()
    for (const interrupt of callbacks) interrupt(reason)
  }
  async function open(kind, address, option, credentials) {
    // Do not publish an unvalidated URL (possibly with inline credentials)
    // or authentication data even in a pending connection snapshot.
    try {
      if (['audioReturn', 'micLevel', 'returnInputs'].includes(kind) && [...armed.keys()].some(id => id !== 'mix'))
        throw Error('Disarm the recording input before connecting another microphone service.')
      if (bridges.includes(kind) && kind !== 'serial') socketURL(address, kind === 'osc')
      if (kind === 'mqtt' && typeof option !== 'string') throw Error('Enter one MQTT topic.')
      if (kind === 'audioReturn') {
        if (ports.has(kind)) throw Error('Save or discard the previous return first.')
        const inputs = ports.get('returnInputs')?.client?.snapshot().choices
        if (!inputs?.some((row) => row.id === option)) throw Error('Choose an audio input for the return.')
      }
      if (kind === 'midiMap') {
        if (!midi()) throw Error('Enable MIDI before loading a controller map.')
        midiMapURL(address)
      }
    } catch (error) {
      return notice(error.message)
    }
    close(kind)
    message = ''
    const row = { control: new AbortController(), address, option }
    ports.set(kind, row)
    changed()
    const signal = row.control.signal
    function lost(reason) {
      if (ports.get(kind) !== row) return
      close(kind)
      notice(reason)
    }
    try {
      let client
      if (kind === 'midi') client = await connectMidi(env.navigator, changed, {
        sysex: option?.sysex === true,
        signal,
        receiveClock: (data, timestamp) => follower?.receive(data, timestamp),
        revoked: lost,
        disconnected(kind, primary) {
          if (primary && kind === 'input') followClock(false)
          if (primary && kind === 'output') clock = clockStarted = false
          notice('MIDI ' + kind + ' disconnected. Select the port again to reconnect.')
        },
      })
      else if (kind === 'returnInputs') client = await listReturnInputs(env, signal)
      else if (kind === 'audioReturn') client = await recordReturn(env, option, signal, changed, lost, notice)
      else if (kind === 'midiMap') client = await downloadMidiMaps(env, address, signal)
      else if (bridges.includes(kind))
        client = await openBridge(env, kind, address, option, signal, lost, notice, credentials)
      else client = await openSensor(env, kind, signal, lost)
      if (signal.aborted) {
        client.close?.()
        client.dispose?.()
        return
      }
      row.client = client
      changed()
    } catch (error) {
      lost(error.message)
    }
  }
  const midi = () => ports.get('midi')?.client
  function followClock(enabled) {
    if (!!enabled === !!follower) return
    if (enabled && !midi()?.snapshot().input) return notice('Choose a MIDI input to follow.')
    if (enabled) {
      midi().panic()
      clock = clockStarted = false
      message = ''
      follower = incomingClock({
        command: (command) => { for (const run of transport) run(command) },
        changed, notice,
      })
    } else {
      const previous = follower
      follower = undefined
      previous?.halt()
    }
    changed()
  }
  function select(kind, id) {
    message = ''
    if (kind === 'input') followClock(false)
    if (kind === 'output') clock = clockStarted = false
    try {
      midi()?.select(kind, id)
    } catch (error) {
      notice(error.message)
    }
  }
  function stop() {
    releaseInputs('Recording stopped.')
    cancel()
    follower?.stop()
    ports.get('audioReturn')?.client?.finish()
    clockStarted = false
    midi()?.panic()
    for (const [kind, row] of ports) if (!row.client || sensors.includes(kind)) close(kind)
  }
  function inputs(consume = false) {
    if (!ports.size) return
    const data = {}
    for (const kind of ['midi', 'midiMap', 'socket', ...sensors]) {
      try {
        const value = ports.get(kind)?.client?.read(consume)
        if (kind === 'micLevel') Object.assign(data, value)
        else if (value !== undefined) data[kind] = value
      } catch (error) {
        close(kind)
        notice(error.message)
      }
    }
    if (Object.keys(data).length) return { _devices: data }
  }

  // Web MIDI supports timestamps directly. WebSocket and Serial writes use
  // cancelable timers owned by the armed port, never by the worker.
  function schedule(event, route, delay, signal) {
    const kind = route.kind === 'superdirt' ? 'osc' : route.kind
    if (!['midi', 'osc', 'serial', 'mqtt'].includes(kind)) return
    const client = ports.get(kind)?.client
    const unarmed =
      'Select a ' + (kind === 'midi' ? 'MIDI output' : kind + ' connection') + ' to send live events.'
    if (!client) return notice(unarmed)
    if (kind === 'midi') {
      if (route.missingMap || (route.mapVersion != null && route.mapVersion !== ports.get('midiMap')?.client?.version))
        return notice('Load the requested MIDI map in Connections before sending.')
      if (follower && ['start', 'stop', 'continue', 'clock', 'midiClock'].includes(event.value.midicmd))
        return notice('MIDI transport output is off while following a clock.')
      if (!client.send(event, performance.now() + delay, route)) notice(unarmed)
      return
    }
    if (timers.size >= 2048) return notice('Too many pending messages. Reduce event density.')
    const offset = kind === 'mqtt' ? Number(route.latency ?? 0) * 1000 : 0
    if (!Number.isFinite(offset) || Math.abs(offset) > 1000)
      return notice('MQTT latency must be within one second.')
    const timestamp = Date.now() + delay + offset
    const timer = setTimeout(
      async () => {
        timers.delete(timer)
        if (signal?.aborted || ports.get(kind)?.client !== client || Date.now() > timestamp + 150) return
        try {
          await client.send(event, route, timestamp)
        } catch (error) {
          if (ports.get(kind)?.client !== client) return
          if (kind === 'serial') close(kind)
          notice(error.message)
        }
      },
      Math.max(0, delay + offset - (kind === 'osc' ? 10 : 0)),
    )
    timers.set(timer, kind)
  }
  function sendClock(plan, start, end, delay) {
    if (!clock || !midi() || start >= end) return
    const { offset, tempoHistory } = plan
    const first = Math.ceil(cycleAt(offset + start, tempoHistory) * 96 - 1e-9)
    const last = Math.ceil(cycleAt(offset + end, tempoHistory) * 96 - 1e-9)
    if (last - first > 1024) throw Error('MIDI clock rate too high.')
    for (let pulse = first; pulse < last; pulse++) {
      const ms = delay + (timeAt(pulse / 96, tempoHistory) - offset) * 1000
      if (ms < -60) continue
      const at = performance.now() + ms
      if (!clockStarted) clockStarted = midi().send({ value: { midicmd: 'start' } }, at)
      midi().send({ value: { midicmd: 'clock' } }, at)
    }
  }
  function commit(session, events, now) {
    if (!session.plan.dynamic || session.offline || session.control?.signal.aborted || env.document?.hidden)
      return
    const { origin, plan, until } = session
    const run = (session.devices ??= {
      generation: session.program.generation,
      signal: session.control?.signal,
    })
    let count = 0
    run.send = (event) => {
      if (
        event.replayed ||
        event.carried ||
        event.seconds < (session.options?.checkpoint?.committed ?? 0) - 1e-9 ||
        session.levels?.[event.trackId] === 0
      )
        return
      const delay = (origin + event.start - now) * 1000
      if (!Number.isFinite(delay) || delay < -60 || delay > 5000) return
      for (const route of event.external) {
        if (++count > 2048) return notice('Too many messages in one window. Reduce event density.')
        try {
          schedule(event, route, delay, run.signal)
        } catch (error) {
          notice(error.message)
        }
      }
    }
    try {
      sendClock(plan, run.committed ?? 0, until, (origin - now) * 1000)
      commitWindow(run, { start: 0, end: until, events: events.filter((e) => Array.isArray(e.external)) })
    } catch (error) {
      notice(error.message)
    }
    run.send = undefined
    if (message && run.warning !== message) {
      run.warning = message
      session.options?.onWarning?.(Error(message))
    }
  }
  return {
    open,
    reserveInput,
    close,
    disconnect,
    inputs,
    finishReturn: () => ports.get('audioReturn')?.client?.finish(),
    returnFile: () => ports.get('audioReturn')?.client?.file(),
    async saveReturn(importFile) {
      const row = ports.get('audioReturn')
      if (!row?.client?.file() || row.saving) return
      row.saving = true
      try {
        await row.client.save(importFile)
        if (ports.get('audioReturn') === row) close('audioReturn')
      } catch (error) {
        if (!row.control.signal.aborted) notice(error.message)
      } finally {
        row.saving = false
      }
    },
    micBands: () => ports.get('micLevel')?.client?.bands(),
    calibrate(kind, reset = false) {
      try {
        ports.get(kind)?.client?.calibrate?.(reset)
        message = ''
        changed()
      } catch (error) {
        notice(error.message)
      }
    },
    select,
    async setDirectMidi(enabled) {
      if (enabled && !ports.has('midi')) await open('midi')
      try { midi()?.setDirect(enabled) } catch (error) { notice(error.message) }
    },
    monitorMidi: player => midi()?.monitor(player),
    togglePort(kind, id, enabled) {
      message = ''
      try { midi()?.togglePort(kind, id, enabled) } catch (error) { notice(error.message) }
    },
    followClock,
    midiClock: () => follower?.clock() ?? null,
    onTransport(callback) {
      transport.add(callback)
      return () => transport.delete(callback)
    },
    stop,
    commit,
    setClock(enabled) {
      if (enabled) followClock(false)
      if (!enabled) midi()?.panic()
      clockStarted = false
      clock = enabled && !!midi()?.snapshot().output
      changed()
    },
    subscribe(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    snapshot: () => snapshot,
  }
}

export const devices = createDevices(globalThis)
export const {
  commit: commitDevices,
  stop: stopDevices,
  inputs: deviceInputs,
  disconnect: disconnectDevices,
} = devices
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) disconnectDevices()
  })
  globalThis.addEventListener('pagehide', disconnectDevices)
}
