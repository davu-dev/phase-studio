import React from 'react'
import { LayoutGrid, Plus } from 'lucide-react'
import { NumberField } from '../sampler/Sampler'
import { defaultOscillator, motionTargets, oscillatorDefaults, oscillatorFields, oscillatorLimits } from '../synthPatches'
import { Select } from '../ui'

const targets = { position:'Morph', bend:'Bend', skew:'Skew', fold:'Fold' }

export function OscillatorStrip({ patch, field, focus }) {
  return <div className="osc-strip" role="group" aria-label="Synth pages">
    <button aria-pressed={!field} onClick={() => focus(null)}><LayoutGrid size={14} />Overview</button>
    {oscillatorFields.map(id => {
      const osc = patch[id]
      return <button key={id} className={id} aria-pressed={field === id} aria-label={'Edit oscillator ' + id[3]}
        title={'Oscillator ' + id[3] + ' · ' + (osc?.enabled ? osc.table : 'Off') + ' · Unison, FM, sync and modulation'}
        onClick={() => focus(id)}>
        {osc ? <i className={osc.enabled ? 'on' : ''} /> : <Plus size={13} />}
        {id[3]}<span>{osc?.enabled ? osc.table : 'Off'}</span>
      </button>
    })}
  </div>
}

// The slider and the typed value share a single setting. Fine ratios and
// detune offsets need more precision than a short, touch-sized track.
function Control({ label, value, bounds:[min, max], step = .01, change }) {
  return <div className="osc-control">
    <input type="range" aria-label={label + ' slider'} value={value} min={min} max={max} step={step}
      onChange={e => change(+e.target.value)} />
    <NumberField {...{ label, value, min, max, step, change }} />
  </div>
}

function VoicePlot({ voices, spread, width }) {
  const count = voices ?? (width ? 2 : 1)
  const detune = voices ? spread : width * 6.4
  return <svg className="plot voice-plot" aria-hidden="true" viewBox="0 0 300 65" preserveAspectRatio="none">
    {[0,1,2,3,4,5,6,7,8,9,10].map(i =>
      <path key={i} d={'M' + (10 + 28 * i) + ' 57v-5'} opacity=".45" />)}
    {Array.from({ length:count }, (_,i) => {
      const x = count === 1 ? 0 : i * 2 / (count - 1) - 1
      const peak = 150 + x * 135 * Math.sqrt(detune / 100)
      return <path key={i} strokeWidth="2" className="bright-curve"
        d={'M' + (150 + x * 135 * width) + ' 57L' + peak + ' 30V8'} />
    })}
  </svg>
}

export function OscillatorDetails({ patch, field, change, edit, children }) {
  const osc = { ...oscillatorDefaults, ...(patch[field] ?? defaultOscillator(field)) }
  const set = fields => change({ [field]:fields })
  const control = (key, label, step) => <Control label={label} value={osc[key]} bounds={oscillatorLimits[key]}
    step={step} change={v => set({ [key]:v })} />
  const voices = osc.voices
  return <div className={'modules osc-detail ' + field}>
    {children}
    <section className="module">
      <header>
        <h3>Unison</h3>
        <Select title="Unison voices" value={voices ?? 'auto'}
          options={['auto',1,2,3,4,5,6,7].map(n => [n,n === 'auto' ? 'Auto' : n + (n === 1 ? ' voice' : ' voices')])}
          onChange={v => set({ voices:v === 'auto' ? null : v })} />
      </header>
      <VoicePlot voices={voices} spread={osc.spread} width={patch.width} />
      <div className="osc-controls">
        <Control label="Detune (ct)" bounds={oscillatorLimits.spread} step={.1}
          value={voices ? osc.spread : +(patch.width * 6.4).toFixed(2)}
          change={spread => set({ voices:Math.max(2, voices ?? 2), spread })} />
        <Control label="Width" bounds={[0,1]} value={patch.width} change={width => edit({ width })} />
      </div>
    </section>
    <section className="module">
      <header><h3>FM &amp; sync</h3><small>{osc.sync === 1 ? 'Free' : 'Synced'}</small></header>
      <div className="osc-controls">
        {control('fm','FM index')}
        {control('ratio','FM ratio',.001)}
        {control('sync','Sync ratio')}
      </div>
      <small>Above 1×, sync restarts the faster wave on every base cycle.</small>
    </section>
    <section className="module">
      <header><h3>Wave shaping</h3><button className="osc-reset" onClick={() => set({ bend:0, skew:0, fold:0 })}>Reset shape</button></header>
      <div className="osc-controls">
        {control('bend','Bend')}
        {control('skew','Skew')}
        {control('fold','Fold')}
      </div>
      <small>Shape the wave before filtering. Open Wave editor to change its frames.</small>
    </section>
    <section className="module">
      <header>
        <h3>Motion</h3>
        <Select title="Motion target" value={osc.motion} options={motionTargets.map(k => [k,targets[k]])}
          onChange={motion => set({ motion })} />
      </header>
      <div className="osc-controls">
        {control('lfo','LFO depth')}
        <Control label="Rate (Hz)" value={patch.lfoRate} bounds={[.05,20]} change={lfoRate => edit({ lfoRate })} />
        {control('env','Env depth')}
      </div>
      <small>Uses the shared {patch.lfoShape} LFO and volume envelope. Negative depths invert motion.</small>
    </section>
  </div>
}
