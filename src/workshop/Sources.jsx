import React, { useMemo, useState, useEffect } from 'react'
import { Choice, Slider, Params, Bars, Source, names, replaceAt } from './controls'
import { Rack, Macros } from './RackPanel'
import { embed, synthesize, rate } from './engines.js'
import { layer } from './layers.js'
import { engine, engineSpecs, exciters, resonators, textures, clamp } from './model.js'
import { snapshot, restore, vary, variationFields } from './variation.js'
import { waveSamples } from '../synthPatches'

export function Wave({ program }) {
  const path = useMemo(() => {
    const [wave] = synthesize(program)
    return Array.from({ length: 260 }, (_, i) => {
      const n = Math.floor((i * wave.length) / 260),
        end = Math.floor(((i + 1) * wave.length) / 260)
      let lo = 0,
        hi = 0
      for (let j = n; j < end; j++) {
        lo = Math.min(lo, wave[j])
        hi = Math.max(hi, wave[j])
      }
      return 'M' + i + ' ' + (50 - 46 * lo) + 'V' + (50 - 46 * hi)
    }).join(' ')
  }, [program])
  return (
    <svg
      className="ws-wave"
      role="img"
      aria-label="Engine waveform"
      viewBox="0 0 260 100"
      preserveAspectRatio="none"
    >
      <path d={path} />
    </svg>
  )
}
const waveSource = p => {
  const cycle = waveSamples(p.oscA)
  const pcm = Float32Array.from(
    { length: rate },
    (_, i) => cycle[Math.floor(((i * 220) / rate) * 256) % 256] * Math.exp((-1.8 * i) / rate),
  )
  return embed({ sampleRate: rate, length: pcm.length, getChannelData: () => pcm }, p.name + ' · A')
}
export function Engines({ patch, d, edit, source, problem, drums }) {
  const choices = drums ? ['drum', 'texture'] : ['granular', 'spectral', 'additive', 'physical']
  const e = d.engine
  const set = changes => edit({ engine: { ...e, ...changes } })
  const [first, position] = useState(0)
  const [root, tune] = useState(e?.source?.root ?? 220)
  function capture() {
    if (!source.asset) return waveSource(patch)
    if (!source.buffer) throw Error('Wait for the selected recording to load or choose a different source.')
    return embed(
      source.buffer,
      source.asset.name,
      root,
      Math.floor(first * Math.max(0, source.buffer.length - 2 * source.buffer.sampleRate)),
    )
  }
  function load(type) {
    try {
      const input = ['granular', 'spectral', 'physical'].includes(type) ? capture() : undefined
      edit({
        engine: engine(type, input),
        layers: [],
        routes: d.routes.filter(r => !r.target.startsWith('layer')),
      })
    } catch (error) {
      problem(error.message)
    }
  }
  return (
    <section className="ws-block">
      <div className="ws-row">
        {choices.map(type => (
          <button
            key={type}
            aria-pressed={!d.layers.length && e?.type === type}
            onClick={() => {
              if (e?.type !== type || d.layers.length) load(type)
            }}
          >
            {engineSpecs[type][0]}
          </button>
        ))}
        <button
          aria-pressed={!d.engine && !d.layers.length}
          onClick={() =>
            edit({ engine: null, layers: [], routes: d.routes.filter(r => !r.target.startsWith('layer')) })
          }
        >
          Oscillators
        </button>
      </div>
      {d.layers.length > 0 ? (
        <small>
          Hybrid is active. Selecting a source replaces the layers. Save a snapshot below to keep this blend.
        </small>
      ) : !e || !choices.includes(e.type) ? (
        <small>Choose a source to replace the oscillator bank. Your oscillator settings stay in the patch.</small>
      ) : (
        <>
          <Wave program={e} />
          {['spectral', 'granular', 'physical'].includes(e.type) && (
            <>
              <div className="ws-row">
                <Source {...source} />
                <button
                  onClick={() => {
                    try {
                      set({ source: capture() })
                    } catch (err) {
                      problem(err.message)
                    }
                  }}
                >
                  Load source
                </button>
              </div>
              {source.buffer && (
                <div className="ws-row">
                  <Slider label="Window start" value={first} change={position} />
                  <Slider label="Root (Hz)" min={30} max={1200} step={1} value={root} change={tune} />
                </div>
              )}
              <small>
                {e.source?.name} · Up to 2 s of mono audio travels with this patch. With no recording, the source
                is oscillator A.
              </small>
            </>
          )}
          {e.type === 'granular' && (
            <button aria-pressed={e.freeze} onClick={() => set({ freeze: !e.freeze })}>
              Freeze position
            </button>
          )}
          {e.type === 'additive' && (
            <>
              <h3>Partial amplitudes</h3>
              <Bars label="Partial" values={e.partials} change={partials => set({ partials })} />
            </>
          )}
          {e.type === 'physical' && (
            <div className="ws-row">
              <Choice
                label="Exciter"
                options={names(exciters)}
                value={e.exciter}
                change={exciter => set({ exciter })}
              />
              <Choice
                label="Resonator"
                options={names(resonators)}
                value={e.resonator}
                change={resonator => set({ resonator })}
              />
            </div>
          )}
          {e.type === 'texture' && (
            <Choice
              label="Texture"
              options={names(textures)}
              value={e.texture}
              change={texture => set({ texture })}
            />
          )}
          <Params specs={engineSpecs[e.type][1]} row={e} change={set} />
          <details>
            <summary>Sequence a control in Strudel</summary>
            <small>Use one .labParam per note. Pick a name and a value in its range.</small>
            {Object.entries(engineSpecs[e.type][1]).map(([key, s]) => (
              <div className="ws-row" key={key}>
                <code>
                  .labParam("{key}:{e[key]}")
                </code>
                <small>
                  {s.label} · {s.min} to {s.max}
                </small>
              </div>
            ))}
          </details>
          {e.type !== 'additive' && (
            <label>
              Engine seed{' '}
              <input
                type="number"
                min={1}
                max={2147483647}
                value={e.seed}
                onChange={v => set({ seed: clamp(Math.round(+v.target.value), 1, 2147483647) })}
              />
            </label>
          )}
        </>
      )}
    </section>
  )
}

