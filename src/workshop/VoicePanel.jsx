import React, { useState } from 'react'
import { Slider, Choice, names } from './controls'
import { keys, scales } from './model'
import { detectTransients } from '../sampler/chopper'
import { parts, splitRegion } from '../resample/edit'

const groups = [
  [
    'Pitch and tone',
    { shift: 'Pitch & formants', draw: 'Draw pitch', correct: 'Scale correction', morph: 'Morph vowel' },
  ],
  ['Voices', { harmony: 'Harmony', double: 'Double', choir: 'Choir', vocoder: 'Vocoder' }],
  ['Articulation', { vowel: 'Vowels', consonant: 'Consonants', breath: 'Breaths' }],
  [
    'Time',
    { stutter: 'Stutter', retrigger: 'Retrigger', reverse: 'Reverse', stretch: 'Stretch', freeze: 'Freeze' },
  ],
]
export default function Vocals({ doc, select, edit, mode, change, process, points, map, bpm }) {
  const { audio, splits } = doc
  const [v, set] = useState({
    pitch: 4,
    formant: 0,
    morph: 5,
    key: 0,
    scale: 'Minor',
    amount: 0.9,
    mix: 1,
    carrier: 110,
    division: 4,
    repeats: 3,
    ratio: 2,
  })
  const adjust =
    (k, numeric = false) =>
    val =>
      set({ ...v, [k]: numeric ? +val : val })
  function slider(k, label, min = 0, max = 1, step = 0.01) {
    return <Slider {...{ label, min, max, step }} value={v[k]} change={adjust(k)} />
  }
  function apply() {
    const action =
      mode === 'draw'
        ? { type: 'pitch', points }
        : mode === 'reverse'
          ? { type: 'reverse' }
          : mode === 'stretch'
            ? { type: 'transform', semitones: 0, ratio: v.ratio }
            : { type: 'vocal', mode, ...v, formant: mode === 'morph' ? v.morph : v.formant, bpm }
    process(action)
  }
  return (
    <div className="workshop ws-vocals">
      <div className="ws-columns">
        <div className="ws-block">
          {groups.map(([name, options]) => (
            <div key={name} className="ws-row">
              <small>{name}</small>
              {Object.entries(options).map(([key, label]) => (
                <button key={key} aria-pressed={mode === key} onClick={() => change(key)}>
                  {label}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="ws-block">
          <h3>{groups.map(([, g]) => g[mode]).find(Boolean)}</h3>
          {mode === 'draw' && (
            <small>Draw semitone offsets on the waveform, then apply them to the selection.</small>
          )}
          {mode === 'correct' && (
            <>
              <div className="ws-row">
                <Choice label="Root" options={keys} value={v.key} change={adjust('key', true)} />
                <Choice
                  label="Scale"
                  options={names(Object.keys(scales))}
                  value={v.scale}
                  change={adjust('scale')}
                />
              </div>
              {slider('amount', 'Strength')}
              <small>Use a single sustained voice for pitch correction.</small>
            </>
          )}
          {['shift', 'harmony'].includes(mode) && slider('pitch', 'Pitch (st)', -12, 12, 0.1)}
          {['shift', 'vocoder'].includes(mode) && slider('formant', 'Formant (st)', -12, 12, 0.1)}
          {mode === 'morph' && slider('morph', 'Final formant shift (st)', -12, 12, 0.1)}
          {mode === 'vocoder' && slider('carrier', 'Carrier (Hz)', 50, 900, 1)}
          {mode === 'stretch' && slider('ratio', 'Duration ×', 0.25, 4)}
          {['stutter', 'retrigger'].includes(mode) && (
            <div className="ws-row">
              <Choice
                label="Repeats / beat"
                options={names([1, 2, 3, 4, 6, 8, 12, 16])}
                value={v.division}
                change={adjust('division', true)}
              />
              <small>{bpm} BPM</small>
              {mode === 'retrigger' && slider('repeats', 'Group length', 2, 8, 1)}
            </div>
          )}
          {['vowel', 'consonant', 'breath'].includes(mode) && (
            <small>
              Estimates voiced, noisy and quiet regions. Results vary with the singer and background noise.
            </small>
          )}
          {!['draw', 'stretch', 'reverse'].includes(mode) && slider('mix', 'Wet mix')}
          <button className="primary" disabled={mode === 'draw' && !points.length} onClick={apply}>
            Apply to selection
          </button>
        </div>
      </div>
      <div className="ws-row">
        <button
          onClick={() =>
            edit(() => ({
              ...doc,
              splits: detectTransients(
                audio.channels,
                audio.rate,
                { start: 0, end: audio.channels[0].length },
                70,
              ),
            }))
          }
        >
          Detect syllables
        </button>
        <button onClick={() => edit(() => splitRegion(doc))}>Split selection</button>
        <button disabled={!splits.length} onClick={() => edit({ ...doc, splits: [] })}>
          Clear markers
        </button>
        <span className="spacer" />
        <button disabled={!!points.length || splits.length > 15} onClick={map}>
          Map {splits.length + 1} {splits.length ? 'pads' : 'pad'}
        </button>
      </div>
      {!!splits.length && (
        <div className="ws-row">
          {parts(doc).map((part, i) => (
            <button
              key={i}
              aria-pressed={part.start === doc.range.start && part.end === doc.range.end}
              onClick={() => select(part)}
            >
              Slice {i + 1}
            </button>
          ))}
        </div>
      )}
      <small>
        Map the whole recording to up to 16 playable pads. Adjust their boundaries and send a rhythm to code in
        Chopper.
      </small>
    </div>
  )
}
