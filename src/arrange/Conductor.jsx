import React, { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Modal, IconButton } from '../ui.jsx'
import { gridFor, checkConductor } from '../studio/conductor.js'
import { ticksPerCycle } from '../studio/time.js'

// Whole-bar changes follow earlier edits to the meter. Keep off-grid points
// (including imported pickups) at their exact tick until the user moves them.
function draftRows(points, grid) {
  return points.map(({ tick, ...point }) => {
    const bar = grid.position(tick).bar
    const prev = grid.meter(tick - 1)
    const width = ticksPerCycle * prev.numerator / prev.denominator
    return (tick - prev.tick) % width === 0 ? { ...point, bar } : { ...point, tick }
  })
}

function resolveMaps(tempos, meters) {
  let start = 0, first = 1, width = ticksPerCycle
  const meterMap = meters.map(row => {
    const tick = row.tick == null ? start + (row.bar - first) * width : +row.tick
    first += Math.ceil((tick - start) / width)
    start = tick
    width = ticksPerCycle * Math.max(1, +row.numerator) / row.denominator
    return { tick, numerator: +row.numerator, denominator: +row.denominator }
  })
  const grid = gridFor({ meterMap })
  const tempoMap = tempos.map(row => ({
    tick: row.tick == null ? grid.tick(+row.bar) : +row.tick, bpm: +row.bpm,
  }))
  return { tempoMap, meterMap }
}

export function Conductor({ song, grid, cursor, apply, close, stopForEdit, failure }) {
  const [tempos, setTempos] = useState(() => draftRows(song.tempoMap ?? [], grid))
  const [meters, setMeters] = useState(() => draftRows(song.meterMap ?? [], grid))
  const maps = resolveMaps(tempos, meters)
  let error
  try { checkConductor(maps) } catch (e) { error = e.message }
  const draft = error ? grid : gridFor(maps, grid.bpm(0))

  function section(kind, rows, set, points) {
    const tempo = kind === 'Tempo'
    const label = kind.toLowerCase()
    function add() {
      const last = points.at(-1)
      const tick = !last ? 0 : points.some(p => p.tick === cursor) ? draft.nextBar(last.tick) : cursor
      const at = points.findIndex(p => p.tick > tick)
      const value = tempo ? { bpm: draft.bpm(tick) } : draft.meter(tick)
      const [added] = draftRows([{ ...value, tick }], draft)
      const next = [...rows]
      next.splice(at === -1 ? rows.length : at, 0, added)
      set(next)
    }
    return <section className="map-section">
      <div className="map-heading">
        <h3>{tempo ? 'Tempo' : 'Time signature'}</h3>
        <button type="button" className="secondary" disabled={!!error || rows.length >= 4096} onClick={add}>
          <Plus />Add {label}
        </button>
      </div>
      {!rows.length ? <small>{tempo ? 'Follow the project and code tempo.' : 'Use 4/4 throughout.'}</small> :
        <div className="map-points">
          <div className="map-row" aria-hidden="true">
            <span>Bar</span><span>Tick</span><span>{tempo ? 'BPM' : 'Beats / unit'}</span>
          </div>
          {rows.map((row, i) => {
            const n = i + 1
            const change = patch => set(rows.map((old, j) => j === i ? { ...old, ...patch } : old))
            const tick = points[i].tick
            return <div className="map-row" key={i}>
              <input required type="number" min={1} aria-label={kind + ' bar ' + n} disabled={!i}
                value={row.bar ?? draft.position(tick).bar}
                onChange={e => change({ bar: e.target.value, tick: undefined })} />
              <input required type="number" min={0} aria-label={kind + ' tick ' + n} disabled={!i}
                value={row.tick ?? tick} onChange={e => change({ tick: e.target.value, bar: undefined })} />
              {tempo ? <input required type="number" min={30} max={320} step="any" aria-label={'BPM ' + n}
                data-initial={tick === cursor || undefined}
                value={row.bpm} onChange={e => change({ bpm: e.target.value })} /> :
                <div className="meter-values">
                  <input required type="number" min={1} max={32} aria-label={'Numerator ' + n}
                    data-initial={tick === cursor || undefined}
                    value={row.numerator} onChange={e => change({ numerator: e.target.value })} />
                  /<select aria-label={'Denominator ' + n} value={row.denominator}
                    onChange={e => change({ denominator: +e.target.value })}>
                    {[1, 2, 4, 8, 16, 32].map(v => <option key={v}>{v}</option>)}
                  </select>
                </div>}
              <IconButton title={'Remove ' + label + ' ' + n} disabled={!i && rows.length > 1}
                onClick={() => set(rows.filter((_, j) => j !== i))}><Trash2 /></IconButton>
            </div>
          })}
          {rows.length > 1 && <button type="button" className="remove" onClick={() => set([])}>Clear {label} map</button>}
        </div>}
    </section>
  }

  function save(e) {
    e.preventDefault()
    if (error) return
    stopForEdit()
    if (apply({ type: 'conductor', targetId: song.id, payload: maps })) close()
  }
  return <Modal title="Tempo & meter" onClose={close} width={510}>
    <form className="map-editor" onSubmit={save}>
      <p>Each change takes effect immediately at its bar or tick. A tempo map overrides code tempo in Arrange.</p>
      {section('Tempo', tempos, setTempos, maps.tempoMap)}
      {section('Meter', meters, setMeters, maps.meterMap)}
      <small>Enter a bar to follow the meter or a tick for exact placement. A new meter starts a bar.
        Each quarter note is 960 ticks. Strudel cycles stay four quarter notes long.</small>
      {(error || failure) && <p className="failure" role="alert">{error || failure}</p>}
      <footer className="score-actions">
        <button type="button" className="secondary" onClick={close}>Cancel</button>
        <button type="submit" disabled={!!error} className="primary">Apply maps</button>
      </footer>
    </form>
  </Modal>
}

export function MapStrip({ song, percent, open }) {
  const changes = new Map()
  for (const { tick, bpm } of song.tempoMap ?? []) changes.set(tick, +bpm.toFixed(2) + ' BPM')
  for (const { tick, numerator, denominator } of song.meterMap ?? [])
    changes.set(tick, [changes.get(tick), numerator + '/' + denominator].filter(Boolean).join(' · '))
  const ticks = [...changes.keys()].sort((a, b) => a - b)
  if (!ticks.length) return null
  return <div className="sections map-strip">
    {ticks.map((tick, i) => <button key={tick} title={changes.get(tick)} aria-label={changes.get(tick)} onClick={() => open(tick)}
      style={{ left: percent(tick), maxWidth: ticks[i + 1] && percent(ticks[i + 1] - tick) }}>
      {changes.get(tick).replace(' BPM · ', ' · ')}
    </button>)}
  </div>
}
