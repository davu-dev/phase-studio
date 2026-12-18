// One control group per mix graph. Audio stays on its own track through the
// fader, while every file on the same orbit receives the same changes. An
// older group cannot affect a replacement, seek or concurrent WAV render.
export function orbitGroup() {
  const groups = new Map()
  function state(id) {
    const key = String(id)
    if (!groups.has(key)) {
      if (groups.size >= 256) throw Error('Use up to 256 Strudel orbits per mix.')
      groups.set(key, { members:new Set() })
    }
    return groups.get(key)
  }
  return {
    join(id, orbit) {
      const group = state(id)
      group.members.add(orbit)
      orbit.group = group
      if (group.djf) orbit.applyDjf(...group.djf)
      if (group.duck) {
        const [start, onset, attack] = group.duck
        if ((orbit.audioContext?.currentTime ?? 0) < start + onset + attack) orbit.duck(...group.duck)
      }
    },
    leave(orbit) {
      orbit.group?.members.delete(orbit)
      orbit.group = undefined
    },
    duck(id, t, onset, attack, depth) {
      const group = state(id)
      group.duck = [t, onset, attack, depth]
      for (const member of group.members) member.duck(...group.duck)
    },
  }
}
