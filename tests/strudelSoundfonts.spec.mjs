import { test, expect } from '@playwright/test'

test('a local WebAudioFont preset plays from Samples and reconnects as a GM instrument', async ({ page }) => {
  const button = name => page.getByRole('button', { name, exact:true })
  const samples = Int16Array.from({ length:16000 }, (_,i) => 20000*Math.sin(2*Math.PI*i*440/16000))
  const zone = { midi:0, keyRangeLow:0, keyRangeHigh:127, sampleRate:16000, originalPitch:6900,
    loopStart:4000, loopEnd:12000, sample:Buffer.from(samples.buffer).toString('base64') }
  const file = { name:'Grand.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({ zones:[zone] })) }
  await page.goto('/')
  await button('Sample library').click()
  await button('Packs').click()
  const picker = page.waitForEvent('filechooser')
  await button('Import WebAudioFont').click()
  await (await picker).setFiles(file)
  await expect(page.locator('.packs')).toContainText('note("c4 e4 g4").s("gm_piano")')
  await expect(page.getByText('Saved in this browser')).toBeAttached()
  await page.reload()
  await button('Sample library').click()
  await button('Packs').click()
  const reconnect = page.waitForEvent('filechooser')
  await button('Reconnect').click()
  await (await reconnect).setFiles(file)
  await expect(page.locator('.packs')).toContainText('gm_piano reconnected')
  await button('Reload maps').click()
  await page.getByText(/gm_piano · 1 variant/).click()
  await button('Preview gm_piano a4:0').click()
  await expect(page.locator('.packs .failure')).toHaveCount(0)
  await expect(page.locator('.packs')).toContainText('Previewing gm_piano')
})
