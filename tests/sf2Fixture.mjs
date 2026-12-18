// Original test bank. One quiet zone, two linked channels and a shorter
// accent, sharing key 69 and MIDI velocity 64. No third-party sample data.
export function layeredBank() {
  function chunk(id, ...parts) {
    const data = Buffer.concat(parts), header = Buffer.alloc(8)
    header.write(id)
    header.writeUInt32LE(data.length, 4)
    return Buffer.concat([header, data])
  }
  function rows(stride, ...records) {
    const data = Buffer.alloc(stride * records.length)
    records.forEach((record, index) => {
      for (const [offset, value] of Object.entries(record)) {
        const pos = stride * index + Number(offset)
        if (typeof value === 'string') data.write(value, pos)
        else data.writeUInt16LE(value & 65535, pos)
      }
    })
    return data
  }
  function zones(prefix, lists) {
    const gens = [], bags = []
    for (const list of lists) {
      bags.push({ 0: gens.length })
      for (const [op, value] of list) gens.push({ 0: op, 2: value })
    }
    return [
      chunk(prefix + 'bag', rows(4, ...bags, { 0: gens.length })),
      chunk(prefix + 'gen', rows(4, ...gens, {})),
    ]
  }
  const hz = [200, 400, 600, 500]
  const rate = 44100, size = rate / 10
  const pcm = new Int16Array(size * hz.length)
  const headers = hz.map((frequency, i) => {
    const offset = size * i
    for (let f = 0; f < size; f++)
      pcm[offset + f] = Math.round(4096 * Math.sin(2 * Math.PI * frequency * f / rate))
    return {
      0: 'tone', 20: offset, 24: offset + size, 28: offset, 32: offset + size, 36: rate, 40: 69,
      42: [0, 2, 1, 0][i], 44: [1, 4, 2, 1][i],
    }
  })
  const range = (lo, hi) => lo + hi * 256
  return chunk('RIFF', Buffer.from('sfbk'),
    chunk('LIST', Buffer.from('sdta'), chunk('smpl', Buffer.from(pcm.buffer))),
    chunk('LIST', Buffer.from('pdta'),
      chunk('phdr', rows(38, { 0:'Stack' }, { 0:'EOP', 24:2 })),
      ...zones('p', [[[48, 10]], [[43, range(50, 80)], [44, range(1, 120)], [41, 0]]]),
      chunk('inst', rows(22, { 0:'Tone' }, { 0:'EOI', 20:5 })),
      ...zones('i', [
        [[54, 1]],
        [[43, range(45, 72)], [44, range(0, 64)], [53, 0]],
        [[43, range(60, 81)], [44, range(64, 127)], [53, 1]],
        [[43, range(60, 81)], [44, range(64, 127)], [48, 60], [53, 2]],
        [[43, range(67, 78)], [44, range(64, 127)], [17, -250], [51, 12], [54, 0], [53, 3]],
      ]),
      chunk('shdr', rows(46, ...headers, { 0:'EOS' })),
    ),
  )
}
