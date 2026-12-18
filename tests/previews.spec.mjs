import { test,expect } from '@playwright/test'
import { encodeStereo } from '../src/engine-encoding.js'

test('Arrange displays last performance, then invalidates after changing source',async({page})=>{
  await page.goto('/')
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('Arrange').click()
  await button('Arrange patterns').click()
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing',{timeout:10000})
  await expect.poll(()=>page.locator('.clip-notes rect').count(),{timeout:14000}).toBe(217)
  await expect(page.locator('.clip-notes')).toHaveCount(5)
  await expect(page.locator('.clip-notes[aria-label^="Last performance"]').first()).toBeVisible()
  await page.locator('.stop').click()
  await page.locator('.clip').first().dblclick()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText(' // edited')
  await button('Arrange').click()
  await expect(page.locator('.clip-notes[aria-label^="Last performance"]')).toHaveCount(0)
})

test('cold sample pack starts with the opening bar, then plays the remaining exact hits',async({page})=>{
  await page.goto('/')
  const data=Float32Array.from({length:1600},(_,i)=>Math.sin(i*.14)*.2)
  const wav=Array.from(new Uint8Array(await encodeStereo({left:data,right:data,rate:8000,format:'wav'},()=>{}).arrayBuffer()))
  const result=await page.evaluate(async bytes=>{
    const engine=await import('/src/engine.js')
    const {createSampleHost}=await import('/src/platform/sampleSources.js')
    const {createStrudelSet,newFile}=await import('/src/project.js')
    const names=Array.from({length:128},(_,i)=>"'one"+i+".wav'")
    const src="samples({kit:["+names.join(',')+"]},'https://pack.test/')\ns(\"<kit:0 kit:1 kit:2 kit:3>\")"
    const song=createStrudelSet('Warm',[newFile('sample',src)])
    song.mode='arrange'
    song.bpm=240
    song.clips=[{id:'hit',trackId:song.tracks[0].id,patternId:song.patterns[0].id,start:0,length:15360,offset:0,clock:'local',muted:false}]
    async function trial(eagerSamples) {
      const hits=[]
      const sampleHost=createSampleHost({ask:()=>true,fetch:async(url)=>{
        await new Promise(resolve=>setTimeout(resolve,115))
        hits.push(url)
        return new Response(Uint8Array.from(bytes))
      }})
      try{
        const {startup}=await engine.playSong(song,{sampleHost,eagerSamples})
        const loaded=hits.length
        if(!eagerSamples) await new Promise(resolve=>setTimeout(resolve,3650))
        return {...startup,loaded,requests:hits.length,events:engine.getPerformanceTrace(song.id)?.events.map(e=>e.tick)}
      } finally{engine.stop()}
    }
    return [await trial(true),await trial(false)]
  },wav)
  console.log('Cold pack',JSON.stringify(result))
  expect(result[0].loaded).toBe(4)
  expect(result[1].loaded).toBe(1)
  expect(result[1].requests).toBe(4)
  expect(result[1].events).toEqual([0,3840,7680,11520])
})
