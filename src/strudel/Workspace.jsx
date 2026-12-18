import React, { useEffect, useRef, useState } from 'react'
import { BookOpen, Copy, Download, FilePlus2, LibraryBig, Link, Plus, Trash2, Upload } from 'lucide-react'
import { Modal } from '../ui'
import { baseName, download } from '../project.js'
import { examples } from './examples.js'
import { readClips, saveClip, sharedCode, patternMetadata, strudelLink, readStrudelLink } from './workspace.js'
import './workspace.css'

const key = 'phase.strudel.clips.1'

function LayerPreview({ item }) {
  const [active, select] = useState(0)
  const files = [item, ...item.layers]
  return (
    <>
      <div className="preview-layers" role="group" aria-label="Review each file">
        {files.map((layer, i) => (
          <button key={layer.name} aria-pressed={active === i} onClick={() => select(i)}>
            {layer.name}
          </button>
        ))}
      </div>
      {files.map((layer, i) => (
        <pre key={layer.name} tabIndex={0} hidden={i !== active}>
          {layer.code}
        </pre>
      ))}
    </>
  )
}

export default function Workspace({ file, shared, close, open, insert }) {
  const [tab, change] = useState(shared ? 'Shared pattern' : 'Examples')
  const [query, search] = useState('')
  const [clips, setClips] = useState([])
  const [selected, select] = useState(0)
  const [prebake, setPrebake] = useState(null)
  const helper = clips.includes(prebake) ? prebake : null
  const meta = patternMetadata(file?.code)
  const [title, setTitle] = useState(meta.title || (file ? baseName(file.name) : ''))
  const [credits, setCredits] = useState({
    by: meta.by ?? '',
    tags: meta.tags ?? '',
    license: meta.license ?? '',
  })
  const [link, setLink] = useState('')
  const [imported, setImported] = useState(null)
  const paste = tab === 'From link'
  const [group, setGroup] = useState('Favorites')
  const [message, tell] = useState('')
  const [error, fail] = useState('')
  const [url, setUrl] = useState('')
  const upload = useRef()
  function reset() {
    fail('')
    tell('')
    setUrl('')
  }
  function switchTo(next) {
    reset()
    change(next)
    setImported(null)
    search('')
    select(0)
  }
  function refresh() {
    try {
      setClips(readClips(localStorage.getItem(key) ?? '[]'))
    } catch {
      fail('Could not read this browser’s pattern collection.')
    }
  }
  useEffect(() => {
    refresh()
    const sync = (e) => {
      if (e.key === key) {
        refresh()
        select(0)
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  function store(next, message) {
    const existing = readClips(localStorage.getItem(key) ?? '[]')
    if (JSON.stringify(existing) !== JSON.stringify(clips)) {
      refresh()
      throw Error('Another tab changed the collection. Review the refreshed list and try again.')
    }
    localStorage.setItem(key, JSON.stringify(next))
    setClips(next)
    select(0)
    tell(message)
  }
  async function attempt(fn) {
    reset()
    try {
      await fn()
    } catch (e) {
      fail(e.message)
    }
  }
  const current = tab === 'Current file'
  const saved = tab === 'Collections'
  const browse = saved || tab === 'Examples'
  const rows = (saved ? clips : examples).filter((row) =>
    [
      row.title,
      row.group,
      row.code,
      row.tags,
      row.by,
      row.license,
      ...(row.layers ?? []).map((layer) => layer.code),
    ]
      .filter(Boolean)
      .some((s) => s.toLowerCase().includes(query.toLowerCase().trim())),
  )
  const item = current
    ? { title, group, ...credits, code: file?.code }
    : browse
      ? rows[selected]
      : paste
        ? imported
        : { title: 'Shared pattern', ...patternMetadata(shared), code: shared }
  return (
    <Modal title="Examples &amp; patterns" width={800} onClose={close}>
      <div className="pattern-shelf" role="region" aria-label="Examples &amp; patterns">
        <div className="switcher" role="group" aria-label="Pattern sources">
          {['Examples', 'Collections', 'Current file', 'From link', ...(shared ? ['Shared pattern'] : [])].map(
            (name) => (
              <button
                key={name}
                aria-pressed={name === tab}
                className={name === tab ? 'active' : ''}
                disabled={name === 'Current file' && (!file || !!file.kind)}
                title={name === 'Current file' ? (!file || file.kind
                  ? 'Open a code file to save or share it' : 'Save or share ' + file.name) : undefined}
                onClick={() => switchTo(name)}
              >
                {name}
              </button>
            ),
          )}
        </div>
        <div className={'shelf-body' + (browse ? ' browse' : '')}>
          {browse && (
            <section>
              <input
                type="search"
                placeholder={saved ? 'Search your collection' : 'Search examples'}
                aria-label="Search patterns and collections"
                value={query}
                onChange={(e) => {
                  search(e.target.value)
                  select(0)
                }}
              />
              <div className="shelf-list">
                {rows.map((row, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      reset()
                      select(i)
                    }}
                    aria-pressed={selected === i}
                  >
                    <strong>{row.title}</strong>
                    <small>{row.group}</small>
                  </button>
                ))}
                {!rows.length && (
                  <p role="status">
                    {saved && !clips.length
                      ? 'Use Current file to save a pattern or import a collection below.'
                      : 'No patterns match your search.'}
                  </p>
                )}
              </div>
            </section>
          )}
          <section>
            {browse && !item && (
              <div className="shelf-empty">
                {saved && !clips.length ? (
                  <>
                    <LibraryBig aria-hidden="true" />
                    <strong>Your collection is empty</strong>
                    {file && !file.kind && <button className="secondary" onClick={() => switchTo('Current file')}>
                      Save to collection…
                    </button>}
                  </>
                ) : (
                  <button className="secondary" onClick={() => {search(''); select(0)}}>Clear search</button>
                )}
              </div>
            )}
            {paste && (
              <form
                className="shelf-actions link-reader"
                onSubmit={(e) => {
                  e.preventDefault()
                  attempt(() => {
                    const code = readStrudelLink(link.trim())
                    setImported({ title: 'Shared pattern', ...patternMetadata(code), code })
                  })
                }}
              >
                <input
                  aria-label="Strudel URL"
                  placeholder="https://strudel.cc/#…"
                  value={link}
                  onChange={(e) => {
                    reset()
                    setLink(e.target.value)
                    setImported(null)
                  }}
                />
                <button className="secondary" disabled={!link.trim()}>
                  Read link
                </button>
                <small>Paste a Strudel link to preview the code in this browser. Opening it won’t run the code.</small>
              </form>
            )}
            {current && (
              <div className="shelf-fields">
                <label className="field">
                  Pattern title
                  <input maxLength={62} value={title} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <label className="field">
                  Collection
                  <input
                    maxLength={80}
                    value={group}
                    list="clip-groups"
                    onChange={(e) => setGroup(e.target.value)}
                  />
                </label>
                {Object.entries({ by: 'Author', license: 'License', tags: 'Tags' }).map(([field, label]) => (
                  <label key={field} className="field">
                    {label}
                    <input
                      value={credits[field]}
                      maxLength={{ by: 120, license: 80, tags: 200 }[field]}
                      onChange={(e) => setCredits({ ...credits, [field]: e.target.value })}
                    />
                  </label>
                ))}
                <datalist id="clip-groups">
                  {[...new Set(clips.map((x) => x.group))].map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </datalist>
              </div>
            )}
            {item && (
              <>
                {!current && <h3>{item.title}</h3>}
                {!current && (item.by || item.license || item.tags) && (
                  <small>
                    {[item.by && 'By ' + item.by, item.license, item.tags].filter(Boolean).join(' · ')}
                  </small>
                )}
                {item.layers ? (
                  <LayerPreview item={item} key={item.title} />
                ) : (
                  <pre tabIndex={0}>{item.code}</pre>
                )}
                {current ? (
                  <div className="shelf-actions">
                    <button
                      className="primary"
                      onClick={() => attempt(() => store(saveClip(clips, item), 'Pattern saved in this browser'))}
                    >
                      <LibraryBig /> Save to collection
                    </button>
                    <button
                      className="secondary"
                      onClick={() => attempt(() => setUrl(sharedCode(location.href, item)))}
                    >
                      <Link /> Phase link
                    </button>
                    <button className="secondary" onClick={() => attempt(() => setUrl(strudelLink(item.code)))}>
                      <Link /> Strudel link
                    </button>
                  </div>
                ) : (
                  <small>Review the code before playing. Your current project stays unchanged.</small>
                )}
                {url && (
                  <>
                    <p>
                      {url.startsWith('https://strudel.cc/#') &&
                        'This link opens strudel.cc. Only open trusted code there. '}
                      Anyone with the link can read this file. Check for private comments, keys and URLs before sharing.
                      Other files, samples and device settings stay here.
                    </p>
                    <div className="shelf-actions">
                      <input
                        aria-label="Pattern link"
                        readOnly
                        value={url}
                        onFocus={(e) => e.target.select()}
                      />
                      <button
                        className="primary"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(url)
                            tell('Pattern link copied')
                          } catch {
                            fail('Select the link and copy it manually.')
                          }
                        }}
                      >
                        <Copy /> Copy link
                      </button>
                    </div>
                  </>
                )}
                {saved && (
                  <div className="shelf-actions">
                    <button
                      onClick={() =>
                        attempt(() =>
                          store(
                            saveClip(clips, { ...item, title: item.title.slice(0, 56) + ' copy' }),
                            'Pattern duplicated',
                          ),
                        )
                      }
                    >
                      <Copy /> Duplicate
                    </button>
                    <button
                      onClick={() =>
                        attempt(() =>
                          store(
                            clips.filter((x) => x !== item),
                            'Pattern removed',
                          ),
                        )
                      }
                    >
                      <Trash2 /> Remove
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
        {saved && (
          <div className="shelf-actions">
            <input
              type="file"
              hidden
              ref={upload}
              accept=".json"
              onChange={(e) => {
                const f = e.target.files[0]
                e.target.value = ''
                if (f)
                  attempt(async () => {
                    if (f.size > 8_000_000) throw Error('Choose a smaller collection file.')
                    const rows = readClips(await f.text())
                    store(
                      readClips(JSON.stringify([...rows, ...clips])),
                      rows.length === 1 ? '1 pattern imported' : rows.length + ' patterns imported',
                    )
                  })
              }}
            />
            <button className="secondary" onClick={() => upload.current.click()}>
              <Upload /> Import collection
            </button>
            <button
              className="secondary"
              disabled={!rows.length}
              onClick={() => download('patterns.json', JSON.stringify(rows))}
            >
              <Download /> Export {query ? 'matches' : 'collection'}
            </button>
          </div>
        )}
        {clips.length > 0 && !current && (
          <>
            <label className="dialog-line">
              <span>Prebake script<small>Run a saved pattern before the other files in the new project.</small></span>
              <select aria-label="Prebake script" value={clips.indexOf(helper)} onChange={(e) => setPrebake(clips[Number(e.target.value)])}>
                <option value="-1">None</option>
                {clips.map((clip, index) => (
                  <option key={index} value={index}>
                    {clip.title}
                  </option>
                ))}
              </select>
            </label>
            {helper && (
              <details open>
                <summary>Review the code that runs first after approval</summary>
                <pre tabIndex={0}>{helper.code}</pre>
              </details>
            )}
          </>
        )}
        {message && <p role="status">{message}</p>}
        {error && (
          <p className="failure" role="alert">
            {error}
          </p>
        )}
        <footer>
          <a href="https://strudel.cc/learn/" target="_blank" rel="noreferrer" aria-label="Strudel docs" title="Strudel docs">
            <BookOpen size={15} /><span>Strudel docs</span>
          </a>
          <span className="spacer" />
          <button
            className="secondary"
            onClick={() => attempt(() => open({ title: 'Untitled', code: '' }, current ? null : helper))}
          >
            <FilePlus2 /> New blank project
          </button>
          {saved && item && (
            <button className="secondary insert-pattern" onClick={() => insert(item.code)}>
              Insert
            </button>
          )}
          {!current && (
            <button className="primary" disabled={!item} onClick={() => attempt(() => open(item, helper))}>
              <Plus /> Open as new project
            </button>
          )}
        </footer>
      </div>
    </Modal>
  )
}
