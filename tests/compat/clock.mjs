import { startLanguage } from '../../src/strudel/evaluate.js'
import { runtimePin } from '../../src/strudel/profile.js'
import { performancePlan } from '../../src/strudel/performance.js'
import { commitWindow } from '../../src/strudel/hooks.js'

export const rangeProbe = {
  range: { start: 0, end: 7680 },
  source: `let count=0
setcpm(30)
$: note("c4").slow(2)
$: cps("<0.5 1>")
$: stack(s("bd sd"),s("bd sd")).slow(4).onSchedule((h,t,cps)=>console.log('hit '+h.value.s+(++count)),false)`,
}

async function digest(rows) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows)))
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
}

// The extra layer is silent during playback. Query it after the last
// dispatch to observe the callback log in that generation's worker.
export async function performanceProbe(offline = false) {
  const rows = [],
    sends = []
  let replacement
  for (const [generation, hit, seconds] of [
    [1, 'sd', 120.5],
    [2, 'cp', 179.5],
  ]) {
    const source = `const sends = []
const observe = (h,t,cps)=>sends.push([h.value.s,+(t-.11).toFixed(8),cps])
setcpm(30)
$: note("c4").slow(2)
$: cps("<0.5 1>")
$: stack(s("bd ${hit}"), s("bd ${hit}")).onSchedule(observe,false)
log: s("hh").filter(()=>getTime()===999).fmap(()=>({sends}))`
    const session = await startLanguage(new AbortController().signal)
    try {
      const patterns = [{ kind: 'code', id: 'a', name: 'clock.strudel', source }]
      const song = { profile: 'strudel', runtimePin, bpm: 120, mode: 'live', patterns }
      await session.request({ song, run: generation })
      const plan = await performancePlan({ timing: (timing) => session.request({ timing }) }, 120, {
        replacement,
        end: offline ? 200 : undefined,
      })
      const ids = []
      const run = {
        generation,
        offline,
        send: (e) => {
          if (e.hook) ids.push([e.id, e.seconds])
        },
      }
      for (let from = 0; from < seconds; from += 3) {
        const events = await plan.next(Math.min(3, seconds - from))
        for (const e of events)
          rows.push([e.whole[0], e.part[1], +e.seconds.toFixed(8), e.cps, e.gate, e.value.note || e.value.s || 'tempo'])
        commitWindow(run, { events, start: from, end: plan.until })
        if (ids.length) session.port.postMessage({ commit: { ids: ids.splice(0), now: from, origin: 0.11 } })
      }
      replacement = { cycle: plan.cycle, seconds: plan.offset + plan.until, history: plan.tempoHistory }
      const result = await session.request({ arc: { start: 999, end: 1000 } })
      sends.push(...result.events.find((e) => e[2].sends)[2].sends)
    } finally {
      session.close()
    }
  }
  return { onsets: rows.length, schedule: await digest(rows), callbacks: sends.length, sends: await digest(sends) }
}
