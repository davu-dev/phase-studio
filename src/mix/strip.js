import { secondsAt, ticksPerCycle } from '../studio/time.js'
import { cycleAt, timeAt } from '../strudel/clock.js'
import { valueAt } from './automation.js'

// Split every loop wrap and tempo change before interpolating in audio time.
// This also schedules interpolation on silent windows and sustained notes.
export function automationWindows(plan, from, until) {
  if (plan.mapped) {
    const spans = []
    for (const {output, range} of plan.windows(from,until)) {
      const seconds = tick => plan.secondsAt(output + tick - range.start)
      let start = range.start
      for (const {tick} of plan.grid.tempoMap) {
        if (tick >= range.end) break
        if (tick <= start) continue
        spans.push({start,end:tick,seconds})
        start = tick
      }
      spans.push({start,end:range.end,seconds})
    }
    return spans
  }
  if (!plan.dynamic) return Array.from(plan.windows(from,until), ({output,range}) => ({
    ...range, seconds: tick => secondsAt(output+tick-range.start,plan.bpm),
  }))
  const { offset, tempoHistory } = plan
  const cuts = [from, ...tempoHistory.map(p=>p.seconds-offset).filter(t=>t>from && t<until), until]
  const tick = t => cycleAt(t+offset,tempoHistory)*ticksPerCycle
  const seconds = n => timeAt(n/ticksPerCycle,tempoHistory)-offset
  return cuts.slice(1).map((t,i)=>({start:tick(cuts[i]),end:tick(t),seconds}))
}

export function scheduleLane(param, points, windows, origin) {
  for (const {start,end,seconds} of windows) {
    param.setValueAtTime(valueAt(points,start),Math.max(0,origin+seconds(start)))
    for (const p of points) {
      if (p.tick<=start) continue
      const t = Math.max(0,origin+seconds(Math.min(end,p.tick)))
      if (p.curve==='linear') param.linearRampToValueAtTime(valueAt(points,Math.min(end,p.tick)),t)
      else if (p.tick<=end) param.setValueAtTime(p.value,t)
      if (p.tick>=end) break
    }
  }
}

// High-band envelope controls a subtractive copy of the same band.
function sibilance(ctx,input,amount) {
  const band=ctx.createBiquadFilter()
  band.type='bandpass'
  band.frequency.value=6900
  band.Q.value=1.2
  const rectify=ctx.createWaveShaper()
  rectify.curve=Float32Array.of(1,1,0,1,1)
  const smooth=ctx.createBiquadFilter()
  smooth.frequency.value=36
  smooth.Q.value=-6
  const depth=ctx.createGain(), cut=ctx.createGain(), sum=ctx.createGain()
  cut.gain.value=0
  depth.gain.value=-amount
  input.connect(band).connect(rectify).connect(smooth).connect(depth).connect(cut.gain)
  band.connect(cut).connect(sum)
  input.connect(sum)
  return {out:sum,depth}
}

function stereoWidth(ctx,input) {
  const split=ctx.createChannelSplitter(2), merge=ctx.createChannelMerger(2)
  const gains=[]
  input.channelCount=2
  input.channelCountMode='explicit'
  input.connect(split)
  for (let i=0;i<2;i++) for (let j=0;j<2;j++) {
    const gain=ctx.createGain()
    split.connect(gain,i).connect(merge,0,j)
    gains.push({param:gain.gain,sign:i===j?1:-1})
  }
  return {merge,gains}
}

