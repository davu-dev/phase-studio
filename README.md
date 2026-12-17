# Phase · Strudel Studio

[Open Phase on GitHub Pages](https://davu-dev.github.io/phase-studio/)

The hosted studio runs in the browser. Click **Play** to hear a four-bar instrumental arrangement of the drop from Porter Robinson’s “Language”. The five files separate the lead, piano, chords, bass and drums. At 128 BPM, four cycles export one 7.5-second phrase. Edit the melody, then press **⌘ Enter** to update. **⌘ .** stops the music.

Projects stay in your browser. To move work from another browser or an earlier edition, choose **Export → Project backup** there, then **Import** the `.phase.json` file on GitHub Pages. Phase does not upload projects to GitHub.

On iPhone and iPad, open the studio in Safari and tap **Play** or a Sound Lab key. Phase requests media playback when the browser supports it. If the timer advances but you hear nothing, check the speaker icon in Phase, raise media volume during playback, and try switching off Silent Mode.

## Write and mix

Use the project name at the top left to create, switch, rename, duplicate or delete projects. Use **+** next to Patterns to create a file. Right-click a file or use its **…** menu for more actions. You can use a new blank project to import an existing piece without layering it over the starter.

Each nonempty file runs as an independent part. All parts play together. Closing a tab leaves its part in the mix. **Mixer** controls level, mute and solo in playback and exports. The top volume control affects monitoring only. Muting a file still evaluates its code, so comment out unfinished expressions.

Here is a two-layer idea for a new project.

```js
setcpm(112 / 4)

$: stack(s("bd*4"), s("~ cp ~ cp").gain(0.4))

$: note("c4 eb4 [g4 bb4] ~")
  .s("glass_pluck")
  .gain(0.5)
  .room(0.25)
```

Open **Strudel reference** to insert snippets and see available sounds. The [Strudel coding guide](https://strudel.cc/learn/code/) explains patterns and chaining. Use the Console for errors. If an update fails to compile, the last working version keeps playing. Waves is a stylized audio-reactive display. Scope and Spectrum show the signal directly.

| Shortcut | Action |
| --- | --- |
| ⌘ Enter | Play or update the mix |
| ⌘ . | Stop |
| ⌘ S | Save locally |
| ⌘ Shift N | New pattern file |
| ⌘ B | Toggle the explorer |
| ⌘ F | Find and replace |
| ⌘ / | Toggle line comments |
| Ctrl Space | Show code completions |
| ⌘ Z / ⌘ Shift Z | Undo / redo |

On Windows and Linux use Ctrl in place of ⌘.

## Design a sound

1. Choose **Sound Lab** or click a name under Sounds. Click the small waveform beside a sound to audition it. Create a sound with **+** or duplicate one from **…** to keep the original.
2. Play the on-screen keys or the A–K row on your computer. W, E, T, Y and U play the black keys. Drag a knob vertically, hold Shift for fine changes, or double-click to reset it. The arrow keys also work on focused knobs.
3. Choose two wavetables and drag the graphs to morph them. Shape the filter and envelope, then set the LFO target and amount. Adjust delay, reverb, stereo width and output. Try undo, redo or the shuffle button.
4. **Add pattern** sends the patch into a playable Strudel phrase. You can also use **… → Insert .s() at cursor** or type the selector shown beside the name. Renaming the display name keeps the code name stable.
5. Edits save directly into this project. Use **Update** to hear them in the running mix. **Export → Current sound** saves a portable Phase patch. Open another project, choose **Import**, and select the patch file. Colliding sound names get a suffix.

## Save and export

Phase autosaves in the current browser profile at its local address. Use one editing tab at a time. Clearing site data removes local projects. Export a backup before changing browsers, ports or computers. If browser storage fills up, export the project before closing the tab.

| Export | Contents |
| --- | --- |
| Project backup | A .phase.json file with every pattern, patch, level, mute, solo and project tempo. Import restores it as a separate project. |
| Current file / All code | A single code file or a ZIP of source files. Import accepts .strudel, .js, .mjs, .txt and code ZIPs. Code alone does not carry custom sounds. |
| Current sound | One .patch.json synthesizer preset. |
| Export audio | A stereo 44.1 kHz WAV (16-bit PCM) or MP3 (192 kbps). Renders from the beginning with current mix levels and normalizes the peak to −1 dBFS before encoding. |

A cycle is four beats. At 120 BPM, eight cycles make 16 seconds. Choose the number of cycles for the whole arrangement. Renders end at that boundary, so include extra time in your pattern for tails. The limit is ten minutes per render, subject to device memory. The last code-level `setcpm` or `setcps` overrides the transport tempo. Phase uses one tempo per project. The tempo input also updates simple `setcpm(120 / 4)` declarations.

## Compatibility

Phase uses Strudel's core, mini-notation, tonal and transpiler packages with a local Web Audio engine. The local synth, modeled percussion, built-in voices and Phase patches work without external samples. Some sounds and effects differ from the online REPL. External sample packs, MIDI routing, plug-in hosting and Vital preset files are outside this build. Unknown instruments use a fallback voice and raise a warning. Code and patch imports are limited to 4 MB per batch.

Only play or render code you trust. Strudel programs execute JavaScript inside a worker. Importing a project does not start playback.

## Starter references

The “Language” arrangement uses Phase synthesizers and drums. The lead and piano phrasing were checked against two [piano roll](https://onlinesequencer.net/4328336) [transcriptions](https://onlinesequencer.net/3657949) and a [guitar transcription](https://www.chords-and-tabs.net/song/name/porter-robinson-language-2).

## Source

Source is in `src/`. To develop or rebuild, use Node.js 22.12+ or 24 and npm.

```sh
npm ci
npm test
npm run dev
```

Run `npm run build` to regenerate `dist/`. See LICENSE and THIRD_PARTY_NOTICES.txt for licensing and dependency information.

## Publish updates

GitHub Pages serves the `docs/` directory on `main`. After changing the source, run `npm test` and `npm run build:pages`. Commit the source changes and regenerated `docs/` together, then push to `main`. GitHub publishes that revision automatically. Edit files in `src/` or `public/` since each build replaces the contents of `docs/`.
