import { test, expect } from '@playwright/test'
import { runProbe, observe, record } from './compat/probe.mjs'

test('isolated upstream and Phase agree with the deployed trace and release both contexts', async ({browser,baseURL}) => {
  const count = browser.contexts().length
  const result = await runProbe(browser,baseURL)
  expect(result.expected.events.length).toBeGreaterThan(1)
  expect(result.actual).toEqual(result.expected)
  expect(result.expected).toEqual(result.locked)
  expect(browser.contexts()).toHaveLength(count)
  await record(test.info(),browser,'E1:isolated',result.actual)
})

test('test-owned capture measures PCM, receiver bytes, DOM, pixels and cleanup without hardware credit', async ({browser,baseURL}) => {
  const count = browser.contexts().length
  for (const rate of [44100,48000]) {
    const sample = async on=>observe(browser,baseURL,page=>page.evaluate(async ({rate,on})=>{
      const ctx = new OfflineAudioContext(1,4096,rate)
      const source = ctx.createBufferSource()
      const signal = ctx.createBuffer(1,4096,rate)
      signal.getChannelData(0)[1024] = on ? .5 : 0
      source.buffer = signal
      source.connect(ctx.destination)
      source.start()
      const data = (await ctx.startRendering()).getChannelData(0)
      source.disconnect()
      document.body.innerHTML = '<div style="background:'+(on?'red':'black')+'">fixture</div>'
      await fetch('/receiver',{method:'POST',body:new Uint8Array([on?144:128,60,80])})
      return {pcm:[...data],state:ctx.state}
    },{rate,on}),{selector:'div'})
    const active = await sample(true), stopped = await sample(false)
    expect(active.pcm[1024]).toBe(.5)
    expect(stopped.pcm.every(v=>v===0)).toBe(true)
    expect(active.messages).toEqual([[144,60,80]])
    expect(stopped.messages).toEqual([[128,60,80]])
    expect(active.dom).toBe('fixture')
    expect(active.frame).not.toBe(stopped.frame)
    expect(stopped.state).toBe('closed')
  }
  await expect(observe(browser,baseURL,()=>{throw Error('cancel')})).rejects.toThrow('cancel')
  expect(browser.contexts()).toHaveLength(count)
})
