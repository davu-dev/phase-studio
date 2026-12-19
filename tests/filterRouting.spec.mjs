import { test,expect } from '@playwright/test'

// Inspect the native graph's PCM, independent of selected labels and plots.
test.beforeEach(async ({page})=>{
  await page.goto('/')
  await page.evaluate(async ()=>{
    const { createSynth,newPatch } = await import('/src/synth.js')
    const { newDesign,effect,modEnvelopes } = await import('/src/workshop/model.js')
    const data = newPatch('Routing')
    const a = { ...data.oscA,level:.8,position:0,voices:1 }
    const off = {...a,enabled:false}
    const f2 = { ...effect('highpass',1), frequency:1400, Q:.2 }
    const patch = {
      ...data,oscA:a,oscB:off,attack:.001,decay:.001,sustain:1,release:.32,volume:1,delay:0,reverb:0,
      cutoff:70,resonance:0,envAmount:0,drive:0,width:0,lfoAmount:0,
      design:{...newDesign(),rack:[f2]},
    }
    const rate = 44100
    const context = () => new OfflineAudioContext(2,rate,rate)
    async function render(fields={},gate=.5) {
      const ctx=context()
      const p={...patch,...fields}
      createSynth(ctx,ctx.destination,[p]).trigger({s:p.slug,note:69},0,gate,.5)
      return (await ctx.startRendering()).getChannelData(0)
    }
    const rms=(samples,t=.1,span=.05)=>{
      const block=samples.slice(Math.round(t*rate),Math.round((t+span)*rate))
      return Math.sqrt(block.reduce((s,v)=>s+v*v,0)/block.length)
    }
    window.routing={a,off,f2,patch,render,rms,context,rate,createSynth,newDesign,modEnvelopes}
  })
})

test('serial, individual filters, parallel and dry sends act on each source separately',async({page})=>{
  const output=await page.evaluate(async()=>{
    const {a,off,f2,patch,render,rms}=window.routing
    const audio={}
    for (const route of ['serial','filter1','filter2','parallel','bypass'])
      audio[route]=await render({oscA:{...a,route}})
    const legacy=await render()
    const noise=await render({oscA:off,noiseEnabled:true,noiseColor:'white',noiseLevel:.5,noiseRoute:'bypass'})
    const filteredNoise=await render({oscA:off,noiseEnabled:true,noiseColor:'white',noiseLevel:.5,noiseRoute:'filter1'})
    const sub=await render({oscA:off,subEnabled:true,subLevel:.5,subRoute:'bypass'})
    const filteredSub=await render({oscA:off,subEnabled:true,subLevel:.5,subRoute:'filter2'})
    const dual=await render({oscC:{...a,route:'filter1'},oscD:{...a,route:'filter2'},oscA:off})
    const inactive=await render({oscA:{...a,route:'parallel'},design:{...patch.design,rack:[{...f2,enabled:false}]}})
    return {
      levels:Object.fromEntries(Object.entries(audio).map(([k,v])=>[k,rms(v)])),
      serialError:rms(legacy.map((v,i)=>v-audio.serial[i])),
      parallelError:rms(audio.parallel.map((v,i)=>v-.5*(audio.filter1[i]+audio.filter2[i]))),
      dualError:rms(dual.map((v,i)=>v-audio.filter1[i]-audio.filter2[i])),
      bypassError:rms(inactive.map((v,i)=>v-.5*(audio.filter1[i]+audio.bypass[i]))),
      noiseRatio:rms(noise)/rms(filteredNoise),subRatio:rms(sub)/rms(filteredSub),
    }
  })
  const {serial,filter1,filter2,bypass}=output.levels
  expect(bypass).toBeGreaterThan(filter2*5)
  expect(filter2).toBeGreaterThan(filter1*2)
  expect(filter1).toBeGreaterThan(serial*5)
  expect(output.noiseRatio).toBeGreaterThan(4)
  expect(output.subRatio).toBeGreaterThan(4)
  for(const key of ['serialError','parallelError','dualError','bypassError']) expect(output[key],key).toBeLessThan(.00001)
})

test('held notes change paths, insert type and bypass without retriggering the oscillator',async({page})=>{
  const offline=await page.evaluate(()=>typeof OfflineAudioContext.prototype.suspend==='function')
  if(!offline) await page.locator('.cm-content').click()
  const result=await page.evaluate(async offline=>{
    const {a,f2,patch,context,createSynth,rms}=window.routing
    const edits=[
      [.14,'bypass', f2],
      [.32,'filter2', f2],
      [.5,'filter2',{...f2,type:'lowpass',frequency:12000}],
      [.68,'filter1',{...f2,enabled:false}],
    ]
    const next=(route,fx)=>({...patch,oscA:{...a,route},design:{...patch.design,rack:[fx]}})
    // Firefox has no OfflineAudioContext.suspend. Measure the same five
    // states of one live voice upstream of a muted monitor instead.
    if(!offline){
      const ctx=new AudioContext()
      try {
        await ctx.resume()
        const meter=ctx.createAnalyser(), mute=ctx.createGain()
        meter.fftSize=2048
        mute.gain.value=0
        meter.connect(mute).connect(ctx.destination)
        const voice=createSynth(ctx,meter).trigger({note:69},ctx.currentTime,.2,.5,patch)
        const sample=async()=>{
          const at=ctx.currentTime+.16
          while(ctx.currentTime<at)await new Promise(resolve=>setTimeout(resolve,15))
          const data=new Float32Array(meter.fftSize)
          meter.getFloatTimeDomainData(data)
          return Math.sqrt(data.reduce((sum,x)=>sum+x*x,0)/data.length)
        }
        const levels=[await sample()]
        for(const [,route,fx] of edits){
          voice.update(next(route,fx))
          levels.push(await sample())
        }
        return levels
      } finally {await ctx.close()}
    }
    const ctx=context()
    const voice=createSynth(ctx,ctx.destination).trigger({note:69},0,.2,.5,patch)
    const suspended=edits.map(([at])=>ctx.suspend(at))
    const audio=ctx.startRendering()
    for(const [i,[,route,fx]] of edits.entries()) {
      await suspended[i]
      voice.update(next(route,fx))
      await ctx.resume()
    }
    const samples=(await audio).getChannelData(0)
    return [.06,.22,.4,.58,.76].map(t=>rms(samples,t))
  },offline)
  const [serial,dry,highpass,lowpass,first]=result
  expect(dry).toBeGreaterThan(.05)
  expect(serial).toBeLessThan(dry*.01)
  expect(highpass).toBeLessThan(dry*.15)
  expect(lowpass).toBeGreaterThan(dry*.9)
  expect(first).toBeLessThan(dry*.05)
})

