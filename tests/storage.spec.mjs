import { test, expect } from '@playwright/test'
import { createProject, storageKey } from '../src/project.js'

const existing = createProject('After dark')
existing.files[0].code = 's("bd*4")'
const raw = JSON.stringify({ current: existing.id, projects: [existing] })
async function seed(page) {
  await page.addInitScript(([key, data]) => {
    if (sessionStorage.seeded) return
    localStorage.setItem(key, data)
    sessionStorage.seeded = 'yes'
  }, [storageKey, raw])
}
const ready = page => expect(page.locator('.project-selector')).toContainText('After dark')
const saved = page => expect(page.getByText('Saved in this browser', { exact: true })).toBeVisible()
const menu = async (page, item) => {
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: item }).click()
}
async function tempo(page, bpm) {
  const input = page.getByLabel('Tempo', { exact: true })
  await input.fill(String(bpm))
  await input.press('Enter')
}

test('interrupted migration retries safely and preserves existing-song playback', async ({ page }) => {
  await seed(page)
  await page.addInitScript(() => {
    if (sessionStorage.interrupted) return
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const result = put.apply(this, args)
      if (this.name === 'metadata') {
        sessionStorage.interrupted = 'yes'
        this.transaction.abort()
      }
      return result
    }
  })
  await page.goto('/')
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible()
  for (let i = 0; i < 2; i++) {
    await page.reload()
    await ready(page)
    await saved(page)
    await page.locator('.project-selector').click()
    await expect(page.locator('.popover button').filter({ hasText: 'Language' })).toHaveCount(1)
    await page.keyboard.press('Escape')
  }
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(raw)
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
})

test('a stale tab cannot overwrite an edit and can save as a copy', async ({ page, context }) => {
  await seed(page)
  await page.goto('/')
  await ready(page)
  const other = await context.newPage()
  await other.goto('/')
  await ready(other)
  await tempo(page, 105)
  await saved(page)
  await tempo(other, 118)
  await expect(other.getByText('Unsaved changes', { exact: true })).toBeVisible()
  await other.getByText('Unsaved changes', { exact: true }).click()
  await other.getByRole('button', { name: 'Save as copy' }).click()
  await expect(other.locator('.project-selector')).toContainText('After dark copy')
  await saved(other)
  await page.reload()
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('118')
  await menu(page, /^After dark$/)
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('105')
})

async function typeCode(page, source) {
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(source)
}
async function backup(page, click) {
  const event = page.waitForEvent('download')
  await click()
  const stream = await (await event).createReadStream()
  let data = ''
  stream.setEncoding('utf8')
  for await (const part of stream) data += part
  return JSON.parse(data)
}

test('recover a draft after reload, save, export and restore a previous version as a new song', async ({ page }) => {
  await seed(page)
  await page.goto('/')
  await ready(page)
  await typeCode(page, 's("hh")')
  await expect(page.getByText('Draft saved')).toBeVisible()
  await page.reload()
  await expect(page.locator('.cm-content')).toHaveText('s("hh")')
  await page.keyboard.press('Control+s')
  await saved(page)
  await typeCode(page, 's("cp")')
  await page.getByTitle('Export', { exact: true }).click()
  const data = await backup(page, () => page.getByText('Project backup').click())
  expect(data.version).toBe(2)
  expect(data.project.files).toBeUndefined()
  expect(data.project.patterns[0].source).toBe('s("cp")')
  await saved(page)
  await menu(page, 'Previous versions')
  await page.getByRole('button', { name: 'Restore revision 1 as copy', exact: true }).click()
  await expect(page.locator('.cm-content')).toHaveText('s("hh")')
  await saved(page)
  await page.reload()
  await expect(page.locator('.cm-content')).toHaveText('s("hh")')
  await menu(page, /^After dark$/)
  await expect(page.locator('.cm-content')).toHaveText('s("cp")')
})

test('quota failure leaves edited code available for export and retry', async ({ page }) => {
  await seed(page)
  await page.goto('/')
  await ready(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'projects' && !window.retry) throw new DOMException('Full', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  await typeCode(page, 's("oh")')
  await page.keyboard.press('Control+s')
  await page.getByText('Unsaved changes', { exact: true }).click()
  const data = await backup(page, () => page.getByRole('button', { name: 'Export backup' }).click())
  expect(data.project.patterns[0].source).toBe('s("oh")')
  await page.evaluate(() => { window.retry = true })
  await page.getByRole('button', { name: 'Retry save' }).click()
  await saved(page)
  await page.reload()
  await expect(page.locator('.cm-content')).toHaveText('s("oh")')
})

test('mobile preview works and storage recovery remains visible without IndexedDB', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 })
  await page.addInitScript(([key, data]) => localStorage.setItem(key, data), [
    storageKey, raw.replace('After dark', 'X'.repeat(64)),
  ])
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }))
  await page.goto('/')
  await page.getByTitle('Sound Lab', { exact: true }).click()
  const key = page.locator('.key.white').first()
  await key.focus()
  await page.keyboard.down('Enter')
  await expect(key).toHaveClass(/held/)
  await page.keyboard.up('Enter')
  await expect(key).not.toHaveClass(/held/)
  await page.getByText('Unsaved changes', { exact: true }).click()
  await expect(page.getByRole('button', { name: 'Export backup' })).toBeInViewport()
  expect(await page.locator('dialog').evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true)
})

