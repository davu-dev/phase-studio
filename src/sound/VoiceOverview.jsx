import React from 'react'
import { engineSpecs, sourceNames, targets } from '../workshop/model'
import { replaceAt } from '../workshop/controls'
import { GlassRoomButton } from '../workshop/LabPages'
import { Wave } from '../workshop/Sources'
import { IconButton } from '../ui'
import { Power, ArrowRight, Plus, SlidersHorizontal, X } from 'lucide-react'

export function SourcePanel({ design, change, open }) {
  const hybrid = !!design.layers.length
  const engine = design.engine
  const tab = hybrid ? 'hybrid' : ['texture', 'drum'].includes(engine.type) ? 'drums' : 'engines'
  return (
    <section className="module active-voice" aria-label="Current sound source">
      <header>
        <h3>{hybrid ? 'Hybrid · ' + design.layers.length + ' layers' : engineSpecs[engine.type][0]}</h3>
        <button onClick={() => open(tab)} title="Edit the active source and audition its parameters">
          Edit source <ArrowRight />
        </button>
      </header>
      {hybrid ? (
        <div className="voice-layers">
          {design.layers.map((layer, i) => {
            const update = fields => change({ layers: replaceAt(design.layers, i, fields) })
            return (
              <div key={i}>
                <IconButton title={(layer.enabled ? 'Mute' : 'Enable') + ' layer ' + (i + 1)}
                  aria-pressed={layer.enabled} onClick={() => update({ enabled: !layer.enabled })}><Power /></IconButton>
                <span title={layer.name}>{i + 1} · {layer.name}</span>
                <input aria-label={'Layer ' + (i + 1) + ' level'} type="range" min="0" max="1" step="0.01"
                  value={layer.level} onChange={event => update({ level: +event.target.value })} />
                <output>{Math.round(layer.level * 100)}%</output>
              </div>
            )
          })}
        </div>
      ) : <Wave program={engine} />}
    </section>
  )
}

export function Routing({ design, change, open, knob, connect }) {
  const [from, pick] = React.useState('m0')
  const [to, choose] = React.useState('cutoff')
  const { macros, routes } = design
  const labels = sourceNames(design)
  const options = targets(design)
  const dest = options[to] ? to : 'cutoff'
  const blocked = key => ['pitch', 'dynamics', 'rhythm'].includes(key) && !design.signals[key]
  const duplicate = (i, source, target) =>
    routes.some((row,j) => i !== j && row.source === source && row.target === target)
  const editRoute = (i, patch) => change({ routes: replaceAt(routes, i, patch) })
  return (
    <>
      <section className="module voice-macros">
        <header>
          <h3>Macros</h3>
          <small title="Drag a name to Cutoff or Output, or choose any destination in the matrix.">Drag a name to route</small>
        </header>
        <div className="knobs">
          {macros.map(({ name, value }, i) => {
            const source = 'm' + i
            const linked = routes.filter(row => row.source === source)
            const destinations = linked.map(row => options[row.target]).join(', ')
            return (
              <div key={i} className="macro-control">
                {knob(source, '', {
                  value, reset: 0, name: 'Macro ' + (i + 1) + ' · ' + name,
                  mapped: destinations, hint: destinations ? name : 'Connect ' + name + ' to a destination first',
                  onChange: value => change({ macros: replaceAt(macros, i, { value }) }),
                })}
                <button draggable aria-pressed={source === from} title={name + ' · ' + (destinations || 'Unassigned') +
                   ' · Select for the matrix or drag onto Cutoff or Output.'}
                  aria-label={'Route macro ' + name} onClick={() => pick(source)}
                  onDragStart={e => {
                    e.dataTransfer.setData('phase/source', source)
                    e.dataTransfer.effectAllowed = 'copy'
                  }}>{name}</button>
              </div>
            )
          })}
        </div>
      </section>
      <section className="module voice-matrix">
        <header>
          <h3>Modulation</h3>
          <button onClick={() => open('rack')} title="Open the full matrix, rack LFO, step sequence and signal extraction">
            Matrix · {routes.length} <SlidersHorizontal />
          </button>
        </header>
        <div className="matrix-editor">
          <select aria-label="Modulation source" value={from} onChange={e => pick(e.target.value)}>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key} disabled={blocked(key)}>
                {key === 'lfo' ? 'Rack LFO' : label}
              </option>
            ))}
          </select>
          <ArrowRight />
          <select aria-label="Modulation destination" value={dest} onChange={e => choose(e.target.value)}>
            {Object.entries(options).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <IconButton title="Add modulation route" onClick={() => connect(from, dest)}><Plus /></IconButton>
        </div>
        <div className="voice-routes">
          {!routes.length && <small>Connect a source or drag it onto a highlighted knob.</small>}
          <GlassRoomButton design={design} change={change}/>
          {routes.map(({ source, target, amount }, i) => {
            const route = (source === 'lfo' ? 'Rack LFO' : labels[source]) + ' → ' + options[target]
            return (
              <div key={i} title={route} data-source={source}>
                <select value={source} aria-label={'Modulation ' + (i + 1) + ' source'}
                  onChange={e => editRoute(i, { source: e.target.value })}>
                  {Object.entries(labels).map(([key, label]) => <option key={key} value={key}
                    disabled={blocked(key) || duplicate(i, key, target)}>{key === 'lfo' ? 'Rack LFO' : label}</option>)}
                </select>
                <ArrowRight/>
                <select value={target} aria-label={'Modulation ' + (i + 1) + ' target'}
                  onChange={e => editRoute(i, { target: e.target.value })}>
                  {Object.entries(options).map(([key, label]) => <option key={key} value={key}
                    disabled={duplicate(i, source, key)}>{label}</option>)}
                </select>
                <input type="range" aria-label={'Depth ' + route} min="-1" max="1" step="0.01"
                  value={amount} onChange={e => change({ routes: replaceAt(routes, i, { amount: +e.target.value }) })} />
                <output>{Math.round(amount * 100)}%</output>
                <IconButton title={'Disconnect ' + route} onClick={() => change({ routes: routes.filter((_, j) => j !== i) })}>
                  <X />
                </IconButton>
              </div>
            )
          })}
        </div>
      </section>
    </>
  )
}
