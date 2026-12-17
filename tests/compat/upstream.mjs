// Offline control arm. The independent deployed trace remains the oracle.
// This file runs in a browser context where requests to /src are blocked.
import * as core from '@strudel/core'
import * as mini from '@strudel/mini'
import { transpiler } from '@strudel/transpiler'

export async function trace(code) {
  await core.evalScope(core,mini)
  const runtime = core.repl({getTime:()=>0,transpiler})
  runtime.setCps(.5)
  const pattern = await runtime.evaluate(code,false)
  if (!pattern) throw runtime.state.evalError
  return pattern.queryArc(0,2,{_cps:.5,propagateExceptions:true}).map(h => [
    h.whole.begin.toFraction(), h.duration.toFraction(), h.value, h.context.locations,
  ])
}