async function importBackup(page, data) {
  await page.getByTitle('Import', { exact: true }).click()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'song.phase.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  })
}

test('v1 and v2 backups load into fresh songs, reject invalid Live layouts and never run on open', async ({ page }) => {
  await page.goto('/')
  const source = 'throw Error("Do not play me")'
  const project = structuredClone(existing)
  project.files[0].code = source
  await importBackup(page, { type: 'phase-project', version: 1, project })
  await ready(page)
  await expect(page.locator('.cm-content')).toContainText('Do not play me')
  await page.getByTitle('Export', { exact: true }).click()
  const data = await backup(page, () => page.getByText('Project backup').click())
  expect(data.project.id).not.toBe(existing.id)
  await importBackup(page, data)
  await expect(page.locator('.project-selector')).toContainText('After dark 2')
  await saved(page)
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('Do not play me')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  // Duplicate tabs are invalid. Arrange projects with panned tracks are
  // valid and must retain the timing map without running their code.
  const invalid = structuredClone(data)
  invalid.project.open.push(invalid.project.active)
  await importBackup(page, invalid)
  await expect(page.locator('dialog .failure')).toContainText('Live')
  await expect(page.locator('.project-selector')).toContainText('After dark 2')
  await page.keyboard.press('Escape')
  data.project.mode = 'arrange'
  data.project.tracks[0].pan = 0.5
  data.project.tempoMap = [{ tick: 0, bpm: 93 }, { tick: 3840, bpm: 116 }]
  await importBackup(page, data)
  await expect(page.locator('.project-selector')).toContainText('After dark 3')
  await expect(page.getByLabel('Tempo', {exact:true})).toHaveValue('93')
  await expect(page.getByRole('button',{name:'116 BPM',exact:true})).toBeVisible()
  await expect(page.locator('.readiness')).toHaveText('Ready')
})

test('switching projects leaves the competing draft and other tab’s new song alone', async ({ page, context }) => {
  await seed(page)
  await page.goto('/')
  await ready(page)
  const peer = await context.newPage()
  await peer.goto('/')
  await ready(peer)
  await typeCode(page, 's("sd")')
  await expect(page.getByText('Draft saved')).toBeVisible()
  await menu(peer, 'New blank project')
  await peer.locator('[data-initial]').fill('Separate')
  await peer.locator('dialog button[type=submit]').click()
  await saved(peer)
  await peer.reload()
  await expect(peer.locator('.project-selector')).toContainText('Separate')
  await menu(peer, /^After dark$/)
  await expect(peer.locator('.cm-content')).toHaveText('s("sd")')
  await typeCode(page, 's("kick")')
  await page.keyboard.press('Control+s')
  await saved(page)
  await page.reload()
  await menu(page, 'Separate')
  await expect(page.locator('.project-selector')).toContainText('Separate')
  await menu(page, /^After dark$/)
  await expect(page.locator('.cm-content')).toHaveText('s("kick")')
})

test('Cmd redo survives returning to the original source without reviving a cleared draft', async ({ page }) => {
  await page.goto('/')
  await menu(page, 'New blank project')
  await page.locator('[data-initial]').fill('Cleared')
  await page.locator('dialog button[type=submit]').click()
  const text = page.locator('.cm-content')
  await text.click()
  await page.keyboard.insertText('s("cp")')
  await expect(page.getByText('Draft saved')).toBeVisible()
  await page.keyboard.press('Meta+z')
  await saved(page)
  await page.keyboard.press('Meta+Shift+z')
  await expect(text).toHaveText('s("cp")')
  await page.keyboard.press('Meta+z')
  await saved(page)
  await page.reload()
  await expect(text).toHaveText('')
})

