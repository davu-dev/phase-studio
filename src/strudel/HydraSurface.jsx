import React, { useEffect, useRef, useState } from 'react'
import { getHydra, getPosition, getLiveBpm, getHydraValues } from '../engine.js'

// Load the pinned browser build only for a committed performance using Hydra.
async function graphicsFrame() {
  const [{ default: library }, { default: host }] = await Promise.all([
    import('../../node_modules/hydra-synth/dist/hydra-synth.js?raw'),
    import('./hydra-frame.js?raw'),
  ])
  return (
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'\">" +
    '<style>body{margin:0;background:#101113}canvas{width:100%;height:100%}</style><canvas></canvas><script>' +
    (library + '\n;\n' + host).replace(/<\/script/gi, '<\\/script') +
    '</script>'
  )
}

function Screen({ scene }) {
  const frame = useRef()
  const [error, fail] = useState('')
  useEffect(() => {
    if (error) return
    const target = frame.current
    let closed = false,
      ready = false,
      last = 0,
      id
    const { port1, port2 } = new MessageChannel()
    const timeout = setTimeout(() => fail('Hydra timed out. Check WebGL and press Update.'), 8000)
    port1.onmessage = ({ data }) => {
      clearTimeout(timeout)
      if (data === true) ready = true
      else fail(data)
    }
    graphicsFrame()
      .then((html) => {
        if (closed) return
        target.onload = () => target.contentWindow?.postMessage(scene, '*', [port2])
        target.srcdoc = html
      })
      .catch(() => fail('Hydra is unavailable in this browser.'))
    async function draw(now) {
      if (closed) return
      id = requestAnimationFrame(draw)
      if (!ready || document.hidden || now - last < 33) return
      last = now
      ready = false
      let bitmap
      const source = scene.feed && target.parentElement.querySelector('[data-strudel-visual]')
      if (source && source.width && source.height && globalThis.createImageBitmap) {
        try {
          bitmap = await createImageBitmap(source)
          // Keep the source drawing, but show only its transformed texture.
          if (!closed) target.dataset.feed = 'active'
        } catch {
          /* Keep the previous frame. */
        }
      }
      if (closed) return bitmap?.close()
      port1.postMessage(
        { time: getPosition(), bpm: getLiveBpm(), values: getHydraValues(), bitmap },
        bitmap ? [bitmap] : [],
      )
    }
    id = requestAnimationFrame(draw)
    return () => {
      closed = true
      clearTimeout(timeout)
      target.onload = null
      port1.close()
      cancelAnimationFrame(id)
    }
  }, [scene, error])
  if (error)
    return (
      <span role="status" style={{ position: 'relative', zIndex: 2 }}>
        {error}
      </span>
    )
  return (
    <iframe
      ref={frame}
      title="Hydra"
      data-hydra=""
      sandbox="allow-scripts"
      tabIndex={-1}
      style={{
        position: 'absolute',
        inset: 0,
        border: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 0,
      }}
    />
  )
}

export default function HydraSurface() {
  const [state, setState] = useState({ scene: null, id: 0 })
  useEffect(() => {
    let previous
    function read() {
      const scene = getHydra()
      if (scene !== previous) {
        previous = scene
        setState((old) => ({ scene, id: old.id + 1 }))
      }
    }
    read()
    const timer = setInterval(read, 100)
    return () => clearInterval(timer)
  }, [])
  return state.scene ? <Screen key={state.id} scene={state.scene} /> : null
}
