import React, { useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, Plus, Power, X } from 'lucide-react'
import { IconButton } from '../ui'
import { effect, effects, modulationRoute, sourceNames, targets, waves } from './model'
import { replaceAt } from './controls'
import { glassRoom } from './glassRoom'

export function GlassRoomButton({ design, change }) {
  if (design.routes.length || design.rack.length) return null
  return <button className="lab-glass-room" title="Insert a five-effect chain and seven modulation routes. Undo restores the original sound."
    onClick={() => {
      const { rack, routes, macros } = glassRoom()
      change({ rack, routes, ...(!design.macros.some((m, i) => m.value || m.name !== macros[i].name) && { macros }) })
    }}>
    <Plus/>Glass Room · 5 FX + 7 routes
  </button>
}

function Options({ values, disabled }) {
  return Object.entries(values).map(([id, label]) =>
    <option key={id} value={id} disabled={disabled?.(id)}>{label}</option>)
}

export function MatrixPage({ design, change, report, open, knob, from, pick }) {
  const { routes, signals } = design
  const sources = { ...sourceNames(design), lfo: 'Rack LFO' }
  const destinations = targets(design)
  const blocked = id => ['pitch','dynamics','rhythm'].includes(id) && !signals[id]
  const [to, choose] = useState('cutoff')
  const source = blocked(from) ? 'lfo' : from
  const target = destinations[to] ? to : 'cutoff'

  function route(i, source, target) {
    const remaining = routes.filter((_, j) => j !== i)
    const result = modulationRoute({ ...design, routes: remaining }, source, target)
    report(result.error ?? '')
    if (!result.error) change({ routes: i < 0 ? [result.route, ...routes] : replaceAt(routes, i, { source, target }) })
  }
  function pair(i, src, dest) {
    return <>
      <select aria-label={i < 0 ? 'New route source' : 'Route ' + (i + 1) + ' source'} value={src}
        onChange={e => i < 0 ? pick(e.target.value) : route(i, e.target.value, dest)}>
        <Options values={sources} disabled={blocked}/>
      </select>
      <ArrowRight/>
      <select aria-label={i < 0 ? 'New route target' : 'Route ' + (i + 1) + ' target'} value={dest}
        onChange={e => i < 0 ? choose(e.target.value) : route(i, src, e.target.value)}>
        <Options values={destinations}/>
      </select>
    </>
  }
  return <><section className="module lab-page lab-matrix">
    <header><h3>Modulation matrix</h3><small>{routes.length} / 24</small>
      <button onClick={() => open('rack')}>Extract motion</button>
    </header>
    <div className="lab-connection lab-connect">
      {pair(-1, source, target)}
      <button disabled={routes.length >= 24} onClick={() => route(-1,source,target)}><Plus/>Route</button>
    </div>
    <div className="lab-page-scroll">
      {routes.map((row, i) =>
        <div className="lab-connection" key={i} data-source={row.source}>
          {pair(i, row.source, row.target)}
          <div>
            <input type="range" aria-label={'Route ' + (i + 1) + ' depth'} min="-1" max="1" step="0.01"
              value={row.amount} onChange={e => change({ routes: replaceAt(routes, i, { amount: +e.target.value }) })}/>
            <output>{Math.round(row.amount * 100)}%</output>
            <IconButton title={'Remove route ' + (i + 1)}
              onClick={() => { report(''); change({ routes: routes.filter((_, j) => j !== i) }) }}><X/></IconButton>
          </div>
        </div>)}
      {!routes.length && <p>Choose a source and a destination, then add a route. Use negative depth to invert the response.</p>}
      <GlassRoomButton design={design} change={change}/>
    </div>
    <div className="lab-source-list">
      {Object.entries(sources).filter(([key]) => !key.startsWith('m')).map(([key, label]) =>
        <button key={key} disabled={blocked(key)} draggable={!blocked(key)} aria-pressed={source === key}
          title={blocked(key) ? 'Extract motion from a recording in the rack first' : 'Select for a new route or drag to Cutoff or Output'}
          onDragStart={e => e.dataTransfer.setData('phase/source', key)}
          onClick={() => pick(key)}>{label}</button>)}
    </div>
    <div className="lab-rate">Rack LFO
      <select aria-label="Rack LFO shape" value={design.shape} onChange={e => change({ shape: e.target.value })}>
        {waves.map(wave => <option key={wave}>{wave}</option>)}
      </select>
      <input type="range" aria-label="Rack LFO rate" min=".05" max="16" step=".01" value={design.rate}
        onChange={e => change({ rate: +e.target.value })}/>
      <output>{design.rate.toFixed(2)} Hz</output>
    </div>
  </section>
    <PageMacros {...{design,change,knob}} source={source} pick={pick}/>
  </>
}

