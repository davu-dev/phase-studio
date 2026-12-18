import { commitWindow } from '../strudel/hooks.js'
import { cycleAt, timeAt } from '../strudel/clock.js'
import { connectMidi } from './midi.js'
import { openBridge } from './bridges.js'
import { openSensor } from './sensors.js'

const sensors = ['pads', 'motion', 'micLevel']
const bridges = ['osc', 'serial', 'mqtt', 'socket']

// Per-tab capabilities. Neither projects nor workers can open a connection,
// arm a destination, select hardware, or serialize the broker state.
export function createDevices(env) {
  const ports = new Map(),
    timers = new Map(),
    listeners = new Set()
  let snapshot,
    message = '',
    clock = false,
    clockStarted = false
  function changed() {
    const connections = {}
    for (const [kind, row] of ports) {
      const { client, address, option } = row
      connections[kind] = { ready: !!client, address, option, ...client?.snapshot?.() }
    }
    snapshot = { connections, message, clock }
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
    if (kind === 'midi') clock = clockStarted = false
    try {
      row.client?.close?.()
      row.client?.dispose?.()
    } catch {
      message = 'Device disconnected.'
    }
    changed()
  }
  function disconnect() {
    for (const kind of ports.keys()) close(kind)
    notice('')
  }
  async function open(kind, address, option) {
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
      if (kind === 'midi') client = await connectMidi(env.navigator, changed)
      else if (bridges.includes(kind))
        client = await openBridge(env, kind, address, option, signal, lost, notice)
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
  function select(kind, id) {
    message = ''
    if (kind === 'output') clock = clockStarted = false
    try {
      midi()?.select(kind, id)
    } catch (error) {
      notice(error.message)
    }
  }
  function stop() {
    cancel()
    clockStarted = false
    midi()?.panic()
    for (const kind of sensors) close(kind)
  }
  function inputs(consume = false) {
    if (!ports.size) return
    const data = {}
    for (const kind of ['midi', 'socket', ...sensors]) {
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
    close,
    disconnect,
    inputs,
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
    stop,
    commit,
    setClock(enabled) {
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
