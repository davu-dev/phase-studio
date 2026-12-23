import { orchestraSource } from './strudel/csound.js'
import { Splitter, usePanelSizes, useWindowWidth } from './workspace/Layout'
import { Tooltips, Walkthrough, firstVisit } from './workspace/Guide'
import Inspector from './workspace/Inspector'
import { firstStudio, initialClip, isDemo } from './workspace/start'
import { nightTransit } from './workspace/nightTransit'
import Browser from './workspace/Browser'
import { Compass, Maximize2, Minimize2, ListMusic, Infinity as Live, PanelRight, SlidersVertical, Workflow, Scan, Square } from 'lucide-react'
import Workspace from './strudel/Workspace.jsx'
import Connections, { ReturnIndicator } from './strudel/Connections'
import { extensionReviewKey } from './strudel/extensions/review.js'
import { devices, disconnectDevices } from './platform/devices.js'
import { readSharedCode } from './strudel/workspace.js'
import { conflicts } from './strudel/profile.js'
import { TrustDialog } from './strudel/TrustDialog'
import { starterParts } from './language.js'
import { sampleContext, packOptions } from './visual/sample'
import { useSampleHost } from './sampler/Packs'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  Cable,
  ArrowUpRight,
  LibraryBig,
  ScanLine,
  Piano,
  Check,
  CheckCheck,
  ChevronDown,
  CodeXml,
  Copy,
  Download,
  Ellipsis,
  FilePlus2,
  FileMusic,
  LayoutGrid,
  Folder,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Plus,
  Redo2,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
  VolumeX,
  WrapText,
  X,
  Braces,
  FileCode2,
  ArrowRightToLine,
} from 'lucide-react'
import { unzipSync, strFromU8 } from 'fflate'
import Editor from './Editor'
import QuickActions from './QuickActions'
import PianoRoll from './visual/PianoRoll'
import DrumGrid from './visual/DrumGrid'
import { VisualEditor } from './visual/EditorTools'
import { defaultKit, stepsToPhrase } from './visual/phraseEdits'
import { ticksPerCycle } from './studio/time'
import CodePreview, { PatternIcon } from './visual/CodePreview'
import CaptureDialog from './visual/CaptureDialog'
import { phraseKind, readPhrase } from './visual/code'
import { addClip, newClip, clipEdit } from './arrange/placements'
import { duplicateCode } from './strudel/duplicate.js'
import { checkLoop, songEnd } from './studio/transport'
import Timeline from './arrange/Timeline'
import MidiDialog from './midi/MidiDialog'
import SceneLauncher from './arrange/SceneLauncher'
import { gridFor } from './studio/conductor'
import Recorder, { RecordButton } from './record/Recorder'
import NoteReview from './record/NoteReview'
import Resample from './resample/Resample'
import RecordingEditor from './resample/RecordingEditor'
import { recordEdits } from './record/session'
import Lab from './Lab'
import { MakeInstrument } from './sampler/Sampler'
import { newRegion } from './sampler/regions'
import RegionEditor from './sampler/RegionEditor'
import { renderedInstrument, sampleSounds, uniqueSlug } from './sampler/instrument'
import Chopper from './sampler/Chopper.jsx'
import KeyMap from './sampler/KeyMap'
import Stretch from './sampler/Stretch'
import { vowelExample, vowelKit } from './sampler/vowels'
import { glasswingExample, glasswingKit } from './sound/glasswing'
import { labLessons, lessonKit } from './workshop/lessons'
import Workshop from './workshop/Workshop'
import { motionCode } from './workshop/pattern'
import { newInstrument } from './sampler/instrument'
import { cutZones } from './sampler/chopper'
import WaveEditor from './sound/WaveEditor'
import Bottom, { Transport } from './Console'
import Dialogs, { ExportMenu } from './Dialogs'
import Freeze from './mix/Freeze.jsx'
import Canvas from './modular/Canvas.jsx'
import { IconButton, MenuButton, Popover, Logo, Modal } from './ui'
import {
  upgradeStudio,
  checkLive,
  uid,
  copySong,
  loadStudio,
  withStarter,
  createProject,
  createStrudelSet,
  createAudioProject,
  colors,
  mixTracks,
  restoreLive,
  unique,
  cleanName,
  newFile,
  fileName,
  baseName,
  mixLevel,
  calculatedTempo,
  replaceTempo,
  download,
  addSound,
  clamp,
} from './project'
import { openStore } from './platform/store'
import { checkSpace, sha256 } from './platform/media'
import { ingestRecording, isRecording, isWav } from './platform/recordingImport'
import { checkBundleLimits, maxBundleBytes, maxBundleEntries, unpackSong } from './studio/bundle'
import { recordPerformance } from './arrange/performance'
import { applyBatch } from './studio/edits'
import { checkBackupLimits, maxBackupBytes, maxCodeBytes, maxCodeFiles, runsPatterns } from './studio/song'
import { useStudio } from './studio/useStudio'
import {
  playSong, recordMix, seek, getTick, pauseCheckpoint, isPlaying, stop, setMix, setVolume, getActiveEvents,
  clearPerformanceTrace, getPerformanceTrace, beginPerformance, finishPerformance,
} from './engine'
import { recoverAudio } from './liveAudio'
import { newPatch, stopPreview, setPreviewVolume, patchSlug, waveSamples } from './synth'

function Minimap({ code, go }) {
  const lines = code.split('\n', 400)
  return (
    <button
      className="minimap"
      title="Jump to line"
      onClick={(e) =>
        go(
          Math.floor(
            (e.clientY - e.currentTarget.getBoundingClientRect().top - 10 + e.currentTarget.scrollTop) / 4,
          ) + 1,
        )
      }
    >
      <svg width="100" style={{ height: Math.min(1600, lines.length * 4) }}>
        {lines
          .slice(0, 400)
          .map((line, i) =>
            Array.from(line.matchAll(/\/\/.*|"[^"]+"|[\w$]+|\S/g), (m) => (
              <rect
                key={i + '-' + m.index}
                x={m.index * 1.34}
                y={i * 4}
                width={Math.max(0.8, m[0].length * 1.34 - 0.5)}
                height={2.3}
                rx=".4"
                fill={
                  m[0].startsWith('//')
                    ? '#777985'
                    : m[0][0] === '"'
                      ? '#85c5ac'
                      : /^\d/.test(m[0])
                        ? '#b199da'
                        : m[0].length > 1
                          ? '#edbf71'
                          : '#aeacb7'
                }
              />
            )),
          )}
      </svg>
    </button>
  )
}
// A display name or live mixer adjustment never requires recompilation.
const signature = (p, mediaRevision) => JSON.stringify([
  mediaRevision, p.samplePacks, p.sampleLocks, p.lanes,
  p.patterns.map(f => [f.id, f.homeTrackId, f.source ?? f.phrase]), p.bpm, p.tempoSource, p.patches.map(({ name, ...sound }) => sound),
  p.instruments.map(({ name, ...settings }) => settings),
  p.assets.map(a => [a.id, a.frames, a.sampleRate, a.channels]),
  p.mode, p.mode === 'arrange' && [p.clips, p.loop, p.tempoMap, p.meterMap],
])
async function openSession() {
  let store
  try {
    store = await openStore()
    const initial = await store.start(firstStudio)
    initial.studio.projects.forEach(checkLive)
    return { initial, store }
  } catch (error) {
    store?.close()
    // This session never writes. The original database and legacy key remain
    // available for recovery even when neither can be opened right now.
    let studio
    try {
      studio = upgradeStudio(loadStudio(), uid)
      studio.projects.forEach(checkLive)
    } catch {
      studio = upgradeStudio(withStarter(), uid)
    }
    return { initial: { error, studio, drafts: [] } }
  }
}
function initialPrefs() {
  let data = {}
  try {
    data = JSON.parse(localStorage.getItem('phase.prefs')) || {}
  } catch {}
  return { wrap: innerWidth <= 820, font: 16, minimap: false, volume: 0.8, lineNumbers:true,
    activeLine:true, strudelKeys:true, preset:'custom', ...data, spaces:data.spaces === 4 ? 4 : 2 }
}
export default function App() {
  const [session, setSession] = useState()
  useEffect(() => {
    const opening = openSession()
    opening.then(setSession)
    return () => { opening.then(session => session.store?.close()) }
  }, [])
  if (!session) return <div className="storage-loading" role="status">Opening projects…</div>
  return <StudioView {...session} />
}

