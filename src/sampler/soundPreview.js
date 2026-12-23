import { liveContext, releaseAudio, startTransport } from '../liveAudio.js'
import { createSampleHost, previewPack, previewSample } from '../platform/sampleSources.js'
import { createAudioHost, prepareAudio } from '../strudel/audio.js'
import { getFrequencyFromValue } from '../strudel/dsp/helpers.mjs'
import { extensionLibrary } from '../strudel/extensions/audio.js'

async function previewSynth(value, index, volume, signal, onStart) {
  const ctx = liveContext(signal)
  let audio, timer
  try {
    await Promise.all([startTransport(ctx, signal), prepareAudio(ctx)])
    signal.throwIfAborted()
    const event = { value, duration:.65 }
    if (value.s === 'bytebeat') {
      const { bytebeat } = await import('../strudel/extensions/expressions.js')
      event.value = { ...value, _phaseExtension:bytebeat({ n:index }, getFrequencyFromValue(value), 0) }
      await extensionLibrary(ctx, signal)(event)
      signal.throwIfAborted()
    }
    const gain = ctx.createGain()
    gain.gain.value = volume
    gain.connect(ctx.destination)
    audio = createAudioHost(ctx, gain)
    audio.trigger(event, ctx.currentTime + .01, .5)
    onStart()
    await new Promise(resolve => {
      timer = setTimeout(resolve, 800)
      signal.addEventListener('abort', resolve, { once:true })
    })
  } finally {
    clearTimeout(timer)
    audio?.stop()
    releaseAudio(signal)
  }
}

// Ask for the same per-project origin permission as Packs. Read only the
// preset data and keep its temporary sample files out of the project host.
async function loadProgram(ctx, host, song, row, signal) {
  const [{ importSoundfont }, file] = await Promise.all([
    import('../strudel/soundfonts.js'),
    host.begin(song, { signal }).downloadFont(row.program),
  ])
  signal.throwIfAborted()
  const { folder, handles } = await importSoundfont(file)
  if (folder.name !== row.name) throw Error('Unexpected General MIDI preset.')
  const temporary = createSampleHost()
  temporary.remember(handles)
  const run = temporary.begin({ id:song.id }, { signal })
  run.attach(ctx)
  await run.registerSamples(folder.map, undefined, { folder })
  const hit = await run.resolveSample(row.name, '', 0, 60)
  return { hit, buffers:run.buffers }
}

export function previewSound({ host, song, readAsset, volume, cache }, row, choice, signal, onStart) {
  const { zone, index } = row.choices?.[choice] ?? {}
  if (row.value) return previewSynth(row.value, index, volume, signal, onStart)
  const options = { onStart, cache, key:row.choices?.[choice] ?? row, gateLimit:5 }
  if (row.program != null) {
    return previewSample(ctx => loadProgram(ctx, host, song, row, signal), volume * .3, signal, options)
  }
  return previewPack(host, song, row.entry, zone, index, readAsset, volume, signal, options)
}
