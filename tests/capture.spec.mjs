import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function enter(page, code) {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: 'New blank project' }).click()
  await page.locator('[data-initial]').fill('Session')
  await page.locator('dialog button[type=submit]').click()
  await page.locator('.cm-content').click()
  await page.keyboard.insertText(code)
}
async function composition(page) {
  await page.getByTitle('Export', { exact: true }).click()
  await page.getByText('Export composition code').click({ timeout: 2500 })
}
async function download(page, target) {
  const file = page.waitForEvent('download')
  await target.click()
  return readFile(await (await file).path(), 'utf8')
}

test('portable export and explicit played conversion keep procedural originals', async ({ page }) => {
  await enter(page, 'note("c4 d4").sometimes(x => x.rev())')
  await composition(page)
  // The first composition check can include a cold Strudel worker build.
  await expect(page.getByRole('dialog')).toContainText('sometimes', { timeout: 15_000 })
  await expect(button(page, 'Download composition')).toBeDisabled()
  await button(page, 'Close').last().click()
  await page.locator('.run').click()
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await page.locator('.stop').click()
  await composition(page)
  await button(page, 'Convert played events').click()
  const code = await download(page, button(page, 'Download composition'))
  expect(code).toContain('setcpm')
  expect(code).not.toContain('sometimes')
  expect(await download(page, button(page, 'Project backup'))).toContain('sometimes')
})

test('capture performance in Live, apply and undo once', async ({ page }) => {
  await enter(page, 'note("c4 d4").s("keys")')
  await button(page, 'Capture performance').click({ timeout: 2500 })
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await page.locator('.project-selector').click()
  await page.locator('.popover button').first().click()
  await expect(button(page, 'Finish capture')).toBeVisible()
  await button(page, 'Finish capture').click()
  await page.keyboard.press('Escape')
  await button(page, 'Review take').click({ timeout: 2500 })
  await button(page, 'Link original patterns').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.clip')).toHaveCount(0)
})

async function backup(page) {
  await page.getByTitle('Export', { exact: true }).click()
  const json = await download(page, page.getByRole('button', { name: /Project backup/ }))
  return JSON.parse(json)
}

test('only accepted revisions, mutes, faders and initial patches survive capture and reopen', async ({ page }) => {
  await enter(page, 'note("c4*4").s("velvet_keys")')
  await button(page, 'Capture performance').click()
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await page.getByText('Mixer', { exact: true }).click()
  await page.getByLabel('main.strudel level').press('ArrowLeft')
  await page.getByTitle('Mute main.strudel', { exact: true }).last().click()
  await expect(page.locator('.readout')).toContainText(/00:0[2-9]/)
  await page.getByTitle('Mute main.strudel', { exact: true }).last().click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('note("g4*4").s("velvet_keys")')
  await page.getByTitle('Sound Lab', { exact: true }).click()
  const cutoff = page.getByRole('slider', { name: 'Cutoff', exact: true })
  const initial = +(await cutoff.getAttribute('aria-valuenow'))
  await cutoff.press('ArrowRight')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await expect.poll(() => page.evaluate(async () => {
    const { getActiveEvents } = await import('/src/engine.js')
    return getActiveEvents().some(e => e.value.note === 'g4')
  })).toBe(true)
  await cutoff.press('ArrowRight')
  await page.getByTitle('Code Editor', { exact: true }).click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('note(')
  await page.locator('.run').click()
  await expect(page.locator('.bottom')).toContainText('main.strudel:')
  await button(page, 'Stop (⌘ .)').click()
  await expect(button(page, 'Link original patterns')).toHaveCount(0)
  await button(page, 'Create captured phrase').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await expect(page.getByText('Saved in this browser')).toBeVisible()
  await page.reload()
  await expect(page.locator('.clip')).toHaveCount(1)
  const { project } = await backup(page)
  expect(project.patterns.map(p => p.source)).toEqual(['note("c4*4").s("velvet_keys")'])
  const take = project.clips[0].performance
  expect(take.revisions.map(r => r.source)).toEqual([undefined, 'note("g4*4").s("velvet_keys")'])
  expect([...new Set(take.events.map(e => e.value.note))]).toEqual(['c4', 'g4'])
  expect(take.mix.map(row => row.volume)).toEqual([0.85, 0.84, 0, 0.84])
  expect(project.patches[0].cutoff).toBe(initial)
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: /^Session$/ }).click()
  const original = await backup(page)
  expect(original.project.clips).toEqual([])
  expect(original.project.patterns[0].source).toBe('note(')
})

