import { expect, test } from '@playwright/test'
import { digest, frequency, lock, markers, reference, song } from './compat/sampleFixtures.mjs'
import { record } from './compat/probe.mjs'
import { decodeWav } from '../src/platform/media.js'

const setup = "samples({bd:'https://markers.test/one.wav', RolandTR909_bd:['a.wav','b.wav','c.wav','four.wav'], x:'one.wav', breaks165:'one.wav', keys:{a3:'a.wav',a4:'b.wav'}},'https://markers.test/')\n"
const wav = markers()
const variants = {
  'a.wav':markers([200,200,200,200]), 'b.wav':markers([300,300,300,300]),
  'c.wav':markers([400,400,400,400]), 'four.wav':markers([500,500,500,500]),
}
test.beforeEach(async ({page}) => {
  await page.route('https://markers.test/**', route => route.fulfill({
    body:variants[route.request().url().split('/').pop()] ?? wav,
    contentType:'audio/wav', headers:{'Access-Control-Allow-Origin':'*'},
  }))
  await page.goto('/')
  await page.locator('.cm-content').first().click()
  await page.evaluate(async () => {
    const {createSampleHost} = await import('/src/platform/sampleSources.js')
    window.sampleHost = createSampleHost({ask:()=>true})
    window.engine = await import('/src/engine.js')
  })
})

async function render(page, pattern, bpm = 120, range) {
  const b64 = await page.evaluate(async ({song,range})=>{
    const blob = await window.engine.renderSong(song,{sampleHost:window.sampleHost,range})
    const reader = new FileReader()
    reader.readAsDataURL(blob)
    return new Promise(resolve => { reader.onload = () => resolve(reader.result.split(',')[1]) })
  }, {song:song(setup+pattern,bpm),range})
  const {channelData:[pcm],sampleRate} = decodeWav(Buffer.from(b64,'base64'))
  return { pcm, hz:(t,len) => frequency(pcm,sampleRate,t,len) }
}

test('bank and chop change the actual source audio', async ({page})=>{
  const forward = await render(page,'s("breaks165")')
  const reversed = await render(page,'s("breaks165").speed(-1)')
  const order = r => [0,.5,1,1.5].map(t=>r.hz(t+.1))
  expect(order(forward)).toEqual(reference.windows[0].markerHz)
  expect(order(reversed)).toEqual(reference.windows[1].markerHz)
  expect(reversed.pcm.slice(0,2048)).not.toEqual(forward.pcm.slice(0,2048))
  for(const bpm of [120,180]) {
    for(const [pattern,expected] of [
      ['s("breaks165").chop(4)',[165,220,330,440]],
      ['s("x").striate(4)',[165,220,330,440]],
      ['s("x").slice(4,"3 1 0 2")',[440,220,165,330]],
      ['s("x").splice(4,"3 1 0 2")',[440,220,165,330].map(hz=>Math.round(hz*bpm/120))],
      ['s("x").begin(.25).end(.75).chop(2).fit().rev()',[330,220].map(hz=>Math.round(hz*bpm/240))],
    ]) {
      const mix = await render(page,pattern,bpm)
      expected.forEach((hz,i)=>{
        const t = (i+.67)*240/bpm/expected.length
        expect(Math.abs(mix.hz(t,.067)-hz),pattern+' at '+t).toBeLessThanOrEqual(1)
      })
    }
  }
  const kick = await render(page,'s("bd:-1 bd:4 bd:5 bd:6").bank("RolandTR909").clip(1)')
  expect(order(kick)).toEqual([500,200,300,400])
  const hits = await page.evaluate(()=>window.sampleHost.snapshot().sampleLocks.hits)
  expect(hits[0].assetId).toBe(digest(variants['four.wav']))
  const pitched = await render(page,'note("a3 eb4 e4 a4").s("keys").clip(1)')
  expect(order(pitched)).toEqual([200,283,225,300])
})

test('seek recovers a natural banked tail, a loop and the correct cut group across a section boundary', async ({page})=>{
  const range = {start:2400,end:3360}
  const tail = await render(page,'s("bd ~ ~ ~")',120,range)
  expect(tail.hz(.05)).toBe(330)
  const loop = await render(page,'s("x/3").loop(1).loopb(.25).loope(.75)',120,{start:0,end:11520})
  expect([.1,.6,1.1,1.6,2.1,3.6,4.1,5.6].map(t=>loop.hz(t))).toEqual([165,220,330,220,330,220,330,220])
  const resumed = await render(page,'s("x/3").loop(1).loopb(.25).loope(.75)',120,{start:7776,end:8400})
  expect(resumed.hz(.04)).toBe(330)
  const cut = await render(page,'s("x*4").cut(0)',120,range)
  expect(cut.hz(.05)).toBe(165)
})

