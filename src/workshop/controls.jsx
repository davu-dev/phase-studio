import React from 'react'

export const names = list => Object.fromEntries(list.map(v => [v, v]))
export function Choice({ label, value, options, change, disabled }) {
  return (
    <label className="ws-choice">
      {label}
      <select disabled={disabled} value={value} aria-label={label} onChange={e => change(e.target.value)}>
        {Object.entries(options).map(([k, name]) => (
          <option key={k} value={k}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
export function Slider({ label, value, change, min = 0, max = 1, step = 0.01, drop, target }) {
  const attrs = drop && {
    onDragOver: e => e.preventDefault(),
    onDrop: e => {
      e.preventDefault()
      drop(target, e.dataTransfer.getData('phase/source'))
    },
  }
  return (
    <label className="ws-slider" {...attrs}>
      <span>{label}</span>
      <output>{+value.toFixed(3)}</output>
      <input
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        onChange={e => change(+e.target.value)}
      />
    </label>
  )
}
export function Params({ specs, row, change, drop }) {
  return (
    <div className="ws-params">
      {Object.entries(specs).map(([key, s]) => (
        <Slider
          key={key}
          {...s}
          value={row[key]}
          change={v => change({ [key]: v })}
          drop={['decay', 'bits'].includes(key) ? null : drop}
          target={row.id + '.' + key}
        />
      ))}
    </div>
  )
}
export function Bars({ label, values, change }) {
  return (
    <div className="ws-bars" role="group" aria-label={label}>
      {values.map((v, i) => (
        <label key={i} style={{ '--v': v * 100 + '%' }}>
          <input
            type="range"
            value={v}
            min={0}
            max={1}
            step=".01"
            aria-label={label + ' ' + (i + 1)}
            onChange={e => change(values.map((x, j) => (j === i ? +e.target.value : x)))}
          />
          <span>{i + 1}</span>
        </label>
      ))}
    </div>
  )
}
export const replaceAt = (a, i, edit) => a.map((v, j) => (i === j ? { ...v, ...edit } : v))
export function Source({ assets, selected, select }) {
  return assets.length ? (
    <Choice
      label="Source WAV"
      value={selected}
      change={select}
      options={Object.fromEntries(assets.map(a => [a.id, a.name]))}
    />
  ) : (
    <small>Import or record a WAV in Sample library to use a recording.</small>
  )
}