test('switching away from a recovered draft in another tab leaves the original writer free to save', async ({ page, context }) => {
  await seed(page)
  await page.goto('/')
  await ready(page)
  await typeCode(page, 's("sn")')
  await expect(page.getByText('Draft saved')).toBeVisible()
  const peer = await context.newPage()
  await peer.goto('/')
  await expect(peer.locator('.cm-content')).toHaveText('s("sn")')
  await peer.locator('.cm-content').click()
  await menu(peer, 'Language')
  await saved(peer)
  await typeCode(page, 's("hh")')
  await page.keyboard.press('Control+s')
  await saved(page)
  await page.reload()
  await menu(page, /^After dark$/)
  await expect(page.locator('.cm-content')).toHaveText('s("hh")')
})

test('one drag saves one version and navigation does not create checkpoints', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Mixer', { exact: true }).click()
  const fader = page.getByLabel('piano.strudel level')
  await fader.scrollIntoViewIfNeeded()
  const box = await fader.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.75, { steps: 20 })
  await page.mouse.up()
  await page.locator('.tabs').getByTitle('piano.strudel', { exact: true }).click()
  await saved(page)
  await menu(page, 'Previous versions')
  await expect(page.getByRole('button', { name: /Restore revision/ })).toHaveCount(2)
})

test('a stale delete keeps the other tab’s edits and the local new project', async ({ page, context }) => {
  await seed(page)
  await page.goto('/')
  await ready(page)
  const other = await context.newPage()
  await other.goto('/')
  await ready(other)
  await tempo(page, 137)
  await saved(page)
  await menu(other, 'Delete project')
  await other.locator('dialog button[type=submit]').click()
  await expect(other.getByText('Unsaved changes', { exact: true })).toBeVisible()
  await menu(other, 'New blank project')
  await other.locator('[data-initial]').fill('Extra')
  await other.locator('dialog button[type=submit]').click()
  await other.getByText('Unsaved changes', { exact: true }).click()
  await other.getByRole('button', { name: 'Cancel deletion' }).click()
  await saved(other)
  await page.reload()
  await expect(page.locator('.project-selector')).toContainText('Extra')
  await menu(page, /^After dark$/)
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('137')
})

for (const action of ['import', 'restore']) {
  test('canceling a late ' + action + ' preserves intervening projects and checkpoints', async ({ page }) => {
    await seed(page)
    await page.goto('/')
    await ready(page)
    if (action === 'import') {
      await page.evaluate(() => {
        const text = File.prototype.text
        File.prototype.text = async function () {
          const data = await text.call(this)
          return new Promise(resolve => { window.release = () => resolve(data) })
        }
      })
      await importBackup(page, { type: 'phase-project', version: 1, project: existing })
    } else {
      await menu(page, 'Previous versions')
      const restore = page.getByRole('button', { name: 'Restore revision 0 as copy' })
      await expect(restore).toBeVisible()
      await page.evaluate(() => {
        const transaction = IDBDatabase.prototype.transaction
        IDBDatabase.prototype.transaction = function (...args) {
          const tx = transaction.apply(this, args)
          IDBDatabase.prototype.transaction = transaction
          Object.defineProperty(tx, 'oncomplete', {
            set(callback) {
              tx.addEventListener('complete', () => { window.release = callback })
            },
          })
          return tx
        }
      })
      await restore.click()
    }
    await page.waitForFunction(() => !!window.release)
    await page.keyboard.press('Escape')
    await menu(page, 'New blank project')
    await page.locator('[data-initial]').fill('Keep this')
    await page.locator('dialog button[type=submit]').click()
    await tempo(page, 111)
    await saved(page)
    await menu(page, /^After dark$/)
    await saved(page)
    await page.evaluate(async () => {
      window.release()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    await saved(page)
    await page.reload()
    await expect(page.locator('.project-selector')).toHaveText('After dark')
    await menu(page, 'Keep this')
    await menu(page, 'Previous versions')
    await expect(page.getByRole('button', { name: 'Restore revision 1 as copy' })).toBeVisible()
  })
}

test('quota recovery exports pending songs with their drafts after a project switch', async ({ page }) => {
  await seed(page)
  await page.goto('/')
  await ready(page)
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => { throw new DOMException('Full', 'QuotaExceededError') }
  })
  await tempo(page, 111)
  await menu(page, 'Language')
  await page.getByText('Unsaved changes', { exact: true }).click()
  const exports = page.getByRole('button', { name: 'Export backup' })
  await expect(exports).toHaveCount(1)
  const first = await backup(page, () => exports.click())
  expect(first.project.name).toBe('After dark')
  expect(first.project.bpm).toBe(111)
  await page.keyboard.press('Escape')
  await typeCode(page, 's("clap")')
  await page.getByText('Unsaved changes', { exact: true }).click()
  await expect(exports).toHaveCount(2)
  const row = page.locator('dialog .dialog-line').filter({ hasText: 'Language' })
  const second = await backup(page, () => row.getByRole('button').click())
  expect(second.project.patterns[0].source).toBe('s("clap")')
})

