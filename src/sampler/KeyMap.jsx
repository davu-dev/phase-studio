import React, { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, CodeXml, Play, Plus, Trash2 } from 'lucide-react'
import { IconButton, Modal } from '../ui'
import { clamp, soundColors } from '../project'
import { previewNote, stopPreview } from '../synth'
import { matchZone } from './mapping'
import { NumberField } from './Sampler'
import './keymap.css'

const noteName = n => ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][n % 12] + (Math.floor(n / 12) - 1)
const rootKey = hz => clamp(Math.round(69 + 12 * Math.log2(hz / 440)), 0, 127)
const color = i => soundColors[i % soundColors.length]

function center(z) {
  return { key:clamp(rootKey(z.rootHz), z.low, z.high), velocity:Math.round((z.minVelocity + z.maxVelocity) / 2) }
}

// A prior zone can cover a root while leaving other notes playable.
// Check the edges of those overlaps before skipping a zone in the demo.
function playablePoint(zones, z) {
  const target = center(z)
  if (matchZone(zones, target.key, target.velocity) === z) return target
  const keys = new Set([target.key, z.low]), levels = new Set([target.velocity, z.minVelocity])
  for (const earlier of zones) {
    if (earlier === z) break
    if (earlier.high >= z.low && earlier.high < z.high) keys.add(earlier.high + 1)
    if (earlier.maxVelocity >= z.minVelocity && earlier.maxVelocity < z.maxVelocity) levels.add(earlier.maxVelocity + 1)
  }
  for (const key of keys) for (const velocity of levels)
    if (matchZone(zones, key, velocity) === z) return { key, velocity }
}

function zonePattern(p, zones) {
  const notes = [], velocities = []
  for (const z of zones) {
    const point = playablePoint(zones, z)
    if (!point) continue
    notes.push(point.key)
    velocities.push(+(point.velocity / 127).toFixed(3))
    if (notes.length === 8) break
  }
  return 'note("' + notes.join(' ') + '").s("' + p.slug + '")\n  .velocity("' + velocities.join(' ') + '")'
}