test('live analyser hears each reversed marker and the trace keeps the played index', async ({page})=>{
  const result = await page.evaluate(async song=>{
    const {playSong,getAnalyser,getTick,getPerformanceTrace,stop} = window.engine
    try {
      await playSong(song,{sampleHost:window.sampleHost})
      const node = getAnalyser(), values = new Float32Array(node.fftSize)
      const readings = []
      for (const tick of [480,1440,2400,3360]) {
        while(getTick()<tick) await new Promise(resolve=>setTimeout(resolve,10))
        node.getFloatTimeDomainData(values)
        readings.push(Array.from(values))
      }
      return {readings,rate:node.context.sampleRate,trace:getPerformanceTrace(song.id)}
    } finally {stop()}
  },song(setup+'s("bd:-1").speed(-1)'))
  expect(result.readings.map(data=>frequency(data,result.rate,0,data.length/result.rate))).toEqual([440,330,220,165])
  expect(result.trace.events[0].sample).toMatchObject({selector:'bd',index:0,assetId:lock.markerSha256})
})

test('all 34 deployed sampler cases match measured levels and crossings at two tempos', async ({page,browser})=>{
  const actual = await page.evaluate(async cases=>{
    const {sampleVoice} = await import('/src/sampler/voice.js')
    const n = 44100
    const ctx = new OfflineAudioContext(1, 6*n*cases.length, n)
    const source = await ctx.decodeAudioData(await (await fetch('https://markers.test/one.wav')).arrayBuffer())
    const hit = {assetId:'marker', rootHz:220, targetHz:220, frames:source.length, sampleRate:n}
    const groups = new Map()
    for (const [k,c] of cases.entries()) {
      for (const [t,value] of c.events) {
        sampleVoice(ctx, source, hit, { value, start:k*6+t, duration:value.duration, groups })
          ?.output.connect(ctx.destination)
      }
    }
    const pcm = (await ctx.startRendering()).getChannelData(0)
    return cases.map((c,k) => Array.from({length:40}, (_,i) => {
      let peak = 0, crossings = 0
      for (let j=0; j<2205; j++) {
        const pos = k*6*n+i*4410+j
        peak = Math.max(peak,Math.abs(pcm[pos]))
        if (j && pcm[pos-1] < 0 && pcm[pos] >= 0) crossings++
      }
      return [Math.round(peak*1000),crossings]
    }))
  },reference.cases)
  const differences = []
  reference.cases.forEach(({name,cps,levels,zeroCrossings},i) => actual[i].forEach(([level,crossings],j)=>{
    if (Math.abs(level-levels[j])>5 || Math.abs(crossings-zeroCrossings[j])>1)
      differences.push([name,cps,j,level,levels[j],crossings,zeroCrossings[j]])
  }))
  for (const [i,{name,cps}] of reference.cases.entries()) {
    const levels = actual[i].map(([level])=>level)
    const crossings = actual[i].map(([,count])=>count)
    await record(test.info(),browser,'marker:'+name+'@'+cps,{levels,crossings},{rate:44100})
  }
  expect(differences).toEqual([])
})

test('a completed short choke still silences the older tail on seek', async ({page})=>{
  await expect(render(page,'s("x x ~ ~").cut(0).end("1 .1 1 1")',120,{start:2400,end:3360}))
    .rejects.toThrow(/Silent mix/)
})

test('cut zero and stackCut fade prior voices in ten milliseconds and preserve same-onset chords', async ({page})=>{
  const result = await page.evaluate(async ()=>{
    const {sampleVoice} = await import('/src/sampler/voice.js')
    const ctx = new OfflineAudioContext(1,44100,44100)
    const groups = new Map()
    const source = ctx.createBuffer(1,44100,44100)
    source.getChannelData(0).fill(.125)
    for (const [start,value] of [[0,{cut:0}],[.2,{cut:0}],[.4,{scut:1}],[.4,{scut:1}],[.6,{scut:1}]]) {
      const hit = {assetId:'a', rootHz:220, frames:44100, sampleRate:44100}
      sampleVoice(ctx, source, hit, {start, groups, value})?.output.connect(ctx.destination)
    }
    const data = (await ctx.startRendering()).getChannelData(0)
    return [.1,.205,.212,.45,.605,.612].map(t=>Math.round(800*data[Math.round(t*44100)]))
  })
  ;[100,150,100,300,300,200].forEach((level,i)=>expect(Math.abs(result[i]-level)).toBeLessThan(2))
})