test('recovered drafts survive file and sound selection and a subsequent edit in a different file', async ({ page, context }) => {
  await page.goto('/')
  await typeCode(page, 's("hh")')
  await expect(page.getByText('Draft saved')).toBeVisible()
  const peer = await context.newPage()
  await peer.goto('/')
  await expect(peer.locator('.cm-content')).toHaveText('s("hh")')
  await peer.locator('.sound-row .tree-item').nth(1).click()
  await expect(peer.getByRole('button', { name:'Sound Lab', exact:true })).toHaveAttribute('aria-pressed','true')
  await peer.getByRole('button', { name:'Code Editor', exact:true }).click()
  await peer.getByRole('button', { name:/^Open pattern / }).nth(1).click()
  await menu(peer, 'Previous versions')
  await expect(peer.getByRole('button', { name: /Restore revision/ })).toHaveCount(1)
  await page.keyboard.press('Control+s')
  await saved(page)
  await typeCode(page, 's("sd")')
  await expect(page.getByText('Draft saved')).toBeVisible()
  await peer.reload()
  await expect(peer.locator('.cm-content')).toHaveText('s("sd")')
  await peer.locator('.tree-row .tree-item').nth(1).click()
  await typeCode(peer, 's("cp")')
  await peer.keyboard.press('Control+s')
  await saved(peer)
  await peer.reload()
  await expect(peer.locator('.cm-content')).toHaveText('s("cp")')
  await peer.locator('.tree-row .tree-item').first().click()
  await expect(peer.locator('.cm-content')).toHaveText('s("sd")')
})

test('escaped code at the byte limit round trips and adding another byte is rejected', async ({ page }) => {
  await page.goto('/')
  const project = createProject('Full')
  project.files.push({ ...existing.files[0], name: 'full.js', code: '"'.repeat(4_000_000) })
  await importBackup(page, { type: 'phase-project', version: 1, project })
  await expect(page.locator('.project-selector')).toContainText('Full')
  await page.getByTitle('Export', { exact: true }).click()
  const data = await backup(page, () => page.getByText('Project backup').click())
  expect(data.project.patterns[1].source.length).toBe(4_000_000)
  await importBackup(page, data)
  await expect(page.locator('.project-selector')).toContainText('Full 2')
  await page.getByTitle('Import', { exact: true }).click()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'extra.js', mimeType: 'text/plain', buffer: Buffer.from('x'),
  })
  await expect(page.locator('dialog .failure')).toContainText('4 MB')
  await page.keyboard.press('Escape')
  await typeCode(page, 'more')
  await page.getByTitle('Export', { exact: true }).click()
  await expect(page.locator('.popover')).toContainText('cannot be imported')
  const oversized = await backup(page, () => page.getByText('Project backup').click())
  expect(oversized.project.patterns.map(p => p.source.length)).toEqual([4, 4_000_000])
})

test('an incoming batch cannot push a project past 256 files', async ({ page }) => {
  await seed(page)
  await page.goto('/')
  await ready(page)
  await page.getByTitle('Import', { exact: true }).click()
  await page.locator('dialog input[type=file]').setInputFiles(Array.from({ length: 256 }, (_, n) => ({
    name: n + '.js', mimeType: 'text/plain', buffer: Buffer.from('x'),
  })))
  await expect(page.locator('dialog .failure')).toContainText('256')
  await expect(page.locator('.cm-content')).toHaveText('s("bd*4")')
})

test('a later selection supersedes a slow import and the JSON allowance excludes patches', async ({ page }) => {
  await page.goto('/')
  await saved(page)
  await page.evaluate(() => {
    const text = File.prototype.text
    File.prototype.text = async function () {
      File.prototype.text = text
      const data = await text.call(this)
      return new Promise(resolve => { window.release = () => resolve(data) })
    }
  })
  await importBackup(page, { type: 'phase-project', version: 1, project: existing })
  await page.waitForFunction(() => !!window.release)
  const patch = JSON.stringify(existing.patches[0]).padEnd(4_000_001)
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'huge.patch.json', mimeType: 'application/json', buffer: Buffer.from(patch),
  })
  await expect(page.locator('dialog .failure')).toContainText('4 MB')
  await page.evaluate(() => window.release())
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'next.js', mimeType: 'text/plain', buffer: Buffer.from('s("oh")'),
  })
  await expect(page.locator('.cm-content')).toHaveText('s("oh")')
  await expect(page.locator('.project-selector')).toHaveText('Language')
})
