import React, { useState, useSyncExternalStore } from 'react'
import { Cable, Radio, SlidersHorizontal } from 'lucide-react'
import { Modal } from '../ui'
import { devices } from '../platform/devices.js'
import './connections.css'

function Toggle({ kind, row, enable, label }) {
  return row ? (
    <button className="secondary" onClick={() => devices.close(kind)}>
      {row.ready ? 'Disconnect' : 'Cancel'}
    </button>
  ) : (
    <button className="secondary" onClick={enable}>
      {label}
    </button>
  )
}

function Midi({ midi, clock }) {
  return (
    <>
      <div className="port-title">
        <div>
          <strong>Web MIDI</strong>
          <small>
            {midi?.ready
              ? 'Choose a port to use it for live sets.'
              : 'Grant browser access before choosing a port.'}
          </small>
        </div>
        <Toggle kind="midi" row={midi} label="Enable MIDI" enable={() => devices.open('midi')} />
      </div>
      {midi?.ready && (
        <>
          {['input', 'output'].map((kind) => (
            <label className="dialog-line" key={kind}>
              MIDI {kind}
              <select value={midi[kind]} onChange={(e) => devices.select(kind, e.target.value)}>
                <option value="">{midi[kind + 's'].length ? 'Off' : 'No ports found'}</option>
                {midi[kind + 's'].map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name || id}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="dialog-line">
            Send MIDI clock · 24 PPQN
            <input
              type="checkbox"
              disabled={!midi.output}
              checked={!!midi.output && clock}
              onChange={(e) => devices.setClock(e.target.checked)}
            />
          </label>
        </>
      )}
      <div className="port-example">
        <code>note("c4 e4 g4").midichan(1).midi()</code>
        <small>
          Send notes to the selected output. For input, use the selected keyboard with{' '}
          <code>await midikeys()</code> or controllers with <code>await midin()</code>.
        </small>
      </div>
      <small>
        System-exclusive messages are disabled. To include an external synth in a mix, record its audio return
        separately and import the WAV.
      </small>
    </>
  )
}

const bridgeTypes = {
  osc: {
    name: 'OSC output',
    address: 'ws://localhost:8080',
    field: 'Local UDP port',
    option: 57120,
    help: 'Run the Strudel OSC bridge and SuperDirt or StrudelDirt locally. SuperDirt also sends control buses to port 57110.',
    code: 's("bd sd").osc()',
  },
  socket: {
    name: 'WebSocket input',
    address: 'ws://localhost:9000',
    help: 'Read JSON from the selected socket as a live signal. One input is shared by all websocket() calls.',
    code: "websocket('ws://localhost:9000').fmap(x => x.level)",
  },
  mqtt: {
    name: 'MQTT output',
    address: 'ws://localhost:9001/mqtt',
    field: 'Topic',
    option: 'music',
    help: 'Publish events to a single topic on an anonymous MQTT broker over WebSocket. Keep credentials out of code.',
    code: 'note("c3 e3").mqtt()',
  },
  serial: {
    name: 'Serial output',
    field: 'Baud rate',
    option: 115200,
    help: 'Choose a Web Serial port for text messages. Use the same baud rate in the pattern and on the receiver.',
    code: 'note("60 64").serial(115200)',
  },
}

function Bridge({ kind, row }) {
  const config = bridgeTypes[kind]
  const [address, setAddress] = useState(row?.address ?? config.address)
  const [option, setOption] = useState(row?.option ?? config.option)
  const numeric = typeof config.option === 'number'
  return (
    <>
      <div className="port-title">
        <div>
          <strong>{config.name}</strong>
          <small className={row?.ready ? 'port-ready' : ''}>
            {row ? (row.ready ? 'Connected' : 'Waiting for connection…') : 'Disconnected'}
          </small>
        </div>
        <Toggle
          kind={kind}
          row={row}
          label={kind === 'serial' ? 'Choose port' : 'Connect'}
          enable={() => devices.open(kind, address, numeric ? Number(option) : option)}
        />
      </div>
      <div className="port-fields">
        {config.address && (
          <label className="field">
            WebSocket URL
            <input
              type="url"
              maxLength={512}
              autoComplete="off"
              spellCheck={false}
              value={address}
              disabled={!!row}
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
        )}
        {config.field && (
          <label className="field">
            {config.field}
            <input
              type={numeric ? 'number' : 'text'}
              maxLength={256}
              value={option}
              disabled={!!row}
              onChange={(e) => setOption(e.target.value)}
            />
          </label>
        )}
      </div>
      <div className="port-example">
        <code>{config.code}</code>
        <small>{config.help}</small>
      </div>
    </>
  )
}

function Sensors({ connections }) {
  return (
    <>
      {[
        ['pads', 'Gamepad', "Press a button, then try gamepad().x1 or gamepad().combo('a','lb')."],
        ['motion', 'Motion and orientation', 'Use accX, gravY, rotZ or oriB to read sensor values.'],
        [
          'micLevel',
          'Microphone level',
          'Use micLevel, micPeak or micBand(0) to micBand(7), bass to treble. No monitoring or recording.',
        ],
      ].map(([kind, name, help]) => (
        <div key={kind} className="port-title">
          <div>
            <strong>{name}</strong>
            <small>{help}</small>
            {kind !== 'micLevel' && connections[kind]?.ready && (
              <button
                className="secondary"
                onClick={() => devices.calibrate(kind, connections[kind].calibrated)}
              >
                {connections[kind].calibrated
                  ? 'Reset calibration'
                  : kind === 'pads'
                    ? 'Center sticks'
                    : 'Center current pose'}
              </button>
            )}
          </div>
          <Toggle kind={kind} row={connections[kind]} label="Enable" enable={() => devices.open(kind)} />
        </div>
      ))}
      <small>Stop releases these inputs. Only enable sensors for trusted code.</small>
    </>
  )
}

export default function Connections({ onClose }) {
  const { connections, message, clock } = useSyncExternalStore(devices.subscribe, devices.snapshot)
  const [tab, setTab] = useState('MIDI')
  const [bridge, setBridge] = useState('osc')
  return (
    <Modal title="Connections" onClose={onClose} width={540}>
      <div className="connections">
        <div className="port-tabs">
          {[
            [Cable, 'MIDI'],
            [Radio, 'Bridges'],
            [SlidersHorizontal, 'Inputs'],
          ].map(([Icon, name]) => (
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
              <Icon size={16} />
              {name}
            </button>
          ))}
        </div>
        {tab === 'MIDI' && <Midi midi={connections.midi} clock={clock} />}
        {tab === 'Bridges' && (
          <>
            <label className="dialog-line">
              Connection
              <select value={bridge} onChange={(e) => setBridge(e.target.value)}>
                {Object.entries(bridgeTypes).map(([kind, { name }]) => (
                  <option key={kind} value={kind}>
                    {name}
                    {connections[kind]?.ready ? ' · On' : ''}
                  </option>
                ))}
              </select>
            </label>
            <Bridge key={bridge} kind={bridge} row={connections[bridge]} />
          </>
        )}
        {tab === 'Inputs' && <Sensors connections={connections} />}
        {message && (
          <small role="alert" className="port-error">
            {message}
          </small>
        )}
        <small className="port-note">
          Strudel Live only. Connections stay in this tab until you switch projects, hide the tab or
          disconnect.
        </small>
        <footer>
          <button
            className="secondary"
            onClick={devices.disconnect}
            disabled={!Object.keys(connections).length}
          >
            Disconnect all
          </button>
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </Modal>
  )
}
