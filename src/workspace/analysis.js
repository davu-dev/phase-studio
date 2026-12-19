import { clamp } from '../project.js'

const noteNames = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B']
const drums = { bd:'Kick', sd:'Snare', hh:'Hi-hat', oh:'Open hat', cp:'Clap', rim:'Rim' }

export function levels(samples) {
  let peak = 0, power = 0
  for (const v of samples) {
    peak = Math.max(peak, Math.abs(v))
    power += v*v
  }
  const db = v => v > 0 ? (20*Math.log10(v)).toFixed(1) : '−∞'
  return 'Peak ' + db(peak) + ' dBFS · RMS ' + db(Math.sqrt(power/samples.length)) + ' dBFS'
}

// The analyser returns FFT bins in Hz, not log-scaled pixels. Aggregate peak
// bins so narrow tones survive at the upper end of the logarithmic axis.
export function spectrum(ctx,w,h,analyser,bins,gradient) {
  const width = Math.max(1,w-53), y = h-21
  const nyquist = (analyser?.context.sampleRate ?? 44100) / 2
  const high = Math.min(nyquist,20000)
  const x = hz => 34+Math.log(hz/20)/Math.log(high/20)*width
  ctx.font = '10px monospace'
  ctx.fillStyle = '#9ab0be'
  ctx.lineWidth = 1
  ctx.strokeStyle = '#31414c'
  ctx.beginPath()
  ctx.textAlign = 'center'
  for (const hz of (w<520 ? [20,100,1000,10000] : [20,50,100,200,500,1000,2000,5000,10000,20000])) {
    if (hz>high) continue
    ctx.fillText(hz<1000 ? hz : hz/1000+'k',x(hz),h-6)
    ctx.moveTo(x(hz),5)
    ctx.lineTo(x(hz),y)
  }
  ctx.textAlign = 'right'
  for(let db=0;db<=100;db+=h<130?50:20) {
    const at = 10+(y-10)*db/100
    ctx.fillText(String(-db),28,at+3)
    ctx.moveTo(32,at)
    ctx.lineTo(w-8,at)
  }
  ctx.stroke()
  if (!analyser) return
  analyser.getFloatFrequencyData(bins)
  ctx.fillStyle = gradient
  const bars = Math.min(160,Math.max(8,Math.floor(width/3)))
  const bin = i => Math.min(bins.length-1,Math.floor(20*(high/20)**(i/bars)/nyquist*bins.length))
  for (let i=0;i<bars;i++) {
    let db = -100
    const start = bin(i), end = Math.max(start+1,bin(i+1))
    for (let k=start;k<end;k++) db = Math.max(db,bins[k])
    ctx.fillRect(34+i*width/bars,y,width/bars-1,-clamp(1+db/100,0,1)*(y-10))
  }
}

export function eventHistory() {
  // Retain only display geometry. A held voice occurs in many consecutive frames.
  const seen = new WeakSet()
  const rows = []
  return (ctx,w,h,now,events,tracks,noteOf,seconds) => {
    const span = seconds*1000
    for (const event of events) {
      if (seen.has(event)) continue
      seen.add(event)
      const midi = noteOf(event)
      const track = tracks.find(t=>t.id===event.trackId)
      const sound = event.value?.s ?? event.value?.sound
      const name = midi == null ? drums[sound] ?? sound ?? 'Audio'
        : noteNames[(midi%12+12)%12]+(Math.floor(midi/12)-1)
      rows.push({ key:event.trackId+'/'+name, name, midi, color:track?.color ?? '#81e4c5',
        start:now, duration:clamp((event.duration || .08)*1000,50,span) })
    }
    if (rows.length>2048) rows.splice(0,rows.length-2048)
    while (rows.length && now-rows[0].start>span*2) rows.shift()
    const visible = rows.filter(r=>r.start+r.duration>=now-span)
    const keys = [...new Map(visible.map(r=>[r.key,r])).values()].sort((a,b)=>(b.midi??-1)-(a.midi??-1))
    ctx.clearRect(0,0,w,h)
    const dy = h/Math.max(7,keys.length)
    const dx = (w-5)/span
    ctx.fillStyle='#293442'
    for (let i=0;i<32;i++) ctx.fillRect(i*w/32,0,i%4?0.45:1,h)
    const offsets = new Map(keys.map((k,i)=>[k.key,i*dy]))
    ctx.font='10px monospace'
    ctx.textAlign='left'
    for(const row of visible) {
      const x=(w-5)-(now-row.start)*dx, y=offsets.get(row.key)
      const length = Math.min(w-4-x,Math.max(3,row.duration*dx))
      ctx.fillStyle=row.color
      ctx.globalAlpha=.73
      ctx.fillRect(x,y+1,length,Math.max(1,dy-2))
      ctx.globalAlpha=1
      if(dy>=11 && length>15) {
        ctx.fillStyle='#102127'
        ctx.fillText(String(row.name),x+2,y+dy/2+3,Math.max(1,length-4))
      }
    }
    ctx.fillStyle='#b7f6e5'
    ctx.fillRect(w-4,0,1,h)
  }
}
