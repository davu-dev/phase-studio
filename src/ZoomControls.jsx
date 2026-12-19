import React from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { IconButton } from './ui'

const levels = [0.5, 1, 2, 4]

export default function ZoomControls({ value, onChange, compact }) {
  const index = levels.indexOf(value)
  return <>
    <IconButton title={compact ? 'Zoom out of clip editor' : 'Zoom out'} disabled={index === 0} onClick={() => onChange(levels[index - 1])}>
      <ZoomOut />
    </IconButton>
    <button type="button" title={compact ? 'Reset clip zoom' : 'Reset zoom'} aria-label={compact ? 'Reset clip zoom' : 'Reset zoom'} className="zoom-percent"
      aria-description={value * 100 + '%'} onClick={() => onChange(1)}>{value * 100}%</button>
    <IconButton title={compact ? 'Zoom into clip editor' : 'Zoom in'} disabled={index === levels.length - 1} onClick={() => onChange(levels[index + 1])}>
      <ZoomIn />
    </IconButton>
  </>
}

// Alt/Option is local to the editor under the pointer. Preserve ordinary
// trackpad scroll, browser zoom and the existing button zoom anchors.
export function useWheelZoom(node, onZoom) {
  const previous = React.useRef(-Infinity)
  React.useEffect(() => {
    const element = node.current
    if (!element) return
    function wheel(e) {
      if (!e.altKey || e.ctrlKey || e.metaKey || !e.deltaY || e.buttons) return
      e.preventDefault()
      if (e.timeStamp - previous.current < 95) return
      previous.current = e.timeStamp
      const rect = element.getBoundingClientRect()
      onZoom(e.deltaY < 0, e.clientX - rect.left, rect.width)
    }
    element.addEventListener('wheel', wheel, { passive:false })
    return () => element.removeEventListener('wheel', wheel)
  }, [node, onZoom])
}
export function zoomLevel(current, closer) {
  return levels[Math.max(0, Math.min(levels.length - 1, levels.indexOf(current) + (closer ? 1 : -1)))]
}
