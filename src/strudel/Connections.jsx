import React, { useRef, useState, useSyncExternalStore } from 'react'
import { AudioLines, Cable, Radio, SlidersHorizontal } from 'lucide-react'
import { Modal } from '../ui'
import { download } from '../project.js'
import { devices } from '../platform/devices.js'
import './connections.css'

export function ReturnIndicator() {
  const { connections: { audioReturn } } = useSyncExternalStore(devices.subscribe, devices.snapshot)
  if (!audioReturn?.recording && !audioReturn?.recorded) return null
  return (
    <span className={audioReturn.recording ? 'return-recording' : 'return-ready'} role="status">
      {audioReturn.recording ? '● Recording return' : 'Return ready'}
    </span>
  )
}

function Toggle({ kind, row, enable, label, device }) {
  return row ? (
    <button className="secondary" aria-label={device && (row.ready ? 'Disconnect ' : 'Cancel ') + device}
      onClick={() => devices.close(kind)}>
      {row.ready ? 'Disconnect' : 'Cancel'}
    </button>
  ) : (
    <button className="secondary" aria-label={device && label + ' ' + device} onClick={enable}>
      {label}
    </button>
  )
}

function MidiMaps({ row }) {
  const [spec, setSpec] = useState(row?.address ?? '')
  return (
    <details className="port-example">
      <summary>Controller maps{row?.ready ? ' · ' + row.names.length + ' loaded' : ''}</summary>
      <small>Load one trusted JSON file up to 64 KiB. Use the same address in midimaps().</small>
      <div className="port-actions">
        <input
          aria-label="MIDI map URL"
          value={spec}
          maxLength={1024}
          placeholder="HTTPS URL or github:owner/repo"
          autoComplete="off"
          spellCheck={false}
          disabled={!!row}
          onChange={(e) => setSpec(e.target.value)}
        />
        <Toggle kind="midiMap" row={row} label="Load map" enable={() => devices.open('midiMap', spec.trim())} />
      </div>
      {row?.ready && <small className="port-ready">{row.names.join(' · ')}</small>}
      <code>await midimaps('github:owner/repo')</code>
      <code>note("c4").lpf(800).midimap('synth').midi()</code>
    </details>
  )
}

