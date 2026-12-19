import React, { useEffect, useRef, useState } from 'react'
import { clamp } from '../project'

export function useWindowWidth() {
  const [width, set] = useState(innerWidth)
  useEffect(() => {
    const resize = () => set(innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  return width
}

// Panel geometry belongs to the browser, independent of project history.
// Keep the preferred width even when the current window has to clamp it.
export function usePanelSizes() {
  const [sizes, set] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('phase.panels'))
      return Object.fromEntries(['left','right','bottom'].filter(k => Number.isFinite(saved?.[k])).map(k => [k,saved[k]]))
    } catch { return {} }
  })
  useEffect(() => {
    const timer = setTimeout(() => {
      try { localStorage.setItem('phase.panels', JSON.stringify(sizes)) } catch {}
    }, 120)
    return () => clearTimeout(timer)
  }, [sizes])
  return [sizes, (side, width) => set(prev => ({ ...prev, [side]:width }))]
}

export function Splitter({ side, value, min, max, change, label }) {
  const drag = useRef(null)
  const vertical = side !== 'bottom'
  const direction = side === 'left' ? 1 : -1
  const axis = vertical ? 'clientX' : 'clientY'
  const adjust = size => change(clamp(Math.round(size), min, max))
  return <div role="separator" aria-label={label} tabIndex="0" aria-orientation={vertical ? 'vertical' : 'horizontal'}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={value + ' pixels'}
    className={'panel-split split-' + side}
    data-tip="Drag or use the arrow keys to resize. Double-click or press Home to reset."
    onPointerDown={e => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { id:e.pointerId, at:e[axis], value }
    }}
    onPointerMove={e => {
      const start = drag.current
      if (start?.id === e.pointerId) adjust(start.value + (e[axis] - start.at) * direction)
    }}
    onLostPointerCapture={() => { drag.current = null }}
    onDoubleClick={() => change(undefined)}
    onKeyDown={e => {
      const keys = vertical ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
      if (e.key === 'Home') change(undefined)
      else if (keys.includes(e.key)) adjust(value + (e.key === keys[0] ? -1 : 1) * direction * (e.shiftKey ? 40 : 12))
      else return
      e.preventDefault()
      e.stopPropagation()
    }} />
}
