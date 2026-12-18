import {test,expect} from '@playwright/test'
import {unzipSync} from 'fflate'
import {readFile} from 'node:fs/promises'

test('one-pass stems preserve levels, stereo pan, group routing, shared effects and tails',async({page})=>{
  await page.goto('/')
  const downloading=page.waitForEvent('download')
  const result=await page.evaluate(async()=>{
    const {createStrudelSet,newFile}=await import('/src/project.js')
    const {renderSong}=await import('/src/engine.js')
    const {stemList}=await import('/src/mix/stems.js')
    const song=createStrudelSet('Pair',[newFile('A','note("a4").s("sine")'),newFile('B','note("a4").s("sine")')])
    const [a,b]=song.tracks
    Object.assign(a,{volume:.8,pan:-1,delaySend:.6})
    Object.assign(b,{volume:.8,pan:1,outputId:'g'})
    song.buses=[{id:'g',name:'Group',volume:.5,outputId:'master'}]
    const zip=await renderSong(song,{stems:stemList(song),normalize:false,range:{start:0,end:3840},tailSeconds:.25})
    const href=URL.createObjectURL(zip)
    const link=document.createElement('a')
    link.href=href;link.download='stems.zip';link.click()
    return song.bpm
  })
  expect(result).toBeGreaterThan(0)
  const files=unzipSync(await readFile(await (await downloading).path()))
  expect(Object.keys(files)).toEqual(['01 A.wav','02 Group.wav','03 Shared effects.wav'])
  const waves=Object.values(files).map(bytes=>new Int16Array(bytes.buffer,bytes.byteOffset+44,(bytes.length-44)/2))
  expect(new Set(waves.map(x=>x.length)).size).toBe(1)
  const peak=(samples,ch)=>samples.reduce((max,v,i)=>i%2===ch?Math.max(max,Math.abs(v)):max,0)
  expect(peak(waves[0],0)).toBeGreaterThan(500)
  expect(peak(waves[0],1)).toBeLessThan(2)
  expect(peak(waves[1],0)).toBeLessThan(2)
  expect(peak(waves[1],1)/peak(waves[0],0)).toBeCloseTo(.5,2)
  expect(peak(waves[2],0)).toBeGreaterThan(10)
})

test('freeze and restore the arranged source, group and edit the vocal strip',async({page})=>{
  await page.goto('/')
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('Arrange').click()
  await button('Arrange patterns').click()
  await page.getByText('Mixer',{exact:true}).click()
  await page.getByLabel('Group name').fill('Band')
  await button('Add group').click()
  await page.getByTitle('Sends and routing for piano.strudel').click()
  await page.locator('.mix-routing').getByLabel('Output',{exact:true}).selectOption({label:'Band'})
  await button('Vocal channel').click()
  await page.getByLabel('piano.strudel de-esser').press('End')
  await page.getByLabel('piano.strudel pan').press('Home')
  await button('Freeze track').click()
  await page.locator('dialog').getByRole('button',{name:'Freeze track'}).click()
  await expect(button('Restore track')).toBeVisible({timeout:20000})
  await expect(page.locator('.clip')).toHaveCount(5)
  await expect(page.locator('.clip-name').filter({hasText:'frozen'})).toHaveCount(1)
  await expect(page.getByText('Saved in this browser',{exact:true})).toBeVisible()
  await page.reload()
  await expect(page.locator('.clip-name').filter({hasText:'frozen'})).toHaveCount(1)
  await page.getByText('Mixer',{exact:true}).click()
  await page.getByTitle('Sends and routing for piano.strudel').click()
  await button('Restore track').click()
  await expect(page.locator('.clip-name').filter({hasText:'frozen'})).toHaveCount(0)
  await expect(page.locator('.clip')).toHaveCount(5)
})

test('the WAV export dialog downloads all five aligned Language tracks with a half-second tail',async({page})=>{
  await page.goto('/')
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('Arrange').click()
  await button('Arrange patterns').click()
  await page.getByTitle('Export',{exact:true}).click()
  await page.getByText('Export audio').click()
  await page.getByLabel('Separate WAV stems (ZIP)').check()
  await page.getByLabel('Effect tail (seconds)').fill('0.5')
  await expect(page.locator('dialog')).toContainText('8.00 s')
  const download=page.waitForEvent('download')
  await button('Export stems').click()
  const zip=await download
  expect(zip.suggestedFilename()).toMatch(/\.stems\.zip$/)
  const tracks=Object.values(unzipSync(await readFile(await zip.path())))
  expect(tracks).toHaveLength(5)
  for(const track of tracks) {
    expect(track.length).toBe(44+44100*4*8)
    expect(track.subarray(44).some(byte=>byte!==0)).toBe(true)
  }
})

test('continuous fader shapes held notes and the trigger key attenuates a separate orbit',async({page})=>{
  await page.goto('/')
  const result=await page.evaluate(async()=>{
    const {createStrudelSet,newFile}=await import('/src/project.js')
    const {renderSong}=await import('/src/engine.js')
    const song=createStrudelSet('Moves',[newFile('synth','note("a4").s("sine").gain(.25).sustain(1)'),newFile('key','s("bd ~ bd ~").orbit(1)')])
    const [lead,key]=song.tracks
    const energy=async()=>{
      const wav=await renderSong(song,{normalize:false,channels:4,range:{start:0,end:3840}})
      const data=new Int16Array(await wav.arrayBuffer(),44)
      return [.03,.45,1.03,1.55].map(time=>{
        const start=Math.round(time*44100)*4
        let sum=0
        for(let i=start;i<start+4096;i+=4) sum+=data[i]**2
        return Math.sqrt(sum/1024)
      })
    }
    const reference=await energy()
    lead.duckMode='trigger';lead.duckFrom=key.id;lead.duckDepth=.95
    const duck=await energy()
    delete lead.duckFrom
    song.lanes=[{parameter:'mixVolume',targetId:lead.id,points:[{tick:0,value:1,curve:'hold'},{tick:3840,value:0,curve:'linear'}]}]
    const automated=await energy()
    return {reference,duck,automated}
  })
  expect(result.reference[3]).toBeGreaterThan(50)
  for(const i of [0,2]) expect(result.duck[i]).toBeLessThan(.6*result.reference[i])
  expect(result.duck[3]/result.reference[3]).toBeCloseTo(1,2)
  expect(result.automated[0]/result.reference[0]).toBeGreaterThan(.95)
  expect(result.automated[3]/result.reference[3]).toBeLessThan(.28)
})
test('record fader moves and reload the editable lane',async({page})=>{
  await page.goto('/')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.getByText('Mixer',{exact:true}).click()
  await page.getByTitle('Sends and routing for piano.strudel').click()
  await page.getByText('Automate FX',{exact:true}).click()
  await page.getByLabel('Effect parameter').selectOption('mixPan')
  await page.getByText('Record moves',{exact:true}).click()
  await page.getByLabel('Write automation').press('End')
  await page.waitForTimeout(120)
  await page.getByLabel('Write automation').press('Home')
  await page.getByText('End write',{exact:true}).click()
  await page.getByText('Apply lane',{exact:true}).click()
  await page.locator('.stop').click()
  await page.getByText('Automate FX · 1').click()
  await expect(page.getByLabel('Effect parameter')).toHaveValue('mixPan')
  await expect(page.getByRole('combobox',{name:'Point',exact:true}).locator('option')).toHaveCount(3)
})