function PageMacros({ design, change, knob, source, pick }) {
  const destinations = targets(design)
  return <section className="module voice-macros">
    <header><h3>Macros</h3><small>{source ? 'Select or drag' : 'Drag to an effect'}</small></header>
    <div className="knobs">
      {design.macros.map(({name,value}, i) => {
        const key = 'm' + i
        const mapped = design.routes.filter(row => row.source === key).map(row => destinations[row.target]).join(', ')
        return <div key={key} className="macro-control">
          {knob(key, '', { value, reset: 0, mapped, hint: name, name: 'Macro ' + (i+1) + ' · ' + name,
            onChange: value => change({ macros: replaceAt(design.macros, i, { value }) }) })}
          <button draggable title={name + ' · ' + (mapped || 'Unassigned')}
            aria-pressed={source ? source === key : undefined}
            onClick={() => pick(key)} onDragStart={e => e.dataTransfer.setData('phase/source', key)}>{name}</button>
        </div>
      })}
    </div>
  </section>
}

const effectNames = Object.fromEntries(Object.entries(effects).map(([id, row]) => [id, row[0]]))

export function EffectsPage({ design, change, knob, mapping, routeMacro }) {
  const [type, select] = useState('saturation')
  const { rack, routes } = design
  const options = targets(design)
  function add(type) {
    if (rack.length >= 12) return
    const id = Math.max(0, ...rack.map(fx => fx.id)) + 1
    change({ rack: [...rack, effect(type, id)] })
  }
  function move(i, delta) {
    const next = [...rack]
    next.splice(i + delta, 0, ...next.splice(i, 1))
    change({ rack: next })
  }
  function remove(fx) {
    const next = rack.filter(f => f !== fx)
    const valid = targets({ ...design, rack: next })
    change({ rack: next, routes: routes.filter(r => Object.hasOwn(valid, r.target)) })
  }
  return <><section className="module lab-page lab-inserts">
    <header>
      <h3>Instrument effects</h3>
      <small>Top to bottom · {rack.length} / 12</small>
      <select aria-label="Insert type" value={type} onChange={e => select(e.target.value)}><Options values={effectNames}/></select>
      <button disabled={rack.length >= 12} onClick={() => add(type)}><Plus/>Add effect</button>
    </header>
    <div className="lab-page-scroll">
      {!rack.length && <div className="lab-quick-effects">
        <p>Choose an effect to start the chain. Drag a macro onto a dial to control it.</p>
        <GlassRoomButton design={design} change={change}/>
        {Object.entries(effectNames).map(([key, name]) =>
          <button key={key} onClick={() => add(key)}><Plus/>{name}</button>)}
      </div>}
      {rack.map((fx, i) => {
        const [name, specs, wet = 1] = effects[fx.type]
        const update = fields => change({ rack: replaceAt(rack,i,fields) })
        return <div className="lab-insert" key={fx.id} data-enabled={fx.enabled}>
          <button title={'Toggle ' + name} aria-pressed={fx.enabled} onClick={() => update({ enabled: !fx.enabled })}>
            <Power/>{i + 1} · {name}
          </button>
          <div className="knobs">
            {Object.entries({ ...specs, mix: { label: 'Mix', min: 0, max: 1, step: .01, value: wet } }).map(([key,s]) => {
              const id = fx.id + '.' + key
              const unit = s.label.match(/\((.+)\)/)?.[1]
              return knob(id, s.label.split(' (')[0], {
                name: (i+1) + ' · ' + name + ' · ' + s.label,
                value: fx[key], reset: s.value, min: s.min, max: s.max, step: s.step,
                format: n => unit ? +n.toFixed(2) + ' ' + unit : s.max === 1 ? Math.round(n*100) + '%' : +n.toFixed(2),
                curve: key === 'frequency' ? 'log' : 'linear',
                ...(options[id] && mapping(id)),
                onChange: value => update({ [key]: value }),
              })
            })}
          </div>
          <div className="lab-fx-actions">
            <IconButton title={'Move effect ' + (i + 1) + ' up'} disabled={!i} onClick={() => move(i,-1)}><ArrowUp/></IconButton>
            <IconButton title={'Move effect ' + (i + 1) + ' down'} disabled={i === rack.length - 1} onClick={() => move(i,1)}><ArrowDown/></IconButton>
            <IconButton title={'Remove effect ' + (i + 1)} onClick={() => remove(fx)}><X/></IconButton>
          </div>
        </div>
      })}
    </div>
  </section>
  <PageMacros {...{design,change,knob}} pick={routeMacro}/>
  </>
}