test('mobile keyboard export opens in a fresh project and plays', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await enter(page, 'note("c4 e4").s("keys")')
  await button(page, 'Arrange').click()
  await button(page, 'Arrange patterns').click()
  await composition(page)
  const code = await download(page, button(page, 'Download composition'))
  await button(page, 'Close').last().press('Enter')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: 'New blank project' }).click()
  await page.locator('[data-initial]').fill('Reopened')
  await page.locator('dialog button[type=submit]').click()
  await page.getByTitle('Import', { exact: true }).click()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'Loop.strudel', mimeType: 'text/plain', buffer: Buffer.from(code),
  })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button(page, 'Capture performance').press('Enter')
  await button(page, 'Run trusted code').press('Enter')
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await button(page, 'Finish capture').press('Enter')
  await button(page, 'Create captured phrase').press('Enter')
  await expect(page.locator('.clip')).toHaveCount(1)
})

test('a scheduled handoff cancelled before its audio origin never becomes a take revision', async ({ page }) => {
  await page.goto('/')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const song = {
      id: 'live', mode: 'live', bpm: 90, revision: 1, patches: [], tracks: [{ id: 'bus', volume: 1 }],
      patterns: [{ id: 'p', homeTrackId: 'bus', kind: 'code', name: 'part', source: 'note("c3*8")' }],
    }
    engine.beginPerformance()
    await engine.playSong(song)
    await new Promise(resolve => setTimeout(resolve, 370))
    await engine.playSong({ ...song, revision: 2, patterns: [{ ...song.patterns[0], source: 'note("g4*8")' }] })
    engine.stop()
    const take = engine.finishPerformance()
    return {
      revisions: take?.changes.map(c => c.song.revision),
      first: take?.played.events[0].value.note,
      last: engine.getPerformanceTrace(song.id)?.revision,
    }
  })
  expect(result).toEqual({ revisions: [1], first: 'c3', last: 1 })
})

test('capture requested during an incompatible handoff starts at the incoming session', async ({ page }) => {
  await page.goto('/')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const song = {
      id: 'live', mode: 'live', bpm: 90, revision: 1, patches: [], tracks: [{ id: 'bus', volume: 1 }],
      patterns: [{ id: 'p', homeTrackId: 'bus', kind: 'code', name: 'part', source: 'note("c3*8")' }],
    }
    await engine.playSong(song)
    await new Promise(resolve => setTimeout(resolve, 290))
    await engine.playSong({ ...song, bpm: 110, revision: 2,
      tracks: [...song.tracks, { id: 'other', volume: 1 }],
      patterns: [...song.patterns, { id: 'q', homeTrackId: 'other', kind: 'code', name: 'hit', source: 's("bd*8")' }] })
    engine.beginPerformance()
    await new Promise(resolve => setTimeout(resolve, 600))
    engine.stop()
    const take = engine.finishPerformance()
    return { bpm: take.bpm, revisions: take.changes.map(c => c.song.revision), count: take.changes[0].tracks.length }
  })
  expect(result).toEqual({ bpm: 110, revisions: [2], count: 2 })
})

test('played conversion reports a gated drum before downloading the remaining notes', async ({ page }) => {
  await enter(page, 'stack(s("bd").clip(.01), note(60))')
  await page.locator('.run').click()
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await page.locator('.stop').click()
  await composition(page)
  await button(page, 'Convert played events').click()
  await expect(page.getByRole('dialog')).toContainText('Played events')
  await expect(page.locator('.score-omissions')).toContainText(/drum gate/i)
  const code = await download(page, button(page, 'Download composition'))
  expect(code).toContain('note: 60')
  expect(code).not.toContain("s: 'bd'")
})