function Midi({ midi, map, clock, following, midiBpm, liveBusy }) {
  const [sysex, setSysex] = useState(false)
  const extra = ['input', 'output'].flatMap((kind) =>
    (midi?.[kind + 's'] ?? []).filter((row) => row.id !== midi[kind] && (midi[kind] || row.armed))
      .map((row) => ({ ...row, kind })))
  return (
    <>
      <div className="port-title">
        <div>
          <strong>Web MIDI</strong>
          <small className={midi?.sysex ? 'port-error' : ''}>
            {midi?.sysex ? 'SysEx output enabled for this connection.' : midi?.ready
              ? 'Choose a default port for each direction.'
              : 'Enable MIDI, then choose a keyboard or synth.'}
          </small>
        </div>
        <Toggle kind="midi" row={midi} label="Enable MIDI" enable={() => {
          devices.open('midi', undefined, { sysex })
          setSysex(false)
        }} />
      </div>
      <small>To play and record instruments without code, choose Sound Lab → Direct MIDI.</small>
      {!midi && (
        <label className="dialog-line">
          <span>Allow SysEx output<small>Only for trusted patterns. SysEx can change hardware settings.</small></span>
          <input type="checkbox" checked={sysex} onChange={(e) => setSysex(e.target.checked)} />
        </label>
      )}
      {midi?.ready && (
        <>
          <div>
            {['input', 'output'].map((kind) => (
              <label className="dialog-line" key={kind}>
                MIDI {kind}
                <select value={midi[kind]} onChange={(e) => devices.select(kind, e.target.value)}>
                  <option value="">{midi[kind + 's'].length ? 'Off' : 'No ports found'}</option>
                  {midi[kind + 's'].map(({ id, name, index }) => (
                    <option key={id} value={id}>{index} · {name || id}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {!!extra.length && (
            <details className="port-example">
              <summary>Additional ports · {extra.filter((row) => row.armed).length} on</summary>
              <small>Address these ports by name or number, for example .midi(1) or await midin('Pads').</small>
              {extra.map(({ id, kind, name, armed, index }) => (
                <label className="dialog-line" key={kind + id}>
                  {kind === 'input' ? 'Read' : 'Send to'} {index} · {name || id}
                  <input type="checkbox" checked={armed}
                    onChange={(e) => devices.togglePort(kind, id, e.target.checked)} />
                </label>
              ))}
            </details>
          )}
          <div>
            <label className="dialog-line">
              Follow MIDI clock and transport
              <input type="checkbox" disabled={!midi.input || (!following && liveBusy)} checked={following}
                onChange={(e) => devices.followClock(e.target.checked)} />
            </label>
            {following ? (
              <small className="port-ready">{midiBpm ? midiBpm + ' BPM' : 'Waiting for Start or Continue from the default input.'}</small>
            ) : liveBusy && <small>Stop playback before changing the clock source.</small>}
            <label className="dialog-line">
              Send MIDI clock · 24 PPQN
              <input
                type="checkbox"
                disabled={!midi.output || following}
                checked={!!midi.output && clock}
                onChange={(e) => devices.setClock(e.target.checked)}
              />
            </label>
          </div>
          <MidiMaps row={map} />
        </>
      )}
      <details className="port-example">
        <summary>Use MIDI in a pattern</summary>
        <small>Send notes to your default output on channel 1.</small>
        <code>note("c4 e4 g4").midichan(1).midi()</code>
        <small>Read notes with <code>await midikeys()</code> or controllers with <code>await midin()</code>.</small>
        <small>To sync, turn off Sync tabs and choose Follow MIDI clock. Close Connections, then send Start and 24 pulses per quarter note. A one-second gap stops playback.</small>
      </details>
      <small>Choose Return to record your synth’s audio for an export.</small>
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
    help: 'All websocket() calls read JSON from this address.',
    code: "websocket('ws://localhost:9000').fmap(x => x.level)",
  },
  mqtt: {
    name: 'MQTT output',
    address: 'ws://localhost:9001/mqtt',
    field: 'Topic',
    option: 'music',
    help: 'Leave both sign-in fields blank for anonymous access. Credentials are used only to connect. Use wss:// outside localhost.',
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
  const username = useRef(null), password = useRef(null)
  function connect() {
    let credentials
    if (kind === 'mqtt') {
      credentials = { username: username.current.value, password: password.current.value }
      username.current.value = password.current.value = ''
    }
    devices.open(kind, address, numeric ? Number(option) : option, credentials)
  }
  return (
    <>
      <div className="port-title">
        <div>
          <strong>{config.name}</strong>
          <small className={row?.ready ? 'port-ready' : ''}>
            {row?.authenticated ? 'Signed in' : row ? (row.ready ? 'Connected' : 'Waiting for connection…') : 'Disconnected'}
          </small>
        </div>
        <Toggle
          kind={kind}
          row={row}
          label={kind === 'serial' ? 'Choose port' : 'Connect'}
          enable={connect}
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
      {kind === 'mqtt' && !row && (
        <div className="port-fields">
          <label className="field">
            MQTT username
            <input type="text" ref={username} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={1024} />
          </label>
          <label className="field">
            MQTT password
            <input type="password" ref={password} autoComplete="off" maxLength={1024} />
          </label>
        </div>
      )}
      <small>{config.help}</small>
      <details className="port-example">
        <summary>Example pattern</summary>
        <code>{config.code}</code>
      </details>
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
          <Toggle kind={kind} device={name} row={connections[kind]} label="Enable" enable={() => devices.open(kind)} />
        </div>
      ))}
      <small>Stop releases these inputs. Only enable sensors for trusted code.</small>
    </>
  )
}

function AudioReturn({ inputs, take, onImport }) {
  const [selected, setSelected] = useState('')
  const [saving, setSaving] = useState(false)
  const current = inputs?.choices?.find((p) => p.id === selected) ?? inputs?.choices?.[0]
  async function save() {
    setSaving(true)
    try { await devices.saveReturn(onImport) } finally { setSaving(false) }
  }
  return (
    <>
      <div className="port-title">
        <div>
          <strong>External audio return</strong>
          <small>Connect your synth’s output to a line input. Recording is unmonitored to prevent feedback.</small>
        </div>
        {!take && (inputs && !inputs.ready ? (
          <button className="secondary" onClick={() => devices.close('returnInputs')}>Cancel</button>
        ) : (
          <button className="secondary" onClick={() => devices.open('returnInputs')}>
            {inputs?.ready ? 'Refresh inputs' : 'List inputs'}
          </button>
        ))}
      </div>
      {!inputs && !take && <small>Listing inputs briefly opens your default microphone to read device names. Recording starts only when you choose Record return.</small>}
      {current && !take && (
        <>
          <label className="dialog-line">
            Audio input
            <select value={current.id} onChange={(e) => setSelected(e.target.value)}>
              {inputs.choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button className="secondary" onClick={() => devices.open('audioReturn', undefined, current.id)}>Record return</button>
        </>
      )}
      {take && !take.ready && (
        <button className="secondary" onClick={() => devices.close('audioReturn')}>Cancel recording</button>
      )}
      {take?.recording && (
        <div className="port-title">
          <strong className="return-recording" role="status">● Recording return</strong>
          <button className="secondary" onClick={devices.finishReturn}>Finish return</button>
        </div>
      )}
      {take?.ready && !take.recording && !take.recorded && <small role="status">Finishing recording…</small>}
      {take?.recorded && (
        <>
          <strong className="return-ready" role="status">Return ready · {take.duration.toFixed(2)} s · stereo WAV</strong>
          <div className="port-actions">
            {onImport && <button className="secondary" disabled={saving} onClick={save}>
              {saving ? 'Saving…' : 'Add to Sample library'}
            </button>}
            <button className="secondary" onClick={() => {
              const file = devices.returnFile()
              if (file) download(file.name, file)
            }}>Download WAV</button>
            <button className="secondary" disabled={saving} onClick={() => devices.close('audioReturn')}>Discard</button>
          </div>
          <small>Add the WAV to your Sample library, then place it in Arrange to include it in the mix. Trim any lead-in there.</small>
        </>
      )}
      {!take?.recorded && <small>Close this panel to play while recording. Stop finishes the take. Reopen Return to save up to three minutes or 64 MiB.</small>}
      <small>Save before disconnecting, hiding this tab or switching projects. Those actions discard unsaved returns.</small>
    </>
  )
}

export default function Connections({ onClose, onImportReturn, liveBusy }) {
  const { connections, message, clock, following, midiBpm } = useSyncExternalStore(devices.subscribe, devices.snapshot)
  const [tab, setTab] = useState(connections.audioReturn ? 'Return' : 'MIDI')
  const [bridge, setBridge] = useState('osc')
  return (
    <Modal title="Connections" onClose={onClose} width={540}>
      <div className="connections">
        <div className="port-tabs" role="group" aria-label="Connection types">
          {[
            [Cable, 'MIDI'],
            [Radio, 'Bridges'],
            [SlidersHorizontal, 'Inputs'],
            [AudioLines, 'Return'],
          ].map(([Icon, name]) => (
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
              <Icon size={16} />
              {name}
            </button>
          ))}
        </div>
        {tab === 'MIDI' && <Midi midi={connections.midi} map={connections.midiMap} clock={clock}
          following={following} midiBpm={midiBpm} liveBusy={liveBusy} />}
        {tab === 'Return' && <AudioReturn inputs={connections.returnInputs} take={connections.audioReturn} onImport={onImportReturn} />}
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
          Patterns use connections in Live mode. Direct MIDI also works in Arrange.
          Hiding this tab or switching projects disconnects devices.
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