test('a late Arrange handoff recovers the reversed source at its musical offset after a short step', async ({page})=>{
  const result = await page.evaluate(async ({original,candidate})=>{
    const {playSong,getTick,getActiveEvents,getAnalyser,stop} = window.engine
    const {createSampleHost} = await import('/src/platform/sampleSources.js')
    const sampleHost = createSampleHost({ask:()=>true,fetch:async (...args)=>{
      await new Promise(resolve=>setTimeout(resolve,300))
      return fetch(...args)
    }})
    for (const set of [original,candidate]) {
      set.mode = 'arrange'
      set.clips = [{id:'clip',patternId:'p',trackId:'bus',start:0,offset:0,length:7680}]
    }
    try {
      await playSong(original,{sampleHost})
      await playSong(candidate,{sampleHost})
      const tick = getTick()
      while (getTick()<Math.max(2400,tick+260)) await new Promise(resolve=>setTimeout(resolve,12))
      const node = getAnalyser(), values = new Float32Array(node.fftSize)
      node.getFloatTimeDomainData(values)
      const event = getActiveEvents().find(e=>e.sample)
      return {tick,now:getTick(),rate:node.context.sampleRate,values:Array.from(values),elapsed:event?.elapsed}
    } finally {stop()}
  },{original:song('s("hh")'),candidate:song(setup+'s("bd ~ ~ ~ ~ ~ ~ ~").speed(-.5)')})
  expect(result.tick).toBeGreaterThan(480)
  expect(result.elapsed).toBeCloseTo(result.tick/1920,2)
  expect(frequency(result.values,result.rate,0,result.values.length/result.rate)).toBe(165)
})

test('a new Live sample pack loads before handoff and starts on its next onset', async ({page})=>{
  const result = await page.evaluate(async ({original,candidate})=>{
    const {playSong,getTick,getActiveEvents,stop} = window.engine
    const {createSampleHost} = await import('/src/platform/sampleSources.js')
    const sampleHost = createSampleHost({ask:()=>true,fetch:async (...args)=>{
      await new Promise(resolve=>setTimeout(resolve,300))
      return fetch(...args)
    }})
    try {
      await playSong(original,{sampleHost})
      await playSong(candidate,{sampleHost})
      while (getTick()<2400) await new Promise(resolve=>setTimeout(resolve,12))
      const before = getActiveEvents().some(e=>e.sample)
      while (getTick()<4000) await new Promise(resolve=>setTimeout(resolve,12))
      const event = getActiveEvents().find(e=>e.sample)
      return {before,tick:event?.tick,assetId:event?.sample.assetId}
    } finally {stop()}
  },{original:song('s("hh")'),candidate:song(setup+'s("bd ~ ~ ~ ~ ~ ~ ~").speed(-.5)')})
  expect(result).toEqual({before:false,tick:3840,assetId:lock.markerSha256})
})

test('local WAV transforms operate on edited frames and retain pad tuning', async ({page})=>{
  const result = await page.evaluate(async song=>{
    const {newInstrument,sliceZones} = await import('/src/sampler/instrument.js')
    const {decodeWav,ingestWav} = await import('/src/platform/media.js')
    const bytes = new Uint8Array(await (await fetch('https://markers.test/one.wav')).arrayBuffer())
    const {asset} = await ingestWav(bytes,'Four windows.wav')
    const p = newInstrument(asset,'Voice','voice',220,'v')
    p.zones = sliceZones(p,4,[])
    p.trimFrames = {start:22050,end:66150}
    p.reverse = true
    p.fineCents = 100
    const blob = await window.engine.renderSong({...song,assets:[asset],instruments:[p]}, {readAsset:()=>bytes})
    const data = decodeWav(new Uint8Array(await blob.arrayBuffer())).channelData[0]
    return [.1,.6,1.1,1.6].map(t=>Array.from(data.slice(Math.round(t*44100),Math.round((t+.15)*44100))))
  },song('s("voice voice voice_4 voice_1").speed("-1 -1 1 1").begin("0 .5 0 0").n(3).clip(1)'))
  expect(result.map(data=>frequency(data,44100,0,.15))).toEqual([220,330,440,165].map(hz=>Math.round(hz*2**(1/12))))
})

