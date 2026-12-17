import { useEffect, useMemo, useRef, useState } from 'react'
import { liveFiles, uid, upgradeStudio } from '../project.js'
import { autosave } from '../platform/autosave.js'
import { historyFor } from './history.js'

function withDraft(song, draft) {
  if (!draft) return song
  const patterns = song.patterns.map(p => p.id === draft.targetId ? { ...p, source: draft.source } : p)
  return { ...song, patterns }
}

export function useStudio(initial, store) {
  const [studio, setStudio] = useState(initial.studio)
  const [status, setStatus] = useState(initial.error ? { error: initial.error } : { saved: true })
  const [queue] = useState(() => autosave(store, initial, setStatus))
  const [histories] = useState(() => new Map(studio.projects.map(p => [p.id, historyFor(p)])))
  const [drafts] = useState(() => new Map(initial.drafts.map(d => [d.projectId, d])))
  const latest = useRef(studio)
  const gesture = useRef()
  const song = studio.projects.find(p => p.id === studio.current)
  const history = histories.get(song.id)
  const draft = drafts.get(song.id)
  // Undoing back to the original clears the backup, but local redo still belongs to CodeMirror.
  const [typing, setTyping] = useState(false)
  const conflict = status.error?.conflict
  const documentSong = useMemo(() => withDraft(song, draft), [song, draft])
  const project = useMemo(() => ({ ...documentSong, files: liveFiles(documentSong) }), [documentSong])
  const isCurrent = () => latest.current.current === song.id

  useEffect(() => {
    const hidden = () => { if (document.hidden) queue.flush() }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', queue.flush)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', queue.flush)
    }
  }, [queue])

  function publish(next, manual = false, media) {
    latest.current = next
    setStudio(next)
    queue.stage(next, [...drafts.values()], manual, !!gesture.current, media)
  }

  function replace(value, manual, media) {
    const current = latest.current
    publish({ ...current, projects: current.projects.map(p => p.id === value.id ? value : p) }, manual, media)
  }

  function type(targetId, source) {
    if (!isCurrent()) return
    // A recovered draft may belong to a different tab in the editor.
    const prior = drafts.get(song.id)
    if (prior && prior.targetId !== targetId) commit()
    setTyping(true)
    const original = history.current.patterns.find(p => p.id === targetId)
    if (source === original.source) drafts.delete(song.id)
    else drafts.set(song.id, { projectId: song.id, revision: history.current.revision, targetId, source, token: uid() })
    publish({ ...latest.current })
  }

  function commit(manual = false) {
    if (!isCurrent()) return
    setTyping(false)
    const value = drafts.get(song.id)
    if (value) {
      const { projectId, revision, targetId, source } = value
      history.dispatch({ projectId, revision, edits: [{ type: 'code', targetId, payload: { source } }] })
      drafts.delete(song.id)
    }
    if (manual || value) replace(history.current, manual)
  }

  function update(selection, edits = [], media) {
    if (!isCurrent()) return
    if (!edits.length) {
      commitTyping()
      return replace(history.select(selection), false, media)
    }
    commit()
    replace(history.dispatch({
      projectId: song.id, revision: history.current.revision, edits, gesture: gesture.current, selection,
    }), false, media)
  }

  // Focusing a recovered draft doesn't transfer ownership from its writer.
  function commitTyping() {
    if (typing) commit()
  }

  function changeProject(target, projects, leaveId, edits, media) {
    if (!isCurrent()) return
    commitTyping()
    gesture.current = undefined
    history.endGesture()
    const id = target.id
    if (!projects) {
      projects = latest.current.projects
      if (!histories.has(id)) projects = [...projects, target]
    }
    for (const key of histories.keys()) {
      if (!projects.some(p => p.id === key)) {
        histories.delete(key)
        drafts.delete(key)
      }
    }
    projects = projects.map(p => {
      if (!histories.has(p.id)) {
        const next = p.version === 2 ? p : upgradeStudio({ projects: [p], current: p.id }, uid).projects[0]
        const branch = historyFor(next)
        if (edits && p.id === id) branch.dispatch({ projectId: id, revision: next.revision, edits })
        histories.set(p.id, branch)
      }
      return histories.get(p.id).current
    })
    if (leaveId) queue.leaveOriginal(leaveId)
    publish({ ...latest.current, projects, current: id }, false, media)
  }

  function travel(direction) {
    if (!isCurrent()) return
    commit()
    const before = history.current
    const next = history[direction]()
    if (before !== next) replace(next)
    return next
  }

  function endGesture() {
    gesture.current = undefined
    queue.flush()
  }

  const pending = status.error && queue.pendingSongs()
  return {
    readAsset: queue.readAsset,
    studio, project, update, changeProject, type, draft, commit, history, travel, isCurrent, status, documentSong,
    commitTyping, drafting: typing || draft?.targetId === song.active,
    pendingSongs: pending && studio.projects.filter(p => pending.has(p.id)).map(p => withDraft(p, drafts.get(p.id))),
    conflictSong: conflict && withDraft(studio.projects.find(p => p.id === conflict), drafts.get(conflict)),
    gestureEvents: {
      onPointerDownCapture() { gesture.current = uid() },
      onLostPointerCapture: endGesture,
      onPointerUpCapture: endGesture,
      onPointerCancelCapture: endGesture,
    },
  }
}
