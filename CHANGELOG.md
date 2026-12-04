# Changelog

What changed in the Roland S-1 Interactive Cheat Sheet, newest first. The site shows this file as its [What's new](https://gustavares.github.io/s1cheatsheet/changelog/) page, and the version pill in its header is the `version` in `package.json`.

Every merge to `main` deploys the site, so every merge that changes more than documentation gets its own version and an entry here: run `npm run bump -- patch` (a fix), `minor` (a feature) or `major`, then fill in the entry it starts. `npm run check` fails until the two agree. Documentation-only changes need neither. The format is described in the [README](./README.md#releases).

Dates are the day a release reached the site, in UTC. Releases before 0.13.0 were numbered afterwards, one per deploy in the git history.

## [0.14.1] - 2026-12-04 - Safer input switching

Switching the Visualizer's audio input while your browser is still starting audio now always ends on the input that's really connected, and **Monitor** only ever plays the S-1. ([#16](https://github.com/gustavares/s1cheatsheet/pull/16), a follow-up to [#15](https://github.com/gustavares/s1cheatsheet/pull/15))

### Fixed

- **Monitor** can't mistake a microphone for the S-1 when you switch inputs while your browser is still starting audio: the input's name now changes the moment the input does.
- Pressing **Stop** while an input switch is still starting no longer ends in an error.
- Unplugging the S-1 while an input switch is still starting now shows it as disconnected, and the Visualizer picks up again when you plug it back in (before, it looked as if it were still running).

## [0.14.0] - 2026-12-04 - Monitor the S-1

Hear the S-1 through your computer while you use the cheat sheet: turn on **Monitor** next to the Visualizer's audio input. ([#15](https://github.com/gustavares/s1cheatsheet/pull/15))

### Added

- **Monitor** next to the Visualizer's audio input plays the S-1's USB audio through your computer's speakers or headphones, straight from the input with nothing added in between. Wired headphones or speakers keep the delay short; Bluetooth adds one you can hear.
- Monitor starts off, so you don't hear the S-1 twice, a little late, when you already listen on its PHONES or MIX OUT. Your browser remembers whether you left it on.
- Monitor only plays an input named S-1. If the Visualizer falls back to another input, such as your computer's microphone, Monitor waits instead of feeding it back into your speakers. Your jam takes stay the same either way: the recorder records the S-1 once, never what Monitor plays.
- In Chrome and Edge, a note when your computer's sound output is the S-1 itself, where Monitor would play the S-1 a second time.

### Changed

- On phones, the audio input's picker, Monitor and Stop wrap onto a line of their own, so the input's name stays readable.

## [0.13.0] - 2026-12-02 - What's new page

The version pill in the header now shows the cheat sheet's own version and opens this release log. ([#14](https://github.com/gustavares/s1cheatsheet/pull/14), closes [#13](https://github.com/gustavares/s1cheatsheet/issues/13))

### Added

- **What's new** page with every release, its date, what changed and links to the pull request, issue or commit behind it. On a phone the versions are a row of chips; on a wide screen they're a list beside the notes.
- A dot on the version pill when the site has changed since your last visit. Releases you haven't seen yet are marked **New**.
- Release checks in `npm run check`: `package.json`, `package-lock.json` and the newest entry in `CHANGELOG.md` have to name the same version, and a branch that changes anything besides documentation has to bump it. `npm run bump -- minor` bumps the version and starts the entry.

### Changed

- The pill used to show `v1.02`, the S-1 firmware the tips are checked against, which is why it never changed. The firmware is now named in Menu & About.
- All, My Sheet and Studio take you back to the cheat sheet from other pages.

### Fixed

- The header no longer scrolls sideways on phones 320 to 360 pixels wide.

## [0.12.0] - 2026-11-29 - Synth visualizer suite

The Visualizer grows from three views to twelve in four sections, and Preview makes every one of them work without an S-1. ([#12](https://github.com/gustavares/s1cheatsheet/pull/12), fixes [#11](https://github.com/gustavares/s1cheatsheet/issues/11))

### Added

- **Audio**: a harmonics chart (odd against even, next to an ideal saw and square) and an optional filter curve over the spectrum.
- **Synth**, drawn from the S-1's knob CCs: the oscillator mixer with OSC DRAW and OSC CHOP, the filter's response and its ENV/LFO/KYBD sweep, the ADSR envelope with a dot riding it on every note, and the LFO's shape, speed and depths.
- **Routing**: the manual's signal flow (p. 72) lit by each modulation depth, and the effects with a stereo goniometer, delay repeats and the measured reverb tail.
- **Perform**: the four voices as POLY mode assigns them, a step grid rebuilt from the S-1's MIDI clock, recent notes and knob moves, and a D-Motion pad.
- **Preview**: a stand-in voice playing demo notes, so every view works without an S-1.
- Every view shows where a value comes from: measured audio, sent by the S-1, not moved yet, from before a pattern change, or set on screen.

### Changed

- The Visualizer opens without an audio input, so MIDI-only setups and Preview work.

### Fixed

- Note-offs from the S-1 are handled. The MIDI chart's "Note Off ×" means no release velocity, not no note-offs, and the two lesson texts that said otherwise are corrected.
- A spectrum column no longer stays blank for good after a moment of silence.

## [0.11.1] - 2026-11-29 - Drills check the note

A drill no longer calls the wrong note "Spot on", and the drill panel draws exactly what the scope captured. ([#10](https://github.com/gustavares/s1cheatsheet/pull/10), fixes [#9](https://github.com/gustavares/s1cheatsheet/issues/9))

### Fixed

- The score is timbre × pitch: a D3 square against an A2 target now scores 50% "Wrong note" instead of 100%, and the panel names the note it heard. A reading one or two octaves down counts as the sub oscillator.
- The scope and the drill panel draw the same captured samples on the same time axis, with the target at its own pitch and at your level, so turning VOLUME no longer changes how they compare.
- "No signal" no longer shows over a locked trace. A quiet input gets a "turn up VOLUME" hint instead.

### Changed

- Drill setup follows the Owner's Manual: RANGE 8′, KEY TRANSPOSE 0 and FINE TUNE centred, then hold A2 (pad 7 with the pads' octave at −2). The wrong-note hint tells a wrong note name from a wrong octave.

## [0.11.0] - 2026-11-27 - Lessons for the whole manual

The guided lessons now cover the whole Owner's Manual, as a core path with side lessons. ([#8](https://github.com/gustavares/s1cheatsheet/pull/8))

### Added

- Eight core lessons in order (first sound, oscillators, filter, envelopes, LFO, the step sequencer, motion recording, saving a pattern) and 36 side lessons hung off the lesson they belong to, also listed by manual chapter.
- Steps advance on more of what the S-1 sends: Note On, program changes, MIDI Start/Stop and many more knob and menu CCs. Anything the MIDI chart doesn't transmit is a manual Done step.

### Changed

- Core and side progress are saved separately, and lessons you had finished stay finished. "Chords and arpeggios" is split into voices and the arpeggiator.

## [0.10.0] - 2026-11-27 - Jam recorder

Record a jam from the S-1's USB audio, see its waveform and take it to your DAW as a WAV. ([#7](https://github.com/gustavares/s1cheatsheet/issues/7), [`6b545af`](https://github.com/gustavares/s1cheatsheet/commit/6b545af144638cb379bb9a021d0b5f8f3568ba35))

### Added

- **Studio → Recorder** records the Visualizer's input with a live waveform, a timer (up to 5 minutes) and a clipping warning, and keeps recording while you switch Studio tabs.
- Takes with a seekable waveform, play and pause, and **Download WAV** (24-bit), saved in your browser.
- Each take remembers the patch and knob values you had, and **Recall sound** sends them back to the S-1.

## [0.9.0] - 2026-11-27 - Step sequencer

The S-1 can't hand its patterns over MIDI, so a step sequencer in the browser plays it live instead. ([#6](https://github.com/gustavares/s1cheatsheet/issues/6), [`4d388f2`](https://github.com/gustavares/s1cheatsheet/commit/4d388f2de83a9d391b5d1bb9aea5da4134e4058f))

### Added

- **Studio → Sequencer**: 16 to 64 steps on a 24-note grid, chords allowed, with velocity, gate and two parameter-lock lanes for any S-1 knob.
- Tight timing with swing and optional MIDI clock out, or follow the clock and Start/Stop of the S-1 or a KeyStep.
- A pattern library in your browser, and **Export .mid** for Ableton.

## [0.8.0] - 2026-11-27 - KeyStep 37 mode

Connect an Arturia KeyStep 37 next to the S-1 and see what you play. ([#5](https://github.com/gustavares/s1cheatsheet/issues/5), [`559a363`](https://github.com/gustavares/s1cheatsheet/commit/559a3630e2db6939e12f3696fdca1229f0dcdad6))

### Added

- **Studio → KeyStep**: a 37-key keyboard that lights held and sustained notes and follows the KeyStep's octave.
- Chord names for what you hold, from triads to altered dominants (inversions as slash chords), and a scale helper with 12 keys × 12 scales that marks notes outside the scale in red.
- Clock tempo, beat dots, bend and mod-wheel meters, a scrolling piano roll, and optional MIDI thru from the KeyStep to the S-1.

## [0.7.0] - 2026-11-27 - Guided lessons

Step-by-step synthesis lessons on the S-1's real knobs. ([#4](https://github.com/gustavares/s1cheatsheet/issues/4), [`df9bbb7`](https://github.com/gustavares/s1cheatsheet/commit/df9bbb77354c7beb6b08d991f8916ef820ca39b1))

### Added

- Seven lessons (28 steps) from oscillators to delay and reverb. Each step lights its controls on the panel drawing, switches the Visualizer to the view that shows the effect, and quotes the manual page it's based on.
- With **Connect S-1** on, a step completes when the S-1 reports the move. The others have Next and Skip.
- Progress saved in your browser, and a validator that checks every step against the manual and the MIDI chart.

## [0.6.0] - 2026-11-27 - Recreate-this-sound drills

Ear training: listen to a target sound, then match it on the S-1. ([#3](https://github.com/gustavares/s1cheatsheet/issues/3), [`8a249ca`](https://github.com/gustavares/s1cheatsheet/commit/8a249cab69a51d57c85e5abb63fe558b7c4e382b))

### Added

- 11 drills for the oscillator, filter and envelope. The target plays from a small in-browser model of the S-1's voice and is drawn in orange over the oscilloscope.
- **Set up the start**, **Play & compare** and **Reveal**, which marks the target knob positions on the panel drawing. Any target can be saved as a patch.
- A match score from the harmonics (wave drills) or the loudness curve (envelope drills), with your best scores kept.

## [0.5.0] - 2026-11-27 - Studio and patch library

A new **Studio** view for hands-on tools, starting with a patch library. ([#2](https://github.com/gustavares/s1cheatsheet/issues/2), [`c923004`](https://github.com/gustavares/s1cheatsheet/commit/c9230048892ef0331f1a4fc9ec096a0dff98bf37))

### Added

- **Studio** tab next to All and My Sheet. The panel drawing, Connect S-1 and the Visualizer stay where they are.
- **Patches**: save the S-1's current sound under a name, see it as a mini knob drawing, send it back to the S-1, and export or import the library as JSON.
- The S-1 can't dump its sound over MIDI, so a patch is the knob values the page has seen. Values it hasn't seen are dashed and left alone on recall.

## [0.4.0] - 2026-11-27 - Live knob mirror

Turn a knob on the S-1 and the panel drawing follows. ([#1](https://github.com/gustavares/s1cheatsheet/issues/1), [`4695cb4`](https://github.com/gustavares/s1cheatsheet/commit/4695cb45aa6be4c6d581278ac90b0f229282685c))

### Added

- Every MIDI knob on the drawing shows its value as a cyan arc, and a bubble pops up over the knob you just moved.
- "Last touched: parameter = value" in the drawing's top strip and in the MIDI panel.
- The MIDI panel explains how the S-1 sends CCs on its channel and how to check which one.

## [0.3.0] - 2026-11-26 - Audio Visualizer

An opt-in Visualizer for the S-1's USB audio. ([`8c8630a`](https://github.com/gustavares/s1cheatsheet/commit/8c8630acdde33192ee881c9a0747f69d69590aa9))

### Added

- **Visualizer**: a trigger-locked oscilloscope with a note and frequency readout, a log-frequency spectrum with peak hold and harmonic markers, and a scrolling spectrogram.
- The input picker selects the S-1, browser audio processing is off, and nothing reaches your speakers. Nothing is requested until you open it.

## [0.2.0] - 2026-11-26 - Connect S-1

Control an S-1 plugged in over USB, right from the page. ([`9ad35d2`](https://github.com/gustavares/s1cheatsheet/commit/9ad35d2be724806c54dce228e109e18d34b385cd), [`7e8ebe8`](https://github.com/gustavares/s1cheatsheet/commit/7e8ebe830550368b442425e41bc2ad81bb393aeb))

### Added

- **Connect S-1** (Web MIDI, in Chrome or Edge on a computer): drag a knob on the drawing, or focus it and press ↑/↓, to send its CC. Moves on the S-1 turn and light up the knobs on screen, and controls with no CC are hatched.
- The S-1's MIDI implementation as data: every message group and all 54 CCs, each checked against the manual's chart (pp. 73–74).

## [0.1.0] - 2026-11-26 - The S-1 cheat sheet

The SP-404MKII cheat sheet, ported to the Roland S-1 and published on GitHub Pages. ([`dbb37eb`](https://github.com/gustavares/s1cheatsheet/commit/dbb37eb0d4cf05d9afd4e284f53334cd310bdd96), [`c1c6480`](https://github.com/gustavares/s1cheatsheet/commit/c1c64801f9b806a0977220431f149a053976fbb1))

### Added

- 121 S-1 shortcuts, each with a verbatim quote and page number from the official S-1 Owner's Manual (Version 1.02), checked on every build.
- A clickable drawing of the S-1's front panel: pick controls to filter the shortcuts, or pick a shortcut to light up its controls and see what the LED display shows.
- Synth-slang search, My Sheet with an ink-friendly print sheet, and an offline app you can install, all from [sp404mk2cheatsheet](https://github.com/cntrvsy/sp404mk2cheatsheet) by frstudios.
