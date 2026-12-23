# Phase · A DAW for Strudel

[Open Phase on GitHub Pages](https://davu-dev.github.io/phase-studio/)

Phase is a browser-based DAW built around Strudel. On a first visit, press **Play** to hear [Night Transit](https://davu-dev.github.io/phase-studio/?demo=night-transit), a 16-bar arrangement at 124 BPM in C minor. Its six tracks and 17 clips combine editable notes and drums with four audio regions. The selected **Simple chords** clip plays Cm → E♭ → A♭ → Fm on Strudel’s built-in `triangle`, one chord per bar. Choose **Devices → Strudel sounds** to hear the oscillator by itself. Phase synthesizes the WAVs locally, including three alternate vocal textures. On desktop, select a clip to edit the piano roll or drum grid below the timeline. Edits update every linked placement. Use **Make independent** in the inspector to change just one clip.

Phase reopens your last project. Choose **Night Transit** in the left browser to open the example alongside your work. If you saved an earlier edition, opening the demo adds a separate project and keeps your edits in the original. The project menu also contains **Language**, a four-bar Live arrangement of the drop from Porter Robinson’s “Language”. Its five Strudel files separate the lead, piano, chords, bass and drums. Edit the melody, then press **⌘ Enter** to update. **⌘ .** stops the music.

Projects stay in your browser. To move work to another copy of Phase, choose **Export → Project backup** in the original, then **Import** the `.phase.json` or `.phase.zip` in the destination. Phase does not upload projects to GitHub. Use a build with sampler support to open an audio project.

On iPhone and iPad, open the studio in Safari and tap **Play** or a Sound Lab key. Phase requests media playback when the browser supports it. If the timer advances but you hear nothing, check the speaker icon in Phase, raise media volume during playback, and try switching off Silent Mode.

## Write and mix

Choose the project name at the top left to create or switch projects. **New blank project** starts with an empty code file. Type a pattern or choose **Add a beat** or **Add a melody** to insert an editable example. **New audio project** opens an empty timeline.

On your first visit, choose **Start tour** or **Skip tour**. The compass in the workspace bar reopens the walkthrough. Hover over a control or focus it with the keyboard for a tip.

On a wide desktop, **Metronome** adds a beat to the monitor during playback. Recording uses its own click setting. The metronome stays out of exports.

Use **Live** to play all unmuted patterns or **Arrange** to play clips on the timeline. The workspace bar opens **Editor**, **Mix**, **Sound Lab**, **Nodes** and **Samples**. Use **+** beside the open tabs to create a code file, piano roll or drum grid. The **…** menu on each pattern contains actions such as mute, duplicate and rename.

- **Nodes** opens the selected Strudel file or clip. With no code selected it opens an editable pad sequencer. Change pitches, scale and voice, drag a wire between ports, then use **Audition** to play the graph. **Arrange** places four bars at the playhead. Select that clip and reopen **Nodes** to keep editing.
- **Sound Lab** opens full-width. Use **Synth** to edit the four oscillator slots, modulation, filter and output. Each oscillator, Sub and Noise can use either filter, both in series or parallel, or neither. Use **Matrix** to edit routes. Choose **Glass Room** in Sound Lab to try five effects and seven mappings.
- **Devices** follows the selected track. Bypass or reorder EQ and compression, add effects and open **Routing** for sends, ducking and group outputs. **Mixer** in the bottom dock lets you drag vertical faders while editing the arrangement. Scroll sideways for more channels or open **FX** for routing. **Mix** in the top bar expands the same strips and shows the device chain below them. Reverb and Delay have separate return strips.
- **Automation** edits one parameter at a time. Use **Show on timeline** in Arrange to draw on the same curve beneath the track. Drag a point or set its beat, value and transition. Choose **Apply lane** to save the edit.
- **Takes** lets you audition and switch recorded passes. In Night Transit, select **Vox take 02** and open **Takes**. Drag over one bar of the ruler and choose **Use range** on another take. Undo restores the previous selection of takes.
- **Inspector** follows the selected pattern or clip. Set a project reference key here for this browser. In **Samples**, enter a recording’s BPM and key to save them as searchable tags with the project. These labels leave the music unchanged.
- On desktop, drag the browser, inspector or bottom panel divider. Use the arrow keys for small adjustments and double-click or press Home to reset. Press **F** outside text fields and Sound Lab to focus the workspace. Press **Escape** to restore it.
- Use **Alt / Option + scroll** over the timeline, piano roll, drums or a waveform to zoom around the pointer. Select the zoom percentage to return to 100%.
- The **Visualizer** dropdown offers Waves, Scope, Spectrum, Spectrogram, Events and Pitch wheel, plus Code for patterns that supply visuals. Choose a channel or the master, freeze a frame or pin the display while mixing.
- **Capture** brings together Live performance takes, recently played notes, stereo mix recording and resampling. In Arrange, choose **Audio input** to record to the timeline.

Press **⌘ K** on Mac or **Ctrl K** on Windows and Linux to search tools, patterns and sounds. Use the arrow keys and Enter to choose a result, or Escape to go back. On a phone, tap the sidebar icon at the top left for **Quick actions**.

### Try a Strudel example

Open **Examples & patterns** in the sidebar. Select **Glass steps** and choose **Open as new project**. Your current project stays unchanged. Review the code, press **Play** and choose **Run trusted code** if you trust it. Move the inline gain slider and sweep the pointer horizontally to change the filter. Click **Gestures** in the visualizer to record control changes. Finish the take and open the **Gesture library** folder to name it before Stop or Update clears the unsaved recording. Save up to 24 takes per project in this browser. Export and import gesture JSON separately from project backups. Replay needs the same controls. Device inputs stay out of gesture files.

| Example | What to try |
| --- | --- |
| Afterglow | Review the three source tabs. Trigger drum steps, move the hats slider and watch the Hydra scene react to the mix. Open **Mixer → FX** on Chords to hear the rhythm track duck the organ. |
| Pocket beat | Toggle the steps next to `.beat()` and watch the inline scope. |
| Two returns | Choose **Export → Export audio → Output settings** and a four-channel WAV. Orbits 0 and 1 go to separate stereo pairs. |
| Prism | Open the Visualizer for a WebGL patch. `H(pattern)` samples a pattern at musical onsets. |
| Tideglass | Follow the melody as a Canvas drawing passes through a custom Hydra shader. Edit the ripple amount and press Update. |
| Small chapel | Listen to the bundled Csound organ, then select **Export → Record live mix**. |
| Spectrum | Play a project with live controls, punchcard, Hydra and Csound. |

**Current file** saves a local pattern with a title, collection, author, license and tags. Leading comment metadata like `// @by Mia` fills in the fields. Credit edits stay in the collection. A source link contains only what you wrote in the file. **Collections** can search, duplicate, insert, import or export those patterns. Choose a saved helper as a **Prebake script** when starting a project. It opens as the first editable file and runs with the rest of the code after approval. Other projects stay unchanged. Collection JSON is a separate backup from the project.

Use **Current file → Phase link** to inspect the source and copy a Phase link. The URL fragment contains all the text in the current file, including any comments or secrets. Remove sensitive content before sharing. Other project files, media and device grants stay on your device. Opening a link shows a review without executing the code. Localhost links require a local studio at the same address.

**From link** reads a standard Strudel source link locally. Review its code before opening or running it. **Current file → Strudel link** prepares a link for strudel.cc. It transfers the current source and, if selected, your saved script. Check both for private text, project-specific sounds and missing helpers. You can import a keyed Strudel pattern collection and search 527 reference examples and 492 drum patterns locally. Hosted feeds and remote short links are unavailable.

In **Settings**, choose Studio, Compact or Performance. Choose CodeMirror, Vim, Emacs or VS Code keybindings and a color theme. Vim supports `:w` to evaluate and `:q` to stop. Hover help, completion and evaluation flash are configurable. Adjust indentation, line numbers, active line highlighting, font size, wrap and minimap. Alt+Enter plays or updates, Alt+. stops and Alt+Q or Alt+W jumps to the previous or next `$` marker. Turn these shortcuts off if you use Alt for typing.

### Write a Strudel project

Strudel evaluates the project’s code files together, in order. Define helpers in an earlier file and use them in later files. For example, put `const riff = note("a3 c4 e4 c4")` in the first file and `lead: riff.s("sine").gain(slider(0.4, 0, 1))` in the second. Each file still has its own mixer channel.

Use **Import** to append code files or a ZIP to your project. To start a separate project, select **Open code as a new project** before choosing files. Put helpers first. If a local patch or instrument shares a name with a sample pack, a plain selector uses the local sound. Specify a bank to select a banked sample.

Older Phase projects open with their original source, tracks and arrangement under Strudel. Check for repeated top-level declarations, reused layer names and single-quoted patterns. For example, use `s("hh*2")` for two hi-hats. Expect some differences in sounds, effects and mix levels. **Duplicate** in the file menu and **Make independent** in Arrange give copied declarations a local scope and make named layers distinct. Explicit global registrations still affect the whole project.

**Strudel** uses the [pinned language](https://codeberg.org/uzu/strudel/src/commit/507c85a9a1220dbd11574ce44e5c33785e6cb224), including Mondo, xen, EDO, stepwise and Tidal with `await initTidal()`. Double quotes and backticks enter mini-notation. Single quotes are literal. Files share definitions, labels and transforms in order. Use `$:` for an anonymous layer or `lead:` for a named layer. An underscore at either end mutes a label. A name such as `Slead` solos it. Each update starts with a clean scope.

Opening a project runs no code. When you play or export patterns, Strudel evaluates every code file, including muted files and those outside the arrangement. Audio-only arrangements and captured events can play without running the original scripts. The Strudel worker has a separate browser origin and can still use the network. Run only trusted code. Dynamic imports support bundled Strudel libraries and reviewed local modules. For a self-contained helper, add an earlier code file starting with `// @phase-library helpers` followed by named or default exports. Use `const { pitch } = await import('local:helpers')` in another file. Reordering or changing extension code requires a fresh review. Strudel uses an adaptation of SuperDough for stock synths, drums, sample processing and effects. Sound Lab patches keep their Phase signal path. Use **Project backup** to keep the source and runtime pin.

### Mix files

In **Mixer → FX**, set input trim, pan and stereo width. Boost or cut a band with EQ, dial in compression and choose which runs first. **Vocal channel** adds a de-esser. Watch the peak meter for clipping. To process several tracks together, enter a group name, click **Add group** and choose that group under **Output** on each track. Groups and the master have their own faders, meters and processing. **Dissolve group** routes its members back to the master.

Send several tracks to one reverb or tempo delay. The delay follows the starting tempo. Shared effects decay after a mute. Choose another track under **Duck from** and adjust **Duck depth**. Use **Audio envelope** to follow the source level, including recorded audio, or **Note trigger** for a rhythmic dip on each hit. Use **Off** to compare. These controls apply to Live, Arrange and audio export, with separate returns per stereo pair. Existing projects start with sends at zero and no sidechain.

For Strudel code buses, route a sound into `.bus(1)`. In another track use `s("bus:1")`, open its FX settings and select the sending track under **Receive buses from**. Each receiver can use one source track. Circular routes are unavailable. Matching Strudel orbits share ducking and DJ filter settings across files. Delay and room settings also reach existing sends on the orbit. Tracks retain separate audio paths so a fader can mute just its own sound. Try `s("bd*4").orbit(1).duckorbit(0).duckdepth(.8)` against `note("c3").s("saw").orbit(0)` in another file.

Choose **Mixer → FX → Automate FX**. Select a parameter, then click the graph or use **Add point**. Beat zero is the beginning of the song. Each point can hold the previous value until that beat or interpolate linearly toward it. Choose **Apply lane**, then press **Update** during playback.

- **Channel volume ×**, **Channel pan**, **Channel low-pass**, **Delay send** and **Reverb send** change continuously, including during held notes and recordings. Volume multiplies the fader level. To record a move, start playback, open the lane, choose **Record moves**, move the slider and choose **End write**. Review the points before applying.
- Strudel effect lanes set values at note onsets in Live, Arrange and audio renders. Sustained notes retain their initial values. Captured phrases preserve the applied note values. Mixer automation remains on the channel.

In **Live**, try this two-cycle phrase.

```js
setcpm(30)
clock: cps("<0.5 1>")
lead: note("c4").slow(2)
beat: s("bd sd").onSchedule((hap, time, cps) => console.log(hap.value.s, time, cps), false)
```

The first cycle takes two seconds and the second takes one. The held note keeps its four-second gate. A two-cycle WAV ends at three seconds. **Update** replaces the next unscheduled window, keeping held voices. **Pause** keeps your position. **Stop** cancels queued audio and pending callbacks. The scheduler runs callbacks in the Strudel worker when it commits live windows. With the default dominant callback, the corresponding Phase voice is suppressed. Audio export evaluates your project’s code again without dispatching scheduler callbacks. Generic JavaScript in evaluation or pattern queries can still have side effects.

Enable **Sync tabs** in the status bar before playing in each tab on the same site. Synced tabs use a shared tempo and phase, ignore event-level tempo changes and process onsets only. The browser must support SharedWorker. Stop all synced tabs to reset phase. A stopped clock or lost connection requires restarting playback.

In **Live**, all active layers play together. Closing a tab leaves its part in the mix. **Mixer** controls level, mute and solo in playback and exports. The top volume control affects monitoring only. Muting a file still evaluates its code, so comment out unfinished expressions.

Here is a two-layer idea for a new project.

```js
setcpm(112 / 4)

$: stack(s("bd*4"), s("~ cp ~ cp").gain(0.4))

$: note("c4 eb4 [g4 bb4] ~")
  .s("glass_pluck")
  .gain(0.5)
  .room(0.25)
```

Open **Help & shortcuts → Strudel reference** to insert snippets and see available sounds. The [Strudel coding guide](https://strudel.cc/learn/code/) explains patterns and chaining. Use the Console for errors. If an update fails to compile, the last working version keeps playing. Waves is a stylized audio-reactive display. Scope and Spectrum show the signal directly.

| Shortcut | Action |
| --- | --- |
| ⌘ Enter | Play or update the mix |
| ⌘ . | Stop |
| ⌘ S | Save project |
| ⌘ Shift N | New code file |
| ⌘ B | Toggle the sidebar |
| ⌘ K | Search actions, patterns and sounds |
| ⌘ F | Find and replace |
| ⌘ / | Toggle line comments |
| Ctrl Space | Show code completions |
| ⌘ Z / ⌘ Shift Z | Undo / redo |

On Windows and Linux use Ctrl in place of ⌘.

## Arrange patterns on the timeline

Choose **Arrange** to open the timeline. Switching between Live and Arrange stops playback and keeps both layouts. **Arrange patterns** gives every nonempty file a four-bar clip on its home track. To place one pattern instead, click the ruler and use **+** on any track. Only placed patterns sound in Arrange. Their code can use definitions from unplaced files. Overlaps sound together through their destination channels.

- Click a bar number to locate its start or click between numbers for a snapped position. Drag on the ruler to select a range. Use **Range** for numeric editing. **Loop** repeats the selection or the whole arrangement. Drag the blue selection or gold loop handles independently. Add a **Section** at the playhead and click its flag to jump there, rename it or edit its position.
- Drag a clip to move it, or drag its right edge to resize. Overlapping clips stack vertically on the same track and play together. Extending a pattern plays more cycles. Choose bar, beat, quarter, eighth, sixteenth or free snap. On touch screens, select the clip and use the fields below the grid. Bars and beats start at 1. Clip lengths use quarter notes across meter changes. One quarter note is 960 ticks.
- Audio clips offer **Trim**, **Loop** and **Repitch**. Trim keeps the source speed, Loop repeats the region and Repitch fits a single pass to the new length. Doubling the duration lowers pitch by one octave. Use **Shift R** or **Alt / Option-drag** the right edge to switch between repitching and trimming. The original recording stays intact. Repitched projects require a version of Phase that understands clip playback speed.
- Press **Shift+R** on a piano, drum, node or code clip and confirm **Render and repitch** to turn just that placement into audio. The source pattern and its other placements stay editable. Drag the new right edge to change pitch and duration together. Undo restores the pattern placement.
- **Repeat** places another copy immediately after the clip. **Duplicate** places a copy at the playhead. A chain icon shows clips sharing a pattern. Double-click a clip or press its source name to edit the shared file. Choose **Arrange** again to return. **Make independent** copies the pattern to a new muted Live channel while keeping the selected clip on its original destination track.
- New clips start at local zero. **Follow timeline** uses the global cycle. **Split** at the playhead preserves the phrase on either clock. Use **Update** to hear edits during playback. Stop resets the playhead.
- With a clip focused, use ← / → to move by the snap interval, Shift + ← / → to resize, and ↑ / ↓ to change track. Each press of R repeats once, D duplicates, S splits, M mutes and Delete removes the placement. Undo and redo also work on the timeline.

For a 16-bar variation, arrange the starter, select the lead and press R three times. Repeat other parts where you want them. At 128 BPM bar 9 starts at 15 seconds and the full arrangement exports 30 seconds.

Clips show miniature notes and drum hits for simple patterns Phase can read without running code. For generative patterns, play the arrangement to see **Last performance**. This shows the events that played on the current pass. Editing the source clears stale results. The display keeps up to 2,048 marks per clip from a recent history of up to 8,192 played events. The playhead and highlights use audio output timestamps when the browser supplies them.

For approved online packs, Phase can start with the opening bar ready while later samples load. **Stop** cancels pending work. If a sample misses its deadline, playback stops with a message. Retry once the pack is cached. Pinned and offline projects still check the full playback range first.

To print a track, open **Mixer → FX → Freeze track** in Arrange. Phase renders a stereo WAV before channel processing and keeps the original clips muted in the project. The mixer stays editable. Keep the tempo fixed and choose **Restore track** before editing the original clips. The WAV remains in the sample library. Save a project backup to carry it with the arrangement.

### Organize tracks and change the musical grid

In **Arrange → Folders**, name a folder and check the tracks to move into it. Collapse the folder to see an overview of its clips. The tracks keep playing through their existing mixer channels. **Ungroup** removes the folder and keeps its tracks, automation and clips.

Open **Tempo & meter** and add the initial tempo or time signature. Move the playhead and add another point, or enter a bar or an exact tick. **Apply maps** saves both maps in one undo step. Tempo changes are immediate, from 30 to 320 quarter notes per minute. Each time signature starts a new bar, even when it shortens the preceding bar. Beat snapping, the ruler, the metronome and the count-in use the selected beat unit. A Strudel cycle stays four quarter notes long.

An explicit tempo map controls Arrange playback, recording and rendering. Remove the tempo points to use the original project or code tempo again. WAVs retain their original speed, so a tempo change can move a sound's end relative to the grid. Resize its clip to expose more audio. Restore frozen tracks before changing the tempo map.

### Exchange MIDI files

Choose **Import** and open one `.mid` or `.midi` file. You can also open **MIDI files** in Arrange or search for **Import MIDI** in Quick actions. Review the parts, select built-in voices or copy synth patches from Sound Lab, then choose **Create project**. Phase opens a separate editable arrangement. Channel 10 defaults to drums. The importer preserves note velocity, converts sustain pedal holds into note lengths and reads section markers, tempo and meter.

Use **Export → Export MIDI** for Live cycles, a full arrangement, a loop, a selection or a played pass. Choose a played pass for generative code. Export uses 960 ticks per quarter note and supports separate tracks (type 1) or a merged track (type 0). MIDI omits recorded audio, effects and automation. Keep a project backup to preserve sounds and mix settings.

Phase reads Standard MIDI files of type 0 or 1 with a musical time division, up to 8 MiB and 32,768 notes. Type 2 and SMPTE timing are unsupported. Pitch bends and most controller messages are skipped. Unmapped drum keys use generic percussion. Split individual notes longer than 64 cycles before import.

### Launch and record scenes

1. Choose **Arrange → Scenes → New scene**. Phase suggests clips at the playhead and patterns on the remaining unmuted tracks. Select a different clip, a pattern or **Silence** for each track, then save the scene. Edit a scene before deleting a source it uses.
2. Choose the launch and loop length, from a beat to eight bars. Click a scene to start, then another to queue it for the next available boundary. Each loop restarts the selected sources. A shorter clip leaves space until the next loop.
3. For an editable take, enable **Record to Arrange** before launching. By default the take starts on the first free bar after the existing clips. **At playhead** can overlap them. Choose **Stop scenes** and **Keep in Arrange** or discard the take. Phase includes the full final loop. One undo removes the entire take.

The take keeps pattern links, audio trims and clip offsets. Generative patterns can sound different on replay. Use an audio recording when you need the exact performance.

## Record and assemble takes

1. Open **Arrange** or create a **New audio project**. Stop playback, choose a start on the ruler and click **Record** (the red circle on a narrow screen). You can also choose **Record audio** in **Quick actions**. A take can run past the last clip. Recording makes one continuous pass even when playback looping is on.
2. Choose a destination and a source. **Find inputs** requests permission to list named microphones and line inputs. **Arm input** opens the chosen source so you can check the meter. **Studio mix** records the arrangement before monitor volume and excludes the click and input monitoring.
3. For a two-channel interface, choose **Stereo** for one WAV or **Split L / R** for two tracks. With two independent devices, choose a **Second input** to record another mono track. If a second input is unavailable, check the message before recording with the first.
4. Use headphones for the count-in, click and optional **Monitor input**. Monitoring starts off. Choose a one- or two-bar count-in if needed. **Recording offset** trims late input by a positive number of frames or delays the placement for a negative value. The source WAV stays intact.
5. Choose **Record take**, perform, then **Stop and save**. **Discard take** cancels the pass. A new take replaces just the overlapping recorded sections on its destination track. Check **Overdub** to keep those sections playing alongside it.

To assemble a performance, select a range on the ruler, then select a recorded clip. Choose **Alternate takes**, audition the part and click **Use take**. Without a range, this uses the overlapping part of the selected clip. Undo restores the previous placement. **Send to Sampler** opens the selected audio as a playable instrument.

Phase writes one-second chunks locally during recording. A take stops at the 64 MiB WAV limit. After an interruption, reopen **Record** in the same project to **Recover** available chunks or **Save WAV** separately. An incomplete final second may be lost. Check any warning about missing audio. Wait for **Saved in this browser** before leaving and use **Export → Project backup** to keep the audio and editable project together.

## Turn a hum into notes

Choose **Hum to notes** on a timeline recording or in **Sample library**. Start with a single clear melody. For a longer recording, select a clip and trim it to at most 64 bars.

Compare **Play original** with **Play notes**. Choose an instrument, check the highlighted uncertain sections and correct MIDI pitch, start tick and length as needed. One beat is 960 ticks. Choose **Original** timing for manual edits or snap note starts to the grid.

**Insert notes** creates a piano roll and, in Arrange, a linked clip. When a take includes tempo changes, you review it on the recorded beat grid. Phase converts each note to the project tempo on insertion to keep it aligned with the recording. Cancel or undo leaves the original recording available.

## Capture a Live performance

Choose **Capture** in Live to start playback and capture together, or press it during playback to start at the current position. If an update is already scheduled, capture starts when the new version sounds. This records changes without using a microphone. Use **Update** to apply pattern or synth knob edits. Only revisions that reach the audio clock enter the take. Mixer changes apply immediately. Keep the same tracks and sound list during a take. Finish capture before changing WAV instruments, pad settings, pins or sample maps.

**Finish** or **Stop** opens a review. Closing it leaves **Review take** available until reload. Create or discard the take before changing projects. Choose **Create captured phrase** for a separate arrangement. It preserves resolved notes, random outcomes, tempo and control history, revision boundaries and mixer changes in seconds. The clip boundary rounds up to a whole Arrange tick. The copied original files stay editable. Captured clips play from stored data even after reopening. For a take recorded at one tempo with no code changes, **Link original patterns** instead runs the source on the Arrange clock, so generated values may change. Use a project backup to keep the timing data. Pin external samples before capture. Replay uses initial patches and excludes callbacks, external device audio and later synth knob edits. Capture supports up to 65,536 played events within the normal project limits.

For editable code from the latest playback, choose **Export → Export composition code → Convert played events**. This uses the last 8,192 audible onsets, one pass at a time. It rounds timing to ticks and skips unsupported pitches or selectors. Effects and waveforms stay in the project.

## Export composition code

Use **Export → Export composition code** for Live cycles or a full arrangement, selection or loop. The checker reads literal code and visual phrases without executing project JavaScript. It recognizes an initial decimal `setcpm` or `setcps` call, optionally divided by four. Computed tempo may differ. One traversal becomes a repeating Strudel file with fixed chance outcomes, including rests, linked placements, pitch, sound, event gain and gates. Phase compiles the generated file to check the result. Choose up to ten minutes and 8,192 events within the normal score density limits.

Drums ring for their natural length unless a clip or the export range ends sooner. For a cut hit, the generated code sets an explicit gate to that boundary. Its written span can be longer than the original drum step. Phase lists and skips hits that need a gate shorter than 1 ms.

For samples that would ring past a clip or selection, Phase fits a release into the available time and checks the resulting duration. A hard cutoff becomes a 10 ms fade. If the hit is too short to fit that fade, Phase lists it as an omission.

Review omitted clips and required sound selectors before downloading. Choose **Import**, select **Open code as a new project**, then choose the downloaded `.strudel` file. Custom sounds require matching patches. Use **All code** to keep the source or **Project backup** to keep the project with its mix, patches, sample edits, audio regions and gesture points.

## Draw notes and beats

In the local studio choose **+ New pattern** above the editor or in the Timeline toolbar. Choose **Piano Roll** or **Drums** for a new one-bar layer. **Code file** and ⌘ ⇧ N still create a text file. In Arrange the new visual layer also gets a clip at the playhead. Double-click a clip or choose its source name to edit the pattern shared by all linked clips. Use **Timeline** to return.

- **Zoom** — Use the magnifying glasses in Arrange, Piano Roll, and Drums to switch between 50%, 100%, 200%, and 400%. Click the percentage to return to 100%. Zoom changes horizontal spacing only. Timing, snap, and drum steps stay the same.
- **Piano Roll** — Choose a voice or Sound Lab patch. Tap the piano keys to audition it. Pick a chord, then tap a lane in Draw mode to enter all its tones. Drag the selection to move, drag the right edge to resize, or use the MIDI, tick and length fields. Shift-click notes or use **Select** to build a group. Velocity and voice apply to the selection. **Scale** lights matching pitches and **Ghost** outlines notes from another pattern at their original positions.
- **Keyboard** — **+ Note** adds a note at the start of the highlighted bar or after a selected note in that bar. With the grid focused, arrows move selected notes, Shift + ← / → resizes, ⌘ A selects all notes in the pattern and Delete erases the selection. **Quantize** pulls selected starts toward the snap grid by the chosen strength. At 50% it moves each note halfway.
- **Drums** — Choose a sound per lane and use the speaker to audition it. Tap a pad to add or select a hit. Tap the selected pad again to remove it. Arrow keys move between pads, including across bar lines. Enter or Space activates one. Set velocity, chance and 1–8 strikes per hit. Zero chance keeps the pad but silences it. Each bar has 16, 32 or 64 steps. Changing resolution keeps the original ticks. A white marker shows an off-grid hit. Repeated taps cycle through stacked hits so you can edit or delete them individually.
- **Timing** — Swing delays every second grid-aligned step by 0–75% of a subdivision and shortens its gate. Rolls divide that gate after the chance decision. **View Code** shows the resulting tick weights, `.degradeBy()` and `.ply()`. With swing, reduced chance or repeated strikes this view is read-only. Use **Keep as code** for a separate editable copy. Project backups preserve the original steps, kit and hit settings.
- **Bars** — Scroll sideways, swipe, or drag the numbered ruler to move through the pattern. Vertical lines mark each new bar. Pitch keys and drum names stay on the left. Tap a bar number to highlight it without changing any notes or hits. Editing a note or pad also highlights its bar. Scrolling horizontally highlights the bar at the center of the grid. **Add bar** appends a blank bar. **Duplicate** copies the highlighted bar to the end. **Variation** appends a drum copy with alternating accents and a quiet pickup where space permits. Duplication copies onsets and caps copied notes at the bar end. For partial bars the unused space stays silent. Changing the pattern length leaves clip boundaries unchanged. Resize clips in Arrange as needed. During playback use **Update** to hear edits on the shared clock. The playhead follows the first active linked placement across the pattern.
- **Remove bar** deletes notes and hits that start in the highlighted bar and shifts later bars left to close the gap. Notes held over the cut lose only the time removed. Each pattern keeps at least one bar. Use **Undo** to restore a removed bar.

## Compose with nodes

Choose **Nodes** or **New pattern → Modular composition**. Start with **Glass steps** to hear a melody, **Tidal pads** to design a Sound Lab voice, **Cross rhythms** to combine rhythms or **Prism** to make Hydra visuals. Each preset includes three guided steps.

Drag the background to pan, scroll to zoom or click the minimap to move around. With the canvas focused, press **F** to fit the graph or **A** to search for a node. Drag a port into empty space to see matching nodes. Supported literal note and drum patterns also have a step grid.

1. Select a node and edit its settings. Drag it or use the arrow keys to move it. Choose **Add node** to insert a compatible effect after the selected node. To rewire, click an output on the right and then an input on the left. The generated Strudel updates below the canvas.
2. Connect music to **Pattern out**. For a custom voice, feed a melody and a Sound Lab chain into **Play patch**. One shared chain per pattern can include effects and modulation. The source patch stays intact. **Audition** previews the music in isolation. Save and run the pattern in Live to see Hydra after code review.
3. To reuse a section, select its last node, name the group and choose **Save branch**. The group includes upstream nodes. Add a copy with its **+** button. Choose **Add pattern** or **Update pattern** to save the canvas and groups with the project. Project backups preserve editable connections and node positions.

Use **Open in nodes** on a code file to convert a supported expression such as `stack(note("c3 eb3 g3 bb3").s("triangle"), s("bd ~ sd ~")).gain(0.6)`. Phase parses static expressions without running the source. These include literal notes and sounds, `n().scale()`, anonymous `$:` layers, `stack()`, two-input `cat()`, selected effects and a subset of Hydra. If it cannot convert the entire file, Nodes highlights the problem and gives the reason, line and column. Choose **Go to line** to edit the original. Dynamic functions, named layers and project clock declarations can stay in the editor. Saving a conversion creates a separate, audible pattern. Mute one version in Mixer to compare them. Editing generated code by hand also preserves the earlier canvas as a separate copy option.

To keep a work in progress, open **Gallery**, name it and choose **Keep copy**. This saves the current graph and layout in the project, including disconnected nodes. Close Nodes freely after keeping a copy. Load it again from **Project sketches**, even after reopening a backup. Each project can hold 16 sketches. Loading a sketch is a canvas edit you can undo. Adding or removing gallery copies uses project undo.

## Edit a visual copy

In the local studio, try `note("[c4,e4,g4] ~ [d4 g4] c5").s("keys").gain(.6)` or `s("bd ~ [sd hh] hh*2")` in a blank file. Click **Make visual copy** (piano icon on narrow screens). Phase reads the syntax without running it. Your original file keeps its comments and spacing. The copy starts muted on its own channel. Unmute it on the visual tab or in **Mixer** and mute the original to compare. In Arrange a copy also gets a placement at the playhead.

**View Code** generates Strudel from the stored events. Edit the text and choose **Apply changes** to update every linked clip in one undoable edit. Applying regenerates formatting and drops comments in the preview. **Cancel** discards the preview with no pattern or history change. A draft can be reopened after reloading the same browser tab at the same project revision. **Keep as code** saves the edited text verbatim in a separate muted file, even for incomplete or unsupported syntax. Only play trusted code. Muted files still compile, so an unfinished copy can block the next update.

- Use one expression, optionally labeled `$:`. Use `note` or pitched `n` with MIDI 0–127 or note names such as `c#4`. The default voice is `triangle`. Use `s` or `sound` for percussion or as a literal voice selector. Use lowercase names and underscores with optional digits after the first character, up to 96 characters. A single underscore is reserved. Drum names must start with a letter because a leading underscore can lengthen the preceding hit or rest.
- Spaces divide a cycle equally. Use `~` for rests, `[...]` for subdivisions, commas for chords, `*N` for repetition and `@N` for integer weights. Put a positive integer immediately after `*` or `@` with no spaces or leading zeros. Repeat counts are limited to 1,024. Use `stack(...)` for simultaneous parts of the same kind. Use a literal `.gain()` or `.velocity()` from 0 to 1. Pitched gates support `.clip()` as a multiplier or `.dur()` / `.duration()` in cycles. Every gate must end within the phrase. Percussion retains its natural decay.
- A phrase defaults to 3,840 ticks. A final `.slow(1920/3840)` sets a half-cycle phrase, which repeats every two beats. The generated text uses a separate weighted sequence for each event so chord tones can end independently. Use whole ticks, 1–245,760 ticks per phrase (64 bars), up to 1,024 events and 262,144 characters of input. The parser also bounds nesting and repeat expansion. For pinned sample maps, literal bank and variant choices also work in the visual editors. Fractional ticks, explicit gates on modeled drums, mixed note/drum stacks, effects and arbitrary expressions stay in code. Standard playback density limits still apply.

## Capture what played

Play a pattern, then choose **Capture selection** in the editor or timeline. On a phone, open the editor’s **…** menu. Choose a played source, placement and loop pass. The dialog freezes the available window when it opens. Enter start and end ticks or use the range selected on the timeline. **Create muted copy** creates a new visual layer and, in Arrange, a clip at the selected start. Stop keeps the last performance available.

Phase remembers the latest 8,192 audible track onsets in memory from the most recent successful Play, Update or seek. A failed compilation leaves the previous performance available. Project switches and reloads clear this history. Capture uses the recorded events without running the pattern again. It excludes muted channels and future scheduled notes. It copies onsets from the start up to but excluding the end, clips gates to the selection and rounds boundaries to whole ticks. Capture keeps pitch, sound and gain within the same visual limits. Instrument speed changes transpose synthesized pitches. For samples, the editor keeps the playback speed and window controls. Gain includes velocity, amp, postgain and distortvol. Phase flags unsupported modulation and sample choices it cannot match to a pin. If a drum has an explicit `.clip`, `.dur` or `.duration` gate, **Capture selection** flags it and **Convert played events** lists and skips that hit. Keep the original code to retain those gates. Effects and mix stay with the source. It does not record audio.

## Design a sound

1. Choose **Sound Lab** or click a name under Sounds. Click the small waveform beside a sound to audition it. Create a sound with **+** or duplicate one from **…** to keep the original.
2. Play the on-screen keys or the A–K row on your computer. W, E, T, Y and U play the black keys. Drag a knob vertically, hold Shift for fine changes, or double-click to reset it. The arrow keys also work on focused knobs.
3. In the oscillator overview, drag the A–D graphs to morph their wavetables. C and D start off on older two-oscillator patches. Open an oscillator for detailed shaping or enlarge the filter, envelope, LFO or effects. Drag a macro name to Cutoff or Output, or pick a source and destination in the matrix. If a different engine is active, the overview shows that source and offers access to the stored oscillator settings.
   - Pick the routing dropdown for each oscillator, Sub or Noise. **Serial** passes through Filter 1 and then Filter 2 when enabled. Choose either filter alone, **Parallel** for an equal mix of the two paths, or **Bypass** to skip both filters while keeping other effects. Filter 2 shares the first low-pass, high-pass or band-pass insert in **FX**. Choosing Filter 2 alone or Parallel adds that insert if missing and space is available. Existing sounds keep their serial route.
   - **Env 1** shapes note volume. **Env 2** and **Env 3** each have their own attack, decay, sustain and release. Drag a tab to a highlighted knob or choose a destination and depth in **Matrix**. Each extra envelope acts only on its assigned destinations.
4. **Add pattern** sends the patch into a playable Strudel phrase. You can also use **… → Insert .s() at cursor** or type the selector shown beside the name. Renaming the display name keeps the code name stable.
5. Edits save directly into this project. Use **Update** to hear them in the running mix. **Export → Current sound** saves a portable Phase patch. Open another project, choose **Import**, and select the patch file. Colliding sound names get a suffix.

### Build a wavetable

Open **Examples & patterns → Glasswing → Open as new project**. Press **Play**, then open Sound Lab. Oscillator A blends a sine, a cycle from the included synthesized vowel and a bright harmonic wave. B adds a lower octave. C supplies the chime. The comments in `Glasswing.strudel` offer three paths through the example.

1. Select **A → Wave editor → Frame 2**. Draw across the wave, or choose a sample number and type its amplitude. **Harmonics** lets you adjust the fundamental and overtones 2–127. Changing a harmonic preserves its phase. If a change pushes the peak above 1, Phase scales the whole frame down.
2. **Clone frame** keeps the current shape as a starting point. **Add frame** inserts a sine. Move **Morph** between the frames to blend them. Use **Play note** to audition the shape alone, or enable **Full patch** to hear it with the other oscillators, modulation and effects.
3. **Save wavetable** applies one undoable project edit. Each oscillator can store up to eight 256-sample frames. Switching to a factory table keeps the saved frames under **Custom**. A patch file contains the frames. Export a **Project backup** to take the source WAV and patterns with you too.

To make a synth from a recording, open **Sample library → Extract cycle**. For a specific passage, open **Edit recording**, select a sustained note and check **Use just the selection for the instrument**. **Save and extract cycle** keeps edited audio in a separate take. Use **Find cycle**, or drag over one period and adjust its start and length. **Play cycle** auditions it at the selected keyboard pitch. Choose **Use cycle → Save wavetable → Add pattern** to play the new synth from Strudel. To replace a frame in an existing sound, choose **Extract** inside that oscillator’s Wave editor.

### Shape and animate oscillators

- **Unison** stacks 1–7 voices. **Detune** sets the outer voices up to 100 cents either side of the tuned pitch. **Width** spreads the stack in stereo across the patch. **Auto** keeps the original width-linked tuning. Changing Detune in Auto switches to two voices.
- **FM index** sets the strength of a sine modulator. **FM ratio** sets its frequency relative to the oscillator. Try an index of 0.5 and a ratio of 3 for a bell tone. **Sync ratio** above 1 restarts a faster waveform on each base cycle. Try 1.5 to hear the reset.
- **Bend** curves the wave in time, **Skew** shifts its midpoint and **Fold** reflects peaks back into the waveform. Choose one of those or **Morph** under **Motion**. Set the LFO and envelope depths independently for each oscillator. They follow the shared LFO rate and shape and the volume envelope. Negative values reverse the movement.

In Strudel, `.wt()` sets A’s position between 0 and 1. Try a slow sweep across Glasswing’s three frames.

```js
note("<c4 g4 e4 d4>").s("glasswing")
  .wt(0).wtsync(1).wtdepth(1)
```

`.wtsync(1)` scans once per cycle. Use `.wtrate(2)` for two scans per second. `.wtenv()` sets the envelope depth. These scans target Morph on A. `.detune()` controls the unison spread and `.fm()` with `.fmh()` adds pattern-level FM. Keep the code or resample to preserve per-note modulation outside the visual editors. Many simultaneous moving frames, fractional FM ratios and large unison stacks can raise CPU use. Reduce the voice count first if playback breaks up.

### Explore the Sound Lab lessons

Open **Examples & patterns**, search for a title and choose **Open as new project**. Press **Play**, open **Sound Lab** and pick a path from the comments in the first pattern. Each project includes an editable backing pattern. The recordings in these lessons are synthesized, so you can work offline.

| Project | Try this first | Another path |
| --- | --- | --- |
| Pulse garden | Move saturation below delay in **FX rack**. | Use the rhythm of Ah.wav to vary the wet mix. |
| Four corners | Press **Play note** in **Hybrid** and move the XY pad. | Save two blends as snapshots and sequence the position in Strudel. |
| Choir cuts | In **Vocals**, select Vowels.wav and freeze one vowel. | Change its pitch and turn the syllables into a new kit. |
| Cloud strings | In **Engines**, freeze the grain position. | Select Copper and switch the physical model from a mallet to a bow. |
| Rain machine | In **Drums**, turn down the body to hear the attack and noise. | Lock the body pitch in **Variations** and audition several seeds. |
| Night steps | Open **Playing tools** and hold A. | Change the rests, capture the arpeggio and edit the notes in Piano Roll. |

These tool panels share a draft. **Play note** auditions it for up to five seconds. Moving the XY pad blends a sustained sound. Other edits retrigger the preview. **Save sound** commits the changes together. **Add pattern** also creates an editable Strudel part. **Cancel** leaves the project alone. Use **Update** to hear saved changes during playback.

### Route effects and modulation

Open **FX rack** on a synth or sampler. Stack up to 12 effects. Drag rows or use the arrows to reorder them. The signal travels from top to bottom. Bypass a row to compare it with the original, or use **Wet mix** to blend the two.

- Choose a low-pass, high-pass or band-pass filter, parametric EQ, saturation, distortion, compressor, chorus, phaser, flanger, delay, convolution reverb, bitcrusher or frequency shifter. Delay uses four taps and reverb uses a generated stereo impulse.
- Drag a modulation source to a rack slider, or select the source and **Destination → Connect**. Adjust the signed depth. Pitch, filter cutoff, pan, level and hybrid layer levels are also available as destinations. Bit depth and reverb tail length are fixed when each voice starts.
- **Extract motion** reads the selected recording and saves 32 values for each of loudness, pitch contour and rhythm. An LFO, envelope, random signal, eight steps, velocity and four named macros are also available. A patch can carry 24 connections.
- To hear a macro, connect it to a destination. Name it with a lowercase letter followed by letters, digits or underscores. Use `.labMacro("heat:0.1 heat:0.8")` or address a slot with `.macro1(.3)` through `.macro4(.3)`. Values range from 0 to 1.

### Blend a hybrid instrument

Choose **Hybrid → Layer source → Add layer**. Use the current oscillators, a sound engine, another single-source synth or a WAV. Each layer is a copy, so changing the donor later leaves the blend intact. Set the key and velocity bounds, transpose, pan, level and up to four effects per layer. The patch supplies a shared filter, amplitude envelope and output rack.

The first two layers occupy the top corners of the pad. With only those two layers, move horizontally. The third and fourth occupy the bottom corners. An empty corner can fade the blend to silence. Save up to four snapshots and click a name to recall it. In **Four corners**, remove the position controls from the pattern to hear the saved pad position.

```js
note("a3 c4 e4 g4").s("four_corners")
  .labX("0 .5 1 .5").labY("<0 1>")
  .labMacro("shine:0.1 shine:0.8")
```

### Process vocals

Choose **Vocals** on a sampler or beside a WAV in **Sample library**. Select a word on the waveform and try **Pitch & formants**, **Draw pitch**, **Scale correction**, **Morph vowel**, **Harmony**, **Double**, **Choir** or **Vocoder**. **Stutter** repeats the start of the selection. **Retrigger** takes a new start at each group. Both use the project tempo. **Freeze** repeats an overlapping fragment from the middle. Reverse or stretch a syllable independently.

Use **Apply to selection**, then **Play selection** to compare the edit with **Undo** and **Redo**. **Save copy** keeps the source WAV. **Detect syllables** looks for attacks across the recording. Correct the markers with **Split selection** or **Clear markers**. **Map pads** makes a new sampler from the whole take with up to 16 pads. Open **Chopper** to adjust boundaries and send a rhythm to Strudel.

Use short, isolated phrases for pitch and formant processing, up to 30 seconds at a time. Pitch correction follows a single melody. Vowel, consonant and breath controls estimate regions from pitch, noise and level. They can miss quiet attacks or confuse backing sounds with the voice.

### Build an engine or a drum

**Engines** offers granular playback with position freeze and stereo scatter, spectral processing with blur and drift, additive synthesis with 24 partials and a physical model with interchangeable exciters and resonators. **Drums** offers a transient, pitched body and noise layer in Drum Designer, plus procedural rain, wind, chimes and crackle under **Texture**.

For a recording source, choose the WAV, window start and root pitch, then press **Load source**. A patch embeds up to two seconds of mono audio at 24 kHz. The original full recording stays in the project. Without a WAV, the engine can use oscillator A. Engines render short buffers per setting and transpose them for each note. Granular, spectral, additive and texture buffers loop. Choose **Oscillators** to return to the original oscillator bank.

**Sequence a control in Strudel** lists parameter names and ranges. Use one `.labParam()` per note, for example `.labParam("size:80 size:160")` on a granular engine or `.labParam("drop:24 drop:12")` on a drum. Use `.labSeed("<17 29>")` to alternate repeatable noise patterns. Keep these controls in code or render the pattern to preserve the exact sound.

In **Variations**, select a second synth to blend shared controls. Lock values you want to keep. **Audition variation** uses the current seed. **Next seed** tries another. **Hear parent** returns to the starting point and **Use as parent** starts a new branch. The last six generated sounds travel with the saved patch.

### Play and capture notes

#### Play from a MIDI keyboard

1. Connect your keyboard (for example, an M-VAVE FM-1) using a USB data cable. Open your project in a Web MIDI browser such as Chrome on HTTPS or localhost. Wired headphones or speakers help keep monitoring delay low.
2. Open **Sound Lab**, choose a synth or sampler and click **Direct MIDI**. Allow MIDI access. Phase selects a single available input automatically. If there are several, choose the keyboard under **Input**. Play a key to check the note display. The transport can stay stopped.
3. Click **Record MIDI** and play. Recording starts on the first note. Click **Stop capture** when finished. **Quantize** defaults to **Off** for MIDI. Choose a grid to snap note starts before saving.
4. Click **Add to Piano Roll** to keep the take as a new editable pattern on its own track. Phase saves the project in this browser. You can move or resize notes, change their velocity or sound, and play the pattern with the keyboard unplugged. In Arrange, Phase also places a clip at the cursor when stopped or at the first recorded note when playing along.

Direct MIDI plays through the Sound Lab keyboard as soon as a note arrives. While Sound Lab or Playing tools is listening, the selected input bypasses the pattern scheduler and its notes are reserved for the keyboard. Other MIDI inputs and controller values remain available to patterns. Turn off Direct MIDI to send the selected keyboard back to `midikeys()`. Hiding the tab or switching projects disconnects the device.

The take uses MIDI event times and turns sustain pedal holds into note lengths. It saves the resulting notes with the selected Sound Lab instrument. Pitch bend, controller automation and the FM-1's own audio are outside the note take. Use **Export → Project backup** to keep the sound and notes together, **Export MIDI** to share the notes, or **Export audio** to render the Phase sound.

#### Keyboard settings and playing tools

**Playing tools** sets the scale root, scale lock, one-key chord, velocity curve and arpeggiator for the Sound Lab keyboard. Choose an order, octaves, steps per beat and gate. Tap a rhythm step to cycle between a note (`x`), an accent (`X`) and a rest (`-`). You can type up to 32 steps. Press lower on a key for a stronger attack. For synth legato, turn chord mode and order off, then overlap two keys. Set glide in seconds or use `.labGlide(.08)` in Strudel.

Choose **Record notes**, play with the computer keyboard or the on-screen keys, then **Stop capture**. Pick a quantization grid or leave it off. **Add to Piano Roll** stores the resulting pitches, timing and velocities as an editable pattern. The keyboard applies the chord and arpeggio once. Legato gestures stay live. A take fits up to 1,024 notes and 64 bars.

## Resample into Sound Lab

1. Choose **Export → Resample to Sound Lab**, or open a file's menu and choose **Render pattern to Sound Lab**. Review unfamiliar code before running it. For a guided example, open **Examples & patterns → Paper bells**.
2. Pick a pattern, track, the studio mix, or the wet signal from the shared delay or reverb. **Pattern** plays a file on its own even if it has no clips. **Track** follows the current mode and isolates the selected channel at its mixer level. **Studio mix** follows solos and mutes. To edit an external hardware return, record it in **Connections**, import its WAV and open it in **Sample library**.
3. Choose the first beat and number of beats. Beat 1 is the beginning. In Arrange, **Use selection** takes the range from the ruler. Up to 30 seconds of extra tail lets effects ring out without starting another cycle.
4. **Render and edit** saves the result in Sample library and opens the recording editor. Each render is a stereo 44.1 kHz WAV with no peak normalization, up to 64 MiB. Lower loud tracks before rendering to avoid clipping. Live gestures and external devices may sound different in an offline render.
5. Choose **Make instrument**, check the root note and click **Create instrument → Add pattern**. This creates editable Strudel code using the new instrument. The source pattern stays in the project.

## Edit a recording

Choose **Edit recording** in Sample library, on an Arrange audio clip or in a sampler instrument's sound options. Drag across the waveform or enter the first frame and the frame immediately after the selection. **Play selection** auditions that range.

- **Edit** lets you cut, copy, replace, reverse or keep a selection. Paste inserts at its start. Split marks off the selection, or divides a whole recording in half. Select a numbered section to move it earlier or later. To blend a join, select the second section, enter the overlap and choose **Crossfade with previous**. **Save sections** adds the pieces to Sample library.
- **Gain** and **Pitch** let you draw a curve over the selection or set numerical points. Pitch changes keep the selection's duration. **Warp** maps the top source markers to the bottom destination markers. Duration ranges from 25% to 400%. Short or complex sounds can develop artifacts at extreme settings.
- **Spectrum** lets you drag a time and frequency rectangle and adjust its gain. **Effects** includes fades, filters, saturation, reversal, click repair and silence removal. Choose **Apply to selection** to hear the result on the next preview.

Use the editor's undo and redo controls to compare changes before saving. **Save copy** adds a separate WAV at the source rate, bit depth and channel count. **Source** reopens the previous generation while it remains in the library. Matching WAVs share one library entry. The clipboard, split markers and uncommitted edits last only for the editing session. **Export → Project backup** keeps the saved audio together with the patterns and instruments.

## Play a recording

1. Open **Sample library → Add sample** or drop audio or video into **Sample library**. You can also use **Import**. Try an MP3 or an MP4 with one steady note.
2. Select **Make instrument**, listen and check the suggested root note. For a hum at 220 Hz, use A3. Set the root manually for a noisy or unpitched source.
3. Choose **Create instrument**. In Sound Lab, trim silence, set fades and try the keys. For a long note choose **Sustain** and set a loop inside the steady part of the recording. Use the crossfade to smooth the join. Edits preserve the original recording.
4. Click **Add pattern** or use the displayed selector in Code. For an instrument named `amber_hum`, this plays the recorded pitch and the octave above.

```js
note("a3 a4").s("amber_hum")
```

Phase extracts the audio on your device and saves it as a 44.1 kHz, 16-bit WAV without normalizing the level. Mono and stereo stay intact. Surround audio mixes down to stereo. Other formats such as M4A, FLAC, Ogg, WebM and MOV depend on the audio codecs your browser can decode. The project and its backups include the WAV. Keep the source file if you need the original video or compressed audio.

Existing mono or stereo WAVs keep their exact bytes and sample rate. Phase accepts 16- or 24-bit PCM and 32-bit float WAVs at 8–192 kHz. Each WAV can be up to 64 MiB after conversion, about 6 minutes 20 seconds of converted stereo audio. Choose up to 256 MiB of source files per batch.

For percussion, slice a recording into pads. To use a recording as a backing track, choose **Place in Arrange** or **Place at playhead** in **Sample library**. Select its waveform to adjust the offset, length, fades and loop. Audio regions play in Arrange and appear in audio exports. Keep a project backup to move the recording with its edits.

## Map, stretch and chop samples

Open **Examples & patterns → Vowel bounce → Open as new project**. Press Play, then open **Sound Lab**. The example includes three locally synthesized vowel WAVs, eight named pads and a keyboard that changes vowel when you play harder. Try any of these paths, then use project undo to try another.

### Play different recordings by note or velocity

In **Key map**, click low and high on the same key to hear the soft and loud layers. The dot shows the last test position. Use the arrow keys and Enter for precise auditions. On the Sound Lab keyboard, move **Velocity** before playing a note.

To build your own instrument, import recordings into **Sample library** and make one of them an instrument. In **Key map**, choose **Add zone**, select a recording and check its root frequency. **Split keys** divides a range into low and high notes. **Split velocity** divides it into soft and loud hits. Choose a different recording for each range and select **Save map**. **Add pattern** also creates an editable file with example notes.

Each of up to 64 zones plays a full WAV. MIDI keys run from 0 to 127, with middle C at 60. Velocities run from 1 to 127. The first matching zone wins. Reorder overlapping zones with the arrows. Unmatched notes and plain `s("vox")` play the primary trim. Pads keep their own source ranges. In Strudel, `.velocity()` selects the layer and sets the playing intensity. Omitting it gives full velocity. Adjust `.gain()` to change the level independently.

```js
note("a3 a3 c4 c4").s("vox")
  .velocity("0.4 1 0.4 1").gain(.7)
```

### Change pitch and duration independently

In **Pitch and time**, transpose the primary trim by up to an octave in either direction. Set duration to 25–400% using percent, seconds or beats at the displayed tempo. Try +7 semitones at 100%, then keep that pitch and choose **8 beats**. Compare **Play original** and **Play result**.

**Create instrument** saves the transformed trim as a separate WAV. The new instrument keeps the root, tuning, envelope, fades, playback direction and scaled loop. The original retains its key map, pads and sequence. Project undo removes the new take and instrument together. Classic chromatic playback changes speed with pitch. In **Sound Lab → Sampler → Tuning**, turn on **Keep duration** to transpose one-shot recordings up to two seconds without changing their length. It starts off for existing sounds and is saved per instrument. A key map still selects the recording first; longer zones and Sustain use classic playback. Explicit Strudel speed controls still change playback speed. Use the rendered take when you need a specific duration at the root.

### Turn syllables into a pattern

In **Chopper**, choose **Detect transients** and adjust sensitivity for quiet attacks. Click the waveform to place a cut, choose **Add slice**, then drag a marker or enter an exact frame. Select one of up to 16 pads to adjust its pitch, gain, pan, low-pass filter or playback direction. Pitch on a pad changes its playback speed.

Choose a pad and tap steps to place it. Tap the same pad on a step again to leave a rest. **Play sequence** loops one cycle with 4, 8, 16 or 32 steps. **Save slices** keeps the pads and rhythm on the instrument. **Add pattern** also writes a separate Strudel file and places it at the playhead in Arrange. Edit the file freely. Later step edits leave that code intact. Keep selector names used in other patterns when removing pads.

```js
s("vox_1 vox_3 ~ vox_2 vox_1*2 vox_4 ~ vox_3")
  .cut(1).room(.4).delay(.25)
```

Choose **Export → Resample to Sound Lab** to reuse the result as a new sound. To move the project with all its local recordings, export a **Project backup** and open the `.phase.zip` in a version of Phase that supports these sampler settings.

## Use Strudel samples

Open **Samples → Strudel** or choose **Browse Strudel sounds** in the browser’s **Sounds** tab. Search by sound name, instrument or bank. Try `808 kick`, `piano` or `harp`. Choose **Drum machines** to filter by bank.

Click a row to hear it and click again to stop. Use the arrows beside a sound to compare recordings or pitches. From the search field, press Enter to hear the first result. With a play button focused, use ↑ and ↓ to hear adjacent sounds and ← and → to change the variant or note. **Copy** copies the selected Strudel expression.

Browsing and previewing leave the project unchanged. The list and synths work offline. Remote audio loads on demand after you allow its host. For General MIDI, use the link below the code to open **Packs** with the matching program selected, then choose **Download GM preset**.

Open **Sample library → Packs** to load a folder, a sample manifest or a local sampler server. Enable **Use Strudel samples** to use the Strudel libraries for matching names such as `bd` and `piano`. This choice applies to the current project. With the libraries off, the modeled Phase drum banks `tr808` and `tr909` still work. Try the following with the defaults enabled.

```js
s("bd hh:0 sd hh:4").bank("RolandTR909")
```

You can also register a pack in the pattern. Use single quotes around URLs so the parser treats them as text. This example loads a break, splits it into four pieces and fits them to the tempo.

```js
samples('github:tidalcycles/dirt-samples')
s("breaks165").chop(4).fit()
```

Run trusted code only. Check the address before choosing **Allow origin**. A host receives the URL, including any search terms or speech text. Review and revoke access in **Packs**. Opening a project leaves its code and network requests idle. Grants are local to the open project and excluded from backups.

To edit a played part, pin its samples and use **Capture selection → Create muted copy**. After changing a WAV instrument or its slices, play the part again before converting it. Select a hit in Drums or a note in Piano Roll to change **Bank** or **Variant**, audition the result or expand **Sample controls**. **View Code** shows the generated phrase. A portable composition can include `samples()` setup for a reachable pack. Review the omissions and keep the project bundle for local recordings and exact sample versions.

After reopening a project, choose **Sample library → Packs → Reconnect** beside a local folder to use unpinned variants. Select the original folder. Phase checks the folder layout and each pinned file’s checksum before accepting the files. Existing pins and visual patterns stay in place.

### Take your sounds with you

1. Play the passages you plan to use. In **Sample library → Packs**, open **Samples and rights**, review the selected variants and choose **Pin played samples**. Pinning keeps the recordings in this browser. New variants from random patterns or future edits may still need a connection. Choose **Refresh pins** to compare a changed source before replacing it.
2. For original or unverified files, confirm permission to include them in downloads only when you have it. Choose **Export → Project backup**. Review the credits and external sources. A backup labeled *incomplete* has missing files, external dependencies or sample choices Phase cannot verify. For large packs, download every part and select all the parts together in **Import**.
3. Restore the backup in a sampler-capable copy of Phase. Open **Sample library → Packs** to check readiness or relink missing originals. You can play saved sounds offline once the studio and its audio modules are loaded. On a production build wait for **Ready offline** in Settings before disconnecting. Keep the original source code if you want to change how the samples are selected.

## Save and export

The development version autosaves to IndexedDB in the current browser profile at its local address. The first launch copies earlier local projects and leaves the old data untouched. While you type, **Draft saved** means Phase can reopen that text. Press **⌘ S** or choose **Save project** to commit it. Wait for **Saved in this browser** before closing the tab.

Open the project menu and choose **Previous versions** to restore one of the last ten saved revisions as an independent project. Use **⌘ Z** and **⌘ Shift Z** to undo and redo edits during a session, including changes in the mixer and Sound Lab.

If **Unsaved changes** appears, select it to export each pending project with its latest draft or retry a failed write. When another tab changed the same project, choose **Save as copy** to keep both versions. If storage could not open, the session is temporary. Export your edits before reloading. Clearing site data removes local projects. Keep backups before changing browsers, ports or computers.

Projects and instruments can share a WAV. If it goes missing, use **Relink WAV** and select the original file. A renamed copy works if the WAV checksum matches. Browsers can decode compressed audio slightly differently. If reconverting the source gives a mismatch, select the matching WAV from the backup’s `assets` folder. If a complete backup fails, review any listed omissions and extract the files in a `.recovery.zip` manually.

Code and patch imports are limited to 4,000,000 bytes per batch. ZIP archives also have a 4,000,000-byte limit on expanded code. After a code import, the project can contain up to 256 code files (including the blank starter file) and 4,000,000 UTF-8 bytes of code in total. An audio bundle uses up to 256 MiB expanded per part. A project can use up to 32,000,000 bytes of JSON to allow for escaping, sounds and other settings. The same code limits apply inside audio bundles. You can still edit and export larger projects. If Phase warns that a backup cannot be imported whole, keep the backup and split the code into smaller projects for import.

| Export | Contents |
| --- | --- |
| Project backup | A `.phase.json` project or a `.phase.zip` bundle with recordings and eligible pinned samples. Import restores a separate project. Check for external dependencies before moving it. |
| Export composition code | Verified Strudel for one traversal, or an explicit conversion of played events. |
| Current file / All code | A single code file or a ZIP of source files. Visual patterns export their generated Strudel and count toward the code import limits. Import accepts .strudel, .js, .mjs, .txt and code ZIPs. Code alone does not carry custom sounds. |
| Current sound | One .patch.json synthesizer preset. |
| Export audio | The default is a stereo 44.1 kHz WAV normalized to −1 dBFS. Choose mono or stereo WAV at 44.1, 48 or 96 kHz, or stereo MP3 at 44.1 or 48 kHz. Choose a starting cycle in Live, set the voice limit or use 4, 6 or 8 channels for WAV. Disable normalization for matching levels across renders. |
| Export audio → Separate WAV stems (ZIP) | One aligned stereo file per ungrouped track or group, plus one shared effects return when needed. A single pass preserves random choices and relative levels. Stems include the master level and bypass master processing and normalization. Use up to 16 files including effects, subject to the render memory limit. |
| Record live mix | While playing, save up to three minutes of stereo WAV before monitor volume. Stop or **Save live WAV** finishes the file. Includes Csound, effects and live changes. External device returns need separate audio recording. |

A cycle is four quarter notes. At 120 BPM, eight cycles make 16 seconds. In Live choose the number of cycles. In Arrange export the full arrangement through the last clip or the selected range once, even while looping. Set **Effect tail** to include up to 30 seconds of decay without triggering more notes. The limit is ten minutes per render, subject to device memory. Live follows tempo changes in the pattern. Arrange follows its tempo map when present. Without a map, the last code-level `setcpm` or `setcps` generally sets the tempo unless the project uses a fixed transport tempo. The tempo input also updates simple `setcpm(120 / 4)` declarations. For composition code, choose a single-tempo range. Audio and MIDI exports can span multiple tempos.

## Compatibility

Playback and export use the same bundled Strudel language and SuperDough adaptation. The local synth, modeled percussion, built-in voices and Phase patches work without external samples. Some sounds and effects differ from the online REPL. Sample formats available to external packs depend on the browser decoder. Plug-in hosting and Vital preset files are outside this build. Load the matching sample pack or choose another sound if a bank or instrument is unavailable.

Only play or render code you trust. Strudel programs execute JavaScript inside a worker. The sample permission dialog controls the pack loader. JavaScript in a pattern can make its own network requests when you run it.

### Strudel instruments and connections

Choose **Sample library → Packs → More sound sources** to load the following instruments. Pin the sounds you play to keep them available after reopening. Without pins, reconnect the original file or download the preset again.

| Sound source | How to use it |
| --- | --- |
| SF2 bank | Choose an uncompressed PCM bank up to 128 MiB and select a melodic preset. Play overlapping key and velocity layers with per-zone tuning, pan, attenuation and sustain loops. Try `note("c4 c4").s("gm_piano").velocity("0.3 0.9")` with your imported selector. Default velocity is MIDI 90. A preset can contain up to 2,048 zones and 64 MiB of PCM, with up to 64 simultaneous layers per note. Stereo uses explicit left and right zones. SF3, percussion banks, separate release tails for mode 3 and full SF2 modulation remain unsupported. |
| General MIDI | Select a program and approve the preset host to download one WebAudioFont preset. **Import WebAudioFont** also reads a local JS or JSON preset up to 16 MiB as sample data. Check the source license before sharing. Each selector can appear once. |
| WAV wavetable | Choose samples per cycle or one cycle per file. Import up to 256 cycles, downmixed to mono. Use `.wt(0.5)` to blend adjacent cycles or `note("a3").s("wt_coast").wt(0).wtsync(1).wtdepth(1)` to scan the table over one cycle. For a position envelope try `.wt(0).wtenv(1).wtattack(0.8).wtsustain(1)`. Scanning needs AudioWorklet. Reconnect older WAVs and play the sweep before pinning so all cycles are available offline. |
| WAV impulse response | Try `s("bd sd").room(0.6).ir("ir_hall")`. Use the selector shown on import. `.irbegin()` sets the start fraction. Negative `.irspeed()` reverses playback. Use up to 12 seconds of mono or stereo audio after speed changes, 16 impulse settings per orbit and 64 per performance. |

Keep the original code or export audio for velocity-dependent SF2 layers and modulated tables. Visual conversion reports unsupported controls that would change the sound.

**Custom engines** run through a bounded audio interface. Use `registerSound` for small graphs of oscillator, constant source, gain, biquad and stereo pan nodes. `registerChainEffect` accepts a single processing node. You can also use ByteBeat presets and expressions, oscillator-based `.dough()`, and supported Kabelsalat graphs. `registerWorklet` and `registerProcessor` parse numeric expressions and stateless mono loops. Stateful processors, arbitrary worklet scripts, Dough sample playback and remote JavaScript imports are unsupported. A missing engine or invalid graph produces a diagnostic. Keep project backups for custom sounds.

**Csound** works in Live, Arrange and audio export. Try `.csound('organ')`, `.csound('triangle')`, `.csound('pad')` or `.csound('bow')`. Use `loadCsound()` for inline orchestra text or import a trusted `.orc` file as source. For `loadOrc()`, inspect the HTTPS address before fetching, then inspect the code before running it. Each evaluation can load one remote orchestra. Use a final URL without credentials, a query or a fragment. The source must allow cross-origin reads. Keep combined orchestra text within 64 KiB.

Live Csound has up to eight independent stereo returns. Consecutive clips on the same track can reuse a return when their orchestras and fixed clip levels match. Automated clips use separate returns so a volume change cannot cut off an earlier note. Phase measures three muted impulses on startup and after seeking. A 40 ms buffer carries numbered blocks between the audio contexts. If calibration fails, Phase warns and estimates the delay. Use `setCsoundLatency(20)` to override the lead in milliseconds from 0 to 80. If a return misses an audio block, restart playback to recalibrate. Physical output latency depends on the device. Offline rendering uses the score directly and limits Csound returns to 256 MiB.

Choose **Capture → Finish → Create captured phrase**. Select the clip in Arrange and choose **Edit Csound notes**. Set the start, duration, frequency, gain, instrument and MIDI or Hz convention, then apply the note. The edit is undoable. Custom orchestras are saved as source with the notes. Review each distinct orchestra again before playback or audio export. Project import alone never runs it.

**Connections** controls MIDI I/O, incoming or outgoing MIDI clock, a local OSC bridge, anonymous or authenticated MQTT, WebSocket JSON, Web Serial, motion, gamepad and microphone analysis. Open the project first and connect only for trusted code. Switching projects or hiding the tab disconnects devices. Stop releases notes and sensors. Try **Center sticks**, **Center current pose**, `gamepad().combo('a','lb')`, `micPeak` or `micBand(0)` through `micBand(7)` from bass to treble.

- **MIDI** supports up to 16 selected ports per direction. Select defaults and address extra ports by name or number. SysEx needs explicit opt-in and browser permission. Load a controller map in Connections, then pass the same reviewed URL to `await midimaps('…')`. In stopped Live mode, turn off tab sync, select an input and enable **Follow MIDI clock and transport**. Start and Continue follow 24 pulses per quarter note. A lost clock stops playback. Incoming Start still requires normal source review.
- **MQTT** uses optional credentials for the active connection. Keep credentials out of project code. Use a secure broker connection for sign-in.
- **Return** records stereo input without monitoring it. Choose an input and **Record return**. Finish and download the WAV or import it, then place it in Arrange. Switching projects, hiding the tab or disconnecting discards an unsaved return.
- **Gestures** offers **Include device controls** for patterns that declare inputs. Finish and save the take in **Gesture library** before Stop or Update. A recording stores the numeric values and timing seen by the scheduler. It can replay disconnected. MIDI ports replay by number. Review a take before sharing it.

**Interactive visuals** include `._meter()` and `._spectrogram()`. Omit the leading underscore for the Visualizer. Plots use scheduled events. Literal sliders update code. Computed sliders keep the expression and apply a temporary performance value. Use up to 64 steps with `.beat("0,2",4)`, `.struct("x ~ x ~")` or `.struct("1 0 1 0")`. Nested, repeated and computed sequences with a bounded first-cycle grid can be edited in place. Reversing the toggles restores the original expression. Larger grids and arbitrary callbacks stay editable as code.

**Hydra** runs in a separate WebGL frame. Use `await initHydra({detectAudio:true})` then `osc(8,0.06,1).rotate(a.fft[0]).out()` for mix analysis. The monitor volume affects these eight bands. Use `detectAudio:"mic"` with microphone permission for mic analysis. For one local source call `s0.initCam()` or `s0.initScreen()`, use `src(s0).out()` and grant access in the Visualizer. Use `feedStrudel` separately. Leaving the visualizer or stopping playback releases the video source. Video is absent from audio exports. Open **Tideglass** for a working example of custom shader and drawing callbacks.

- **Shaders** — Define a source or transform with `setFunction({name, type, inputs, glsl})`, or use `synth.setFunction` after scoped initialization. Use up to 12 definitions totaling 16 KiB. Each body can contain up to 4,096 characters, without loops or preprocessor directives. Use a numeric callback such as `osc(({time}) => 8 + Math.sin(time)).out()` for per-frame motion.
- **Remote media** — After `await initHydra()`, use `s0.initImage('https://example.org/photo.png')` or `s0.initVideo('https://example.org/clip.webm')`, then `src(s0).out()`. Review the address in the Visualizer and click **Load image** or **Load video** for this run. Use direct HTTPS URLs with CORS enabled. Images can be PNG, JPEG, WebP or GIF up to 8 MiB. Muted WebM or MP4 videos can be up to 32 MiB. Decoder support varies. The player accepts up to 16 megapixels and 8,192 pixels per side. Hiding the tab releases the source.
- **Drawing** — Use `.onPaint((ctx, time, haps, drawTime) => { … })` for the whole project, `.draw((haps, now, end, pattern) => { … }, {lookahead:1})` for one pattern, or `.animate({callback:(ctx, value, hap) => { … }})`. Call `getDrawContext()` for the same 2D surface. Synchronous callbacks run inside the trusted pattern worker and use OffscreenCanvas. Keep drawing windows within eight cycles and each frame under one second. Runaway callbacks stop that performance. Use single quotes for literal paint colors.

### Offline use

Open the production studio online over HTTPS or localhost. Check **Settings → Ready offline**. Install through your browser menu if supported, or return to the same address. Phase caches the studio, bundled engines and fonts. Keep project backups and pin imported audio. Remote services and remote orchestra loading require a network connection. When a new version is ready, save your edits and close all Phase tabs before reopening. An incomplete update leaves the previous version available.

This build has partial Strudel compatibility. Run `npm run test:compat` for the measured cases. `npm run test:compat:release` additionally checks for reference drift and requires every inventory item and applicable real-device result. Simulated devices only exercise the application path. The report is written to `test-results/strudel-compat.json`. For changed fixtures, independently recapture and inspect the reference before running `node scripts/strudel-compat.mjs --review`. The mouse and slider reference generator is `node tests/compat/interaction-inputs.mjs /path/to/strudel` with the pinned upstream checkout.

To check the drum corpus independently, run `node scripts/strudel-performance.mjs /path/to/source.zip /path/to/extracted/strudel` against the locked Strudel archive. The script checks the archive and input sources and records ordered whole arcs, partial arcs, values and source positions as per-pattern digests. Inspect any changes before reviewing the case hashes. The Phase comparison runs each pattern twice in fresh pages on all three browser engines. These checks cover the pattern language. Audio packs and physical receivers have their own obligations.

## Starter references

The “Language” arrangement uses Phase synthesizers and drums. The lead and piano phrasing were checked against two [piano roll](https://onlinesequencer.net/4328336) [transcriptions](https://onlinesequencer.net/3657949) and a [guitar transcription](https://www.chords-and-tabs.net/song/name/porter-robinson-language-2).

## Source

The original SHA-256 hashes for the pinned Strudel language are in `src/strudel/upstream/manifest.json`. Verify the archive in `THIRD_PARTY_NOTICES.txt`, extract it and run `node scripts/vendor-language.mjs /path/to/strudel` to reproduce the vendored graph. Normal builds require only the repository and locked npm dependencies.

Source is in `src/`. To develop or rebuild, use Node.js 22.12+ or 24 and npm.

```sh
npm ci
npm test
npx playwright install chromium firefox webkit
npm run test:browser
npm run dev
```

Run `npm run build` to regenerate `dist/`. See LICENSE and THIRD_PARTY_NOTICES.txt for licensing and dependency information.

## Publish updates

GitHub Pages serves the `docs/` directory on `main`. Before publishing, run `npm run test:studio`. This runs the unit suite, rebuilds Pages, runs every Chromium test including offline recovery, and checks the redesigned workflows in Firefox and WebKit. Commit the source changes and regenerated `docs/` together, then push to `main`. GitHub publishes that revision automatically. Edit files in `src/` or `public/` since each build replaces the contents of `docs/`.
