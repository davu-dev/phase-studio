import React, { useEffect, useMemo, useRef, useState } from 'react'
import { previewNote } from '../synth'
import { player, asPhrase } from './performance.js'
import { keys, scales, chords, curves, orders, clamp } from './model.js'
import { Slider, Choice, names } from './controls'

const binding = 'awsedftgyhujkolp;'
export default function Playing({ patch, d, edit, bpm, save, problem, capture }) {
  const [octave, setOctave] = useState(3),
    [recording, record] = useState(false)
  const [count, countNotes] = useState(capture.notes.length),
    [held, show] = useState([]),
    [grid, snap] = useState(240)
  const p = d.play
  const change = delta => edit({ play: { ...p, ...delta } })
  const armed = useRef(false)
  const performance = useMemo(
    () =>
      player(
        previewNote,
        (...args) => {
          if (!armed.current) return
          if (capture.notes.length >= 1024) {
            armed.current = false
            record(false)
            problem('The take is full. Add the first 1,024 notes to Piano Roll.')
            return
          }
          const end = capture.add(...args)
          countNotes(capture.notes.length)
          return end
        },
        show,
      ),
    [],
  )
  useEffect(() => {
    const stop = () => performance.stop()
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('blur', stop)
      stop()
    }
  }, [performance])
  function start(id, i, v) {
    if (!p.steps) return problem('Enter a rhythm before playing.')
    const names = d.macros.map(m => m.name)
    if (new Set(names).size !== 4 || names.some(name => !/^[a-z]/.test(name)))
      return problem('Check the macro names in FX rack.')
    try {
      performance.down(id, patch, (octave + 1) * 12 + i, v, bpm)
    } catch (e) {
      performance.stop()
      problem(e.message)
    }
  }
  useEffect(() => {
    const down = e => {
      if (
        e.repeat ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.target.closest?.('input:not([type=range]),select,textarea')
      )
        return
      const i = binding.indexOf(e.key.toLowerCase())
      if (i !== -1) {
        e.preventDefault()
        start(e.code, i, p.velocity)
      }
    }
    const up = e => performance.up(e.code)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  })
  function toggle() {
    performance.stop()
    if (!recording) {
      capture.reset()
      countNotes(0)
    }
    armed.current = !recording
    record(!recording)
  }
  function choose(label, k, options, numeric = false) {
    return (
      <Choice
        label={label}
        options={options}
        value={p[k]}
        change={v => {
          performance.stop()
          change({ [k]: numeric ? +v : v })
        }}
      />
    )
  }
  return (
    <>
      <div className="ws-columns">
        <section className="ws-block">
          <h3>Keys and expression</h3>
          <div className="ws-row">
            {choose('Root', 'key', keys, true)}
            {choose('Scale lock', 'scale', names(Object.keys(scales)))}
            {choose('Chord mode', 'chord', names(Object.keys(chords)))}
          </div>
          <div className="ws-row">
            {choose('Velocity curve', 'curve', names(curves))}
            <Slider label="Key velocity" min={0.01} value={p.velocity} change={velocity => change({ velocity })} />
          </div>
          {!patch.assetId && (
            <div className="ws-row">
              <Slider label="Glide (s)" max={2} value={p.glide} change={glide => change({ glide })} />
              <button
                disabled={p.order !== 'Off' || p.chord !== 'Off'}
                aria-pressed={p.legato}
                onClick={() => change({ legato: !p.legato })}
              >
                Legato
              </button>
            </div>
          )}
          <small>
            {patch.assetId
              ? 'Dynamics also select sampler velocity layers.'
              : 'For legato, turn chords and the arpeggiator off. Overlap two keys to keep the envelope open.'}
          </small>
        </section>
        <section className="ws-block">
          <h3>Arpeggiator · {bpm} BPM</h3>
          <div className="ws-row">
            {choose('Order', 'order', names(orders))}
            {choose('Steps / beat', 'division', names([1, 2, 3, 4, 6, 8]), true)}
            {choose('Octaves', 'octaves', names([1, 2, 3]), true)}
          </div>
          <label>
            Rhythm
            <input
              type="text"
              maxLength={32}
              value={p.steps}
              aria-label="Rhythm"
              onChange={e => change({ steps: e.target.value.replace(/[^xX.-]/g, '') })}
            />
          </label>
          <div className="ws-steps">
            {[...p.steps].map((v, i) => (
              <button
                key={i}
                aria-label={'Beat ' + (i + 1)}
                aria-pressed={v.toLowerCase() === 'x'}
                onClick={() =>
                  change({
                    steps: p.steps.slice(0, i) + (v === 'x' ? 'X' : v === 'X' ? '-' : 'x') + p.steps.slice(i + 1),
                  })
                }
              >
                {v}
              </button>
            ))}
          </div>
          <small>Tap a step to cycle through note (x), accent (X) and rest (–). Enter up to 32 steps.</small>
          <Slider label="Gate" value={p.gate} min={0.05} change={gate => change({ gate })} />
        </section>
      </div>
      <section className="ws-block">
        <div className="ws-row">
          <button disabled={octave <= 0} onClick={() => setOctave(octave - 1)}>
            −
          </button>
          <strong>C{octave}</strong>
          <button disabled={octave >= 7} onClick={() => setOctave(octave + 1)}>
            +
          </button>
          <small>A–K play the white keys. Press lower on a key for more velocity.</small>
        </div>
        <div className="ws-keys">
          {[...binding].map((key, i) => {
            const midi = (octave + 1) * 12 + i
            return (
              <button
                key={i}
                aria-label={'Play ' + keys[i % 12] + Math.floor(midi / 12 - 1)}
                data-black={keys[i % 12].includes('#')}
                aria-pressed={held.includes(midi)}
                onPointerDown={e => {
                  e.preventDefault()
                  e.currentTarget.setPointerCapture(e.pointerId)
                  const box = e.currentTarget.getBoundingClientRect()
                  start(e.pointerId, i, clamp((e.clientY - box.top) / box.height, 0.1, 1))
                }}
                onLostPointerCapture={e => performance.up(e.pointerId)}
                onKeyDown={e => {
                  if ([' ', 'Enter'].includes(e.key) && !e.repeat) start('focus', i, p.velocity)
                }}
                onKeyUp={() => performance.up('focus')}
                onBlur={() => performance.up('focus')}
              >
                {key.toUpperCase()}
              </button>
            )
          })}
        </div>
        <div className="ws-row">
          <button className="ws-record" aria-pressed={recording} onClick={toggle}>
            {recording ? 'Stop capture' : 'Record notes'}
          </button>
          <output aria-live="polite">{count} notes</output>
          <Choice
            label="Quantize"
            options={{ 0: 'Off', 120: '1/32', 240: '1/16', 480: '1/8' }}
            value={grid}
            change={v => snap(+v)}
          />
          <button
            disabled={recording || !count}
            onClick={() => {
              try {
                save(patch, { phrase: asPhrase(capture.notes, patch.slug, grid) })
              } catch (e) {
                problem(e.message)
              }
            }}
          >
            Add to Piano Roll
          </button>
        </div>
        {count > 0 && (
          <small>
            Capture stores the resulting notes, timing and velocity. Legato gestures stay on the live keyboard.
          </small>
        )}
      </section>
    </>
  )
}