test('pack selection is opt-in and identifies the exact Phase names it overrides', async ({page})=>{
  await page.route('https://maps.test/kit.json',route=>route.fulfill({
    json:{piano:'p.wav', TR909_bd:'k.wav', custom:'c.wav'}, headers:{'Access-Control-Allow-Origin':'*'},
  }))
  const button = name => page.getByRole('button',{name,exact:true})
  await button('Sample library').click()
  await button('Packs').click()
  await expect(page.getByLabel(/Use Strudel samples/)).not.toBeChecked()
  await page.getByLabel('Sample source').fill('https://maps.test/kit.json')
  await button('Load').click()
  await button('Allow origin').click()
  await page.getByText('Pack sounds override 2 matching Phase names').click()
  await expect(page.getByText('piano, tr909_bd')).toBeVisible()
})

test('actual pack gain and velocity multiply once, including the default and a sustained release', async ({page})=>{
  const mix = await render(page,'s("bd bd:0:0.4 bd bd").vel("1 .5 0 1").clip(.5).rel(.1)')
  const peak = start => mix.pcm.slice(Math.round(start*44100),Math.round((start+.04)*44100))
    .reduce((a,b)=>Math.max(a,Math.abs(b)),0)
  expect(peak(.6)/peak(.1)).toBeCloseTo(.25,2)
  expect(peak(1.1)).toBe(0)
  expect(peak(.28)/peak(.1)).toBeGreaterThan(.45)
  expect(peak(.28)/peak(.1)).toBeLessThan(.9)
  expect(peak(.4)).toBe(0)
})

test('an Arrange loop re-enters the held source at the loop start on every pass', async ({page})=>{
  const result = await page.evaluate(async song=>{
    const {playSong, getTick, getAnalyser, getPerformanceTrace, stop} = window.engine
    const clips = [{id:'clip',patternId:'p',trackId:'bus',start:0,offset:0,length:7680}]
    try {
      await playSong({...song,mode:'arrange',clips,loop:{start:960,end:1920}}, {sampleHost:window.sampleHost})
      const node = getAnalyser(), data = new Float32Array(node.fftSize)
      const readings = []
      for(let pass=0; pass<3; pass++) {
        while (getPerformanceTrace(song.id)?.pass !== pass || getTick()<1440)
          await new Promise(resolve=>setTimeout(resolve,8))
        node.getFloatTimeDomainData(data)
        readings.push(Array.from(data))
      }
      return {readings,rate:node.context.sampleRate}
    } finally {stop()}
  },song(setup+'s("bd/2").loop(1).cut(0)'))
  expect(result.readings.map(data=>frequency(data,result.rate,0,data.length/result.rate))).toEqual([220,220,220])
})

test('skipped hits leave the same audible tail on a seek as during uninterrupted playback', async ({page})=>{
  for (const control of ['gain("1 0 1 1")','begin("0 1.5 0 0")','speed("1 0 1 1")']) {
    const source = 's("x x ~ ~").cut(0).'+control
    const whole = await render(page,source)
    const resumed = await render(page,source,120,{start:1440,end:1920})
    expect([whole.hz(.79),resumed.hz(.04)],control).toEqual([220,220])
  }
})

test('a completed placement on a second track retains its choke on seek without loading unrelated hits', async ({page})=>{
  const requests = []
  page.on('request',r=>{ if (r.url().startsWith('https://markers.test/')) requests.push(r.url()) })
  const result = await page.evaluate(async song=>{
    const {decodeWav} = await import('/src/platform/media.js')
    const options = {sampleHost:window.sampleHost}
    const clip = (id,trackId,start,length) => ({id,patternId:'p',trackId,start,length,offset:0})
    song.mode = 'arrange'
    song.tracks.push({id:'other',volume:1})
    song.clips = [clip('A','bus',0,3840),clip('B','other',960,240)]
    const full = await window.engine.renderSong(song,options)
    const data = decodeWav(new Uint8Array(await full.arrayBuffer())).channelData[0]
    song.patterns.push({...song.patterns[0],id:'unused',source:'s("keys").cut(1)'})
    song.clips.push({...clip('C','other',1000,200),patternId:'unused'})
    let failure
    try {
      await window.engine.renderSong(song,{...options,range:{start:1440,end:1920}})
    } catch(e) { failure=e.message }
    return {audible:data.slice(5000,10000).some(v=>Math.abs(v)>.1),silent:data.slice(33075).every(v=>!v),failure}
  },song(setup+'s("x").cut(0)'))
  expect(result).toEqual({audible:true,silent:true,failure:expect.stringMatching(/Silent mix/)})
  expect(requests).toEqual(['https://markers.test/one.wav'])
})