// Neutral strips use a direct path. Insert the stereo DSP only when needed,
// and preserve independent orbit pairs for multichannel exports.
export function channelRack(ctx, count, lanes=[]) {
  const input=ctx.createGain(), output=ctx.createGain()
  const params=new Map(),writing=new Map()
  const automated = name => writing.has(name) || lanes.some(l=>l.parameter===name)
  const bind = (name,param) => {
    if (!params.has(name)) params.set(name,[])
    params.get(name).push(param)
  }
  const level=ctx.createGain()
  bind('mixVolume',level.gain)
  level.connect(output)
  let shape, parts=[], exits=[]
  function update(row,initial) {
    const eq=!!row.eqGain, comp=!!row.compression, de=!!row.deEss
    const wide=(row.width??1)!==1, pan=!!row.pan||automated('mixPan'), filter=automated('mixFilter')
    const next=[eq,comp,de,wide,pan,filter,!!row.compressFirst].join()
    const build=shape!==next
    const write=(param,value)=>{
      if(initial||build) param.value=value
      else param.setTargetAtTime(value,ctx.currentTime,.008)
    }
    write(input.gain,10**((row.trim??0)/20))
    if(build) {
      shape=next
      input.disconnect()
      for(const exit of exits) exit.disconnect()
      exits=[]
      for(const key of ['mixPan','mixFilter']) params.delete(key)
      parts=[]
      if(!(eq||comp||de||wide||pan||filter)) input.connect(level)
      else {
        const split=count>2 ? ctx.createChannelSplitter(count) : null
        const merge=split ? ctx.createChannelMerger(count) : null
        if(split) { input.connect(split); merge.connect(level); exits.push(merge) }
        for(let i=0;i<count;i+=2) {
          let node=input
          if(split) {
            node=ctx.createChannelMerger(2)
            split.connect(node,i,0)
            split.connect(node,i+1,1)
          }
          const part={}
          const insert=nextNode=>{node=node.connect(nextNode);return node}
          if(de) { part.ess=sibilance(ctx,node,row.deEss); node=part.ess.out }
          const equalize=()=>{
            if(!eq) return
            part.eq=insert(ctx.createBiquadFilter())
            part.eq.type='peaking'
          }
          if(!row.compressFirst) equalize()
          if(comp) {
            part.comp=insert(ctx.createDynamicsCompressor())
            part.comp.ratio.value=4
            part.comp.attack.value=.005
            part.comp.release.value=.15
          }
          if(row.compressFirst) equalize()
          if(filter) bind('mixFilter',insert(ctx.createBiquadFilter()).frequency)
          if(wide) {
            part.width=stereoWidth(ctx,insert(ctx.createGain()))
            node=part.width.merge
          }
          if(pan) {
            part.pan=insert(ctx.createStereoPanner()).pan
            bind('mixPan',part.pan)
          }
          if(split) {
            insert(ctx.createChannelSplitter(2))
            node.connect(merge,0,i)
            node.connect(merge,1,i+1)
          } else { node.connect(level); exits.push(node) }
          parts.push(part)
        }
      }
    }
    for(const p of parts) {
      if(p.ess) write(p.ess.depth.gain,-row.deEss)
      if(p.eq) {write(p.eq.gain,row.eqGain);write(p.eq.frequency,row.eqHz??1200)}
      if(p.comp) write(p.comp.threshold,-row.compression*48)
      if(p.width) for(const {param,sign} of p.width.gains) write(param,(1+sign*row.width)/2)
      if(p.pan&&!automated('mixPan')) write(p.pan,row.pan??0)
    }
    return build
  }
  return {input,output,params,update,bind,automated,writing}
}

export function peakProbe(ctx,node) {
  if(typeof ctx.startRendering==='function') return
  // A mono downmix can hide clipping when left and right are out of phase.
  const split=ctx.createChannelSplitter(2)
  node.connect(split)
  const meters=[0,1].map(i=>{
    const meter=ctx.createAnalyser()
    meter.fftSize=4096
    split.connect(meter,i)
    return meter
  })
  const data=new Float32Array(4096)
  return side=>{
    let max=0
    for(const [index,meter] of meters.entries()) {
      if(side!=null && side!==index) continue
      meter.getFloatTimeDomainData(data)
      for(const s of data) max=Math.max(max,Math.abs(s))
    }
    return max
  }
}