function bare(p) {
  const { design, ...copy } = p
  return copy
}
export function Hybrid({ patch, d, edit, source, voices, problem }) {
  const [active, pick] = useState(0),
    [choice, select] = useState('base')
  const [windowStart, move] = useState(0)
  const synths = voices.filter(v => !v.assetId && !v.design?.layers.length && v.id !== patch.id)
  const options = {
    base: 'This patch · oscillators',
    ...(d.engine && { engine: engineSpecs[d.engine.type][0] }),
    ...Object.fromEntries(synths.map(v => [v.id, v.name])),
    ...(source.assets.length && { wav: 'Sample · WAV' }),
  }
  const l = d.layers[active]
  useEffect(() => {
    if (active >= d.layers.length) pick(0)
  }, [active, d.layers.length])
  useEffect(() => {
    if (choice === 'engine' && !d.engine) select('base')
  }, [choice, d.engine])
  const change = fields => edit({ layers: replaceAt(d.layers, active, fields) })
  function add() {
    try {
      const v = synths.find(p => p.id === choice)
      const e =
        choice === 'wav'
          ? engine(
              'sample',
              embed(
                source.buffer,
                source.asset.name,
                220,
                Math.floor(windowStart * Math.max(0, source.buffer.length - 2 * source.buffer.sampleRate)),
              ),
            )
          : choice === 'engine'
            ? d.engine
            : v?.design?.engine
      const row = layer(
        choice === 'wav' ? source.asset.name : options[choice],
        e ? { engine: e } : { synth: bare(v ?? patch) },
      )
      if (v?.design) row.rack = v.design.rack.slice(0, 4)
      edit({ layers: [...d.layers, row] })
      pick(d.layers.length)
    } catch (err) {
      problem(err.message)
    }
  }
  function xy(e) {
    const box = e.currentTarget.getBoundingClientRect()
    edit({ x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) })
  }
  return (
    <div className="ws-columns">
      <section className="ws-block">
        <div className="ws-row">
          <Choice label="Layer source" options={options} value={choice} change={select} />
          <button disabled={d.layers.length === 4 || (choice === 'wav' && !source.buffer)} onClick={add}>
            Add layer
          </button>
        </div>
        {choice === 'wav' && (
          <>
            <Source {...source} />
            {source.buffer?.length > 2 * source.buffer?.sampleRate && (
              <Slider label="Window start" value={windowStart} change={move} />
            )}
            <small>The layer copies up to two seconds of the selected WAV.</small>
          </>
        )}
        <small>
          Layers replace the single source. Add up to four copies and blend their levels with the pad. The patch
          envelope and output are shared.
        </small>
        <div
          className="ws-pad"
          role="group"
          aria-label="XY blend"
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            xy(e)
          }}
          onPointerMove={e => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) xy(e)
          }}
        >
          {Array.from({ length: 4 }, (_, i) => (
            <span key={i}>
              {i + 1} · {d.layers[i]?.name ?? 'Empty'}
            </span>
          ))}
          <i style={{ left: d.x * 100 + '%', top: d.y * 100 + '%' }} />
        </div>
        <div className="ws-row">
          {['x', 'y'].map(k => (
            <Slider key={k} label={'Blend ' + k.toUpperCase()} value={d[k]} change={v => edit({ [k]: v })} />
          ))}
        </div>
        <Macros {...{ d, edit }} />
      </section>
      <div>
        <section className="ws-block">
          <div className="ws-row">
            {d.layers.map((a, i) => (
              <button key={i} aria-pressed={active === i} onClick={() => pick(i)}>
                Layer {i + 1}
              </button>
            ))}
          </div>
          {l ? (
            <>
              <div className="ws-row">
                <strong>{l.name}</strong>
                <span className="spacer" />
                <button aria-pressed={l.enabled} onClick={() => change({ enabled: !l.enabled })}>
                  {l.enabled ? 'On' : 'Off'}
                </button>
                <button
                  onClick={() => {
                    const routes = d.routes
                      .filter(r => r.target !== 'layer' + active)
                      .map(r =>
                        r.target.startsWith('layer') && +r.target[5] > active
                          ? { ...r, target: 'layer' + (+r.target[5] - 1) }
                          : r,
                      )
                    edit({ layers: d.layers.filter(a => a !== l), routes })
                    pick(0)
                  }}
                >
                  Remove layer
                </button>
              </div>
              <div className="ws-params">
                {[
                  ['level', 'Layer level', 0, 1],
                  ['pan', 'Layer pan', -1, 1],
                  ['tune', 'Transpose', -36, 36],
                  ['low', 'Low key', 0, l.high],
                  ['high', 'High key', l.low, 127],
                  ['min', 'Softest', 1, l.max],
                  ['max', 'Hardest', l.min, 127],
                ].map(([k, label, min, max]) => (
                  <Slider
                    key={k}
                    {...{ label, min, max }}
                    step={['level', 'pan'].includes(k) ? 0.01 : 1}
                    value={l[k]}
                    change={v => change({ [k]: v })}
                  />
                ))}
                {l.engine?.type === 'sample' && (
                  <Slider
                    label="Sample root (Hz)"
                    min={30}
                    max={1200}
                    value={l.engine.source.root}
                    change={root => change({ engine: { ...l.engine, source: { ...l.engine.source, root } } })}
                  />
                )}
              </div>
            </>
          ) : (
            <small>Add the first source to set its key range, velocity range and effects.</small>
          )}
        </section>
        {l && <Rack key={active} items={l.rack} max={4} change={rack => change({ rack })} />}
      </div>
    </div>
  )
}