test('live active events retire at the audible end of the cut fade', async ({page})=>{
  const result = await page.evaluate(async song=>{
    const {playSong,getTick,getAnalyser,getActiveEvents,stop} = window.engine
    try {
      await playSong(song,{sampleHost:window.sampleHost})
      while(getTick()<2500) await new Promise(resolve=>setTimeout(resolve,10))
      const node = getAnalyser(), values = new Float32Array(node.fftSize)
      node.getFloatTimeDomainData(values)
      return {ticks:getActiveEvents().map(e=>e.tick), audible:values.some(x=>Math.abs(x)>.005)}
    } finally {stop()}
  },song(setup+'s("x*4").cut(0).speed(.25)'))
  expect(result).toEqual({ticks:[1920],audible:true})
})

test('seek 6.25 ms after a short retrigger preserves the last 3.75 ms of the choke fade', async ({page})=>{
  const range = {start:972,end:1440}
  const durations = await page.evaluate(async ({song,range,setup})=>{
    const {decodeWav} = await import('/src/platform/media.js')
    const clip = (id,trackId,start,length) => ({id,patternId:'p',trackId,start,length,offset:0})
    song.mode = 'arrange'
    song.tracks.push({id:'other',volume:1})
    song.clips = [clip('A','bus',0,3840),clip('B','other',960,10)]
    const duration = async () => {
      const wav = await window.engine.renderSong(song,{sampleHost:window.sampleHost,range})
      const {channelData:[pcm],sampleRate} = decodeWav(new Uint8Array(await wav.arrayBuffer()))
      // Ignore the sub-0.02% filter tail.
      const audible = x => Math.abs(x) > .0002
      return (pcm.findLastIndex(audible) - pcm.findIndex(audible) + 1) / sampleRate
    }
    const acrossClips = await duration()
    song.clips.pop()
    song.patterns[0].source = setup+'s("x x ~ ~").cut(0).begin("0 .999 0 0")'
    const insideClip = await duration()
    song.patterns[0].source = setup+'stack(s("x ~ ~ ~"),s("x ~ ~ ~"),s("~ x ~ ~").begin(.999)).stackCut(0)'
    return [acrossClips,insideClip,await duration()]
  },{song:song(setup+'s("x").cut(0)'),range,setup})
  for (const duration of durations) expect(duration).toBeCloseTo(.00375,4)
})

test('a matching Sound Lab patch overrides the pack on playback and bounce', async ({page})=>{
  const input=song("samples({gm_trumpet:{a4:'https://markers.test/one.wav'}})\nnote(69).s('gm_trumpet')")
  const result=await page.evaluate(async input=>{
    const {newPatch}=await import('/src/synth.js')
    const {playSong,stop,renderSong,getActiveEvents}=window.engine
    const patch={...newPatch('My horn'),slug:'gm_trumpet',id:'custom'}
    const opts={sampleHost:window.sampleHost}
    const traces=[]
    for (const set of [input,{...input,patches:[patch]}]) {
      let packed
      try {
        await playSong(set,opts)
        const deadline=performance.now()+1500
        while (!getActiveEvents().length && performance.now()<deadline)
          await new Promise(resolve=>setTimeout(resolve,20))
        const [active]=getActiveEvents()
        packed=Boolean(active.sample)
      } finally {stop()}
      const blob=await renderSong(set,opts)
      const {decodeWav}=await import('/src/platform/media.js')
      const {channelData:[left]}=decodeWav(new Uint8Array(await blob.arrayBuffer()))
      traces.push({packed,pcm:[...left.slice(0,10000)]})
    }
    return traces
  },input)
  expect(result.map(t=>t.packed)).toEqual([true,false])
  expect(frequency(result[0].pcm,44100,.1)).toBe(165)
  expect(frequency(result[1].pcm,44100,.1)).not.toBe(165)
  expect(result[1].pcm.some(x=>Math.abs(x)>.1)).toBe(true)
})
