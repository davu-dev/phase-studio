// Optional independent localhost check. Install aedes@0.51.3 and ws@8.18.3
// into an isolated directory, then pass that directory as the only argument.
// No credentials, endpoint addresses or MIDI hardware evidence are written.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createDevices } from '../../src/platform/devices.js'

if (!process.argv[2]) throw Error('Pass the temporary receiver dependency directory.')
const dependency = createRequire(resolve(process.argv[2], 'package.json'))
const { WebSocketServer, createWebSocketStream } = dependency('ws')
const broker = dependency('aedes')()
const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
const token = crypto.randomUUID()
const credentials = { username: crypto.randomUUID(), password: token }
const topic = 'phase-test/notes'
const messages = [], packets = [], attempts = []
broker.authenticate = (client, username, password, done) => {
  const valid = username === credentials.username && password?.toString() === token
  attempts.push(valid)
  done(null, valid)
}
broker.on('publish', (packet, client) => {
  if (client) messages.push({ topic: packet.topic, value: JSON.parse(packet.payload), time: Date.now() })
})
server.on('connection', (socket, request) => {
  if (request.url === '/mqtt') broker.handle(createWebSocketStream(socket))
  else if (request.url === '/osc') socket.on('message', (bytes) => packets.push(JSON.parse(bytes)))
  else socket.close()
})
const host = createDevices({ WebSocket })
const exposed = []
host.subscribe(() => exposed.push(JSON.stringify(host.snapshot())))
try {
  await once(server, 'listening')
  const base = 'ws://127.0.0.1:' + server.address().port
  await host.open('mqtt', base + '/mqtt', topic, { ...credentials, password: 'denied' })
  assert.match(host.snapshot().message, /connection failed/i)
  await host.open('mqtt', base + '/mqtt', topic, credentials)
  assert.equal(host.snapshot().connections.mqtt?.authenticated, true, host.snapshot().message)
  assert.deepEqual(attempts, [false, true])
  await host.open('osc', base + '/osc', 57120)
  assert.equal(host.snapshot().connections.osc?.ready, true)
  const session = { plan: { dynamic: true }, program: { generation: 7 }, origin: 0, until: 1 }
  const event = {
    id: 'a', generation: 7, start: 0.05, seconds: 0.05, cycle: 0, cps: 0.5, gate: 0.2,
    value: { note: 'e4' }, external: [{ kind: 'mqtt', meta: true }, { kind: 'osc' }],
  }
  const before = Date.now()
  host.commit({ ...session, offline: true }, [event], 0)
  host.commit(session, [event, event, { ...event, id: 'b', start: 0.4, seconds: 0.4 }], 0)
  for (let i = 0; i < 30 && (!messages.length || !packets.length); i++) await delay(10)
  host.stop()
  await delay(450)
  assert.equal(messages.length, 1)
  assert.equal(packets.length, 1)
  assert.equal(messages[0].topic, topic)
  assert.deepEqual(messages[0].value, { note: 'e4', duration: 0.2, cps: 0.5 })
  assert.equal(packets[0].address, '/dirt/play')
  assert.equal(packets[0].oscport, 57120)
  assert.deepEqual(packets[0].args.slice(-2), ['midinote', 64])
  assert.ok(Math.abs(packets[0].timestamp - before - 50) < 50)
  assert.ok(Math.abs(messages[0].time - before - 50) < 150)
  host.disconnect()
  assert.ok(exposed.every((snapshot) => !snapshot.includes(token) && !snapshot.includes(credentials.username)))
  console.log(JSON.stringify({
    broker: 'Aedes', attempts, publications: messages.length, oscFrames: packets.length,
    mqttDelayMs: messages[0].time - before, oscTagMs: packets[0].timestamp - before,
  }))
} finally {
  host.disconnect()
  for (const socket of server.clients) socket.terminate()
  await new Promise((done) => server.close(done))
  await new Promise((done) => broker.close(done))
}
