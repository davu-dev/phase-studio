import React from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { IconButton } from './ui'

const levels = [0.5, 1, 2, 4]

export default function ZoomControls({ value, onChange }) {
  const index = levels.indexOf(value)
  return <>
    <IconButton title="Zoom out" disabled={index === 0} onClick={() => onChange(levels[index - 1])}>
      <ZoomOut />
    </IconButton>
    <button type="button" title="Reset zoom" aria-label="Reset zoom" className="zoom-percent"
      aria-description={value * 100 + '%'} onClick={() => onChange(1)}>{value * 100}%</button>
    <IconButton title="Zoom in" disabled={index === levels.length - 1} onClick={() => onChange(levels[index + 1])}>
      <ZoomIn />
    </IconButton>
  </>
}
