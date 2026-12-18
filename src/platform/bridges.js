import { isNote, noteToMidi } from '../strudel/upstream/pattern/util.mjs'

const loopback = ['localhost', '127.0.0.1', '[::1]']
const maxSize = 16384

export function socketURL(text, localOnly = false) {
  if (typeof text !== 'string' || !URL.canParse(text)) throw Error('Enter a WebSocket address.')
  const url = new URL(text)
  if (url.username || url.password || url.hash || url.search)
    throw Error('Remove credentials, query parameters and fragments.')
  const local = loopback.includes(url.hostname)
  if ((localOnly && !local) || !(url.protocol === 'wss:' || (local && url.protocol === 'ws:')))
    throw Error(localOnly ? 'Use an OSC bridge on localhost.' : 'Use a secure wss:// endpoint or ws:// on localhost.')
  return url.href
}

function bounded(text) {
  if (typeof text !== 'string' || text.length > maxSize) throw Error('Expected a message up to 16,384 characters.')
  return text
}

export function parseInput(text) {
  const value = JSON.parse(bounded(text))
  function validate(v, depth) {
    if (depth > 8) throw Error('Socket input is nested too deeply.')
    if (typeof v === 'number' && !Number.isFinite(v)) throw Error('Invalid input number.')
    if (!v || typeof v !== 'object') return
    for (const [key, child] of Object.entries(v)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw Error('Invalid input property.')
      validate(child, depth + 1)
    }
  }
  validate(value, 0)
  return value
}

export function oscMessages({ cps, cycle, gate, value }, timestamp, config, port) {
  if (
    (value.oschost != null && !['localhost', '127.0.0.1'].includes(value.oschost)) ||
    (value.oscport != null && Number(value.oscport) !== port)
  )
    throw Error('OSC destination must match the selected local receiver.')
  const controls = { cps, cycle, delta: gate, ...value }
  if (controls.n != null) controls.n = Number(controls.n)
  if (controls.note != null)
    controls.midinote = isNote(controls.note) ? noteToMidi(controls.note, controls.octave || 3) : Number(controls.note)
  if (controls.roomsize != null) controls.size = Number(controls.roomsize)
  if (controls.unit === 'c' && controls.speed != null) controls.speed /= cps
  if (controls.channels != null) controls.channels = JSON.stringify(controls.channels)
  const tx = { oschost: '127.0.0.1', timestamp }
  const packets = []
  if (config.kind === 'superdirt') {
    for (const [key, args] of Object.entries(controls)) {
      if (!key.startsWith('^')) continue
      if (!Array.isArray(args)) throw Error('Invalid SuperDirt control bus.')
      packets.push({ ...tx, oscport: 57110, address: '/c_set', args })
      delete controls[key]
    }
  }
  if (config.onset !== false)
    packets.push({ ...tx, oscport: port, address: '/dirt/play', args: Object.entries(controls).flat() })
  if (packets.length > 64) throw Error('Too many simultaneous OSC buses.')
  return packets
}

export function serialBytes(value, config) {
  if (!value || typeof value !== 'object') return new TextEncoder().encode(bounded(String(value)))
  const fields = Object.entries(value)
  if (!Object.hasOwn(value, 'action'))
    return new TextEncoder().encode(bounded(fields.map(([k, v]) => k + ':' + v).join('')))
  const shorten = (k) => (config.single ? String(k)[0] : k)
  const args = fields.filter(([k]) => k !== 'action').map(([k, v]) => shorten(k) + ':' + v)
  const command = bounded(shorten(value.action) + '(' + args.join(',') + ')')
  const bytes = new TextEncoder().encode(command)
  if (!config.crc) return bytes
  let crc = 0xffff
  for (let i = 0; i < command.length; i++) {
    crc ^= command.charCodeAt(i) << 8
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1
  }
  return Uint8Array.from([...bytes, 124, crc >> 8, crc, 59])
}

async function openSerial(env, baudRate, signal) {
  if (!env.navigator?.serial) throw Error('Web Serial is unavailable in this browser.')
  if (!Number.isInteger(baudRate) || baudRate < 300 || baudRate > 2000000) throw Error('Check the serial baud rate.')
  const port = await env.navigator.serial.requestPort()
  signal.throwIfAborted()
  await port.open({ baudRate })
  if (signal.aborted) {
    await port.close()
    signal.throwIfAborted()
  }
  const writer = port.writable.getWriter()
  return {
    send({ value }, config) {
      if (Number(config.baudRate) !== baudRate) throw Error('Serial baud rate differs from the selected port.')
      if (writer.desiredSize <= 0) throw Error('Serial port is busy. Reduce message density.')
      return writer.write(serialBytes(config.raw ? value.s : value, config))
    },
    close() {
      writer.releaseLock()
      port.close().catch(() => {})
    },
  }
}

