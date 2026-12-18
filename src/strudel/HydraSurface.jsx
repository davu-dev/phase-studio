import React, { useEffect, useRef, useState } from 'react'
import { devices } from '../platform/devices.js'
import { frequencyBands, openVisualMedia } from '../platform/sensors.js'
import { getAnalyser, getHydra, getPosition, getLiveBpm, getHydraValues } from '../engine.js'

// Load the pinned browser build only for a committed performance using Hydra.
async function graphicsFrame() {
  const [{ default: library }, { default: host }] = await Promise.all([
    import('../../node_modules/hydra-synth/dist/hydra-synth.js?raw'),
    import('./hydra-frame.js?raw'),
  ])
  return (
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'\">" +
    '<style>body{margin:0;background:#101113}canvas{display:block;width:100vw!important;height:100vh!important}</style><canvas></canvas><script>' +
    (library + '\n;\n' + host).replace(/<\/script/gi, '<\\/script') +
    '</script>'
  )
}

function Screen({ scene }) {
  const frame = useRef()
  const [error, fail] = useState('')
  const media = useRef()
  const [status, setStatus] = useState('')
  const [notice, setNotice] = useState('')
  const camera = scene.media === 'camera'
  function release() {
    media.current?.controller.abort()
    media.current = null
    setStatus('')
  }
  async function enable() {
    if (media.current) return release()
    if (document.hidden || getHydra() !== scene) return
    if (!globalThis.createImageBitmap) return setNotice('This browser cannot transfer local video frames.')
    const controller = new AbortController()
    const request = { controller }
    media.current = request
    setNotice('')
    setStatus('pending')
    try {
      request.draw = await openVisualMedia(scene.media, controller.signal, release)
      if (!controller.signal.aborted) setStatus('active')
    } catch (e) {
      if (controller.signal.aborted) return
      release()
      setNotice(e.message)
    }
  }
  useEffect(() => {
    if (error) return
    const target = frame.current
    let closed = false,
      ready = false,
      last = 0,
      id
    const { port1, port2 } = new MessageChannel()
    const bytes = new Uint8Array(1024)
    function visibility() {
      if (document.hidden) release()
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', release)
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
      const request = media.current
      let bitmap, bands
      if (scene.audio === 'mic') bands = devices.micBands()
      else if (scene.audio === 'mix' && getAnalyser()) {
        getAnalyser().getByteFrequencyData(bytes)
        bands = frequencyBands(bytes)
      }
      try {
        const source = scene.feed
          ? target.parentElement.querySelector('[data-strudel-visual]')
          : request?.draw?.()
        if (source?.width && source.height && globalThis.createImageBitmap)
          bitmap = await createImageBitmap(source)
      } catch {
        // Retain the previous texture on a transient frame read failure.
      }
      if (closed) return bitmap?.close()
      if (request?.controller.signal.aborted) {
        bitmap?.close()
        bitmap = undefined
      }
      if (bitmap && scene.feed) target.dataset.feed = 'active'
      if (bitmap && scene.media) target.dataset.media = scene.media
      const clearMedia = !!target.dataset.media && !media.current
      if (clearMedia) delete target.dataset.media
      port1.postMessage(
        { time: getPosition(), bpm: getLiveBpm(), values: getHydraValues(), bitmap, bands, clearMedia },
        bitmap ? [bitmap] : [],
      )
    }
    id = requestAnimationFrame(draw)
    return () => {
      closed = true
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', release)
      release()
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
    <>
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
      {(camera || scene.media === 'screen') && (
        <div className="hydra-media">
          <button className="secondary" onClick={enable}>
            {status === 'pending'
              ? 'Cancel'
              : status === 'active'
                ? camera
                  ? 'Stop camera'
                  : 'Stop sharing'
                : camera
                  ? 'Enable camera'
                  : 'Share screen'}
          </button>
          {notice && <span role="status">{notice}</span>}
        </div>
      )}
    </>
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