function StudioView({ initial, store }) {
  const state = useStudio(initial, store)
  const { studio, project, update, history } = state
  const { host: sampleHost, permission, status: sampleStatus } = useSampleHost(project.id)
  const [prefs, setPrefs] = useState(initialPrefs)
  const [tour, setTour] = useState(() => !initial.error && firstVisit() ? 0 : null)
  const [focus, setFocus] = useState(false)
  const [filter, setFilter] = useState('')
  const [searchGroups, setSearchGroups] = useState({})
  const [sizes, resizeSide] = usePanelSizes()
  const width = useWindowWidth()
  const overlay = width < 1160
  const [inspector, inspect] = useState(() => !overlay)
  const openingClip = song => overlay ? undefined : initialClip(song)
  // A floating inspector should never cover the timeline after a resize.
  useEffect(() => {
    if (overlay) inspect(false)
  }, [overlay])
  const [referenceKeys, setReferenceKeys] = useState(() => {
    try { return JSON.parse(localStorage.getItem('phase.referenceKeys')) || {} } catch { return {} }
  })
  const demo = isDemo(project)
  const referenceKey = referenceKeys[project.id] ?? (demo ? 'C minor' : '')
  function setReferenceKey(value) {
    const keys = { ...referenceKeys, [project.id]:value }
    setReferenceKeys(keys)
    try { localStorage.setItem('phase.referenceKeys', JSON.stringify(keys)) } catch {}
  }
  const { files, patches, active, open } = project
  const file = files.find((f) => f.id === active)
  const labSounds = [...patches, ...project.instruments]
  const sound = labSounds.find((p) => p.id === project.sound) || labSounds[0]
  const samples = useMemo(()=>{
    const context = sampleContext(project)
    return {...context, ...packOptions(context.registry)}
  },[project.sampleLocks,project.samplePacks,project.instruments])
  const readMedia = useMemo(()=>{
    const detached = new Set(project.sampleLocks?.detached)
    return id => detached.has(id) ? Promise.resolve(undefined) : state.readAsset(id)
  },[project.sampleLocks,state.readAsset])
  const [mediaRevision, refreshMedia] = useState(0)
  const [view, setView] = useState(project.mode === 'arrange' ? 'timeline' : 'editor'),
    [explorer, showExplorer] = useState(innerWidth > 820),
    [collapsed, collapse] = useState({})
  const [dialog, setDialog] = useState(null),
    [menu, setMenu] = useState(null),
    [toast, showToast] = useState('')
  const [cursor, setCursor] = useState({ line: 1, col: 1 }),
    [err, setError] = useState(null),
    [logs, setLogs] = useState([])
  const [pinned, pin] = useState(false)
  const [panel, setPanel] = useState(() => openingClip(project) ? 'Clip' : project.mode === 'arrange' ? '' : 'Visualizer'),
    [expanded, setExpanded] = useState(false)
  const dockHeight = Math.round(Math.min(340, innerHeight * (panel === 'Clip' ? 0.34 : width <= 680 ? 0.265 : innerHeight <= 780 ? 0.27 : 0.32)))
  const height = sizes.bottom ?? (panel === 'Mixer' ? clamp(Math.round(innerHeight * .36),245,380) : dockHeight)
  const [space, setSpace] = useState(innerHeight)
  const maxHeight = Math.max(110, Math.floor(Math.min(space * .55, space - 215)))
  const [labBrowser,showLabBrowser] = useState(false)
  const showLeft = (view==='lab' ? labBrowser : explorer) && !focus
  const showRight = inspector && !focus && view !== 'lab'
  const sideLimit = Math.min(480, Math.round(width * .36))
  const leftLimit = Math.max(202, Math.min(sideLimit, width - 540 - (showRight && !overlay ? 230 : 0)))
  const leftSize = clamp(sizes.left ?? Math.round(width * .14), 202, leftLimit)
  const rightLimit = Math.max(230, Math.min(sideLimit, width - 540 - (showLeft ? leftSize : 0)))
  const rightSize = clamp(sizes.right ?? Math.round(width * .175), 230, rightLimit)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSpace(entry.contentRect.height))
    observer.observe(panelRef.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (width < 1160) inspect(false)
  }, [width < 1160])
  function toggleBrowser() {
    setFocus(false)
    if (overlay) inspect(false)
    if (view==='lab') showLabBrowser(!showLeft)
    else showExplorer(!showLeft)
  }
  function showInspector() {
    setFocus(false)
    if (width <= 820) showExplorer(false)
    inspect(!showRight)
  }
  function toggleFocus() {
    if (expanded && view !== 'lab') setExpanded(false)
    else {
      if (overlay) inspect(false)
      if (width <= 820) showExplorer(false)
      setFocus(!focus)
    }
  }
  function revealDock() {
    setFocus(false)
    if (overlay) inspect(false)
    if (width <= 820) showExplorer(false)
  }
  function showLab() {
    revealDock()
    setExpanded(false)
    setView('lab')
  }
  function openMixer() {
    revealDock()
    if (view === 'lab') toggleView(arrange ? 'timeline' : 'editor')
    setPanel('Mixer')
    setExpanded(!(expanded && panel === 'Mixer' && view !== 'lab'))
  }
  function mixChannel(track, changes) {
    update(undefined, [{ type:'mix', targetId:track.id, payload:changes }])
  }
  const arrange = project.mode === 'arrange'
  const [sync,setSync] = useState(false)
  const [recording, setRecording] = useState(false)
  const [print, setPrint] = useState(null)
  async function togglePrint() {
    if (print) return print.finish?.()
    setPrint({})
    try {
      const take = await recordMix()
      setPrint(take)
      const blob = await take.result
      download(project.name + ' - Live.wav',blob)
      notify('Live WAV saved')
    } catch (e) { notify(e.message) }
    finally { setPrint(null) }
  }
  const [reviewTake, setReviewTake] = useState(null)
  const [selectedItem, selectItem] = useState(() => openingClip(project)?.id ?? null)
  const [settingsHost, setSettingsHost] = useState(null)
  const [timelineLane, showTimelineLane] = useState(false)
  const [laneHost, setLaneHost] = useState(null)
  useEffect(() => {
    if (overlay && panel === 'Clip') setPanel('')
  }, [overlay])
  const selectedClip = view === 'timeline' && project.clips.find(c => c.id === selectedItem)
  const dockRecording = selectedClip && project.assets.find(a=>a.id===selectedClip.assetId)
  const dockFile = (!overlay && dockRecording) || (selectedClip && files.find(f => f.id === selectedClip.patternId && f.kind))
  const [lastChannel, rememberChannel] = useState(null)
  const currentChannel = selectedClip?.trackId ?? project.tracks.find(t=>t.id===selectedItem)?.id
  useEffect(()=>{if(currentChannel) rememberChannel(currentChannel)},[currentChannel])
  const targetTrack = currentChannel ?? (view==='timeline' && project.tracks.find(t=>t.id===lastChannel)?.id || project.patterns.find(p=>p.id===active)?.homeTrackId)
  const graph = project.patterns.find(p=>p.id===(view==='timeline'?selectedClip?.patternId:active) && p.kind==='code')
  function showDock(name) {
    revealDock()
    if (view==='lab') toggleView(arrange?'timeline':'editor')
    setExpanded(false)
    setPanel(name)
  }
  const dockPanel = panel === 'Clip' && !dockFile ? '' : panel
  // Follow the clip without changing the separate source editor's open tabs.
  function selectPlacement(id) {
    selectItem(id)
    const clip = project.clips.find(c => c.id === id)
    if (!clip || overlay || focus || ['Devices','Automation','Takes','Visualizer'].includes(panel)) return
    if (clip.assetId || files.some(f => f.id === clip.patternId && f.kind)) setPanel('Clip')
    else if (panel === 'Clip') setPanel('')
  }
  useEffect(() => {
    if (panel === 'Clip' && !dockFile && expanded) setExpanded(false)
  }, [panel, !!dockFile, expanded])
  const [position, setPosition] = useState(0),
    [selection, setSelection] = useState(null),
    [pausedPerformance, setPausedPerformance] = useState(null),
    [performance, setPerformance] = useState(null),
    [pending, setPending] = useState(false)
  const trusted = useRef()
  const externalApproval = useRef()
  const ed = useRef(),
    toastTimer = useRef(),
    generation = useRef(0),
    panelRef = useRef()
  const paused = !!pausedPerformance,
    playing = !!performance,
    dirty = playing && performance.key !== signature(project, mediaRevision)
  const resolved = performance ?? (paused && pausedPerformance.key === signature(project, mediaRevision) ? pausedPerformance : null)
  const bpm = (arrange && project.tempoMap?.[0]?.bpm) || (resolved?.bpm ?? project.bpm)
  const grid = useMemo(() => arrange ? gridFor(project,bpm) : null, [arrange,project.tempoMap,project.meterMap,bpm])
  const canRecord = arrange && !playing && !pending && !print && !recording
  function changeFile(id, changes) {
    const edits = []
    const trackId = project.patterns.find(p => p.id === id).homeTrackId
    if ('code' in changes) edits.push({ type: 'code', targetId: id, payload: { source: changes.code } })
    else if ('name' in changes) {
      edits.push({ type: 'rename', targetId: id, payload: changes })
      edits.push({ type: 'rename', targetId: trackId, payload: changes })
    } else edits.push({ type: 'mix', targetId: trackId, payload: changes })
    update(undefined, edits)
  }
  function travel(direction) {
    const next = state.travel(direction)
    if (next && next.mode !== project.mode) switchMode(next.mode, false)
    else if (view === 'lab' && next && !next.patches.length && !next.instruments.length) setView('editor')
    setError(null)
    setMenu(null)
  }
  const notify = (message) => {
    showToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => showToast(''), 2800)
  }
  useEffect(()=>()=>disconnectDevices(),[project.id])
  useEffect(()=>{
    function reviewLink() {
      if (!location.hash.startsWith('#phase=')) return
      try {
        const shared = readSharedCode(location.hash)
        setDialog({kind:'workspace',shared})
      } catch (err) { notify(err.message) }
      window.history.replaceState(window.history.state,'',location.pathname + location.search)
    }
    reviewLink()
    window.addEventListener('hashchange',reviewLink)
    return ()=>window.removeEventListener('hashchange',reviewLink)
  },[])
  async function openPattern(example, prebake) {
    const { title, code, name:filename, layers=[] } = example
    const safe = title.replace(/[^\p{L}\p{N} _.-]/gu,' ').trim().slice(0,58)
    const name = unique(!safe || /^\.+$/.test(safe) ? 'Untitled' : safe, studio.projects)
    const part = newFile(filename || 'main.strudel', code)
    part.code = code
    const files = prebake ? [newFile('prebake.strudel',prebake.code),part] : [part]
    // Additional tracks come only from the bundled multi-file examples.
    const parts = layers.map((layer,i)=>newFile(layer.name,layer.code,i+1))
    const next = createStrudelSet(name,[...files,...parts])
    const track = file => next.tracks.find(t=>t.id===next.patterns.find(p=>p.id===file.id).homeTrackId)
    layers.forEach(({duck,delaySend,reverbSend},i)=>{
      const row = track(parts[i])
      if (duck) Object.assign(row,{duckFrom:track(part).id, duckDepth:.8})
      if (delaySend) row.delaySend=delaySend
      if (reverbSend) row.reverbSend=reverbSend
    })
    let media
    if (example === vowelExample || example === glasswingExample || labLessons.includes(example)) {
      const { media: originals, ...kit } = await (labLessons.includes(example)
        ? lessonKit(example) : (example === vowelExample ? vowelKit : glasswingKit)(uid()))
      if (!state.isCurrent()) return
      media = originals
      Object.assign(next, kit)
      checkLive(next)
    }
    if (!changeProject({...next,active:part.id}, { media })) throw Error('Finish reviewing your take first.')
    setDialog(null)
  }
  const assets = new Map(project.assets.map(a => [a.id, a]))
  const voices = [...patches, ...sampleSounds(project.instruments).map(p =>
    ({ ...p, asset: assets.get(p.assetId), assets, readAsset: readMedia, notify }))]
  const log = (message, type = 'info', details = {}) =>
    setLogs((prev) => [
      ...prev.slice(-99),
      {
        time: new Date().toLocaleTimeString('en-GB'),
        message,
        type,
        fileId: details.fileId,
        line: details.line,
      },
    ])
  useEffect(() => {
    try {
      localStorage.setItem('phase.prefs', JSON.stringify(prefs))
    } catch {}
    setVolume(prefs.volume)
    setPreviewVolume(prefs.volume)
  }, [prefs])
  useEffect(() => {
    document.title = project.name + ' · Phase'
  }, [project.name])
  useEffect(() => {
    const mq = matchMedia('(max-width:820px)')
    const handle = (e) => showExplorer(!e.matches)
    mq.addEventListener('change', handle)
    return () => mq.removeEventListener('change', handle)
  }, [])
  useEffect(() => {
    const tracks = mixTracks(project)
    const levels = Object.fromEntries(tracks.map(t => [t.id, mixLevel(t, tracks)]))
    setMix(levels, project.tracks, project.buses, project.master)
  }, [project.tracks, project.mode, project.buses, project.master])
  useEffect(() => {
    const cleanup = () => {
      endCapture(false)
      resetPlayback()
      stop()
      stopPreview()
    }
    window.addEventListener('pagehide', cleanup)
    document.addEventListener('visibilitychange', recoverAudio)
    document.addEventListener('pointerup', recoverAudio, true)
    document.addEventListener('touchend', recoverAudio, true)
    return () => {
      cleanup()
      window.removeEventListener('pagehide', cleanup)
      document.removeEventListener('visibilitychange', recoverAudio)
      document.removeEventListener('pointerup', recoverAudio, true)
      document.removeEventListener('touchend', recoverAudio, true)
    }
  }, [])
  useEffect(() => {
    if (!expanded && file?.kind && view === 'editor') setPanel(p => p === 'Visualizer' ? '' : p)
  }, [file?.kind, active, project.id])
  useEffect(() => {
    document.querySelector('.file-tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active, view])
  useEffect(() => {
    function keys(e) {
      if (permission || dialog || e.defaultPrevented || e.target.closest?.('dialog')) return
      if (e.key === 'Escape') {
        if (menu) setMenu(null)
        else if (overlay && showRight) inspect(false)
        else if (focus) setFocus(false)
        else if (expanded) setExpanded(false)
        else if (innerWidth <= 820) { showExplorer(false); showLabBrowser(false) }
        return
      }
      if (e.key === 'f' && view !== 'lab' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat &&
          !e.target.closest?.('input,textarea,select,[contenteditable=true],.cm-editor,.popover')) {
        e.preventDefault()
        if (e.target.closest?.('.bottom') && panel && !expanded) setExpanded(true)
        else toggleFocus()
        return
      }
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key === 'z' || key === 'y') {
        if (e.target.closest?.('textarea,input:not([type=range]),[contenteditable=true]')) return
        travel(e.shiftKey || key === 'y' ? 'redo' : 'undo')
      } else if (key === 'enter') run()
      else if (key === '.') halt()
      else if (key === 's') state.commit(true)
      else if (key === 'k') openTool('actions')
      else if (key === 'b') toggleBrowser()
      else if (key === 'n' && e.shiftKey) createFile()
      else if (key === 'f' && view === 'editor' && file && !file.kind) ed.current?.find()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  function resetPlayback() {
    generation.current++
    setPerformance(null)
    setPending(false)
    setPosition(0)
    setPausedPerformance(null)
  }
  function endCapture(review = true) {
    const take = finishPerformance()
    setRecording(false)
    if (take && review) {
      setReviewTake(take)
      setDialog({ kind: 'performance', take })
    }
  }
  function toggleCapture() {
    if (reviewTake) return setDialog({ kind: 'performance', take: reviewTake })
    if (recording) return halt()
    if (!playing && requestTrust(toggleCapture)) return
    try { beginPerformance() } catch (e) { return notify(e.message) }
    setRecording(true)
    notify('Capturing Live changes · Update to apply edits · No microphone')
    if (!playing) run()
  }
  function createTake(take) {
    const first = take.changes[0].song
    const name = unique(first.name.slice(0, 54) + ' take', studio.projects)
    const base = copySong({ ...first, mode: 'arrange', bpm: take.bpm, name,
      clips: [], scenes: [], lanes: [], loop: null, markers: [], tempoMap: [], meterMap: [] }, uid)
    const edits = recordPerformance({ ...take, base, newId: uid }, take.changes)
    const result = checkLive(applyBatch(base, { projectId: base.id, revision: 0, edits }))
    if (!result.clips.length) throw Error('No audible placements. Unmute a track and play a longer section.')
    checkBackupLimits(result)
    changeProject(base, { edits })
    setReviewTake(null)
    setDialog(null)
    notify('Take opened · Undo once to clear captured placements and gestures')
  }
  function halt() {
    endCapture()
    resetPlayback()
    stop()
    stopPreview()
    if (playing || pending) log('Playback stopped.')
  }
  async function pause() {
    const tick = getTick()
    const n = generation.current
    let clock
    try {
      clock = await pauseCheckpoint()
    } catch (error) {
      if (n !== generation.current || error.name === 'AbortError') return
      halt()
      reportError(error)
      return
    }
    if (n !== generation.current) return
    halt()
    setPosition(tick)
    // Only edits made after Pause should invalidate the displayed tempo.
    setPausedPerformance({ bpm, ...clock, calculated: performance.calculated, key: signature(project, mediaRevision) })
  }
  async function locate(tick) {
    setPosition(tick)
    if (!playing) {
      if (pending) {
        generation.current++
        stop()
        setPending(false)
      }
      return
    }
    const n = ++generation.current
    setPending(true)
    try {
      await seek(tick)
    } catch (e) {
      if (n === generation.current) {
        setPerformance(null)
        if (e.name !== 'AbortError') reportError(e)
      }
    } finally {
      if (n === generation.current) setPending(false)
    }
  }
  function reportError(e) {
    revealDock()
    setError(e)
    setPanel('Console')
    setExpanded(false)
    setView(arrange && !e.fileId ? 'timeline' : 'editor')
    log(e.message, 'error', e)
    if (e.fileId) openFile(e.fileId, e.line)
  }
  // An external Start must never approve source or bypass a pending review.
  useEffect(() => devices.onTransport(command => {
    if (command === 'stop') {
      if (dialog?.kind === 'trust' && dialog.external) setDialog(null)
      halt()
    } else if (arrange || sync) notify('Use Live mode and turn off tab sync to follow MIDI.')
    else if (pending || dialog) notify('Finish the current action before starting from MIDI.')
    else run(undefined, true)
  }))

  function requestTrust(callback, external = false, standalone = false) {
    const names = conflicts(project)
    // Keep one-click playback for the bundled music and generated phrases.
    // Check the actual source, never a project name or a persisted trust flag.
    const customCode = (standalone || runsPatterns(project)) && project.patterns.some(p =>
      p.kind === 'code' && p.source.trim() && !starterParts.some(([, code]) => code === p.source))
    if (!names.length && !customCode) return false
    const key = JSON.stringify([project.id, names, extensionReviewKey(project)])
    const source = externalSource(project)
    if (trusted.current === key && (!external || externalApproval.current === source)) return false
    setDialog({kind:'trust', external, confirm() {
      if (!state.isCurrent() || externalSource(history.current) !== source) {
        setDialog(null)
        notify('This set changed. Review the current files before playing.')
        return
      }
      trusted.current = key
      externalApproval.current = source
      setDialog(null)
      callback()
    }})
    return true
  }
  function externalSource(song) {
    return JSON.stringify([song.id, song.patterns.map(p=>[p.id,p.name,p.kind,p.source ?? p.phrase])])
  }
  async function run(p, external = false) {
    state.commit()
    p ??= history.current
    if (external && externalSource(p) !== externalSource(project)) {
      notify('This set changed. Send Start again to review it.')
      return
    }
    if (requestTrust(()=>run(p,external),external)) return
    const n = ++generation.current
    setPending(true)
    try {
      ed.current?.flash?.()
      const result = await playSong(p, {
        sampleHost,
        readAsset: readMedia,
        from: playing ? undefined : position,
        resume: paused, sync,
        checkpoint: paused && !sync && !arrange ? resolved : undefined,
        onEnd: resetPlayback,
        onError: (e) => {
          endCapture()
          resetPlayback()
          reportError(e)
        },
        onWarning: (e) => {
          log(e.message, 'warn', e)
          notify(e.message)
        },
      })
      if (n !== generation.current) return
      setError(null)
      setPausedPerformance(null)
      setPerformance({ ...result, calculated: calculatedTempo(p, result.tempoFileId), key: signature(p, mediaRevision) })
      log(
        (playing ? 'Updated' : 'Playing') + ' ' + p.name + ' · ' + Number(result.bpm.toFixed(2)) + ' BPM',
        'success',
      )
    } catch (e) {
      if (n !== generation.current) return
      // A keyboard update may supersede a seek that already released its graph.
      if (!isPlaying()) {
        endCapture()
        setPerformance(null)
      }
      if (e.name !== 'AbortError') reportError(e)
    } finally {
      if (n === generation.current) setPending(false)
    }
  }
  function setTempo(bpm) {
    const changes = replaceTempo(project, bpm)
    const edits = [{ type: 'tempo', targetId: project.id, payload: { bpm } }]
    changes.files.forEach((f, i) => {
      if (f.code !== files[i].code) edits.push({ type: 'code', targetId: f.id, payload: { source: f.code } })
    })
    update(undefined, edits)
    if (playing && !dirty) run(history.current)
    else if (playing) notify('Update to apply this tempo with your edits.')
  }
  function toggleView(next) {
    setFocus(false)
    if (overlay) inspect(false)
    if (next === 'lab' && !labSounds.length) {
      createSound()
      return
    }
    if (next === 'editor' || next === 'lab') setExpanded(false)
    setView(next)
    if (innerWidth <= 820) { showExplorer(false); showLabBrowser(false) }
  }
  function repitchPattern(clip) {
    if (recording || reviewTake || print) return notify('Finish capture before rendering a clip.')
    state.commit()
    const open = () => {
      if (playing || pending || paused) halt()
      stopPreview()
      setDialog({kind:'repitch-clip', clipId:clip.id})
    }
    if (!requestTrust(open, false, true)) open()
  }
  function openResample(patternId) {
    if (recording || reviewTake || print) return notify('Finish capture before resampling.')
    state.commit()
    const open = () => {
      if (playing || pending) halt()
      stopPreview()
      setDialog({ kind:'resample', patternId })
    }
    // A standalone render compiles shared helpers even on an empty timeline.
    if (!requestTrust(open, false, true)) open()
  }
  function editRecording(asset, range, warnings, vocal=false) {
    if (recording || reviewTake || print) return notify('Finish capture before editing a recording.')
    state.commit()
    if (playing || pending) halt()
    stopPreview()
    setDialog({ kind:'recording-editor', asset, range, warnings, vocal })
  }
  async function saveSample(bytes, name, signal, derivedFrom) {
    const file = new File([bytes], name, { type:'audio/wav' })
    return load([file], signal, { derivedFrom })
  }
  function openSampler(kind, buffer) {
    if (recording || reviewTake || print) return notify('Finish capture before editing samples.')
    state.commit()
    stopPreview()
    setDialog({ kind, buffer })
  }
  async function saveStretch(file, settings, signal) {
    await load([file], signal, { derivedFrom:sound.assetId, stretch:settings })
    setDialog(null)
  }
  function addSamplerPattern(source, payload) {
    const name = unique(sound.slug.slice(0, 54) + (payload.steps ? ' chops' : ' keys') + '.strudel', files, true)
    copyLayer(null, { kind:'code', source }, '', playing ? getTick() : position, name, false,
      [{ type:'instrument', targetId:sound.id, payload }])
    setDialog(null)
  }
  function openRecorder(requestedTrack) {
    if (!canRecord) return
    if (requestTrust(()=>openRecorder(requestedTrack))) return
    state.commit()
    stopPreview()
    setExpanded(false)
    toggleView('timeline')
    const track = typeof requestedTrack==='string' ? requestedTrack : currentChannel
    setDialog({ kind: 'recorder', track, tick: position })
  }
  function saveRecording(takes, overdub, reason) {
    if (!state.isCurrent()) throw Error('Reopen this project to recover the take.')
    const { edits, media, clips } = recordEdits(history.current, takes, overdub)
    update(undefined, edits, media)
    refreshMedia(value => value + 1)
    selectItem(clips[0].id)
    if (!overlay && panel!=='Takes') setPanel('Clip')
    setPausedPerformance(null)
    setPosition(clips[0].start)
    setDialog(null)
    const warnings = [...new Set([reason, ...takes.flatMap(t => t.warnings)].filter(Boolean))]
    if (warnings.length) log(warnings.join(' '), 'warn')
    notify(warnings.join(' ') || (clips.length > 1 ? 'Recorded two inputs on separate tracks' : 'Take added to Arrange'))
  }
  function transcribe(asset, trimFrames, clip) {
    const take = project.takes.find(t => clip ? t.id === clip.takeId : t.assetId === asset.id)
    const start = clip?.start ?? take?.start ?? (playing ? getTick() : position)
    if (playing || pending) halt()
    setDialog({ kind: 'transcribe', asset, trimFrames, start, tempoMap: take?.tempoMap })
  }
  function placeRecording(asset, start, trackId) {
    if (recording || reviewTake) return notify('Finish performance capture before arranging.')
    const edits = []
    if (!arrange) edits.push({ type: 'mode', targetId: project.id, payload: { mode: 'arrange' } })
    if (!trackId) {
      trackId = uid()
      const name = unique(baseName(asset.name) || 'Audio', project.tracks)
      const track = { id: trackId, name, color: colors[(project.tracks.length + 2) % colors.length],
        volume: .85, muted: false, solo: false, pan: 0, outputId: 'master' }
      edits.push({ type: 'add', targetId: project.id, payload: { track } })
    }
    const clip = newRegion(uid(), asset, trackId, start, project.tempoMap?.length ? gridFor(project,bpm) : bpm)
    try {
      update(undefined, [...edits, addClip(project, clip)])
      switchMode('arrange', false)
      selectItem(clip.id)
      if (!overlay) setPanel('Clip')
      setDialog(null)
    } catch (error) { notify(error.message) }
  }
  function switchMode(mode, edit = true) {
    if (edit && mode === 'live' && !files.length) {
      setDialog({
        title: 'Create a Live pattern', action: 'Create pattern', value: 'main.strudel',
        hint: 'Add a pattern to play in Live. Your audio clips stay on the timeline.',
        confirm: name => {
          const blank = newFile(name, '', project.tracks.length)
          update({ active: blank.id, open: [blank.id] }, [
            addFileEdit(blank), { type: 'mode', targetId: project.id, payload: { mode } },
          ])
          switchMode(mode, false)
        },
      })
      return
    }
    if (mode !== project.mode) {
      halt()
      selectItem(null)
      setSelection(null)
      setError(null)
      if (edit) update(undefined, [{ type: 'mode', targetId: project.id, payload: { mode } }])
      setPanel(mode === 'arrange' ? '' : 'Visualizer')
    }
    setExpanded(false)
    toggleView(mode === 'arrange' ? 'timeline' : 'editor')
  }
  function changeProject(p, extra = {}) {
    setFilter('')
    setFocus(false)
    if (!extra.edits && (recording || reviewTake)) {
      notify(recording ? 'Finish capture before changing projects.' : 'Review your take and create a project or discard it first.')
      return
    }
    halt()
    trusted.current = null
    clearPerformanceTrace()
    selectItem(openingClip(p)?.id ?? null)
    setSelection(null)
    setLogs([])
    setError(null)
    setExpanded(false)
    setPanel(openingClip(p) ? 'Clip' : p.mode === 'arrange' ? '' : 'Visualizer')
    setView(p.mode === 'arrange' ? 'timeline' : 'editor')
    collapse({})
    state.changeProject(p, extra.projects, extra.leaveId, extra.edits, extra.media)
    return true
  }
  const [requestedDemo, requestDemo] = useState(null)
  async function openDemo() {
    if (recording || reviewTake || print) return notify('Finish capture before opening the example.')
    // Keep earlier editions and edits intact when installing the current demo.
    const existing = studio.projects.find(s => isDemo(s) && s.assets.some(a => a.name === 'Vox take 02.wav' || a.name === 'Room air.wav'))
    try {
      const {song, media} = existing ? {song:existing} : await nightTransit(unique('Night Transit', studio.projects))
      if (!state.isCurrent()) return
      if (project.id !== song.id && !changeProject(song,{media})) return
      requestDemo(song.id)
    } catch (error) { notify(error.message) }
  }
  // Switch playback only after the correct project owns the edit history.
  // A normal project switch or reload still respects the saved playback mode.
  useEffect(() => {
    if (requestedDemo !== project.id) return
    requestDemo(null)
    switchMode('arrange')
    const clip = openingClip({ ...project, mode:'arrange' })
    selectItem(clip?.id ?? null)
    if (clip) setPanel('Clip')
    if (!overlay) {
      inspect(true)
      showExplorer(true)
    }
  }, [requestedDemo, project.id])
  useEffect(() => {
    // An explicit demo link opens the example alongside saved projects.
    // A subsequent ordinary reload should reopen the user's last project.
    const url = new URL(location.href)
    if (initial.error || url.hash.startsWith('#phase=') || url.searchParams.get('demo') !== 'night-transit') return
    openDemo()
    url.searchParams.delete('demo')
    window.history.replaceState(window.history.state, '', url)
  }, [])
  function nameAvailable(text, items, ignore) {
    const name = cleanName(text)
    if (items.some((f) => f.id !== ignore && f.name.toLowerCase() === name.toLowerCase()))
      throw Error('That name is already in use.')
    return name
  }
  function resolveConflict() {
    const leaveId = state.status.error.conflict
    const original = state.conflictSong
    const projects = studio.projects.filter(p => p.id !== leaveId)
    if (original) {
      const name = unique(original.name.slice(0, 67) + ' copy', studio.projects)
      const copy = { ...copySong(original, uid), name }
      projects.push(copy)
      changeProject(copy, { projects, leaveId })
    } else {
      // A stale delete was rejected. Keep the other tab's project on disk.
      changeProject(project, { projects, leaveId })
    }
  }
  function projectDialog(kind) {
    const copy = kind === 'Duplicate',
      rename = kind === 'Rename',
      removing = kind === 'Delete'
    setDialog({
      title: kind === 'New' ? 'New blank project' : kind + ' project',
      value: rename ? project.name : unique(copy ? project.name.slice(0, 67) + ' copy' : 'Untitled', studio.projects),
      action: removing ? 'Delete' : rename ? 'Rename' : 'Create',
      remove: removing,
      hint: removing
        ? 'Delete “' +
          project.name +
          '” and all its code and sounds from this browser? This cannot be undone.'
        : kind === 'New audio' ? 'Start on the timeline and add audio or video from your device.'
        : kind === 'New' ? 'Start with an empty Strudel file. You can add more patterns and arrange them later.'
        : '',
      confirm: (value) => {
        if (removing) {
          const remaining = studio.projects.filter((p) => p.id !== project.id)
          if (!remaining.length) remaining.push(createProject('Untitled'))
          changeProject(remaining[0], { projects: remaining })
          return
        }
        const name = nameAvailable(value, studio.projects, rename ? project.id : null)
        if (rename) update(undefined, [{ type: 'rename', targetId: project.id, payload: { name } }])
        else if (copy) changeProject({ ...copySong(state.documentSong, uid), name })
        else changeProject(kind === 'New audio' ? createAudioProject(name) : createProject(name))
      },
    })
  }
  function openFile(id, line, column) {
    const current = history.current
    if (!current.patterns.some(p => p.id === id)) return
    // Return to the same placement after editing its linked source.
    if (!current.clips.some(c => c.id === selectedItem && c.patternId === id)) selectItem(null)
    update({ active: id, open: current.open.includes(id) ? current.open : [...current.open, id] })
    setExpanded(false)
    toggleView('editor')
    if (line) requestAnimationFrame(() => ed.current?.goToLine(line,column))
  }
  function addFileEdit({ id, name, code, ...mix }) {
    const homeTrackId = uid()
    return {
      type: 'add', targetId: project.id, payload: {
        pattern: { id, name, kind: 'code', source: code, homeTrackId },
        track: { id: homeTrackId, name, pan: 0, outputId: 'master', ...mix },
      },
    }
  }
  function closeFile(id, remove = false) {
    const edits = []
    const next = open.filter((k) => k !== id)
    const changes = {
      open: next,
      active: id === active ? next[open.indexOf(id)] || next.at(-1) || null : active,
    }
    if (remove) {
      edits.push({ type: 'remove', targetId: id })
      if (files.length === 1 && !arrange) {
        const blank = newFile('main.strudel')
        edits.push(addFileEdit(blank))
        changes.open = [blank.id]
        changes.active = blank.id
      }
    }
    try {
      update(changes, edits)
      if (remove) halt()
    } catch (e) { notify(e.message) }
  }
  function appendFiles(list, sounds = [], apply = update) {
    if (!list.length) throw Error('No Strudel files found.')
    const active = list[0].id
    apply({
      active, open: [...open, ...list.map((f) => f.id)],
      ...(sounds.length ? { sound: sounds[0].id } : {}),
    }, [...list.map(addFileEdit), ...sounds.map(addPatchEdit)])
    collapse({ ...collapsed, files: false })
    toggleView('editor')
    setExpanded(false)
    requestAnimationFrame(() => ed.current?.focus())
  }
  function changePhrase(payload, id = active) {
    const edits = [{ type: 'phrase', targetId: id, payload }]
    const song = state.documentSong
    checkBackupLimits(applyBatch(song, { projectId: song.id, revision: song.revision, edits }))
    update(undefined, edits)
  }
  function newVisual(kind) {
    const notes = kind === 'notes'
    const name = unique(notes ? 'Piano.strudel' : 'Drums.strudel', files, true)
    const phrase = notes ? { length: ticksPerCycle, events: [] } : stepsToPhrase(defaultKit, [])
    try {
      copyLayer(null, { kind, phrase }, '', playing ? getTick() : position, name, false)
    } catch (e) { notify(e.message) }
  }
  function openCanvas(id, performance = false) {
    if (recording || reviewTake || print) return notify('Finish capture before opening the node canvas.')
    state.commit()
    stopPreview()
    if(playing||pending) halt()
    setDialog({kind:'modular',id,performance})
  }
  function saveSketches(sketches) {
    const song=state.documentSong
    const edits=[{type:'nodeGallery',targetId:song.id,payload:{sketches}}]
    checkBackupLimits(applyBatch(song,{projectId:song.id,revision:song.revision,edits}))
    update(undefined,edits)
  }
  function saveCanvas({source,nodes,patch,replaceId,groups,place}) {
    const edits=[]
    const song=state.documentSong
    if(patch) edits.push(addPatchEdit(patch))
    if(groups!==song.nodeGroups && (groups.length||song.nodeGroups))
      edits.push({type:'nodeGroups',targetId:song.id,payload:{groups}})
    if (place) {
      let pattern = song.patterns.find(p=>p.id===replaceId)
      if(pattern) edits.push({type:'modular',targetId:replaceId,payload:{source,nodes}})
      else {
        const name=unique('Modular.strudel', files, true)
        const create=addFileEdit(newFile(name,'',files.length))
        pattern = create.payload.pattern = {...create.payload.pattern,kind:'code',source,modular:{version:1,nodes,printed:source}}
        edits.push(create)
      }
      if (song.clips.some(c=>c.trackId===pattern.homeTrackId && c.frozenPrint)) throw Error('Restore the frozen track before placing this graph.')
      if (!arrange) edits.push({type:'mode',targetId:song.id,payload:{mode:'arrange'}})
      const clock=grid ?? gridFor(song,bpm)
      const bar=clock.position(position).bar
      const clip=newClip(uid(),pattern.id,pattern.homeTrackId,position,clock.tick(bar+4)-clock.tick(bar))
      edits.push(addClip(song,clip))
      const selection={active:pattern.id,open:open.includes(pattern.id)?open:[...open,pattern.id]}
      checkBackupLimits(applyBatch(song,{projectId:song.id,revision:song.revision,edits,selection}))
      update(selection,edits)
      switchMode('arrange',false)
      selectItem(clip.id)
      setPanel('')
    } else if(replaceId) {
      edits.push({type:'modular',targetId:replaceId,payload:{source,nodes}})
      const selection={active:replaceId,open:open.includes(replaceId)?open:[...open,replaceId]}
      checkBackupLimits(applyBatch(song,{projectId:song.id,revision:song.revision,edits,selection}))
      update(selection,edits)
      toggleView('editor')
    } else {
      const name=unique('Modular.strudel',files,true)
      copyLayer(null,{kind:'code',source,modular:{version:1,nodes,printed:source}},'',position,name,false,edits)
    }
    trusted.current=null
    setDialog(null)
    if(place) notify('Graph placed at the playhead · Undo removes this edit')
    else if(patch) notify(patch.name+' added to Sound Lab')
    else notify('Modular pattern saved · Press Play to run')
  }
  const patternMenu = (
    <MenuButton title="New pattern" aria-label="New pattern" className="new-pattern" menu={<>
      <h4>New pattern</h4>
      <button onClick={() => newVisual('notes')}><Piano /> Piano Roll</button>
      <button onClick={() => newVisual('drums')}><PatternIcon kind="drums" /> Drums</button>
      <button onClick={()=>openCanvas()}><Cable/> Modular composition</button>
      <button onClick={() => createFile()}><CodeXml /> Code file <small>⌘ ⇧ N</small></button>
    </>}>
      <Plus /><span>New pattern</span>
    </MenuButton>
  )
  function copyLayer(original, content, label, start, name, muted = true, soundEdits = []) {
    name ??= unique(baseName(original).slice(0, 48) + ' ' + label + '.strudel', files, true)
    const fresh = newFile(name, '', files.length)
    const edit = addFileEdit({ ...fresh, muted })
    const { id, homeTrackId } = edit.payload.pattern
    edit.payload.pattern = { id, name, homeTrackId, ...content }
    const edits = [...soundEdits, edit]
    if (arrange && start != null) {
      const bar = grid.position(start).bar
      const length = content.phrase?.length ?? (grid.tick(bar+4) - grid.tick(bar))
      edits.push(addClip(project,newClip(uid(),id,homeTrackId,start,length)))
    }
    const selection = { active: id, open: [...open, id] }
    const song = state.documentSong
    checkBackupLimits(applyBatch(song, { projectId: song.id, revision: song.revision, edits, selection }))
    update(selection, edits)
    collapse({ ...collapsed, files: false })
    setExpanded(false)
    toggleView('editor')
    if (muted) notify(name + ' added muted · Unmute in Mixer')
    else if (arrange) notify(name + ' placed in Arrange')
  }
  function visualCopy() {
    const parsed = readPhrase(file.code, voices, project)
    if (!parsed.ok) {
      setDialog({ kind: 'unsupported', reason: parsed.reason })
      return
    }
    try {
      copyLayer(file.name, { kind: phraseKind(parsed.phrase), phrase: parsed.phrase },
        'visual', playing ? getTick() : position)
    } catch (e) { notify(e.message) }
  }
  function openCapture(clipId) {
    setDialog({ kind: 'capture', trace: getPerformanceTrace(project.id), clipId })
  }
  function createFile(source) {
    const suggestion = source ? baseName(source.name) + ' copy.strudel' : 'pattern.strudel'
    setDialog({
      title: source ? 'Duplicate file' : 'New code file',
      value: unique(suggestion, files, true),
      label: 'File name',
      action: 'Create',
      confirm: (value) => {
        const name = nameAvailable(fileName(value), files)
        if (source?.kind) {
          const { kind, phrase } = project.patterns.find(p => p.id === source.id)
          copyLayer(source.name, { kind, phrase }, 'copy', null, name)
        } else appendFiles([newFile(name, source && duplicateCode(source.code), files.length)])
      },
    })
  }
  function addPatchEdit(patch) {
    return { type: 'add', targetId: project.id, payload: { patch } }
  }
  function workshop(mode, { recordMidi = false, buffer } = {}) {
    if (recording || reviewTake || print) return notify('Finish capture before opening the sound tools.')
    if (mode==='vocals') {
      const input=assets.get(sound.assetId)??project.assets.find(a=>a.format==='wav')
      if(!input)return setDialog({kind:'vocal-source'})
      return editRecording(input,sound.trimFrames,undefined,true)
    }
    state.commit()
    stopPreview()
    const fresh=!!sound.assetId && !['rack','playing'].includes(mode)
    const initial=fresh?addSound(newPatch(sound.name.slice(0,48)+' Synth'),voices):
      voices.find(v=>v.id===sound.id && v.slug===sound.slug)
    const timeline = arrange ? () => {
      const running = isPlaying()
      return { grid, playing: running, tick: running ? getTick() : position }
    } : undefined
    // Carry the sampler's decoded audio across the dialog transition.
    const voice = initial.assetId && buffer ? { ...initial, buffer } : initial
    setDialog({kind:'workshop',mode,initial:voice,fresh,sourceId:sound.assetId,recordMidi,timeline})
  }
  function saveDesign(p,pattern,soundChanged) {
    const {id,slug,name,...fields}=p
    const result=dialog.fresh?addSound({...p,slug:patchSlug(name)},voices):p
    const edit=dialog.fresh?addPatchEdit(result):p.assetId?
      {type:'instrument',targetId:id,payload:{design:p.design}}:
      {type:'patch',targetId:id,payload:fields}
    if(pattern) {
      const content=pattern.code?{kind:'code',source:motionCode(result)}:{kind:'notes',phrase:pattern.phrase}
      const title = pattern.code ? result.slug.slice(0, 50) + ' motion'
        : result.name.slice(0, 50).trimEnd().replace(/[\x00-\x1f<>:"/\\|?*]/g, '-') + ' take'
      const filename = unique(title + '.strudel', files, true)
      const start = pattern.start ?? (playing ? getTick() : position)
      copyLayer(null,content,'',start,filename,false,pattern.phrase && !soundChanged ? [] : [edit])
    } else {
      const song=state.documentSong
      const selection={sound:result.id}
      checkBackupLimits(applyBatch(song,{projectId:song.id,revision:song.revision,edits:[edit],selection}))
      update(selection,[edit])
    }
    setDialog(null)
  }
  function openWave(field, osc) {
    if (recording || reviewTake || print) return notify('Finish capture before editing a wavetable.')
    state.commit()
    stopPreview()
    const patch = sound[field] ? sound : { ...sound, [field]:{ ...osc, enabled:true } }
    setDialog({ kind:'wave-editor', patch, field })
  }
  function extractWave(asset, initialRange) {
    if (recording || reviewTake || print) return notify('Finish capture before extracting a cycle.')
    state.commit()
    stopPreview()
    // A fresh patch auditions the recording on its own, at the original
    // harmonic balance. No other oscillators or detuning mask the cycle.
    const patch = addSound(newPatch(baseName(asset.name).slice(0, 52) + ' Wave'), voices)
    patch.oscA.position = 0
    patch.oscA.frames = [Array.from(waveSamples(patch.oscA))]
    patch.oscA.table = 'Custom'
    patch.oscA.voices = 1
    patch.oscB.enabled = false
    patch.cutoff = 18000
    patch.drive = patch.reverb = patch.envAmount = 0
    setDialog({ kind:'wave-editor', patch, field:'oscA', initialAssetId:asset.id, initialRange })
  }
  function saveWave(osc) {
    const { patch, field, initialAssetId } = dialog
    const edits = [initialAssetId ? addPatchEdit({ ...patch, [field]:osc }) :
      { type:'patch', targetId:patch.id, payload:{ [field]:osc } }]
    const song = state.documentSong
    const selection = { sound:patch.id }
    checkBackupLimits(applyBatch(song, { projectId:song.id, revision:song.revision, edits, selection }))
    update(selection, edits)
    setDialog(null)
    if (initialAssetId) {
      collapse({ ...collapsed, sounds:false })
      setExpanded(false)
      // The new patch may be the project's first sound.
      showLab()
      if (innerWidth <= 820) showExplorer(false)
    }
  }
  function createSound(source) {
    setDialog({
      title: source ? 'Duplicate sound' : 'New sound',
      value: unique(source ? source.name + ' copy' : 'New Sound', labSounds),
      action: 'Create',
      confirm: (value) => {
        const name = nameAvailable(value, labSounds)
        const patch = addSound(source ? { ...source, name, slug: patchSlug(name) } : newPatch(name), voices)
        update({ sound: patch.id }, [addPatchEdit(patch)])
        collapse({ ...collapsed, sounds: false })
        showLab()
        if (innerWidth <= 820) showExplorer(false)
      },
    })
  }
  function selectSound(id) {
    update({ sound: id })
    toggleView('lab')
  }
  function insert(text) {
    if (!file || file.kind) {
      appendFiles([newFile(unique('pattern.strudel', files, true), text, files.length)])
      return
    }
    toggleView('editor')
    setExpanded(false)
    requestAnimationFrame(() => ed.current?.insert(text))
  }
  function useSound(patch) {
    if (patch.assetId) {
      try {
        const source = 'note("[a3,c4,e4]").s("' + patch.slug + '")'
        const name = unique(patch.slug.slice(0, 63) + '.strudel', files, true)
        copyLayer(null, { kind: 'code', source }, '', playing ? getTick() : position, name, false)
      } catch (error) { notify(error.message) }
      return
    }
    const text = '$: note("c4 eb4 g4 bb4").s("' + patch.slug + '")'
    if (!file || file.kind) {
      insert(text)
      return
    }
    // Appending a labeled pattern can silence an existing unlabeled REPL
    // expression. Give the sound its own file if this happens.
    if (file.code.trim() && !/^\s*\$:/m.test(file.code)) {
      const name = unique(patch.slug + '.strudel', files, true)
      appendFiles([newFile(name, text + '\n', files.length)])
      notify('Added ' + patch.name + ' to ' + name)
      return
    }
    changeFile(file.id, { code: (file.code.trim() ? file.code.trimEnd() + '\n\n' : '') + text + '\n' })
    toggleView('editor')
    setExpanded(false)
    requestAnimationFrame(() => ed.current?.goToLine(10000000))
    notify('Added ' + patch.name + ' to ' + file.name)
  }
  function fileMenu(f) {
    return (
      <>
        <button onClick={() => changeFile(f.id, { muted: !f.muted, solo: false })}>
          <VolumeX />
          {f.muted ? 'Unmute' : 'Mute'} pattern
        </button>
        <button onClick={() => changeFile(f.id, { solo: !f.solo, muted: false })}>
          <AudioLines />
          {f.solo ? 'Unsolo' : 'Solo'} pattern
        </button>
        <hr />
        <button
          onClick={() =>
            setDialog({
              title: 'Rename file',
              value: f.name,
              confirm: (v) => changeFile(f.id, { name: nameAvailable(fileName(v), files, f.id) }),
            })
          }
        >
          <Pencil /> Rename
        </button>
        <button onClick={() => createFile(f)}>
          <Copy /> Duplicate
        </button>
        {!f.kind && <button onClick={()=>openCanvas(f.id)}><Cable/> Open in nodes</button>}
        <button onClick={() => openResample(f.id)}>
          <AudioLines /> Render pattern to Sound Lab
        </button>
        <button onClick={() => download(f.name, f.code, 'text/plain')}>
          <Download /> Export file
        </button>
        <hr />
        <button
          className="remove"
          onClick={() =>
            setDialog({
              title: 'Delete file',
              hint: 'Delete “' + f.name + '” from this project?',
              remove: true,
              action: 'Delete',
              confirm: () => closeFile(f.id, true),
            })
          }
        >
          <Trash2 /> Delete
        </button>
      </>
    )
  }
  function soundMenu(s) {
    return (
      <>
        <button onClick={() => selectSound(s.id)}>
          <SlidersHorizontal />
          Edit in Sound Lab
        </button>
        {s.assetId && <button onClick={() => editRecording(assets.get(s.assetId), s.trimFrames)}>
          <Pencil /> Edit recording
        </button>}
        {s.assetId && <button onClick={() => extractWave(assets.get(s.assetId), s.trimFrames)}>
          <AudioLines /> Extract cycle
        </button>}
        <button onClick={() => openResample()}>
          <AudioLines /> Resample to Sound Lab
        </button>
        <button onClick={() => useSound(s)}>
          <FilePlus2 />
          Add pattern
        </button>
        <button onClick={() => insert('.s("' + s.slug + '")')}>
          <ArrowRightToLine />
          Insert .s() at cursor
        </button>
        <hr />
        <button
          onClick={() =>
            setDialog({
              title: 'Rename sound',
              value: s.name,
              hint: 'The code name “' + s.slug + '” will stay the same so existing patterns keep playing.',
              confirm: (v) => {
                const name = nameAvailable(v, labSounds, s.id)
                update(undefined,
                  [{ type: 'rename', targetId: s.id, payload: { name } }])
              },
            })
          }
        >
          <Pencil />
          Rename
        </button>
        {!s.assetId && <>
        <button onClick={() => createSound(s)}>
          <Copy />
          Duplicate
        </button>
        <button onClick={() => download(s.slug + '.patch.json', JSON.stringify(s, null, 2))}>
          <Download /> Export sound
        </button>
        </>}
        <hr />
        <button
          className="remove"
          onClick={() =>
            setDialog({
              title: 'Delete sound',
              hint: 'Delete “' + s.name + '”? Patterns using “' + s.slug + '” will lose this sound.',
              remove: true,
              action: 'Delete',
              confirm: () => {
                const rest = labSounds.filter((p) => p.id !== s.id)
                update({ sound: s.id === sound?.id ? rest[0]?.id ?? null : sound?.id ?? null },
                  [{ type: 'remove', targetId: s.id }])
                if (!rest.length) setView('editor')
              },
            })
          }
        >
          <Trash2 /> Delete
        </button>
      </>
    )
  }
  async function load(list, signal, { relinkId, newSet, onStatus, derivedFrom, stretch, syllables, freeze, renderClip } = {}) {
    const revision = history.current.revision
    function checkTarget() {
      signal.throwIfAborted()
      if (!state.isCurrent() || revision !== history.current.revision)
        throw Error('The project changed during import. Please retry.')
    }
    function applyImport(selection, edits) {
      const song = state.documentSong
      checkBackupLimits(applyBatch(song, { projectId: song.id, revision, selection, edits }))
      update(selection, edits)
    }
    const recordings = list.some(isRecording)
    if (newSet && (recordings || list.some(f=>/\.json$|\.phase.*\.zip$/i.test(f.name))))
      throw Error('Choose code files or a ZIP of patterns for the new project.')
    const size = list.reduce((a, f) => a + f.size, 0)
    async function preflight(assets) {
      const missing = []
      for (const item of assets) {
        checkTarget()
        const prior = await state.readAsset(item.asset.id)
        if (!prior || await sha256(prior) !== item.asset.id) missing.push(item)
      }
      await checkSpace(missing.reduce((size, entry) => size + (entry.bytes.size ?? entry.bytes.length), 0))
      checkTarget()
      return missing
    }
    if (recordings) {
      if (!list.every(isRecording)) throw Error('Import audio and video separately from code or backups.')
      if (relinkId && list.length !== 1) throw Error('Select one matching recording to relink.')
      if (size > maxBundleBytes || list.length + 2 > maxBundleEntries)
        throw Error('Choose up to 1,022 recordings totaling at most 256 MiB.')
      const incoming = new Map()
      let wavBytes = 0
      for (const file of list) {
        checkTarget()
        onStatus?.(isWav(file) ? 'Checking ' + file.name + '…' : 'Converting ' + file.name + ' to WAV…')
        const item = await ingestRecording(file, signal)
        checkTarget()
        if (derivedFrom && item.asset.id !== derivedFrom) item.asset.derivedFrom = derivedFrom
        if (relinkId && item.asset.id !== relinkId)
          throw Error('The audio does not match. Choose the original file or the exact WAV from a project backup.')
        if (incoming.has(item.asset.id)) continue
        wavBytes += item.bytes.length
        if (wavBytes > maxBundleBytes) throw Error('Converted WAVs exceed 256 MiB. Import fewer recordings at once.')
        incoming.set(item.asset.id, item)
      }
      onStatus?.('Checking storage…')
      const edits = [...incoming.values()].filter(({ asset }) => !project.assets.some(a => a.id === asset.id))
        .map(({ asset }) => ({ type: 'add', targetId: project.id, payload: { asset } }))
      const detached = project.sampleLocks?.detached
      if (detached?.some(id=>incoming.has(id))) edits.push({
        type:'sampleLocks', targetId:project.id,
        payload:{...project.sampleLocks,detached:detached.filter(id=>!incoming.has(id))},
      })
      let selection
      if (renderClip) {
        if (renderClip.revision !== revision) throw Error('The project changed during rendering. Try again.')
        // Keep the audible clock when the last code-driven placement becomes
        // audio. Stopped edits and reloading must use that same duration.
        if (!project.tempoMap?.length && project.bpm !== renderClip.bpm)
          edits.push({type:'tempo',targetId:project.id,payload:{bpm:renderClip.bpm}})
        edits.push({type:'renderClip',targetId:renderClip.id,payload:{assetId:incoming.values().next().value.asset.id}})
      }
      if (freeze) edits.push({type:'freeze',targetId:freeze.id,payload:{
        id:uid(),length:freeze.length,assetId:incoming.values().next().value.asset.id,
      }})
      if(syllables) {
        const {asset}=incoming.values().next().value
        const instrument=newInstrument(asset,unique('Vocal chops',voices),uniqueSlug('vox',voices),220,uid())
        instrument.zones=cutZones(instrument,syllables,voices)
        const size=instrument.zones.length>8?16:8
        instrument.steps=Array.from({length:size},(_,i)=>instrument.zones[i]?.slug??null)
        edits.push({type:'add',targetId:project.id,payload:{instrument}})
        selection={sound:instrument.id}
      }
      if (stretch) {
        const { asset } = incoming.values().next().value
        const name = unique(sound.name.slice(0, 46) + ' ' + (stretch.semitones > 0 ? '+' : '') +
          stretch.semitones + ' st ' + Math.round(stretch.ratio * 100) + '%', voices)
        const slug = uniqueSlug(sound.slug.slice(0, 58) + '_take', voices)
        const instrument = renderedInstrument(sound, asset, name, slug, uid())
        edits.push({ type:'add', targetId:project.id, payload:{ instrument } })
        selection = { sound:instrument.id }
      }
      if (edits.length)
        checkBundleLimits(applyBatch(state.documentSong, { projectId: project.id, revision, edits, selection }))
      const media = await preflight(incoming.values())
      // Relinking existing references repairs storage without a new undo step.
      if (edits.length) update(selection, edits, media)
      else if (media.length) update({ active }, [], media)
      if (media.length) refreshMedia(r => r + 1)
      if (renderClip) {
        selectItem(renderClip.id)
        if (!overlay && !focus) setPanel('Clip')
      }
      notify(renderClip ? 'Repitch · Drag the right edge to stretch one pass' : freeze ? 'Track frozen · Restore from Mixer' : stretch ? 'Created a new instrument · Original kept' :
        edits.some(e=>e.type==='add') ? 'Added to Sample library' : edits.length || media.length ? 'Audio relinked' : 'Already in Sample library')
      const first = incoming.values().next().value.asset
      return project.assets.find(a => a.id === first.id) ?? first
    }
    if (relinkId) throw Error('Choose the original recording to relink.')
    if (list.some(f => /\.phase(?:\s*\(\d+\)|[ -]\d+)?\.zip$/i.test(f.name))) {
      const { song, assets, external } = await unpackSong(list, signal)
      checkLive(song)
      const media = await preflight(assets)
      const restored = { ...song, name: unique(song.name, studio.projects) }
      if (changeProject(restored, { media })) notify(external?.length
        ? 'Project restored · Sample backup incomplete. See Export → Project backup.'
        : 'Project restored')
      return
    }
    const json = list.length === 1 && /\.json$/i.test(list[0].name)
    const tooLarge = 'Choose up to 4 MB of code or sound files at a time.'
    if (json && size > maxBackupBytes) throw Error('Project backups can contain up to 32 MB of JSON.')
    if (!json && size > maxCodeBytes) throw Error(tooLarge)
    const incoming = [],
      sounds = []
    let total = 0,
      entries = 0
    function readCode(name, code) {
      if (incoming.length >= maxCodeFiles) throw Error('Import up to 256 pattern files at once.')
      if (/\.orc$/i.test(name)) {
        code = orchestraSource(code)
      } else if (!/\.(strudel|m?js|txt)$/i.test(name))
        throw Error('Choose a .strudel, .js, .txt, .orc, .zip or Phase JSON file.')
      if (code.includes('\0')) throw Error('Expected plain text code.')
      const existing = newSet ? incoming : [...files, ...incoming]
      const file = newFile(unique(fileName(name), existing, true), code, existing.length)
      file.code = code
      incoming.push(file)
    }
    for (const f of list) {
      checkTarget()
      if (/\.json$/i.test(f.name)) {
        const text = await f.text()
        checkTarget()
        const data = JSON.parse(text)
        if (data.type === 'phase-project') {
          if (list.length !== 1) throw Error('Import one project backup at a time.')
          const restored = restoreLive(data, studio.projects)
          if (changeProject(restored)) notify('Project restored')
          return
        }
        if (size > maxCodeBytes) throw Error(tooLarge)
        sounds.push(addSound(data, [...voices, ...sounds]))
      } else if (/\.zip$/i.test(f.name)) {
        const bytes = await f.arrayBuffer()
        checkTarget()
        const archive = unzipSync(new Uint8Array(bytes), {
          filter: (entry) => {
            if (!/\.(strudel|m?js|txt|orc)$/i.test(entry.name) || entry.name.startsWith('__MACOSX')) return false
            if (++entries > maxCodeFiles) throw Error('Import up to 256 pattern files at once.')
            total += entry.originalSize
            if (total > maxCodeBytes) throw Error('This archive exceeds the 4 MB import limit.')
            return true
          },
        })
        for (const [name, bytes] of Object.entries(archive)) readCode(name.split('/').pop(), strFromU8(bytes))
      } else readCode(f.name, await f.text())
    }
    checkTarget()
    if (!incoming.length && !sounds.length) throw Error('No supported files found.')
    if (newSet) {
      const name = unique(baseName(incoming[0].name) || 'Untitled', studio.projects)
      if (changeProject(createStrudelSet(name,incoming))) notify('Project opened · Press Play to run the code')
      return
    }
    if (incoming.length) trusted.current = null
    if (incoming.length) appendFiles(incoming, sounds, applyImport)
    else if (sounds.length) {
      applyImport({ sound: sounds[0].id }, sounds.map(addPatchEdit))
      showLab()
      collapse({})
      if (innerWidth <= 820) showExplorer(false)
    }
    halt()
    notify(
      'Imported ' +
        (incoming.length + sounds.length) +
        ' file' +
        (incoming.length + sounds.length > 1 ? 's' : ''),
    )
  }
  const contextMenu = (e, items) => {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const projectMenu = (
    <>
      <h4>Projects</h4>
      {studio.projects.map((p) => (
        <button
          key={p.id}
          className={project.id === p.id ? 'chosen' : ''}
          onClick={() => {
            if (project.id !== p.id) changeProject(p)
          }}
        >
          <Folder />
          {p.name}
          {p.id === project.id && <Check />}
        </button>
      ))}
      <hr />
      <button onClick={() => projectDialog('New')}>
        <Plus /> New blank project
      </button>
      <button onClick={() => projectDialog('New audio')}>
        <AudioLines /> New audio project
      </button>
      {!studio.projects.some(isDemo) && <button onClick={openDemo}><ListMusic/>Open Night Transit demo</button>}
      <hr />
      <button onClick={() => state.commit(true)}>
        <CheckCheck /> Save project
      </button>
      {store && (
        <button onClick={() => setDialog({ kind: 'versions' })}>
          <Undo2 /> Previous versions
        </button>
      )}
      <button onClick={() => openTool('connections')}><Cable /> Connections <ReturnIndicator/></button>
      <hr />
      <button onClick={() => projectDialog('Rename')}>
        <Pencil /> Rename project
      </button>
      <button onClick={() => projectDialog('Duplicate')}>
        <Copy /> Duplicate project
      </button>
      <button className="remove" onClick={() => projectDialog('Delete')}>
        <Trash2 /> Delete project
      </button>
    </>
  )
  function placePattern(pattern, start) {
    if (recording || reviewTake || print) return notify('Finish capture before arranging.')
    if (project.clips.some(c => c.trackId === pattern.homeTrackId && c.frozenPrint))
      return notify('Restore this track in Mixer before adding a clip.')
    try {
      const clock = grid ?? gridFor(project, bpm)
      const bar = clock.position(start).bar
      const length = pattern.phrase?.length ?? (clock.tick(bar + 4) - clock.tick(bar))
      const clip = newClip(uid(), pattern.id, pattern.homeTrackId, start, length)
      const edits = [addClip(project, clip)]
      if (!arrange) edits.unshift({ type: 'mode', targetId: project.id, payload: { mode: 'arrange' } })
      update(undefined, edits)
      switchMode('arrange', false)
      selectItem(clip.id)
      if (playing && arrange) notify('Clip placed at the playhead · Update to hear it')
    } catch (error) { notify(error.message) }
  }

  function openTool(kind, query) {
    if (kind === 'tour') {
      if (width <= 820) showExplorer(false)
      if (overlay) inspect(false)
      setTour(1)
      return
    }
    if (innerWidth <= 820) showExplorer(false)
    if (kind === 'strudel-sounds') return setDialog({ kind:'library', section:'strudel', query })
    if(kind==='modular') return openCanvas()
    if (kind==='scenes') {
      if (recording || reviewTake || print) return notify('Finish capture before launching scenes.')
      state.commit()
      const cursor = playing ? getTick() : position
      const open = () => {
        if (playing || pending || paused) halt()
        stopPreview()
        setDialog({kind,position:cursor})
      }
      if (!requestTrust(open,false,true)) open()
      return
    }
    if (kind === 'import-midi' || kind === 'export-midi')
      return setDialog({ kind:'midi', mode:kind === 'import-midi' ? 'import' : 'export' })
    setDialog({ kind })
  }
  const mixing = expanded && panel === 'Mixer' && view !== 'lab'
  const studioNav = (
    <div className="workspace-strip">
      <nav className="studio-nav" aria-label="Studio">
        <div className="playback-mode" role="group" aria-label="Playback mode">
          <button className={arrange && view === 'timeline' && !expanded ? 'active' : ''} aria-pressed={arrange}
            title="Arrange plays clips on the timeline" onClick={() => switchMode('arrange')}><ListMusic />Arrange</button>
          <button className={!arrange && view === 'editor' && !expanded ? 'active' : ''} aria-pressed={!arrange}
            title="Live plays all unmuted patterns together" onClick={() => switchMode('live')}><Live />Live</button>
          <button className="scene-launcher" aria-label="Live and scenes" data-tip="Launch sections or scenes in sync, then keep a performance in Arrange." onClick={() => openTool('scenes')}><LayoutGrid/><span>Scenes</span></button>
        </div>
        <button aria-pressed={view === 'editor' && !expanded} title="Code Editor" aria-label="Code Editor" onClick={() => toggleView('editor')}>
          <CodeXml /><span>Editor</span>
        </button>
        <button aria-pressed={mixing} aria-label="Mix workspace" data-tip="Maximize the mixer. Click again to return to the split view." onClick={openMixer}>
          <SlidersVertical /><span>Mix</span>
        </button>
        <button className="lab-link" aria-pressed={view === 'lab'} title="Sound Lab" aria-label="Sound Lab" onClick={() => toggleView('lab')}>
          <AudioLines /><span>Sound Lab</span>
        </button>
        <button className="graph-link" aria-label="Nodes" data-tip="View the selected Strudel pattern in Nodes or start a new circuit. Stops project playback." onClick={() => openCanvas(graph?.id,true)}>
          <Workflow /><span>Nodes</span>
        </button>
        <button className="library-launch" title="Sample library" aria-label="Sample library" onClick={() => openTool('library')}>
          <LibraryBig /><span>Samples</span>
        </button>
      </nav>
      <div className="studio-actions">
        <div className="playback-readout">Playback <strong>{arrange ? 'Arrangement' : 'Live'}</strong></div>
        <MenuButton className="capture-menu"  align="right" aria-label="Capture options"
          data-tip="Choose what to keep from playback, from played notes to a live stereo mix." menu={<>
            <h4>Capture</h4>
            {arrange && !reviewTake && <button disabled={!!print || !files.length} data-tip="Switch to Live to record pattern revisions and mixer moves. The timeline stays intact."
              onClick={()=>{switchMode('live');notify('Choose Capture → Pattern & mixer to start the Live take')}}><Scan/>Pattern &amp; mixer · Go to Live</button>}
            {(!arrange || reviewTake) && <button disabled={pending && !recording} onClick={toggleCapture}>
              <Scan/>{reviewTake ? 'Review performance' : recording ? 'Finish performance' : 'Pattern & mixer'}
            </button>}
            <button onClick={() => showDock('Takes')}><AudioLines/>Review audio takes</button>
            <button onClick={() => openTool('scenes')}><LayoutGrid/>Scene performance</button>
            <button onClick={() => openCapture()}><ScanLine/>Played notes</button>
            {arrange && <button disabled={!canRecord} onClick={openRecorder}><AudioLines/>Audio input</button>}
            <button disabled={print ? !print.finish : !playing} onClick={togglePrint}>
              {print ? <Square/> : <Download/>}{print ? 'Finish stereo mix' : 'Stereo mix'}
            </button>
            <button onClick={() => openResample()}><AudioLines/>Resample to instrument</button>
            <hr/><div className="capture-note">{arrange ? 'Switch to Live to capture pattern and mixer changes.' : 'Pattern & mixer follows playback without using a microphone.'}</div>
          </>}>
          <Scan/><span>Capture</span><ChevronDown/>
        </MenuButton>
        <IconButton className="quick-monitor" title="Floating visualizer" aria-pressed={pinned}
          data-tip="Keep visual analysis visible over the current workspace." onClick={()=>pin(!pinned)}><AudioLines/></IconButton>
        <IconButton className="action-search"  title="Find a command" data-tip="Search tools, patterns and sounds with ⌘ K or Ctrl K." onClick={() => openTool('actions')}><Search/></IconButton>
        <IconButton className="focus-workspace"  aria-pressed={focus}
          title={focus || expanded ? 'Restore workspace' : 'Focus workspace'}
          data-tip={focus || expanded ? 'Restore the previous layout with Escape.' : 'Hide side panels and the dock. Press F outside text editors and the Sound Lab keyboard.'}
          onClick={toggleFocus}>{focus || expanded ? <Minimize2/> : <Maximize2/>}</IconButton>
        <IconButton className="tour-start" title="Studio walkthrough" data-tip="Take a guided tour of playback, instruments, editing and capture." onClick={() => openTool('tour')}><Compass/></IconButton>
        {view !== 'lab' && <button className="inspector-toggle" aria-pressed={showRight} aria-label="Inspector" data-tip="Show source details, project key and the selected channel’s mix controls." onClick={showInspector}>
          <PanelRight/><span>Inspector</span>
        </button>}
      </div>
    </div>
  )
  const previewFile = dialog?.previewId ? files.find(f => f.id === dialog.previewId) : file
  return (
    <div className={'app studio-shell' + (focus ? ' workspace-focus' : '')} {...state.gestureEvents}
      style={{ '--left-size':leftSize+'px', '--right-size':rightSize+'px' }}>
      <header className="app-header" aria-hidden={dialog?.kind === 'actions' || undefined}>
        <div className="identity">
          <IconButton className="toggle-tree" title={showLeft ? 'Hide explorer (⌘ B)' : 'Show explorer (⌘ B)'}
            aria-expanded={showLeft} onClick={toggleBrowser}>
            {showLeft ? <PanelLeftClose /> : <PanelLeft />}
          </IconButton>
          <div className="brand"><Logo /><span>Phase</span></div>
          <b className="divide" />
          <MenuButton className="project-selector" title="Projects" menu={projectMenu}>
            <span>{project.name}<small aria-hidden="true" data-mode={demo ? 'Demo project' : arrange ? 'Arrangement' : 'Live project'} /></span><ChevronDown size={15} />
          </MenuButton>
        </div>
        <Transport
          referenceKey={referenceKey} setReferenceKey={setReferenceKey}
          openRecord={openRecorder} canRecord={canRecord}
          loop={project.loop} toggleLoop={project.loop || project.clips.length ? ()=>{
            try {
              const payload=project.loop ? null : selection ?? { start:0, end:songEnd(project) }
              if (payload) checkLoop(payload,grid)
              update(undefined,[{type:'loop',targetId:project.id,payload}])
            } catch(error) { notify(error.message) }
          } : undefined}
          pausedSeconds={resolved?.seconds}
          recording={recording} review={!!reviewTake} toggleCapture={toggleCapture}
          playing={playing}
          dirty={dirty}
          pending={pending}
          run={() => run()}
          halt={halt}
          pause={pause}
          paused={paused}
          arrange={arrange}
          position={position}
          locate={locate}
          grid={grid} mapped={!!(arrange && project.tempoMap?.length)}
          fixedTempo={project.tempoSource === 'transport'} calculated={resolved?.calculated}
          bpm={bpm}
          setTempo={setTempo}
          volume={prefs.volume}
          setVolume={(volume) => setPrefs({ ...prefs, volume })}
        />
        <div className="header-tools">
          <button className="import" title="Import" aria-label="Import" onClick={() => openTool('import')}>
            <Upload />
            <span>Import</span>
          </button>
          <MenuButton
            align="right"
            className="secondary export"
            title="Export" aria-label="Export"
            menu={<ExportMenu resample={() => openResample()} playing={playing} print={print} togglePrint={togglePrint} readAsset={readMedia} notify={notify} song={state.documentSong} project={project} active={file} sound={sound} setDialog={setDialog} />}
          >
            <Download />
            <span>Export</span>
            <ChevronDown size={14} />
          </MenuButton>
          <IconButton title="Settings" onClick={() => openTool('settings')}>
            <Settings />
          </IconButton>
        </div>
      </header>
      {studioNav}
      <main aria-hidden={dialog?.kind === 'actions' || undefined}>
        {showLeft && (
          <>
            <div className="scrim" onClick={toggleBrowser} />
            <Browser key={project.id} {...{
              project, view, sound, labSounds, voices, filter, setFilter, collapsed, collapse, searchGroups, setSearchGroups,
              createFile, createSound, contextMenu, fileMenu, soundMenu, openFile, selectSound, openTool,
              placePattern, placeRecording, editRecording, notify, toggleBrowser, openDemo,
            }}
              audio={{...samples,project,sampleHost,readAsset:readMedia,patches:voices,notify}} bpm={bpm}
              selected={selectedItem} readAsset={readMedia} mediaRevision={mediaRevision}
              volume={prefs.volume} playing={playing} modal={!!dialog || !!permission}
              capturing={!!(recording || reviewTake || print)}
              cursor={() => arrange ? (playing ? getTick() : position) : 0}
              splitter={width > 820 && <Splitter side="left" label="Browser width" value={leftSize} min={202} max={leftLimit}
                change={w => resizeSide('left',w)}/>} />
          </>
        )}
        <div className="workspace" ref={panelRef}>
          <div className={'code-view ' + (view === 'lab' ? 'hidden' : '')}>
            {arrange && (
              <Timeline key={project.id} song={state.documentSong} visible={view === 'timeline' && !expanded}
                stopForEdit={() => { if (playing || pending || paused) halt() }}
                tools={<>
                  <button title="Scene launcher" aria-label="Scenes" onClick={() => openTool('scenes')}>
                    <LayoutGrid /><span>Scenes</span>
                  </button>
                  <MenuButton aria-label="MIDI files" title="MIDI files" menu={<>
                    <button onClick={() => openTool('import-midi')}>Import MIDI</button>
                    <button onClick={() => openTool('export-midi')}>Export MIDI</button>
                  </>}><FileMusic /><span>MIDI files</span></MenuButton>
                </>}
                onTranscribe={transcribe}
                onEditRecording={editRecording}
                recorder={<RecordButton song={state.documentSong} open={openRecorder} saved={state.status.saved}
                  busy={dialog?.kind === 'recorder'} disabled={!canRecord} />}
                playing={playing} bpm={bpm} position={position} locate={locate}
                readAsset={readMedia} mediaRevision={mediaRevision} placeRecording={placeRecording} repitchPattern={repitchPattern}
                selected={selectedItem} select={selectPlacement}
                settingsHost={showRight && !overlay ? settingsHost : null}
                dockAudio={!!dockRecording && !overlay && !!dockPanel && !focus}
                targetTrack={targetTrack} hideSamples={demo}
                timelineLane={timelineLane && dockPanel==='Automation'} setLaneHost={setLaneHost}
                toggleLane={()=>{ showTimelineLane(!timelineLane || dockPanel!=='Automation'); showDock('Automation') }}
                selection={selection} setSelection={setSelection}
                history={history} travel={travel} update={update} notify={notify}
                openFile={openFile} setDialog={setDialog} openCapture={openCapture} patternMenu={patternMenu} />
            )}
            <div className={'editor-space ' + (expanded || view !== 'editor' ? 'hidden' : '')}>
              <div className="tabs">
                <div className="tab-scroll">
                  {open.map((id) => {
                    const f = files.find((f) => f.id === id)
                    if (!f) return null
                    return (
                      <div
                        key={id}
                        className={'file-tab ' + (active === id ? 'active' : '')}
                        style={{ '--track': f.color }}
                        onContextMenu={(e) => contextMenu(e, fileMenu(f))}
                      >
                        <button title={f.name} onClick={() => openFile(id)}>
                          {f.kind ? <PatternIcon kind={f.kind} /> : <FileCode2 />}
                          {f.name}
                        </button>
                        <IconButton title={'Close ' + f.name} onClick={() => closeFile(id)}>
                          <X />
                        </IconButton>
                      </div>
                    )
                  })}
                </div>
                {patternMenu}
                {file && (
                  <div className="tab-tools" role="group" aria-label="Pattern tools">
                    {!file.kind && <IconButton title="Open in nodes" onClick={()=>openCanvas(file.id)}><Cable/></IconButton>}
                    {!file.kind && <button className="phrase-action" aria-label="Make visual copy" title="Copy this code to Piano Roll or Drums" onClick={visualCopy}>
                      <Piano /><span>Make visual copy</span>
                    </button>}
                    <button className="phrase-action" aria-label="Capture selection" title="Turn notes from playback into a new pattern" onClick={() => openCapture()}>
                      <ScanLine /><span>Capture selection</span>
                    </button>
                    {!file.kind && <IconButton title="Find and replace (⌘ F)" onClick={() => ed.current.find()}>
                      <Search />
                    </IconButton>}
                    <MenuButton
                      title="Editor options"
                      aria-label="Editor options"
                      align="right"
                      className="icon"
                      menu={
                        <>
                          <button className="compact-action" onClick={() => openTool('actions')}><Search /> Quick actions</button>
                          {!file.kind && <button className="compact-action" onClick={() => ed.current.find()}><Search /> Find and replace</button>}
                          <button className="compact-action" onClick={() => openCapture()}><ScanLine /> Capture selection</button>
                          <button onClick={() => travel('undo')}>
                            <Undo2 /> Undo
                          </button>
                          <button onClick={() => travel('redo')}>
                            <Redo2 /> Redo
                          </button>
                          <button onClick={() => setPrefs({ ...prefs, preset:'custom', wrap: !prefs.wrap })}>
                            <WrapText />
                            Word wrap {prefs.wrap && <Check />}
                          </button>
                          <hr />
                          {fileMenu(file)}
                        </>
                      }
                    >
                      <Ellipsis />
                    </MenuButton>
                  </div>
                )}
              </div>
              {file?.kind && <VisualEditor key={project.id + active + file.kind} file={file} project={project} voices={voices}
                audio={{...samples,project,sampleHost,readAsset:readMedia,patches:voices,notify}}
                editor={file.kind === 'notes' ? PianoRoll : DrumGrid} history={history} travel={travel}
                playing={playing} position={position} visible={view === 'editor' && !expanded}
                back={arrange ? () => switchMode('arrange') : null} update={changePhrase} notify={notify}
                preview={() => setDialog({ kind: 'preview' })}
                unmute={() => changeFile(active, { muted: false })} />}
              <div className={'edit-region ' + (!file || file.kind ? 'hidden' : '')}>
                <Editor
                  key={project.id}
                  file={file}
                  onCommit={selection => {
                    state.commitTyping()
                    if (file && !file.kind && selection &&
                        (!state.draft || state.draft.targetId !== file.id || state.drafting)) {
                      update({targetId:file.id,cursor:{version:1,...selection}})
                    }
                  }}
                  onTravel={travel}
                  drafting={state.drafting}
                  onChange={(code) => {
                    if (file && !file.kind) {
                      state.type(file.id, code)
                      if (err?.fileId === file.id) setError(null)
                    }
                  }}
                  onCursor={setCursor}
                  onRun={() => run()}
                  onStop={halt}
                  onQuickActions={() => openTool('actions')}
                  onSave={() => state.commit(true)}
                  patches={patches}
                  instruments={sampleSounds(project.instruments)}
                  packOptions={()=>sampleHost.list().length ? packOptions(new Map(sampleHost.list().map(e=>[e.name,e]))) : samples}
                  preferences={prefs}
                  fontSize={prefs.font}
                  wrap={prefs.wrap}
                  lineNumbers={prefs.lineNumbers}
                  activeLine={prefs.activeLine}
                  strudelKeys={prefs.strudelKeys}
                  spaces={prefs.spaces}
                  error={err?.fileId === file?.id ? err : null}
                  ref={ed}
                  playing={playing && view === 'editor' && !expanded && !!file && !file.kind}
                  getActiveEvents={getActiveEvents}
                />
                {file && !file.kind && !file.code && (
                  <div className="blank-pattern" role="group" aria-label="Starter patterns">
                    <p>Write Strudel on line 1 or try a starter pattern.</p>
                    <div>
                      <button onClick={() => insert('s("bd hh sd hh")')}><AudioLines />Add a beat</button>
                      <button onClick={() => insert('note("c4 eb4 g4 bb4").s("triangle")')}><Piano />Add a melody</button>
                      <button onClick={() => openTool('workspace')}>Browse examples <ArrowUpRight /></button>
                    </div>
                  </div>
                )}
                {prefs.minimap && file && !file.kind && <Minimap code={file.code} go={(n) => ed.current?.goToLine(n)} />}
              </div>
              {!file && (
                <div className="empty-editor">
                  <Logo />
                  <h2>{files.length ? 'Choose a pattern to edit' : 'Create your first pattern'}</h2>
                  {files.length > 0 && <button className="secondary" onClick={() => openFile(files[0].id)}>
                    Open {files[0].name}
                  </button>}
                  <button className="primary" onClick={() => createFile()}>
                    <Plus />
                    New code file
                  </button>
                </div>
              )}
            </div>
            <Bottom
              projectId={project.id}
              panel={dockPanel}
              setPanel={setPanel}
              clipFile={dockFile}
              pinned={pinned} pin={pin}
              channelOptions={{target:targetTrack, clip:selectedClip, selection, grid, readAsset:readMedia, notify, canRecord, openRecorder, switchMode,
                showMonitor:()=>showDock('Visualizer'), showDock, editRecording, timelineLane, laneHost,
                browseSound:slug=>openTool('strudel-sounds', slug),
                openInstrument:slug=>{
                  const patch=labSounds.find(p=>p.slug===slug)
                  if (patch) selectSound(patch.id)
                  else toggleView('lab')
                },
                onSelectTrack:selectItem,
                onShowAutomation:id=>{selectItem(id);showDock('Automation')},
                toggleLane:()=>{
                  if (!timelineLane || expanded || view!=='timeline') {
                    setView('timeline')
                    showDock('Automation')
                    showTimelineLane(true)
                  } else showTimelineLane(false)
                },
                onUse:({edits,clip})=>{update(undefined,edits);selectItem(clip.id);notify('Take applied · Undo restores the previous comp')}}}
              openEditor={() => dockRecording ? editRecording(dockRecording) : openFile(dockFile.id)}
              clipEditor={dockFile && dockPanel === 'Clip' && !focus && (dockRecording ?
                (!overlay && <div className="audio-dock">
                  <RegionEditor key={selectedClip.id} song={state.documentSong} selection={selection} select={selectItem}
                    clip={selectedClip} asset={dockRecording} assets={assets} clips={project.clips}
                    bpm={project.tempoMap?.length ? grid : bpm} readAsset={readMedia} mediaRevision={mediaRevision}
                    edit={changes=>{try {update(undefined,[clipEdit(selectedClip,changes)])} catch(error){notify(error.message)}}}
                    apply={(...edits)=>{update(undefined,edits);return true}} notify={notify} onEditRecording={editRecording} onTranscribe={transcribe}
                    send={trimFrames=>setDialog({kind:'make-instrument',asset:dockRecording,trimFrames})}/>
                </div>) :
                <VisualEditor key={dockFile.id + dockFile.kind + selectedClip.id} file={dockFile}
                  project={{ ...project, active:dockFile.id }} voices={voices}
                  audio={{...samples,project,sampleHost,readAsset:readMedia,patches:voices,notify}}
                  editor={dockFile.kind === 'notes' ? PianoRoll : DrumGrid} history={history} travel={travel}
                  playing={playing} position={position} visible compact offset={selectedClip.offset}
                  update={payload => changePhrase(payload, dockFile.id)} notify={notify}
                  preview={() => setDialog({kind:'preview',previewId:dockFile.id})}
                  unmute={() => changeFile(dockFile.id,{ muted:false })} />
              )}
              height={clamp(height,110,maxHeight)}
              splitter={<Splitter side="bottom" label="Dock height" min={110} max={maxHeight}
                value={clamp(height,110,maxHeight)} change={h => resizeSide('bottom',h)} />}
              expanded={expanded}
              setExpanded={setExpanded}
              logs={logs}
              clear={() => setLogs([])}
              files={files}
              tracks={mixTracks(project)}
              lanes={project.lanes}
              saveLane={edit => update(undefined, [edit])}
              mixOptions={{song:project,freeze:track=>{
                if(recording||print||reviewTake) return notify('Finish capture before freezing.')
                state.commit()
                const open=()=>{if(playing||pending) halt(); setDialog({kind:'freeze',track})}
                if(!requestTrust(open,false,true)) open()
              }}}
              onMix={mixChannel}
              playing={playing}
              goToFile={openFile}
            />
          </div>
          {view === 'lab' && sound && (
            <Lab
              key={sound.id}
              patch={sound}
              patches={labSounds}
              sampler={{ voices, asset: assets.get(sound.assetId), readAsset: readMedia, mediaRevision, openSampler }}
              selectSound={selectSound}
              createSound={createSound}
              useSound={useSound}
              soundMenu={soundMenu}
              openWave={openWave} bpm={bpm} workshop={workshop}
              resample={() => openResample()}
              modal={!!dialog}
              projectHistory={{ canUndo: history.canUndo, canRedo: history.canRedo, travel }}
              change={fields => update(undefined, [{ type: sound.assetId ? 'instrument' : 'patch', targetId: sound.id, payload: fields }])}
            />
          )}
        </div>
        {showRight && <>
          {overlay && <div className="details-scrim" onClick={() => inspect(false)} />}
          <Inspector project={project} view={view} selected={selectedItem} playing={playing} bpm={bpm}
            grid={grid} position={position} referenceKey={referenceKey} setReferenceKey={setReferenceKey}
            setSettingsHost={setSettingsHost} desktop={!overlay} change={mixChannel} openFile={openFile} openCanvas={openCanvas} openTool={openTool}
            mix={openMixer} showDock={showDock} targetTrack={targetTrack} mixing={mixing} apply={edit=>update(undefined,[edit])} close={() => inspect(false)}
            splitter={!overlay && <Splitter side="right" label="Inspector width" value={rightSize} min={230}
              max={rightLimit} change={w => resizeSide('right',w)}/>} />
        </>}
      </main>
      <Walkthrough step={tour} setStep={setTour} paused={!!dialog || !!permission}/>
      <Tooltips/>
      <footer className="status">
        <span role="status" className={'readiness ' + (playing ? 'running' : err ? 'failed' : '')}>
          <i />
          {pending
            ? 'Loading'
            : playing
              ? dirty
                ? 'Playing · Edits pending'
                : 'Playing'
              : err
                ? 'Pattern error'
                : paused ? 'Paused' : 'Ready'}
        </span>
        <b className="divide" />
        {print && <button className="print-active" disabled={!print.finish} onClick={togglePrint}>● Save live WAV</button>}
        {state.status.error ? (
          <button className="storage-warning" onClick={() => setDialog({ kind: 'recovery' })}>
            Unsaved changes
          </button>
        ) : (
          <span className="save-status">
            <CheckCheck />
            {!state.status.saved ? 'Saving…' : state.draft ? 'Draft saved' : 'Saved in this browser'}
          </span>
        )}
        {!arrange && <label className="tab-sync" title="Match tempo and playback position across Phase tabs. While synced, individual tempo changes are ignored.">
          <input type="checkbox" disabled={playing || pending} checked={sync} onChange={e=>setSync(e.target.checked)}/> Sync tabs
        </label>}
        <div className="spacer" />
        {view === 'timeline' ? <span>{project.tracks.length} {project.tracks.length === 1 ? 'track' : 'tracks'} · {project.clips.length} {project.clips.length === 1 ? 'clip' : 'clips'}</span>
        : view === 'editor' && file?.kind ? <span>{file.kind === 'notes' ? 'Piano Roll' : 'Drums'}</span>
        : view === 'editor' && file ? (
          <>
            <span>
              Ln {cursor.line}, Col {cursor.col}
            </span>
            <b className="divide" />
            <span title={'Strudel ' + project.runtimePin}>
              <Braces /> Strudel
            </span>
          </>
        ) : (
          <span>
            <AudioLines />
            {sound?.slug}
          </span>
        )}
        <div className="studio-shortcuts">
          <button aria-label="Open console" onClick={()=>showDock('Console')}><CodeXml/>Console</button>
          <button aria-label="Open visualizer" onClick={()=>showDock('Visualizer')}><AudioLines/>Visualizer</button>
        </div>
      </footer>
      {permission}
      {dialog?.kind === 'actions' ? <QuickActions arrange={arrange} close={() => setDialog(null)}
        resample={() => openResample()}
        editRecording={project.assets.length ? () => editRecording(assets.get(sound?.assetId) ?? project.assets.at(-1)) : undefined}
        openRecorder={canRecord ? openRecorder : undefined}
        files={files} sounds={labSounds} openFile={openFile} selectSound={selectSound}
        openTool={openTool} newFile={() => createFile()} newVisual={newVisual}
        newProject={projectDialog} switchMode={switchMode} toggleView={toggleView}
        panel={name => {
          revealDock()
          if (view === 'lab') toggleView(arrange ? 'timeline' : 'editor')
          setExpanded(false)
          setPanel(name)
        }}
      /> : dialog?.kind === 'connections' ? <Connections liveBusy={playing || pending} onImportReturn={(file, signal) => load([file], signal)} onClose={()=>setDialog(null)}/> :
      dialog?.kind === 'scenes' ? <SceneLauncher song={state.documentSong} position={dialog.position}
        sampleHost={sampleHost} readAsset={readMedia} update={update} close={()=>setDialog(null)}
        placed={(start,count)=>{
          switchMode('arrange',false)
          setDialog(null)
          setPosition(start)
          notify(count + ' scene clips added · Undo once to remove the take')
        }} /> :
      dialog?.kind === 'midi' ? <MidiDialog mode={dialog.mode} file={dialog.file} song={state.documentSong}
        selection={arrange ? selection : null} trace={getPerformanceTrace(project.id)} notify={notify}
        close={() => setDialog(null)} onImport={song => {
          const name = unique(song.name.slice(0,64), studio.projects)
          return changeProject({ ...song, name }) ?? false
        }} /> :
      dialog?.kind === 'workspace' ? <Workspace file={file} shared={dialog.shared} close={()=>setDialog(null)}
        open={openPattern} insert={code=>{trusted.current=null; setDialog(null); insert(code)}}/> :
      dialog?.kind === 'resample' ? <Resample key={project.id} song={state.documentSong}
        patternId={dialog.patternId} trackId={project.clips.find(c => c.id === selectedItem)?.trackId}
        selection={arrange ? selection : null} readAsset={readMedia} sampleHost={sampleHost}
        save={saveSample} open={editRecording} close={() => setDialog(null)} /> :
      dialog?.kind === 'workshop' ? <Workshop {...dialog} voices={voices} bpm={bpm} save={saveDesign} close={()=>setDialog(null)}
        assets={project.assets.filter(a=>a.format==='wav')} readAsset={readMedia} mediaRevision={mediaRevision}/> :
      dialog?.kind === 'vocal-source' ? <Modal title="Vocals" onClose={()=>setDialog(null)}>
        <p>Import a vocal WAV or record a take, then choose Vocals beside the recording in Sample library.</p>
        <button className="primary" onClick={()=>setDialog({kind:'library'})}>Open Sample library</button>
      </Modal> :
      dialog?.kind === 'wave-editor' ? <WaveEditor patch={dialog.patch} field={dialog.field}
        initialAssetId={dialog.initialAssetId} initialRange={dialog.initialRange}
        assets={project.assets.filter(a => a.format === 'wav')} readAsset={readMedia} mediaRevision={mediaRevision}
        save={saveWave} close={() => setDialog(null)} captureActive={!!(recording || print)} /> :
      dialog?.kind === 'recording-editor' ? <RecordingEditor key={project.id + dialog.asset.id}
        asset={dialog.asset} range={dialog.range} warnings={dialog.warnings} assets={project.assets}
        bpm={bpm} vocal={dialog.vocal} mapSyllables={async (bytes,syllables,signal)=>{
          await load([new File([bytes],baseName(dialog.asset.name).slice(0,48)+' syllables.wav',{type:'audio/wav'})],signal,
            {derivedFrom:dialog.asset.id,syllables})
          setDialog(null)
          showLab()
          if(innerWidth<=820)showExplorer(false)
        }}
        readAsset={readMedia} volume={prefs.volume} open={editRecording} save={saveSample} extract={extractWave}
        saveSections={(files,signal) => load(files, signal, { derivedFrom:dialog.asset.id })}
        make={(asset, trimFrames) => setDialog({ kind:'make-instrument', asset, trimFrames })}
        close={() => setDialog(null)} /> :
      dialog?.kind === 'recorder' ? <Recorder key={project.id} song={state.documentSong} tick={dialog.tick}
        initialTrack={dialog.track} readAsset={readMedia} sampleHost={sampleHost} volume={prefs.volume}
        close={() => setDialog(null)} save={saveRecording} /> :
      dialog?.kind === 'transcribe' ? <NoteReview song={state.documentSong} tick={dialog.start} asset={dialog.asset} trimFrames={dialog.trimFrames}
        bpm={bpm} tempoMap={dialog.tempoMap} voices={voices} readAsset={readMedia} volume={prefs.volume}
        close={() => setDialog(null)}
        save={phrase => copyLayer(dialog.asset.name, { kind: 'notes', phrase }, 'notes', dialog.start, undefined, false)} /> :
      dialog?.kind === 'stretch' ? <Stretch instrument={sound} buffer={dialog.buffer} asset={assets.get(sound.assetId)}
        bpm={bpm} volume={prefs.volume} save={saveStretch} close={() => setDialog(null)} /> :
      dialog?.kind === 'chopper' ? <Chopper instrument={sound} buffer={dialog.buffer} asset={assets.get(sound.assetId)}
        voices={voices} bpm={bpm} volume={prefs.volume} notify={notify} captureActive={!!(recording || print)} close={() => setDialog(null)}
        edit={payload => update(undefined, [{ type:'instrument', targetId:sound.id, payload }])}
        sendCode={addSamplerPattern} /> :
      dialog?.kind === 'keymap' ? <KeyMap instrument={sound} buffer={dialog.buffer} assets={assets} voices={voices}
        close={() => setDialog(null)} sendCode={addSamplerPattern}
        edit={payload => update(undefined, [{ type:'instrument', targetId:sound.id, payload }])} /> :
      dialog?.kind === 'make-instrument' ?
        <MakeInstrument asset={dialog.asset} trimFrames={dialog.trimFrames} voices={voices} readAsset={readMedia} close={() => setDialog(null)}
          save={instrument => {
            const edits = [{ type: 'add', targetId: project.id, payload: { instrument } }]
            const song = state.documentSong
            checkBundleLimits(applyBatch(song, { projectId: song.id, revision: song.revision, edits }))
            update({ sound: instrument.id }, edits)
            setDialog(null)
            setExpanded(false)
            showLab()
            if (innerWidth <= 820) showExplorer(false)
          }} /> :
      dialog?.kind === 'preview' && previewFile ? <CodePreview file={previewFile} project={project} close={() => setDialog(null)}
        apply={payload => changePhrase(payload, previewFile.id)}
        detach={source => copyLayer(previewFile.name, { kind: 'code', source }, 'code', playing ? getTick() : position)} /> :
      dialog?.kind === 'capture' ? <CaptureDialog song={project} trace={dialog.trace} clipId={dialog.clipId}
        selection={arrange ? selection : null} close={() => setDialog(null)}
        save={(name, phrase, start) => copyLayer(name, { kind: phraseKind(phrase), phrase }, 'capture', start)} /> :
      dialog?.kind === 'modular' ? <Canvas performance={dialog.performance} song={state.documentSong} pattern={project.patterns.find(p=>p.id===dialog.id)}
        saveSketches={saveSketches} editSource={(line,column)=>{setDialog(null);openFile(dialog.id,line,column)}}
        save={saveCanvas} volume={prefs.volume} readAsset={readMedia} close={()=>setDialog(null)}/> :
      dialog?.kind === 'repitch-clip' ? <Freeze song={state.documentSong} clipId={dialog.clipId}
        readAsset={readMedia} sampleHost={sampleHost} close={()=>setDialog(null)}
        save={(file,signal,renderClip)=>load([file],signal,{renderClip})}/> :
      dialog?.kind === 'freeze' ? <Freeze song={state.documentSong} track={dialog.track} readAsset={readMedia}
        sampleHost={sampleHost} close={()=>setDialog(null)} save={(file,signal,freeze)=>load([file],signal,{freeze})}/> :
      dialog?.kind === 'trust' ? <TrustDialog song={project} confirm={dialog.confirm} close={()=>setDialog(null)}/> :
      <Dialogs setDialog={setDialog} sampleHost={sampleHost} sampleStatus={sampleStatus}
        createTake={createTake} discardTake={() => { setReviewTake(null); setDialog(null) }}
        dialog={dialog}
        store={store}
        readAsset={readMedia}
        update={update}
        recovery={state.status.error}
        conflictSong={state.conflictSong}
        pendingSongs={state.pendingSongs}
        resolveConflict={resolveConflict}
        retry={() => state.commit(true)}
        song={state.documentSong}
        selection={arrange ? selection : null}
        restore={song => changeProject({ ...checkLive(song), name: unique(song.name.slice(0, 63) + ' restored', studio.projects) })}
        close={() => setDialog(null)}
        project={project}
        load={load}
        insert={insert}
        patches={voices}
        actions={asset => <div className="sample-actions">
          <button className="secondary" disabled={recording || !!reviewTake || !!print} onClick={() => editRecording(asset)}>
            <Pencil />Edit recording
          </button>
          <button className="secondary" onClick={() => setDialog({ kind: 'make-instrument', asset })}>
            <Piano />Make instrument
          </button>
          <button className="secondary" onClick={()=>editRecording(asset,undefined,undefined,true)}>Vocals</button>
          <button className="secondary" disabled={recording || !!reviewTake || !!print} onClick={() => extractWave(asset)}>
            <AudioLines />Extract cycle
          </button>
          <button className="secondary" disabled={recording || !!reviewTake} onClick={() => transcribe(asset)}>
            <ScanLine />Hum to notes
          </button>
          <button className="secondary" disabled={recording || !!reviewTake}
            onClick={() => placeRecording(asset, arrange ? (playing ? getTick() : position) : 0)}>
            <AudioLines />{arrange ? 'Place at playhead' : 'Place in Arrange'}
          </button>
          {project.instruments.filter(p => p.assetId === asset.id).map(p =>
            <button key={p.id} className="secondary" onClick={() => { setDialog(null); selectSound(p.id) }}>
              <SlidersHorizontal />Edit {p.name}
            </button>)}
        </div>}
        prefs={prefs}
        setPrefs={setPrefs}
        bpm={bpm}
        notify={notify}
      />}
      {menu && (
        <Popover point={menu} onClose={() => setMenu(null)}>
          {menu.items}
        </Popover>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
