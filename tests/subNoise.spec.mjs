import { test, expect } from '@playwright/test'

test('an isolated sub follows the note, and the noise layer renders and releases', async ({page}) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { createSynth, newPatch } = await import('/src/synth.js')
    const rate = 44100
    async function render(fields) {
      const ctx = new OfflineAudioContext(2, rate, rate)
      const p = { ...newPatch('Bass'), attack: .001, sustain: 1, release: .02, reverb: 0, ...fields }
      p.oscA.enabled = p.oscB.enabled = false
      createSynth(ctx, ctx.destination, [p]).trigger({ s:p.slug, note:69 }, 0, .45, .5)
      const samples = (await ctx.startRendering()).getChannelData(0)
      const signal = samples.slice(4410, 17640)
      const cycles = signal.filter((s,i) => s > 0 && signal[i-1] <= 0).length
      return [Math.round(cycles/.3), Math.max(...signal), Math.max(...samples.slice(30000).map(Math.abs))]
    }
    return Promise.all([
      render({subEnabled:true,subShape:'sine',subLevel:.6,subOctave:-1}),
      render({subEnabled:true,subShape:'sine',subLevel:.6,subOctave:-2}),
      render({noiseEnabled:true,noiseColor:'pink',noiseLevel:.6}),
    ])
  })
  expect(Math.abs(result[0][0]-220)).toBeLessThan(5)
  expect(Math.abs(result[1][0]-110)).toBeLessThan(5)
  for (const [,level, tail] of result) {
    expect(level).toBeGreaterThan(.001)
    expect(tail).toBeLessThan(.0001)
  }
})

test('sub and noise edits preserve the original effects view and keyboard', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('phase.tour','done'))
  await page.goto('/')
  const button = name => page.getByRole('button', {name, exact:true})
  const field = name => page.getByLabel(name, {exact:true})
  await button('Sound Lab').click()
  await field('Sub waveform').selectOption('triangle')
  await field('Sub octave').selectOption('-2')
  await field('Noise color').selectOption('brown')
  await field('Noise level').press('End')
  await expect(button('Disable noise')).toBeVisible()
  await button('Focus effects').click()
  await expect(field('Output')).toBeVisible()
  await button('Restore overview').click()
  await expect(field('Sub octave')).toHaveValue('-2')
  await expect(field('Noise level')).toHaveAttribute('aria-valuenow','1')
  await button('Disable sub').click()
  await button('Undo project edit').click()
  await expect(button('Disable sub')).toBeVisible()
  await button('FX').click()
  await expect(field('Output')).toBeVisible()
  await expect(page.getByRole('group',{name:'Preview sound'})).toBeVisible()
})
