// Estimate the audio frame at the speakers. Never use this for scheduling,
// recording, markers, or rendering, even when Bluetooth adds a long delay.
export function outputTime(context, now=performance.now()) {
  const current=context.currentTime
  if(context.state!=='running') return current
  try {
    const point=context.getOutputTimestamp?.()
    const age=(now-point?.performanceTime)/1000
    if(point?.contextTime>0 && age>=-.02 && age<.5 && point.contextTime<=current &&
        current-point.contextTime<2)
      return Math.min(current,Math.max(0,point.contextTime+age))
  } catch { /* Some output devices stop reporting timestamps during a switch. */ }
  const latency=context.outputLatency
  return Math.max(0,current-(Number.isFinite(latency)&&latency>0&&latency<2?latency:0))
}
