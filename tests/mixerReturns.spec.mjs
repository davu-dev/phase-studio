import { expect, test } from '@playwright/test'

test('return faders independently attenuate wet stems, and muting both leaves the original dry track', async ({page})=>{
  await page.goto('/')
  const audio=await page.evaluate(async()=>{
    const {createStrudelSet,newFile}=await import('/src/project.js')
    const {renderSong}=await import('/src/engine.js')
    const song=createStrudelSet('Returns',[newFile('Lead','s("sin").note("a4").clip(.15).gain(.2)')])
    const render=async outputReturn=>{
      const wav=await renderSong(song,{normalize:false,outputReturn,range:{start:0,end:3840}})
      const pcm=new Int16Array(await wav.arrayBuffer(),44)
      return pcm.reduce((peak,n)=>Math.max(peak,Math.abs(n)),0)
    }
    const dry=await render()
    Object.assign(song.tracks[0],{delaySend:.8,reverbSend:.8})
    const room=await render('reverb'),echo=await render('delay')
    song.master.reverbReturn={volume:.5}
    song.master.delayReturn={volume:.25}
    const half=await render('reverb'),quarter=await render('delay')
    song.master.reverbReturn.muted=true
    song.master.delayReturn.muted=true
    const muted=await render()
    // The encoder deliberately refuses to export an entirely silent mix.
    const silent=await render('reverb').then(()=>'',error=>error.message)
    return {dry,room,echo,half,quarter,muted,silent}
  })
  expect(audio.room).toBeGreaterThan(100)
  expect(audio.echo).toBeGreaterThan(100)
  expect(audio.half/audio.room).toBeCloseTo(.5,2)
  expect(audio.quarter/audio.echo).toBeCloseTo(.25,2)
  expect(audio.silent).toMatch(/Silent mix/)
  expect(audio.muted).toBe(audio.dry)
})