// Filter 2 is the first filter in the actual insert chain. Editing a dormant
// panel creates the insert, browsing a patch leaves its saved design intact.
const filterTypes = ['lowpass', 'highpass', 'bandpass']
export function secondFilter(rack) {
  const index = rack.findIndex(fx => filterTypes.includes(fx.type))
  const full = index < 0 && rack.length >= 12
  const id = Math.max(0, ...rack.map(fx => fx.id)) + 1
  const fx = rack[index] ?? effect('bandpass', id)
  return { index, full, fx, active: index >= 0 && fx.enabled }
}

export function InsertFilter({ design, change, knob, mapping, Graph, format, open }) {
  const { rack } = design
  const { index, full, fx, active } = secondFilter(rack)
  const fields = effects[fx.type][1]
  function update(patch) {
    if (full) return
    change({ rack: index < 0 ? [...rack, { ...fx, ...patch }] : replaceAt(rack, index, patch) })
  }
  return <section className="module insert-filter" data-enabled={active}>
    <header>
      <IconButton title={active ? 'Bypass filter 2' : 'Enable filter 2'} disabled={full}
        aria-pressed={active} onClick={() => update({ enabled: !active })}><Power/></IconButton>
      <h3 data-tip={index < 0 ? 'Enable Filter 2 to add a filter to the effects rack. Serial, F2 and parallel sources feed this filter.' :
        'Insert ' + (index + 1) + ' in FX. Serial, F2 and parallel sources feed this filter.'}>Filter 2</h3>
      {!full && <select aria-label="Filter 2 type" value={fx.type} onChange={e => update({ type: e.target.value })}>
        {filterTypes.map(t => <option value={t} key={t}>{effects[t][0]}</option>)}
      </select>}
      <IconButton title="Edit rack" onClick={() => open('rack')}><ArrowRight/></IconButton>
    </header>
    {full ? <button className="lab-filter-full" onClick={() => open('rack')}>Rack full · Edit inserts</button> :
      <div className="filter-response" title={index < 0 ? 'Adjust a control to insert Filter 2' : undefined}>
        <Graph id="insert-response" max={fields.frequency.max}
          patch={{ filter: fx.type, cutoff: fx.frequency, resonance: (fx.Q - .1) / 15.9 }}
          edit={({cutoff, resonance}) => update({ frequency: cutoff, Q: +(.1 + resonance * 15.9).toFixed(1) })}/>
        <div className="knobs">
          {['frequency','Q','mix'].map((key,i) => {
            const target = fx.id + '.' + key
            const label = ['Cutoff','Q','Mix'][i]
            const spec = fields[key] ?? { min: 0, max: 1, step: .01, value: 1 }
            return knob(target, label, {
              name: 'Filter 2 ' + label, hint: 'Filter 2 · ' + (spec.label ?? label),
              value: fx[key], reset: spec.value, min: spec.min, max: spec.max, step: spec.step,
              curve: i === 0 ? 'log' : 'linear', format: i === 0 ? format : i === 1 ? n => n.toFixed(1) : undefined,
              ...(index >= 0 && mapping(target)),
              onChange: value => update({ [key]: value }),
            })
          })}
        </div>
      </div>}
  </section>
}
