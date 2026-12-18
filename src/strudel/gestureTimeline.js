import { captureInputs, initialInputs } from '../platform/controlInputs.js'
import { heldDevices } from '../platform/gestureDevices.js'

// Keep the explicit in-tab replay across a seek, without teaching the
// serializable checkpoint, worker or project how to store device history.
const resumes = new WeakMap()
export function rememberReplay(checkpoint, plan) {
  const replay = plan.gestures?.playing
  // The engine copies the checkpoint to filter deleted tracks. The tempo
  // array is unique to this checkpoint and survives that shallow copy.
  if (replay) resumes.set(checkpoint.tempo, { take: replay.take, start: replay.start })
  return checkpoint
}

const epsilon = 1e-9

export function gestureTimeline(checkpoint) {
  let recording, playing, discardNotes = false
  const resume = resumes.get(checkpoint?.tempo)
  if (resume) replay(resume.take, resume.start)

  function stop() {
    if (playing) discardNotes = true
    playing = recording = undefined
  }

  function record(spec) {
    stop()
    const defaults = initialInputs(spec)
    const current = {
      duration: 0,
      sample(now, seconds, values) {
        current.start ??= now
        const elapsed = now - current.start
        current.recorder ??= captureInputs(defaults, current.start, spec.devices)
        try {
          if (elapsed >= 3600) return current.finish()
          const more = current.recorder.sample(now, values)
          current.duration = Math.min(3600, elapsed + seconds)
          if (!more) {
            current.error = 'Gesture take reached 4,096 changes.'
            current.finish()
          }
        } catch (error) {
          // A malformed sensor packet should end recording, never the music.
          current.error = error.message
          current.finish()
        }
      },
      finish() {
        if (recording === current) recording = undefined
        current.finished = true
        if (current.recorder?.changes.length)
          return { changes: current.recorder.changes, duration: current.duration }
      },
    }
    return (recording = current)
  }

  function replay(take, start) {
    stop()
    return (playing = { take, start, index: 0, values: {}, devices: {} })
  }

  // Read on the audio scheduler's timeline. A refill can cross several
  // changes, or only part of one. Each change owns its half-open interval.
  function window(now, seconds, liveInputs) {
    const current = playing
    if (current) {
      current.start ??= now
      const elapsed = now - current.start
      const { duration, changes } = current.take
      if (elapsed < duration - epsilon) {
        let data = current.devices
        while (current.index < changes.length && changes[current.index].offset <= elapsed + epsilon) {
          const change = changes[current.index++]
          Object.assign(current.values, change.patch)
          if (change.devices) {
            current.devices = heldDevices(change.devices)
            data = change.offset < elapsed - epsilon ? current.devices : change.devices
          }
        }
        const end = changes[current.index]?.offset ?? duration
        return {
          seconds: Math.min(seconds, end - elapsed),
          values: { ...current.values, _devices: data },
          replay: true,
        }
      }
      stop()
    }
    let values = liveInputs()
    // The first consuming read after replay drains keys queued while live
    // input was bypassed. Keep CC and sensor state, including extra ports.
    if (discardNotes) {
      discardNotes = false
      if (values?._devices) values = { ...values, _devices: heldDevices(values._devices) }
    }
    recording?.sample(now, seconds, values ?? {})
    return { values, seconds }
  }

  return {
    record, replay, stop, window,
    get playing() { return playing },
  }
}