export function Memories({ patch, d, set, edit, problem }) {
  const [name, rename] = useState('')
  const saved = d.snapshots ?? []
  return (
    <div className="ws-row">
      <input
        placeholder="Snapshot name"
        aria-label="Snapshot name"
        value={name}
        maxLength={28}
        onChange={e => rename(e.target.value)}
      />
      <button
        disabled={saved.length >= 4}
        onClick={() => {
          const label = name.trim() || 'Take ' + (saved.length + 1)
          if (saved.some(s => s.name === label)) return problem('Choose a different snapshot name.')
          edit({ snapshots: [...saved, { name: label, patch: snapshot(patch) }] })
          rename('')
        }}
      >
        Save snapshot
      </button>
      {saved.map((a, i) => (
        <div className="ws-row" key={i}>
          <button onClick={() => set(restore(patch, a))}>{a.name}</button>
          <button
            aria-label={'Delete snapshot ' + a.name}
            onClick={() => edit({ snapshots: saved.filter(b => b !== a) })}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}

export function Variations({ patch, d, set, voices, audition }) {
  const [seed, reseed] = useState(29),
    [amount, mutate] = useState(0.18),
    [locks, lock] = useState([]),
    [blend, mix] = useState(0.5),
    [id, pick] = useState(''),
    [base, reset] = useState(patch)
  const history = d.generations ?? []
  const synths = voices.filter(p => !p.assetId && p.id !== patch.id)
  function generate(n) {
    const other = synths.find(p => p.id === id)
    const next = vary(base, { seed: n, amount, locks, blend, other })
    const generations = [{ name: 'Seed ' + n, patch: next }, ...history].slice(0, 6)
    const candidate = { ...next, design: { ...next.design, snapshots: d.snapshots ?? [], generations } }
    set(candidate)
    audition(candidate)
  }
  return (
    <section className="ws-block">
      <h3>Blend and mutate</h3>
      <div className="ws-row">
        <Choice
          label="Second patch"
          value={id}
          options={{ '': 'No blend', ...Object.fromEntries(synths.map(p => [p.id, p.name])) }}
          change={pick}
        />
        <Slider label="Blend" value={blend} change={mix} />
        <Slider label="Mutation" value={amount} change={mutate} />
        <label>
          Seed{' '}
          <input
            type="number"
            aria-label="Mutation seed"
            value={seed}
            onChange={e => reseed(clamp(Math.round(+e.target.value), 1, 2147483647))}
          />
        </label>
      </div>
      <small>Lock settings to keep their starting values. Blending uses controls shared by both patches.</small>
      <div className="ws-row">
        {Object.entries(variationFields(base)).map(([k, [label]]) => (
          <button
            key={k}
            aria-pressed={locks.includes(k)}
            onClick={() => lock(locks.includes(k) ? locks.filter(v => v !== k) : [...locks, k])}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="ws-row">
        <button className="primary" onClick={() => generate(seed)}>
          Audition variation
        </button>
        <button
          onClick={() => {
            const n = (seed % 2147483647) + 1
            reseed(n)
            generate(n)
          }}
        >
          Next seed
        </button>
        <button onClick={() => reset(patch)}>Use as parent</button>
        <button
          onClick={() => {
            const p = restore(patch, { patch: snapshot(base) })
            set(p)
            audition(p)
          }}
        >
          Hear parent
        </button>
      </div>
      <h3>Recent generations</h3>
      <div className="ws-row">
        {history.map((a, i) => (
          <button
            key={i}
            onClick={() => {
              const p = restore(patch, a)
              set(p)
              audition(p)
            }}
          >
            {a.name}
          </button>
        ))}
        {!history.length && <small>Your six most recent variations stay with the saved patch.</small>}
      </div>
    </section>
  )
}