export default function KeyMap({ instrument:p, buffer, assets, voices, edit, sendCode, close }) {
  const [zones, setZones] = useState(p.keymap ?? [])
  const [index, select] = useState(0)
  const [error, fail] = useState('')
  const [test, setTest] = useState(() => zones.length ? center(zones[0]) : { key:rootKey(p.rootHz), velocity:96 })
  const list = useRef()
  const { key, velocity } = test
  const zone = zones[index]
  const matched = matchZone(zones, key, velocity)
  const recordings = [...assets.values()].filter(a => a.format === 'wav')
  const main = voices.find(v => v.slug === p.slug)
  const name = z => assets.get(z.assetId).name
  const full = zones.length >= 64
  useEffect(() => () => stopPreview(), [])
  useEffect(() => {
    const menu = list.current
    const row = menu?.children[index]
    if (!row) return
    // Only scroll this list. Keep the playable map in view on phones.
    const a = menu.getBoundingClientRect(), b = row.getBoundingClientRect()
    if (b.left < a.left || b.right > a.right) menu.scrollLeft += b.left - a.left - 5
    if (b.top < a.top || b.bottom > a.bottom) menu.scrollTop += b.top - a.top - 5
  }, [index])
  function update(changes) {
    setZones(zones.map((z, i) => i === index ? { ...zone, ...changes } : z))
  }
  function focus(rows, i) {
    setZones(rows)
    select(i)
    const z = rows[i]
    if (z) setTest(playablePoint(rows, z) ?? center(z))
  }
  function add() {
    const source = recordings.find(a => a.id !== p.assetId && !zones.some(z => z.assetId === a.id)) ?? main.asset
    const rootHz = voices.find(v => v.assetId === source.id)?.rootHz ?? p.rootHz
    const next = { assetId:source.id, rootHz, low:0, high:127, minVelocity:1, maxVelocity:127 }
    focus([...zones, next], zones.length)
  }
  function split(low, high) {
    const mid = Math.floor((zone[low] + zone[high]) / 2)
    const rows = zones.slice()
    rows.splice(index, 1, { ...zone, [high]:mid }, { ...zone, [low]:mid + 1 })
    focus(rows, index + 1)
  }
  function move(delta) {
    const rows = zones.slice()
    rows.splice(index, 1)
    rows.splice(index + delta, 0, zone)
    focus(rows, index + delta)
  }
  function play(key, velocity) {
    setTest({ key, velocity })
    const hit = matchZone(zones, key, velocity)
    if (hit) select(zones.indexOf(hit))
    stopPreview()
    try {
      const release = previewNote({ ...main, buffer, keymap:zones, notify:fail }, key, velocity / 127)
      if (p.mode === 'sustain') setTimeout(release, 650)
    } catch (err) { fail(err.message) }
  }
  function save(pattern) {
    try {
      if (pattern) return sendCode(zonePattern(p, zones), { keymap:zones })
      edit({ keymap:zones })
      close()
    } catch (err) { fail(err.message) }
  }
  return <Modal title="Key map" width={810} onClose={close}>
    <div className="key-map">
      <div className="map-heading">
        <strong>{p.name}</strong>
        <small>Play the map · low to high notes, soft to loud</small>
      </div>
      <button className="map-plot" aria-label="Play key map" onClick={e => {
        if (!e.detail) return play(key, velocity)
        const r = e.currentTarget.getBoundingClientRect()
        play(clamp(Math.floor((e.clientX - r.left) * 128 / r.width), 0, 127),
          clamp(Math.ceil((r.bottom - e.clientY) * 127 / r.height), 1, 127))
      }} onKeyDown={e => {
        const steps = { ArrowUp:[0,1], ArrowDown:[0,-1], ArrowRight:[1,0], ArrowLeft:[-1,0] }
        const delta = steps[e.key]
        if (!delta) return
        e.preventDefault()
        setTest({ key:clamp(key + delta[0] * (e.shiftKey ? 12 : 1), 0, 127),
          velocity:clamp(velocity + delta[1] * (e.shiftKey ? 10 : 1), 1, 127) })
      }}>
        {zones.map((z,i) => <span key={i} className={i === index ? 'selected' : ''} style={{
          '--zone':color(i), left:z.low * 100 / 128 + '%', width:(z.high - z.low + 1) * 100 / 128 + '%',
          bottom:(z.minVelocity - 1) * 100 / 127 + '%', height:(z.maxVelocity - z.minVelocity + 1) * 100 / 127 + '%',
        }}>{i+1} · {name(z)}</span>).reverse()}
        <i style={{ left:(key + .5) * 100 / 128 + '%', bottom:(velocity - .5) * 100 / 127 + '%' }} />
      </button>
      <div className="map-keys" aria-hidden="true">{Array.from({ length:11 }, (_,i) =>
        <span key={i} style={{ left:i * 1200 / 128 + '%' }}>{noteName(i * 12)}</span>)}</div>
      <div className="map-audition">
        <button className="secondary" onClick={() => play(key, velocity)}><Play size={14} />{noteName(key)} · {velocity}</button>
        <small>{matched ? 'Zone ' + (zones.indexOf(matched) + 1) : 'Primary'} · {name(matched ?? p)}</small>
        <button className="secondary" onClick={add} disabled={full}><Plus size={15} />Add zone</button>
      </div>
      {zone ? <div className="map-editor">
        <div className="map-list" role="group" aria-label="Priority order" ref={list}>
          {zones.map((z,i) => <button key={i} aria-pressed={index === i} style={{ '--zone':color(i) }}
            onClick={() => focus(zones, i)}>
            <strong>{i+1} · {name(z)}</strong>
            <small>{noteName(z.low)}–{noteName(z.high)} · Velocity {z.minVelocity}–{z.maxVelocity}</small>
          </button>)}
        </div>
        <div className="map-settings">
          <div className="map-heading">
            <strong style={{ color:color(index) }}>Zone {index + 1}</strong>
            <IconButton title="Move zone up" disabled={!index} onClick={() => move(-1)}><ArrowUp /></IconButton>
            <IconButton title="Move zone down" disabled={index === zones.length - 1} onClick={() => move(1)}><ArrowDown /></IconButton>
            <IconButton title="Remove zone" onClick={() => focus(zones.filter(z => z !== zone),
              Math.max(0, Math.min(index, zones.length - 2)))}><Trash2 /></IconButton>
          </div>
          <div className="map-fields">
            <label>Recording
              <select value={zone.assetId} onChange={e => {
                const assetId = e.target.value
                update({ assetId, rootHz:voices.find(v => v.assetId === assetId)?.rootHz ?? zone.rootHz })
              }}>
                {recordings.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <NumberField label="Zone root (Hz)" value={zone.rootHz} min={8} max={22000} step={.01} change={rootHz => update({ rootHz })} />
          </div>
          <div className="map-fields limits">
            <NumberField label="Low key" value={zone.low} max={zone.high} change={low => update({ low })} />
            <NumberField label="High key" value={zone.high} min={zone.low} max={127} change={high => update({ high })} />
            <NumberField label="Min velocity" value={zone.minVelocity} min={1} max={zone.maxVelocity} change={minVelocity => update({ minVelocity })} />
            <NumberField label="Max velocity" value={zone.maxVelocity} min={zone.minVelocity} max={127} change={maxVelocity => update({ maxVelocity })} />
            <button className="secondary" disabled={full || zone.low === zone.high} onClick={() => split('low','high')}>Split keys</button>
            <button className="secondary" disabled={full || zone.minVelocity === zone.maxVelocity} onClick={() => split('minVelocity','maxVelocity')}>Split velocity</button>
          </div>
        </div>
      </div> : <p>Add a recording from the Sample library, then split its range by note or velocity. Pick a different recording for each zone.</p>}
      {zone && !playablePoint(zones, zone) && <small role="status" className="map-shadowed">
        Earlier zones cover this whole range. Move this zone up or narrow an earlier range to hear it.
      </small>}
      {recordings.length === 1 && <small>Import more recordings in Sample library to use different sounds across the keys.</small>}
      <small>First matching zone wins. Each plays its full WAV. Unmapped keys and plain <code>s("{p.slug}")</code> use your primary trim.</small>
      {error && <p role="alert" className="failure">{error}</p>}
      <footer>
        <button className="secondary" onClick={close}>Cancel</button>
        <button className="secondary" disabled={!zone} onClick={() => save(true)}><CodeXml size={15} />Add pattern</button>
        <button className="primary" onClick={() => save(false)}>Save map</button>
      </footer>
    </div>
  </Modal>
}
