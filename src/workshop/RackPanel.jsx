import React, { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2, GripVertical, Power } from 'lucide-react'
import { effect, effects, sources, targets, waves } from './model.js'
import { extractSignals } from './rack.js'
import { Choice, Slider, Params, Source, names, Bars, replaceAt } from './controls'

export function Rack({ items, change, drop, max = 12 }) {
  const [type, set] = useState('lowpass')
  const [selection, select] = useState(items[0]?.id)
  const chosen = items.find(v => v.id === selection) ?? items[0]
  const index = items.indexOf(chosen)
  function move(from, to) {
    if (from === to || from < 0 || to < 0 || to >= items.length) return
    const next = items.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    change(next)
  }
  return (
    <section className="ws-block">
      <div className="ws-row">
        <Choice
          label="Effect"
          value={type}
          options={Object.fromEntries(Object.entries(effects).map(([k, [name]]) => [k, name]))}
          change={set}
        />
        <button
          disabled={items.length >= max}
          onClick={() => {
            const id = Math.max(0, ...items.map(v => v.id)) + 1
            change([...items, effect(type, id)])
            select(id)
          }}
        >
          <Plus />
          Add effect
        </button>
      </div>
      {!items.length && (
        <small>Signal flows from top to bottom. Add an effect, then drag it to change its place.</small>
      )}
      {items.map((fx, i) => {
        const title = effects[fx.type][0]
        return (
          <div
            className="ws-effect"
            key={fx.id}
            data-active={chosen === fx}
            draggable
            onDragStart={e => e.dataTransfer.setData('phase/fx', String(i))}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              const from = e.dataTransfer.getData('phase/fx')
              if (from) move(+from, i)
              else if (drop) drop(fx.id + '.mix', e.dataTransfer.getData('phase/source'))
            }}
          >
            <GripVertical />
            <button
              aria-label={'Bypass ' + title + ' ' + (i + 1)}
              aria-pressed={!fx.enabled}
              onClick={() => change(replaceAt(items, i, { enabled: !fx.enabled }))}
            >
              <Power className={fx.enabled ? 'ws-on' : ''} />
            </button>
            <button className="ws-grow" onClick={() => select(fx.id)}>
              {i + 1} · {title}
            </button>
            <button aria-label={'Move effect ' + (i + 1) + ' up'} disabled={!i} onClick={() => move(i, i - 1)}>
              <ArrowUp />
            </button>
            <button
              aria-label={'Move effect ' + (i + 1) + ' down'}
              disabled={i === items.length - 1}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown />
            </button>
            <button aria-label={'Remove effect ' + (i + 1)} onClick={() => change(items.filter(v => v !== fx))}>
              <Trash2 />
            </button>
          </div>
        )
      })}
      {chosen && (
        <>
          <h3>{effects[chosen.type][0]}</h3>
          <Slider
            label="Wet mix"
            value={chosen.mix}
            drop={drop}
            target={chosen.id + '.mix'}
            change={mix => change(replaceAt(items, index, { mix }))}
          />
          <Params
            specs={effects[chosen.type][1]}
            row={chosen}
            drop={drop}
            change={edit => change(replaceAt(items, index, edit))}
          />
        </>
      )}
    </section>
  )
}
export function Macros({ d, edit }) {
  return (
    <div className="ws-macros">
      {d.macros.map(({ name, value }, i) => (
        <div key={i}>
          <input
            aria-label={'Macro name ' + (i + 1)}
            maxLength={16}
            value={name}
            onChange={e =>
              edit({
                macros: replaceAt(d.macros, i, { name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') }),
              })
            }
          />
          <Slider
            label={'Macro ' + (i + 1)}
            value={value}
            change={v => edit({ macros: replaceAt(d.macros, i, { value: v }) })}
          />
        </div>
      ))}
    </div>
  )
}
export default function RackPanel({ d, edit, source, problem }) {
  const [from, pick] = useState('lfo'),
    [dest, choose] = useState('cutoff')
  const labels = { ...sources, ...Object.fromEntries(d.macros.map((m, i) => ['m' + i, m.name])) }
  const options = targets(d)
  function drop(target, source) {
    if (!Object.hasOwn(labels, source)) return
    if (['pitch', 'dynamics', 'rhythm'].includes(source) && !d.signals[source])
      return problem('Extract motion from a recording first.')
    if (d.routes.length >= 24) return problem('Use up to 24 routes.')
    if (d.routes.some(r => r.source === source && r.target === target))
      return problem('That connection already exists. Adjust its depth below.')
    const [id, key] = target.split('.')
    const fx = d.rack.find(v => v.id === +id)
    const negative =
      fx &&
      (key === 'mix' ? fx.mix > 0.5 : fx[key] > (effects[fx.type][1][key].max + effects[fx.type][1][key].min) / 2)
    edit({
      routes: [
        ...d.routes,
        {
          source,
          target,
          amount: negative || ['cutoff', 'level'].includes(target) || target.startsWith('layer') ? -0.5 : 0.5,
        },
      ],
    })
  }
  return (
    <div className="ws-columns">
      <div>
        <Rack
          items={d.rack}
          drop={drop}
          change={rack => {
            const valid = targets({ ...d, rack })
            edit({ rack, routes: d.routes.filter(r => Object.hasOwn(valid, r.target)) })
          }}
        />
        <section className="ws-block">
          <h3>Macros</h3>
          <Macros {...{ d, edit }} />
        </section>
      </div>
      <section className="ws-block">
        <h3>Modulation</h3>
        <small>Drag a source onto a rack slider, or pick a destination below.</small>
        <div className="ws-row">
          {Object.entries(labels).map(([k, name]) => (
            <button
              draggable
              key={k}
              aria-pressed={from === k}
              onClick={() => pick(k)}
              onDragStart={e => e.dataTransfer.setData('phase/source', k)}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="ws-row">
          <Choice label="Destination" value={options[dest] ? dest : 'cutoff'} change={choose} options={options} />
          <button onClick={() => drop(options[dest] ? dest : 'cutoff', from)}>Connect</button>
        </div>
        {d.routes.map((r, i) => (
          <div className="ws-row" key={i}>
            <Slider
              label={labels[r.source] + ' → ' + options[r.target]}
              value={r.amount}
              min={-1}
              change={amount => edit({ routes: replaceAt(d.routes, i, { amount }) })}
            />
            <button
              aria-label={'Remove route ' + (i + 1)}
              onClick={() => edit({ routes: d.routes.filter(a => a !== r) })}
            >
              <Trash2 />
            </button>
          </div>
        ))}
        <div className="ws-row">
          <Choice label="LFO shape" value={d.shape} options={names(waves)} change={shape => edit({ shape })} />
          <Slider label="Rate" value={d.rate} min={0.05} max={16} change={rate => edit({ rate })} />
        </div>
        <small>Rate sets LFO Hz and pattern repeats per cycle.</small>
        <Bars label="Step" values={d.steps} change={steps => edit({ steps })} />
        <div className="ws-row">
          <Source {...source} />
          <button disabled={!source.buffer} onClick={() => edit({ signals: extractSignals(source.buffer) })}>
            Extract motion
          </button>
        </div>
        {Object.entries(d.signals).map(([key, values]) => (
          <div className="ws-trace" key={key}>
            <small>{labels[key]}</small>
            {values.map((v, i) => (
              <i key={i} style={{ height: Math.max(1, 28 * v) }} />
            ))}
          </div>
        ))}
      </section>
    </div>
  )
}