async function openMQTT(url, topic, signal, closed, credentials) {
  const { username, password } = credentials ?? {}
  if (password && !username) throw Error('Enter an MQTT username with the password.')
  if ([username, password].some((value) => value != null &&
      (typeof value !== 'string' || value.length > 1024 || value.includes('\0'))))
    throw Error('Check the MQTT username and password.')
  if (!topic || topic.length > 256 || /[+#\0]/.test(topic)) throw Error('Enter a single MQTT topic without wildcards.')
  const { default: Paho } = await import('paho-mqtt')
  signal.throwIfAborted()
  const client = new Paho.Client(url, 'phase-' + crypto.randomUUID().slice(0, 12))
  const close = () => {
    client.onConnectionLost = () => {}
    try {
      client.disconnect()
    } catch {
      /* May already be disconnected. */
    }
  }
  const authenticated = !!username
  // Paho retains its connection options. Explicitly drop credentials as
  // soon as CONNECT completes or is canceled. Never reconnect in background.
  const options = {
    timeout: 5,
    cleanSession: true,
    reconnect: false,
    mqttVersion: 4,
    useSSL: url.startsWith('wss:'),
    ...(authenticated && { userName: username, password: password ?? '' }),
  }
  function erase() {
    delete options.userName
    delete options.password
  }
  let abortConnect
  await new Promise((resolve, reject) => {
    function abort() {
      erase()
      close()
      reject(signal.reason)
    }
    abortConnect = abort
    signal.addEventListener('abort', abort, { once: true })
    options.onSuccess = () => {
      if (signal.aborted) return abort()
      resolve()
    }
    options.onFailure = () => reject(Error('MQTT connection failed. Check the broker, WebSocket path and sign-in.'))
    try { client.connect(options) } catch { options.onFailure() }
  }).finally(() => {
    erase()
    signal.removeEventListener('abort', abortConnect)
  })
  client.onConnectionLost = () => closed('MQTT connection closed.')
  return {
    close,
    snapshot: () => ({ authenticated }),
    send({ value, cps, gate }, config) {
      if (config.host != null && socketURL(config.host) !== url) throw Error('MQTT broker differs from Connections.')
      if (config.topic != null && config.topic !== topic) throw Error('MQTT topic differs from Connections.')
      const payload = config.raw
        ? String(value.s)
        : JSON.stringify(config.meta ? { ...value, duration: gate, cps } : value)
      client.send(topic, bounded(payload), 0, false)
    },
  }
}

export async function openBridge(env, kind, address, option, signal, closed, notice, credentials) {
  if (kind === 'serial') return openSerial(env, option, signal)
  const url = socketURL(address, kind === 'osc')
  if (kind === 'mqtt') return openMQTT(url, option, signal, closed, credentials)
  if (kind === 'osc' && !(Number.isInteger(option) && option >= 1024 && option <= 65535))
    throw Error('Enter a local OSC port from 1024 to 65535.')
  const socket = new env.WebSocket(url)
  let data
  const close = () => {
    socket.onmessage = socket.onclose = socket.onerror = socket.onopen = null
    socket.close()
  }
  await new Promise((resolve, reject) => {
    const fail = () => {
      clearTimeout(timeout)
      close()
      reject(Error('Cannot reach the WebSocket. Check the server and address.'))
    }
    const timeout = setTimeout(fail, 5000)
    signal.addEventListener('abort', fail, { once: true })
    socket.onerror = socket.onclose = fail
    socket.onopen = () => {
      signal.removeEventListener('abort', fail)
      clearTimeout(timeout)
      socket.onclose = socket.onerror = () => closed('WebSocket disconnected.')
      resolve()
    }
    if (kind === 'socket')
      socket.onmessage = (event) => {
        try {
          data = parseInput(event.data)
        } catch (error) {
          data = undefined
          notice(error.message)
        }
      }
  })
  return {
    close,
    read: () => data,
    send(event, config, timestamp) {
      if (kind !== 'osc' || socket.readyState !== 1) throw Error('OSC bridge disconnected.')
      if (socket.bufferedAmount > 65536) throw Error('OSC bridge is busy. Reduce message density.')
      for (const msg of oscMessages(event, timestamp, config, option)) socket.send(bounded(JSON.stringify(msg)))
    },
  }
}
