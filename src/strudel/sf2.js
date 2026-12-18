import { waveHeader } from '../engine-encoding.js'

// Read the RIFF tables locally. Preserve coincident zones as independent
// sample voices so each can have its own root, gain, channel and loop.
function check(ok) {
  if (!ok) throw Error('Invalid or unsupported SF2 bank. Choose an uncompressed PCM SoundFont.')
}
function tables(bytes) {
  const view = new DataView(bytes)
  const tag = (i) => String.fromCharCode(...new Uint8Array(bytes, i, 4))
  const word = (i) => view.getUint16(i, true)
  const long = (i) => view.getUint32(i, true)
  check(bytes.byteLength >= 12 && tag(0) === 'RIFF' && tag(8) === 'sfbk' && long(4) + 8 === bytes.byteLength)
  const rows = new Map()
  let budget = 4096
  function chunks(from, end, group) {
    for (let i = from; i < end; ) {
      check(--budget > 0 && i + 8 <= end)
      const name = tag(i),
        length = long(i + 4),
        data = i + 8
      i = data + length + (length & 1)
      check(i <= end)
      if (!group && name === 'LIST' && length >= 4) {
        const type = tag(data)
        if (type === 'pdta' || type === 'sdta') chunks(data + 4, data + length, type)
      } else if (group === 'pdta' || (group === 'sdta' && name === 'smpl')) {
        check(!rows.has(name))
        rows.set(name, { data, length })
      }
    }
  }
  chunks(12, bytes.byteLength)
  function table(name, stride) {
    const { data, length } = rows.get(name) ?? {}
    check(length >= stride && length % stride === 0 && length / stride <= 65537)
    const record = (i) => {
      check(Number.isInteger(i) && i >= 0 && i < length / stride)
      return data + i * stride
    }
    record.count = length / stride - 1 // terminal sentinel
    return record
  }
  const phdr = table('phdr', 38)
  check(phdr.count > 0 && phdr.count <= 2048)
  const choices = Array.from({ length: phdr.count }, (_, index) => {
    const pos = phdr(index)
    const name = new TextDecoder()
      .decode(new Uint8Array(bytes, pos, 20))
      .split('\0')[0]
      .trim()
    return { name: name || 'Preset ' + (index + 1), index, program: word(pos + 20), bank: word(pos + 22) }
  }).filter((p) => p.program < 128 && p.bank < 128)

  function extract(index, legacy = false) {
    const preset = choices.find((p) => p.index === index)
    check(preset)
    const inst = table('inst', 22),
      shdr = table('shdr', 46)
    const pcm = rows.get('smpl')
    check(pcm && !(pcm.length % 2))
    let remaining = 65536
    function layers(prefix, start, end, selector) {
      const bag = table(prefix + 'bag', 4),
        gen = table(prefix + 'gen', 4)
      const out = []
      check(start <= end && end <= bag.count)
      let global = new Map()
      for (let z = start; z < end; z++) {
        check(--remaining > 0)
        const from = word(bag(z)),
          to = word(bag(z + 1))
        check(from <= to && to <= gen.count)
        const settings = new Map(global)
        for (let g = from; g < to; g++) {
          check(--remaining > 0)
          settings.set(word(gen(g)), word(gen(g) + 2))
        }
        if (settings.has(selector)) out.push(settings)
        else if (z === start) global = settings
        else check(false)
      }
      return out
    }
    const zones = []
    let allocated = 0
    const signed = (n) => (n << 16) >> 16
    for (const p of layers('p', word(phdr(index) + 24), word(phdr(index + 1) + 24), 41)) {
      const instrument = p.get(41)
      for (const s of layers('i', word(inst(instrument) + 20), word(inst(instrument + 1) + 20), 53)) {
        const range = (k) => [
          Math.max(...[p, s].map((g) => (g.get(k) ?? 0) & 255)),
          Math.min(...[p, s].map((g) => (g.get(k) ?? 0x7f00) >> 8)),
        ]
        const [min, max] = range(44)
        if (min > max || (legacy && (min > 90 || max < 90))) continue
        check(max <= 127)
        const [low, high] = range(43)
        if (low > high) continue
        check(high <= 127)
        // Reconnect pre-layering projects without changing their chosen
        // samples, manifest hash or original folder slots.
        if (legacy && zones.some((z) => z.keyRangeLow <= low && z.keyRangeHigh >= high)) continue
        if (zones.length >= 2048) throw Error('Choose a smaller SF2 preset with up to 2,048 zones.')
        const id = s.get(53)
        check(id < shdr.count)
        const head = shdr(id)
        const type = word(head + 44)
        check([1, 2, 4, 8].includes(type))
        const amount = (op) => signed(s.get(op) ?? 0) + signed(p.get(op) ?? 0)
        const offset = (at, op, coarse) => long(head + at) + amount(op) + 32768 * amount(coarse)
        const start = offset(20, 0, 4),
          end = offset(24, 1, 12)
        const sampleRate = long(head + 36),
          frames = end - start
        check(start >= 0 && frames > 1 && end * 2 <= pcm.length && sampleRate >= 8000 && sampleRate <= 192000)
        if ((allocated += frames * 2) > 64 * 1024 ** 2)
          throw Error('Choose an SF2 preset with up to 64 MiB of sample data.')
        const root = s.get(58) ?? view.getUint8(head + 40)
        check(root <= 127)
        const loop = (s.get(54) ?? 0) & 1
        const loopStart = loop ? offset(28, 2, 45) - start : 0,
          loopEnd = loop ? offset(32, 3, 50) - start : 0
        check(!loop || (loopStart >= 0 && loopStart < loopEnd && loopEnd <= frames))
        // A stereo pair is normally addressed by two instrument zones.
        // Respect explicit pan, otherwise route the channel by shdr type.
        const channel = type === 4 ? -500 : type === 2 ? 500 : 0
        const pan = (s.has(17) ? signed(s.get(17)) : channel) + signed(p.get(17) ?? 0)
        const attenuation = Math.max(0, Math.min(1440, amount(48))) // centibels
        zones.push({
          velocityLow: min,
          velocityHigh: max,
          gain: 10 ** (-attenuation / 200),
          pan: Math.max(-1, Math.min(1, pan / 500)),
          midi: preset.program,
          keyRangeLow: low,
          keyRangeHigh: high,
          originalPitch: root * 100,
          coarseTune: amount(51),
          fineTune: amount(52) + view.getInt8(head + 41),
          sampleRate,
          loopStart,
          loopEnd,
          pcm: new Blob(
            [waveHeader(frames, sampleRate, 1), new Uint8Array(bytes, pcm.data + start * 2, frames * 2)],
            { type: 'audio/wav' },
          ),
        })
      }
    }
    check(zones.length)
    return { zones }
  }
  if (!choices.length) throw Error('Choose an SF2 bank with melodic presets.')
  return { choices, extract }
}
export async function openBank(file) {
  if (!file?.size || file.size > 128 * 1024 ** 2) throw Error('Choose an SF2 file up to 128 MiB.')
  const bytes = await file.arrayBuffer()
  return { ...tables(bytes), bytes }
}
