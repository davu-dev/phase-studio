// Convert a named sample into a convolution buffer inside the current
// transport only. No URLs, JS objects or raw DSP data from the language worker.
function key(fx) {
  if (typeof fx.ir !== 'string' || !/^[\w.-]{1,128}$/.test(fx.ir))
    throw Error('Select a named impulse from the Sample library.')
  const speed = Number(fx.irspeed ?? 1),
    begin = Number(fx.irbegin ?? 0),
    index = Number(fx.i ?? 0)
  if (!(Math.abs(speed) >= 0.05 && Math.abs(speed) <= 16 && begin >= 0 && begin < 1 && Number.isFinite(index)))
    throw Error('Check the impulse start, speed and sample index.')
  return JSON.stringify([fx.ir, index, speed, begin])
}

export function impulseLibrary(ctx, samples, instruments, load, reserve) {
  const cache = new Map()
  async function prepare(fx) {
    const id = key(fx)
    if (cache.has(id)) return
    if (cache.size >= 64) throw Error('Use up to 64 impulse settings per performance.')
    const instrument = instruments.get(fx.ir)
    let audio
    if (instrument) audio = await load(instrument.assetId)
    else {
      const hit = await samples?.resolveSample(fx.ir, '', fx.i ?? 0)
      if (hit) audio = samples.buffers.get(hit.assetId)
    }
    if (!audio) throw Error('Import “' + fx.ir + '” in the Sample library before using it as an impulse response.')
    const speed = Number(fx.irspeed ?? 1),
      begin = Number(fx.irbegin ?? 0)
    const step = (Math.abs(speed) * audio.sampleRate) / ctx.sampleRate
    const length = Math.floor((audio.length * (1 - begin)) / step)
    if (length < 1 || length > ctx.sampleRate * 12 || audio.numberOfChannels > 2)
      throw Error('Use mono or stereo impulse responses lasting up to 12 seconds.')
    if (speed === 1 && !begin && ctx.sampleRate === audio.sampleRate) return cache.set(id, audio)
    reserve(length, audio.numberOfChannels)
    const converted = ctx.createBuffer(audio.numberOfChannels, length, ctx.sampleRate)
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const source = audio.getChannelData(c),
        dest = converted.getChannelData(c)
      for (let i = 0; i < length; i++) {
        const p = audio.length * begin + i * step
        const x = speed < 0 ? Math.max(0, audio.length - 1 - p) : p
        const left = Math.floor(x)
        dest[i] = source[left] + (x - left) * ((source[left + 1] ?? source[left]) - source[left])
      }
    }
    cache.set(id, converted)
  }
  return {
    async preload(value) {
      if (value.ir != null) await prepare(value)
      if (Array.isArray(value.FX) && value.FX.length <= 16)
        for (const fx of value.FX) if (fx?.ir != null) await prepare(fx)
    },
    get(fx) {
      return cache.get(key(fx))
    },
  }
}