test('ENV 2 and ENV 3 independently shape onset and release without replacing the amp contour',async({page})=>{
  const result=await page.evaluate(async()=>{
    const {a,render,rms,newDesign}=window.routing
    const env2={attack:.001,decay:.001,sustain:1,release:.02}
    const env3={attack:.3,decay:.001,sustain:1,release:.8}
    const listen=async source=>{
      const design={...newDesign(),envelopes:[env2,env3],routes:source?[{source,target:'level',amount:-.8}]:[]}
      const samples=await render({design,oscA:{...a,route:'bypass'}},.4)
      return [.03,.325,.45,.8].map(t=>rms(samples,t))
    }
    return Promise.all([listen(),listen('env2'),listen('env3')])
  })
  const [base,fast,slow]=result
  expect(fast[0]/base[0]).toBeCloseTo(.2,2)
  expect(slow[0]/base[0]).toBeGreaterThan(.75)
  expect(slow[1]/base[1]).toBeCloseTo(.2,2)
  expect(fast[2]/base[2]).toBeCloseTo(1,2)
  expect(slow[2]/base[2]).toBeLessThan(.6)
  expect(slow[3]).toBe(0)
})

test('copied synth layers retain filter sends, and sampler voices read the independent banks',async({page})=>{
  const result=await page.evaluate(async()=>{
    const { context, patch, a, f2, render, rate, rms, newDesign }=window.routing
    const { layer }=await import('/src/workshop/layers.js')
    const { newInstrument }=await import('/src/sampler/instrument.js')
    const { sampleVoice }=await import('/src/sampler/voice.js')
    const nested=async route=>{
      const {design,...synth}=patch
      const row=layer('Layer',{synth:{...synth,oscA:{...a,route}},rack:[f2]})
      return rms(await render({cutoff:18000,design:{...newDesign(),layers:[row]}}))
    }
    const sampler=async source=>{
      const ctx=context()
      const input=ctx.createBuffer(1,rate,rate)
      const data=input.getChannelData(0)
      for(let i=0;i<rate;i++)data[i]=.5*Math.sin(2*Math.PI*i*220/rate)
      const instrument=newInstrument({id:'a',frames:rate,sampleRate:rate},'Voice','voice',220,'b')
      const design={...newDesign(),routes:[{source,target:'level',amount:-1}],envelopes:[
        {attack:.01,decay:.01,sustain:1,release:.1},
        {attack:2,decay:.01,sustain:1,release:.5},
      ]}
      sampleVoice(ctx,input,{...instrument,design},{value:{note:57},start:0,duration:.7}).output.connect(ctx.destination)
      return rms((await ctx.startRendering()).getChannelData(0))
    }
    return Promise.all([nested('serial'),nested('bypass'),sampler('env2'),sampler('env3')])
  })
  expect(result[1]).toBeGreaterThan(result[0]*10)
  expect(result[2]).toBeLessThan(.0001)
  expect(result[3]).toBeGreaterThan(.01)
})

test('Live playback and offline resampling compile the same routed synth patch',async({page})=>{
  const result=await page.evaluate(async()=>{
    const {patch,a,rate}=window.routing
    const {createStrudelSet,newFile}=await import('/src/project.js')
    const {playSong,stop}=await import('/src/engine.js')
    const {renderSample}=await import('/src/resample/render.js')
    const {decodeWav}=await import('/src/platform/media.js')
    const song=createStrudelSet('Listen',[newFile('Routed','note("a4").s("routing")')])
    const peak=async route=>{
      song.patches=[{...patch,oscA:{...a,route}}]
      const audio=decodeWav(await renderSample(song,{range:{start:0,end:1920}}))
      return Math.max(...audio.channelData[0].slice(0,rate/4))
    }
    const dry=await peak('bypass'),serial=await peak('serial')
    song.patches=[{...patch,oscA:{...a,route:'parallel'}}]
    const filters=[]
    const proto=BaseAudioContext.prototype
    const create=proto.createBiquadFilter
    proto.createBiquadFilter=function(){
      const node=create.call(this)
      filters.push(node)
      return node
    }
    try {
      await playSong(song)
      return {dry,serial,first:filters.filter(n=>n.type==='lowpass' && n.frequency.value===70).length,
        second:filters.some(n=>n.type==='highpass' && n.frequency.value===1400)}
    } finally {
      stop()
      proto.createBiquadFilter=create
    }
  })
  expect(result.dry).toBeGreaterThan(.005)
  expect(result.dry).toBeGreaterThan(20*result.serial)
  expect(result.first).toBeGreaterThanOrEqual(2)
  expect(result.second).toBe(true)
})
