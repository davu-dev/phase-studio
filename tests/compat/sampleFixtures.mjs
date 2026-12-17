import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const json = file => JSON.parse(readFileSync(new URL(file, import.meta.url)))
export const reference = json('sample-observations.json')
export const lock = json('reference.lock.json')
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Same original mono PCM used to capture the deployed sampler in Task 13.
export function markers(tones = [165, 220, 330, 440]) {
  const n = 44100, b = Buffer.alloc(44 + n * 4)
  b.write('RIFF')
  b.write('WAVEfmt ', 8)
  b.write('data', 36)
  for (const [i,v] of [[4, b.length-8], [16,16], [24,n], [28,n*2], [40,n*4]]) b.writeUInt32LE(v, i)
  for (const [i,v] of [[20,1], [22,1], [32,2], [34,16]]) b.writeUInt16LE(v, i)
  for (let i = 0; i < n * 2; ++i) {
    const t = i/n, hz = tones[Math.floor(2*t)]
    const level = 32767 * .5 * Math.sin(2*Math.PI*t*hz) * Math.min(1, t%.5*50, (.5-t%.5)*50)
    b.writeInt16LE(Math.sign(level) * Math.round(Math.abs(level)), 44+2*i)
  }
  return b
}

export function song(source, bpm = 120) {
  return {
    id:'test', mode:'live', bpm, loopCycles:1, tracks:[{id:'bus',volume:1}],
    patterns:[{id:'p', homeTrackId:'bus', kind:'code', name:'markers', source}],
  }
}

export function frequency(data, rate, start, seconds = .1) {
  const crossings = []
  for (let i = Math.round(start*rate); i < (start+seconds)*rate; i++)
    if (data[i-1] < 0 && data[i] >= 0) crossings.push(i)
  return Math.round((crossings.length-1) * rate / (crossings.at(-1)-crossings[0]))
}
