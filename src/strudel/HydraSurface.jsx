import React, { useEffect, useRef, useState } from 'react'
import { devices } from '../platform/devices.js'
import { frequencyBands, openVisualMedia } from '../platform/sensors.js'
import { openRemoteMedia } from '../platform/visualMedia.js'
import { getAnalyser, getHydra, getHydraFrame, getPosition, getLiveBpm, getHydraValues } from '../engine.js'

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
  const remote = scene.media === 'video' || scene.media === 'image'
  const labels = {
    camera: ['Enable camera', 'Stop camera'],
    screen: ['Share screen', 'Stop sharing'],
    image: ['Load image', 'Remove image'],
    video: ['Load video', 'Stop video'],
  }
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
      function failed(message) {
        if (media.current !== request) return
        release()
        setNotice(message)
      }
      request.draw = remote
        ? await openRemoteMedia(scene.media, scene.url, controller.signal, failed)
        : await openVisualMedia(scene.media, controller.signal, release)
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
    const mouse = { x: 0, y: 0, buttons: 0 }
    function pointer(event) {
      const rect = target.getBoundingClientRect()
      mouse.x = ((event.clientX - rect.left) * 960) / rect.width
      mouse.y = ((event.clientY - rect.top) * 360) / rect.height
      mouse.buttons = event.buttons
    }
    if (scene.callbacks) window.addEventListener('pointermove', pointer)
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
        const { outputs, display, shaders, feed } = scene
        const patch = { outputs, display, shaders, feed, media: !!scene.media }
        target.onload = () => target.contentWindow?.postMessage(patch, '*', [port2])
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
      const time = getPosition()
      const bpm = getLiveBpm()
      const values = getHydraValues()
      let bitmap, bands, numbers
      if (scene.audio === 'mic') bands = devices.micBands()
      else if (scene.audio === 'mix' && getAnalyser()) {
        getAnalyser().getByteFrequencyData(bytes)
        bands = frequencyBands(bytes)
      }
      if (scene.callbacks) {
        try {
          numbers = await getHydraFrame(scene, { time, bpm, bands, width: 960, height: 360, mouse })
          if (closed || getHydra() !== scene) return
          if (
            !Array.isArray(numbers) ||
            numbers.length !== scene.callbacks ||
            !numbers.every(Number.isFinite)
          )
            throw Error('Expected a finite number from each function.')
        } catch (e) {
          if (!closed) fail('Hydra callback failed. ' + e.message)
          return
        }
      }
      try {
        const source = scene.feed
          ? target.parentElement.querySelector('[data-strudel-visual]')
          : request?.draw?.(time)
        if (source?.width && source.height && globalThis.createImageBitmap)
          bitmap = await createImageBitmap(source)
      } catch (error) {
        if (remote && media.current === request && request) {
          release()
          setNotice(error.message)
        }
      }
      if (closed) return bitmap?.close()
      if (request?.controller.signal.aborted) {
        bitmap?.close()
        bitmap = undefined
      }
      if (bitmap && scene.feed) target.dataset.feed = 'active'
      if (bitmap && scene.media) target.dataset.media = scene.media
      const clearMedia = !!target.dataset.media && !media.current?.draw
      if (clearMedia) delete target.dataset.media
      port1.postMessage({ time, bpm, values, numbers, bitmap, bands, clearMedia }, bitmap ? [bitmap] : [])
    }
    id = requestAnimationFrame(draw)
    return () => {
      closed = true
      window.removeEventListener('pointermove', pointer)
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
      {scene.media && (
        <div className="hydra-media">
          <button className="secondary" onClick={enable}>
            {status === 'pending' ? 'Cancel' : labels[scene.media][status === 'active' ? 1 : 0]}
          </button>
          {remote && (
            <span className="hydra-address" dir="ltr" title={scene.url}>
              {scene.url}
            </span>
          )}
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
