// Run with node scripts/strudel-reference.mjs --capture. The locked public
// resources never touch disk. No Phase resolver, engine or synth participates.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { chromium } from '@playwright/test'
import * as core from '@strudel/core'
import * as mini from '@strudel/mini'

// Keep numeric traces compact and diffable, one array per line.
const trace = x => json(x).replace(/\[\n([ \n\t\d.,\"_#A-Za-z+-]+)\n +\]/g, (_,body) =>
  '[' + body.trim().replace(/,\s*\n +/g,', ') + ']')
const directory = new URL('../tests/compat/', import.meta.url)
const json = x => JSON.stringify(x, null, 2) + '\n'
const digest = b => createHash('sha256').update(b).digest('hex')
const cdn = 'https://strudel.b-cdn.net/'

export async function verifiedResources(build, get = fetch) {
  const resources = new Map()
  const work = Object.entries(build.digests)
  async function verify() {
    while (work.length) {
      const [url, hash] = work.shift()
      const response = await get(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) })
      if (!response.ok) throw Error(url + ' HTTP ' + response.status)
      const bytes = Buffer.from(await response.arrayBuffer())
      if (digest(bytes) !== hash) throw Error('Reference digest drift at ' + url + ' (' + digest(bytes) + ')')
      resources.set(url, bytes)
    }
  }
  await Promise.all(Array.from({ length: 4 }, verify))
  return resources
}

function markers() {
  const n = 44100, b = Buffer.alloc(44 + n * 4)
  b.write('RIFF')
  b.write('WAVEfmt ', 8)
  b.write('data', 36)
  for (const [i,v] of [[4, b.length-8], [16,16], [24,n], [28,n*2], [40,n*4]]) b.writeUInt32LE(v, i)
  for (const [i,v] of [[20,1], [22,1], [32,2], [34,16]]) b.writeUInt16LE(v, i)
  for (let i = 0; i < n * 2; ++i) {
    const t = i/n, hz = [165, 220, 330, 440][Math.floor(2*t)]
    const level = 32767 * .5 * Math.sin(2*Math.PI*t*hz) * Math.min(1, t%.5*50, (.5-t%.5)*50)
    b.writeInt16LE(Math.sign(level) * Math.round(Math.abs(level)), 44+2*i)
  }
  return b
}

async function transforms() {
  // Query published Strudel (integrity in package-lock.json), then play
  // those inputs through the deployed sampler at both tempos.
  await core.evalScope(core, mini)
  core.setStringParser(text => mini.m(text, -1))
  const { s } = core
  const patterns = {
    bank: s('bd*4').bank('RolandTR909'), variant: s('bd:-1:0.4').bank('TR909'),
    chop: s('breaks165').chop(4), striate: s('x').striate(4), slice: s('x').slice(4,'3 1 0 2'),
    splice: s('x').splice(4,'3 1 0 2'), scrub: s('x').scrub('0.7:-2 0.1'),
    fit: s('x').fit(), loopAt: s('x').loopAt(2), reverse: s('x').speed(-1), zero: s('x').speed(0),
    nested: s('x').begin(.25).end(.75).chop(2).fit().rev(), cut: s('x*4').cut(0),
    loop: s('x').loop(1).loopb(.25).loope(.75), gate: s('x').begin(.25).end(.5).clip(1),
    envelope: s('x').adsr('.1:.2:.7:.3'), outside: s('x').begin(1.5),
  }
  return [.5,.75].flatMap(cps => Object.entries(patterns).map(([name,pat]) => ({
    cps, name, events: pat.queryArc(0,1,{_cps:cps,propagateExceptions:true}).filter(h=>h.hasOnset())
      .sort((a,b)=>a.whole.begin-b.whole.begin).map(h=>[h.whole.begin/cps,{...h.value,duration:h.duration/cps}]),
  })))
}

export async function captureReference(build, fixtures = {}) {
  const resources = await verifiedResources(build, fixtures.fetch)
  const marker = fixtures.marker ?? markers()
  const markerURL = build.site + '/marker.wav'
  const cases = fixtures.cases ?? await transforms()
  const prebake = [...resources.entries()].find(([url]) => url.endsWith('/prebake.mjs'))[1].toString()
  const defaults = [...prebake.matchAll(/samples\(`\$\{baseCDN\}\/(.+?\.json)`, `\$\{baseCDN\}\/(.+?\/)`/g)]
    .map(([,file,base]) => [cdn + file, cdn + base])
  const dirt = {}
  for (const [,path,key] of prebake.matchAll(/'(([a-z]+)\/[^']+\.wav)'/g)) (dirt[key] ??= []).push(path)
  if (defaults.length !== 6 || Object.keys(dirt).length !== 10) throw Error('Review changed defaults.')
  defaults.push([dirt, cdn + 'Dirt-Samples/'])
  const audio = Object.keys(build.digests).filter(url => /\.(wav|mp3)$/i.test(url))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    // Serve only verified bytes, including every transitive JS import.
    await page.route('**/*', route => {
      const url = route.request().url().replace(/%27$/, '')
      if (url === build.site + '/probe') return route.fulfill({ contentType:'text/html', body:'<body></body>' })
      if (url === markerURL) return route.fulfill({ contentType:'audio/wav', body:marker })
      if (!resources.has(url)) return route.abort()
      const contentType = build.modules.includes(url) ? 'application/javascript' : 'application/octet-stream'
      return route.fulfill({ contentType, headers:{ 'Access-Control-Allow-Origin':'*' }, body:resources.get(url) })
    })
    await page.goto(build.site + '/probe')
    const observations = await page.evaluate(async ({ entry, defaults, cdn, cases, audio, markerURL }) => {
      const { aj:info, ai:source, ar:trigger, aH:context, aG:samples, L:aliases, u:sounds, ak:getSound,
        a3:manifest, aD:reset } = await import(entry)
      for (const args of defaults) await samples(...args)
      await aliases(cdn + 'tidal-drum-machines-alias.json')
      const registry = Object.entries(sounds.get()).map(([name, {data}]) => {
        const map = data.samples
        return [name, !map ? data.type : Array.isArray(map) ? map.length : Object.keys(map).filter(k=>!k.startsWith('_'))]
      }).sort(([a],[b]) => a < b ? -1 : 1)
      const drums = ['bd','rolandtr909_bd','tr909_bd','tr909_hh','piano'].flatMap(s =>
        [0,4,-1].map(n => info({s,n,...(s==='piano' && {note:'a4'})},getSound(s).data.samples)))
      const chosen = [-3.5,-1,0,3,4,5.51].map(n=>info({s:'hh',n},['a','b','c','d']))
      const roots = [57,60,63,69,72].map(note=>info({s:'keys',note},{a3:['one'],a4:['two']}))
      await samples('github:tidalcycles/dirt-samples')
      const breaks = info({s:'breaks165'},getSound('breaks165').data.samples)
      const words = []
      for (const spec of ['shabda:bass:4,hihat:4,rimshot:2','shabda/speech:the_drum,forever','shabda/speech/fr-FR/m:magnifique'])
        words.push([spec,await manifest(spec)])
      await samples({'New Name':'first.wav'})
      await samples({new_name:'last.wav'})
      const collision = getSound('new_name').data.samples
      reset()
      const resetCount = Object.keys(sounds.get()).length
      const n=44100
      const ac = new OfflineAudioContext(1, n*6*cases.length, n)
      context(ac)
      const decoded = []
      for (const url of audio) {
        const buffer = await ac.decodeAudioData(await (await fetch(url)).arrayBuffer())
        let peak = 0
        for (const x of buffer.getChannelData(0)) peak = Math.max(peak, Math.abs(x))
        if (!peak) throw Error('Silent source ' + url)
        decoded.push([url,buffer.length,buffer.numberOfChannels,Math.round(1000*peak)])
      }
      const windows = []
      for (const event of [{begin:.25,end:.5},{speed:-1,begin:.25,end:.75},{unit:'c',speed:1.25,loop:1,loopBegin:.1,loopEnd:.4}]) {
        const {bufferSource:b,offset,bufferDuration,playbackDuration,sliceDuration}=await source({s:'markers',...event},[markerURL])
        const data=b.buffer.getChannelData(0)
        const markerHz=[0,.5,1,1.5].map(t=>{
          let first,last,count=0
          for(let i=Math.round((t+.02)*n);i<(t+.46)*n;i++) if(data[i-1]<0 && data[i]>=0) { if(!count++) first=i; last=i }
          return Math.round((count-1)*n/(last-first))
        })
        windows.push({event,offset,bufferDuration,playbackDuration,sliceDuration,rate:b.playbackRate.value,loop:b.loop,loopStart:b.loopStart,loopEnd:b.loopEnd,markerHz})
      }
      for (const [k,{events}] of cases.entries()) for (const [t,value] of events) {
        const handle = await trigger(k*6+t,value,()=>{},[markerURL])
        handle?.node.connect(ac.destination)
      }
      const pcm = (await ac.startRendering()).getChannelData(0)
      for(const [k,c] of cases.entries()) {
        c.zeroCrossings = []
        c.levels = Array.from({length:40},(_,i)=>{
          let peak=0, crossings=0
          for(let j=0;j<2205;j++) {
            const pos = k*6*n+i*4410+j
            peak=Math.max(peak,Math.abs(pcm[pos]))
            if (j && pcm[pos-1]<0 && pcm[pos]>=0) crossings++
          }
          c.zeroCrossings.push(crossings)
          return Math.round(peak*1000)
        })
      }
      return {registry,drums,chosen,roots,breaks,words,collision,resetCount,decoded,windows,cases}
    }, {entry:build.modules[0], defaults, cdn, markerURL, cases, audio})
    const lock = {...build, browser:browser.version(), markerSha256:digest(marker), observationsSha256:digest(trace(observations))}
    for(const key of ['markerSha256','observationsSha256'])
      if (build[key] && build[key] !== lock[key]) throw Error('Reference drift in ' + key)
    return { lock, observations }
  } finally { await browser.close() }
}

if (import.meta.main) {
  const file = new URL('reference.lock.json', directory)
  const build = JSON.parse(await readFile(file))
  if (process.argv.includes('--inventory')) {
    const { captureSurface } = await import('./strudel-surface.mjs')
    const resources = await verifiedResources({digests:{...build.digests,...build.surface.digests}})
    const data = json(await captureSurface(build, resources))
    if (process.argv.includes('--capture')) {
      await writeFile(new URL('surface.json',directory),data)
      build.surface.sha256 = digest(data)
      await writeFile(file,json(build))
    } else if (digest(data) !== build.surface.sha256) throw Error('Reference surface drift')
    console.log('Verified public surface', digest(data))
  } else {
    const { lock, observations } = await captureReference(build)
    if (process.argv.includes('--capture')) {
      await writeFile(new URL('sample-observations.json', directory), trace(observations))
      await writeFile(file, json(lock))
    }
    console.log('Verified', Object.keys(lock.digests).length, 'resources and', observations.registry.length, 'default names.')
  }
}
