import { digest } from './sampleFixtures.mjs'
import { loadSuite } from './reference.mjs'

// Keep receiver traffic outside the page and preserve context teardown even on errors.
// Only observe test-owned fixtures. No device identifiers, user projects or messages.
export async function observe(browser,baseURL,run,{upstream=false,selector}={}) {
  const context = await browser.newContext({serviceWorkers:'block',permissions:[]})
  const messages = []
  try {
    const page = await context.newPage()
    await page.route('**/*',route=>{
      const url = new URL(route.request().url())
      if (url.origin !== baseURL || (upstream && url.pathname.startsWith('/src/'))) return route.abort()
      if (url.pathname === '/compat') return route.fulfill({contentType:'text/html',body:'<body></body>'})
      if (url.pathname === '/receiver' && route.request().method()==='POST') {
        messages.push([...route.request().postDataBuffer()])
        return route.fulfill({status:204})
      }
      return route.continue()
    })
    await page.goto(baseURL+'/compat')
    const observation = await run(page)
    if (!selector) return observation
    const view = page.locator(selector)
    return {...observation, messages, dom:await view.innerText(), frame:digest(await view.screenshot())}
  } finally { await context.close() }
}

export async function runProbe(browser,baseURL) {
  const {reference,oracles} = loadSuite()
  const {code} = reference.surface.probe
  const expected = await observe(browser,baseURL,page=>page.evaluate(async code=>{
    const {trace} = await import('/tests/compat/upstream.mjs')
    return {events:await trace(code)}
  },code),{upstream:true})
  const actual = await observe(browser,baseURL,page=>page.evaluate(async code=>{
    const {compileScore} = await import('/src/studio/score.js')
    const patterns = [{id:'test',name:'test',kind:'code',source:code}]
    const {language} = await compileScore({patterns,mode:'live',bpm:120})
    return {events:language.raw(0,2).map(h=>[
      h.whole.begin.toFraction(),h.duration.toFraction(),h.value,h.context.locations,
    ])}
  },code))
  // Pattern.queryArc groups by source across cycles. Compare in transport order,
  // preserving the order of simultaneous events.
  function onset([value]) {
    const [n,d=1] = value.split('/')
    return n/d
  }
  const order = (a,b)=>onset(a)-onset(b)
  expected.events.sort(order)
  actual.events.sort(order)
  return {locked:oracles.get(reference.manifest.probe.id),expected,actual}
}

export async function record(info,browser,id,actual,{rate=null,seed=42,permission='none'}={}) {
  await info.attach('compat:'+id,{
    contentType:'application/json',
    body:Buffer.from(JSON.stringify({actual,browser:browser.version(),rate,seed,permission})),
  })
}
