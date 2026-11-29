<script lang="ts">
	/**
	 * @file Visualizer.svelte
	 * @description The S-1 visualizer suite, a bench instrument with four sections:
	 * - Audio: oscilloscope, spectrum (optionally with the filter curve), spectrogram, harmonics,
	 *   measured from the input (`audioStore`: opt-in, analysers only, never to the speakers);
	 * - Synth: oscillator, filter, envelope and LFO, drawn from the S-1's CC values (`synthStore`),
	 *   with the audio laid over them when it runs;
	 * - Routing: signal flow and effects (stereo measured from the input);
	 * - Perform: voices and steps from the S-1's notes and clock, and the D-Motion pad.
	 * Values the S-1 hasn't sent are drawn dashed; Preview (`previewStore`) swaps in the page's
	 * stand-in voice and demo notes, tinted amber. One animation loop draws whichever view is shown
	 * and keeps publishing what the scope locked onto, which the drills score, in every view.
	 */
	import { audioStore, MAX_DECIBELS, MIN_DECIBELS } from '#lib/stores/audio.svelte.js';
	import { keystepStore } from '#lib/stores/keystep.svelte.js';
	import { midiStore } from '#lib/stores/midi.svelte.js';
	import { PREVIEW_BPM, previewStore } from '#lib/stores/preview.svelte.js';
	import { synthStore } from '#lib/stores/synth.svelte.js';
	import { vizStore } from '#lib/stores/viz.svelte.js';
	import {
		formatCents,
		formatHz,
		noteName,
		PitchDetector,
		type Pitch
	} from '#lib/visualizer/dsp.js';
	import { valuesFrom, type AudioFrame, type FrameInput } from '#lib/visualizer/frame.js';
	import { LevelHistory } from '#lib/visualizer/levels.js';
	import { LfoClock } from '#lib/visualizer/live.js';
	import { PitchTrack } from '#lib/visualizer/modrate.js';
	import { viewDef } from '#lib/visualizer/nav.js';
	import { padGeometry, padMessage, padPosition, padRest } from '#lib/visualizer/pad.js';
	import type { PadTarget } from '#lib/visualizer/settings.js';
	import type { VizView } from '#lib/visualizer/nav.js';
	import { untrack } from 'svelte';
	import {
		createSpectrogramState,
		createSpectrumState,
		drawScope,
		drawSpectrogram,
		drawSpectrum,
		type SpectrogramState,
		type SpectrumState,
		type Surface
	} from '#lib/visualizer/render.js';
	import {
		autoGainTarget,
		captureLive,
		liveCycle,
		scopeWindow,
		SignalWatch,
		tooQuiet
	} from '#lib/visualizer/scope.js';
	import { createViewStates, drawSynthView, viewReadout } from '#lib/visualizer/views/index.js';
	import { drawFilterOnSpectrum } from '#lib/visualizer/views/filter.js';
	import { placeholder, readValue, type Reading } from '#lib/synth/params.js';
	import { clockBpm, clockPosition, expireSilentInput, lastNote } from '#lib/synth/state.js';
	import ParamStrip from './viz/ParamStrip.svelte';
	import SetHere from './viz/SetHere.svelte';
	import SourceStrip from './viz/SourceStrip.svelte';
	import VizNav from './viz/VizNav.svelte';

	const CYCLE_OPTIONS = [1, 2, 4, 8];
	const AUDIO_VIEWS = new Set(['scope', 'spectrum', 'spectrogram', 'harmonics']);
	const PITCH_VIEWS = new Set(['scope', 'spectrum', 'spectrogram', 'harmonics', 'filter', 'osc']);
	const NEEDS_SPECTRUM = new Set(['spectrum', 'spectrogram', 'harmonics', 'filter']);
	const NEEDS_STEREO = new Set(['fx', 'dmotion']);

	const HINTS: Record<string, string> = {
		spectrogram: 'Newest on the right; brighter = louder (−100 to −10 dBFS).',
		harmonics:
			'Measured from the audio: odd harmonics green, even amber. Dashed: an ideal saw (every harmonic at 1/n) and square (odd only), manual p.12.',
		osc: 'The mixer before the filter, from SQR, SAW, SUB, NOISE, SUB OCT, PW, DRAW SW, MULTIPLY, OVERTONE and COMB. The 16-step form and chop patterns aren’t sent over MIDI: set them below.',
		filter:
			'Curve: the stand-in voice’s 24 dB/oct low-pass from FREQ and RESO (a model: Roland publishes no Hz scale). Underneath: the live spectrum, laid on its strongest harmonic.',
		envelope:
			'Shape: the stand-in voice’s ADSR (no times are published). Dots ride it from the S-1’s Note On and Note Off; green is the measured level of the newest note.',
		lfo: 'Shape from WAVE FORM. Its speed is measured from vibrato, synced to the MIDI clock, or illustrative: the readout says which.',
		flow: 'After the manual’s signal-flow diagram (p.72). Routes light by their depth; dashed = not moved yet; faded = switched to something else.',
		fx: 'Stereo is measured from the input (the S-1 turns stereo at CHORUS and PAN). Repeats come from DELAY and its time over MIDI, with the feedback you set below.',
		voices:
			'Rebuilt from the S-1’s Note On / Note Off and MIDI clock. Its pattern itself can’t be read (no SysEx), and the arpeggiator shows only as its notes.',
		dmotion:
			'The S-1 never transmits its tilt. This pad sends what D-MOTION imitates (pitch bend, mod, pan or expression, all receive-only) so the screen can play the same effects.'
	};

	let canvas = $state<HTMLCanvasElement | null>(null);

	// Readouts, refreshed ~10× per second from the animation loop.
	let note = $state('');
	let frequency = $state('');
	let cents = $state('');
	let triggerText = $state('');
	let gainText = $state('');
	let levelText = $state('');
	let noSignal = $state(false);
	let quietInput = $state(false);
	let chips = $state<string[]>([]);
	let heard = $state(false);

	const def = $derived(viewDef(vizStore.view));
	const view = $derived(vizStore.view);
	const audioRunning = $derived(audioStore.status === 'running');
	const audioSource = $derived(previewStore.on || audioRunning);
	const midiOn = $derived(midiStore.status === 'connected');
	const retryable = $derived(
		audioStore.status === 'denied' ||
			audioStore.status === 'no-device' ||
			audioStore.status === 'error' ||
			audioStore.status === 'disconnected'
	);
	const needsAudioOverlay = $derived(def.audio === 'needs' && !audioSource);
	const showPitch = $derived(audioSource && PITCH_VIEWS.has(view));
	const readoutChips = $derived(view === 'scope' ? [] : chips);
	const canvasLabel = $derived(
		`${def.describe}${previewStore.on ? ' (Preview)' : ''}${chips.length ? `: ${chips.join(', ')}` : ''}${note && PITCH_VIEWS.has(view) ? `, pitch ${note} ${frequency}` : ''}`
	);
	const targetText = $derived(
		vizStore.overlay
			? `${vizStore.overlay.label} · ${noteName(vizStore.overlay.hz).name} ${formatHz(vizStore.overlay.hz)}`
			: ''
	);

	// The D-Motion pad's puck (plain: read by the canvas loop, written by pointer and keys).
	const pad = { x: 0, y: 0, held: false, trail: [] as { x: number; y: number }[] };
	let lastPadSend = 0;
	let lastSent: Record<'x' | 'y', string> = { x: '', y: '' };
	/** Targets the pad has moved away from rest on the S-1 (they must be put back). Plain. */
	let padMoved: Partial<Record<PadTarget, true>> = {};
	let surfaceRef: Surface | null = null;

	function closeVisualizer() {
		vizStore.open = false;
		audioStore.stop();
		previewStore.disable();
	}

	function startAudio() {
		vizStore.open = true;
		void audioStore.start();
	}

	/** Sends the pad's position (both axes), at most every 15 ms and only when it changed. */
	function sendPad(force = false) {
		const now = performance.now();
		if (!force && now - lastPadSend < 15) return;
		lastPadSend = now;
		if (!midiOn || previewStore.on) return;
		for (const axis of ['x', 'y'] as const) {
			const target = vizStore.settings.pad[axis];
			const msg = padMessage(target, pad[axis], midiStore.channel);
			if (!msg) continue;
			const key = msg.join(',');
			if (key === lastSent[axis] && !force) continue;
			lastSent[axis] = key;
			if (!midiStore.send(msg)) continue;
			if (key === padRest(target, midiStore.channel)?.join(',')) delete padMoved[target];
			else padMoved[target] = true;
		}
	}

	/**
	 * Puts back on the S-1 whatever the pad moved (no bend, no mod, centre pan, full expression)
	 * and centres the puck: on leaving the view, closing, Preview, a new axis target, or unlatching.
	 */
	function restPad() {
		for (const target of Object.keys(padMoved) as PadTarget[]) {
			const msg = padRest(target, midiStore.channel);
			if (msg) midiStore.send(msg);
		}
		padMoved = {};
		lastSent = { x: '', y: '' };
		pad.x = 0;
		pad.y = 0;
		pad.held = false;
		pad.trail = [];
	}

	let previousView: VizView | null = null;
	$effect(() => {
		const current = view;
		if (previousView === 'dmotion' && current !== 'dmotion') untrack(restPad);
		previousView = current;
	});
	let padState = { targets: '', latch: false, preview: false };
	$effect(() => {
		// Put the pad back on: a new axis target (the old one returns to rest), Latch turned
		// off, or Preview taking over.
		const next = {
			targets: `${vizStore.settings.pad.x},${vizStore.settings.pad.y}`,
			latch: vizStore.settings.pad.latch,
			preview: previewStore.on
		};
		untrack(() => {
			const prev = padState;
			padState = next;
			const changed =
				(prev.targets !== '' && prev.targets !== next.targets) ||
				(prev.latch && !next.latch) ||
				(!prev.preview && next.preview);
			if (changed && !pad.held) restPad();
		});
	});
	$effect(() => () => untrack(restPad));

	function padMove(px: number, py: number) {
		const s = surfaceRef;
		if (!s) return;
		const g = padGeometry(s.width, s.height, s.dpr);
		const p = padPosition(g, px * s.dpr, py * s.dpr);
		pad.x = p.x;
		pad.y = p.y;
		pad.trail.push(p);
		if (pad.trail.length > 40) pad.trail.shift();
		sendPad();
	}

	function padRelease() {
		pad.held = false;
		if (!vizStore.settings.pad.latch) {
			pad.x = 0;
			pad.y = 0;
			pad.trail = [];
			sendPad(true);
		}
	}

	function onPointerDown(e: PointerEvent) {
		if (view !== 'dmotion' || !canvas) return;
		canvas.setPointerCapture(e.pointerId);
		pad.held = true;
		pad.trail = [];
		const rect = canvas.getBoundingClientRect();
		padMove(e.clientX - rect.left, e.clientY - rect.top);
	}

	function onPointerMove(e: PointerEvent) {
		if (view !== 'dmotion' || !pad.held || !canvas) return;
		const rect = canvas.getBoundingClientRect();
		padMove(e.clientX - rect.left, e.clientY - rect.top);
	}

	function onStageKey(e: KeyboardEvent) {
		if (view !== 'dmotion') return;
		const step = e.shiftKey ? 0.25 : 0.1;
		let dx = 0;
		let dy = 0;
		if (e.key === 'ArrowLeft') dx = -step;
		else if (e.key === 'ArrowRight') dx = step;
		else if (e.key === 'ArrowUp') dy = step;
		else if (e.key === 'ArrowDown') dy = -step;
		else if (e.key === 'Escape' || e.key === 'Home') {
			pad.x = 0;
			pad.y = 0;
			pad.trail = [];
			sendPad(true);
			e.preventDefault();
			return;
		} else return;
		e.preventDefault();
		pad.x = Math.max(-1, Math.min(1, pad.x + dx));
		pad.y = Math.max(-1, Math.min(1, pad.y + dy));
		pad.trail.push({ x: pad.x, y: pad.y });
		if (pad.trail.length > 40) pad.trail.shift();
		sendPad(true);
	}

	$effect(() => {
		const el = canvas;
		if (!el) return;
		const ctx = el.getContext('2d', { alpha: false });
		if (!ctx) return;

		const surface: Surface = { ctx, width: 0, height: 0, dpr: 1 };
		surfaceRef = surface;
		let spectrumState: SpectrumState | null = null;
		let spectrogramState: SpectrogramState | null = null;
		const states = createViewStates();
		const resize = () => {
			const rect = el.getBoundingClientRect();
			const dpr = Math.min(window.devicePixelRatio || 1, 3);
			const width = Math.max(1, Math.round(rect.width * dpr));
			const height = Math.max(1, Math.round(rect.height * dpr));
			if (width === surface.width && height === surface.height && dpr === surface.dpr) return;
			el.width = width;
			el.height = height;
			surface.width = width;
			surface.height = height;
			surface.dpr = dpr;
			spectrumState = null;
			spectrogramState = null;
		};
		resize();
		const observer = new ResizeObserver(resize);
		observer.observe(el);
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

		const detector = new PitchDetector(8192);
		// While Preview plays, the drills still score the real input (at the publishing rate).
		const realDetector = new PitchDetector(8192);
		let realData: Float32Array<ArrayBuffer> | null = null;
		const levels = new LevelHistory(12, 0.005);
		const pitchTrack = new PitchTrack();
		const lfoClock = new LfoClock();
		const idle = new Float32Array(8);
		let timeData: Float32Array<ArrayBuffer> | null = null;
		let freqData: Float32Array<ArrayBuffer> | null = null;
		let left: Float32Array<ArrayBuffer> | null = null;
		let right: Float32Array<ArrayBuffer> | null = null;
		let pitch: Pitch | null = null;
		let frameNo = 0;
		let gain = 1;
		const signal = new SignalWatch(performance.now());
		let lastReadout = 0;
		let lastLivePublish = 0;
		let lastFrame = performance.now();
		let lastSource: 'live' | 'preview' | null = null;
		let raf = 0;

		const previewRead = (cc: number): Reading => ({
			cc,
			value: previewStore.values[cc] ?? placeholder(cc),
			known: true,
			stale: false,
			source: 'preview'
		});
		const liveRead = (cc: number): Reading =>
			readValue(synthStore.state.values, cc, synthStore.state.patternAt);

		const frame = (now: number) => {
			raf = requestAnimationFrame(frame);
			const preview = previewStore.on;
			const kind = preview ? 'preview' : 'live';
			if (kind !== lastSource) {
				lastSource = kind;
				levels.clear();
				pitchTrack.clear();
				spectrumState = null;
				spectrogramState = null;
			}
			const scope = preview ? previewStore.scope : audioStore.scope;
			const spectrum = preview ? previewStore.spectrum : audioStore.spectrum;
			const stereoNodes = preview ? previewStore.stereo : audioStore.stereo;
			const running = !!scope && !!spectrum && (preview || audioStore.status === 'running');
			const current = vizStore.view;
			const dt = now - lastFrame;
			lastFrame = now;

			let audio: AudioFrame | null = null;
			let shown: ReturnType<typeof scopeWindow> | null = null;
			let peak = 0;
			if (running && scope && spectrum) {
				const sampleRate = scope.context.sampleRate;
				if (timeData?.length !== scope.fftSize) timeData = new Float32Array(scope.fftSize);
				scope.getFloatTimeDomainData(timeData);
				if (frameNo++ % 2 === 0) {
					pitch = detector.detect(timeData, sampleRate);
					pitchTrack.push(now, pitch?.frequency ?? null);
				}
				for (let i = timeData.length - 4096; i < timeData.length; i++) {
					const v = Math.abs(timeData[i]);
					if (v > peak) peak = v;
				}
				signal.hear(now, peak, pitch !== null);
				levels.push(timeData, (Math.min(dt, 250) / 1000) * sampleRate, now, sampleRate);
				// The window the scope locks onto, in every view: the drills score it whatever is shown.
				shown = scopeWindow(timeData, sampleRate, pitch?.period ?? null, vizStore.cycles);
				// Share the locked window (~10×/s; drill score and "Your S-1" chart): the real S-1 only.
				const publish = !preview && now - lastLivePublish > 100;
				const live =
					publish || current === 'osc' ? captureLive(timeData, shown, pitch, sampleRate) : null;
				if (publish) {
					lastLivePublish = now;
					vizStore.live = live;
				}
				let freq: Float32Array | null = null;
				if (NEEDS_SPECTRUM.has(current)) {
					spectrum.smoothingTimeConstant = current === 'spectrogram' ? 0.25 : 0.6;
					if (freqData?.length !== spectrum.frequencyBinCount) {
						freqData = new Float32Array(spectrum.frequencyBinCount);
					}
					spectrum.getFloatFrequencyData(freqData);
					freq = freqData;
				}
				let stereo: AudioFrame['stereo'] = null;
				const channels = preview ? 2 : audioStore.channelCount;
				if (NEEDS_STEREO.has(current) && stereoNodes && channels !== 1) {
					if (left?.length !== stereoNodes.left.fftSize) {
						left = new Float32Array(stereoNodes.left.fftSize);
						right = new Float32Array(stereoNodes.right.fftSize);
					}
					stereoNodes.left.getFloatTimeDomainData(left);
					stereoNodes.right.getFloatTimeDomainData(right!);
					stereo = { l: left, r: right! };
				}
				audio = {
					sampleRate,
					time: timeData,
					pitch,
					peak,
					freq,
					binHz: sampleRate / spectrum.fftSize,
					minDb: MIN_DECIBELS,
					maxDb: MAX_DECIBELS,
					stereo,
					channels,
					levels,
					vibrato: pitchTrack.rate(now),
					cycle: live && current === 'osc' ? liveCycle(live, 192) : null
				};
			} else {
				pitch = null;
				if (vizStore.live) vizStore.live = null;
			}

			if (preview) {
				const real = audioStore.status === 'running' ? audioStore.scope : null;
				if (!real) {
					if (vizStore.live) vizStore.live = null;
				} else if (now - lastLivePublish > 100) {
					lastLivePublish = now;
					const sr = real.context.sampleRate;
					if (realData?.length !== real.fftSize) realData = new Float32Array(real.fftSize);
					real.getFloatTimeDomainData(realData);
					const realPitch = realDetector.detect(realData, sr);
					const win = scopeWindow(realData, sr, realPitch?.period ?? null, vizStore.cycles);
					vizStore.live = captureLive(realData, win, realPitch, sr);
				}
			} else {
				// No note-off comes from an S-1 that has gone quiet (cable pulled, power off).
				expireSilentInput(synthStore.state, now);
			}

			const synth = preview ? previewStore.state : synthStore.state;
			const read = preview ? previewRead : liveRead;
			const values = valuesFrom(read);
			const clock = preview
				? { bpm: PREVIEW_BPM, position: previewStore.positionAt(now) }
				: {
						bpm: clockBpm(synth.clockIn, now) ?? clockBpm(synth.clockOut, now),
						position: clockPosition(synth.clockIn, now) ?? clockPosition(synth.clockOut, now)
					};
			const lfo = lfoClock.advance(
				values,
				clock.bpm,
				audio?.vibrato ?? null,
				now,
				lastNote(synth, now)?.on ?? null
			);
			const f: FrameInput = {
				now,
				preview,
				lfo,
				ui: {
					pad,
					audioTrace: vizStore.audioTrace,
					filterOverlay: vizStore.filterOverlay
				},
				keyboard:
					keystepStore.status === 'connected'
						? { bend: keystepStore.pitchBend, mod: keystepStore.modWheel }
						: null,
				audio,
				read,
				values,
				synth,
				clock,
				settings: vizStore.settings,
				midiConnected: midiStore.status === 'connected',
				midiOutput: midiStore.status === 'connected' && midiStore.outputReady,
				reducedMotion: reduced.matches
			};

			if (current === 'scope' || current === 'spectrum' || current === 'spectrogram') {
				if (!audio || !shown || !spectrum) {
					drawScope(surface, { samples: idle, start: 0, span: 4, gain: 1, cycles: 0 });
				} else if (current === 'scope') {
					let segmentPeak = 0;
					const end = Math.min(audio.time.length, Math.ceil(shown.start + shown.span) + 1);
					for (let i = Math.max(0, Math.floor(shown.start)); i < end; i++) {
						const v = Math.abs(audio.time[i]);
						if (v > segmentPeak) segmentPeak = v;
					}
					gain += (autoGainTarget(segmentPeak, gain) - gain) * 0.12;
					const overlay = vizStore.overlay;
					drawScope(surface, {
						samples: audio.time,
						start: shown.start,
						span: shown.span,
						gain,
						cycles: shown.cycles,
						overlay: overlay
							? { cycle: overlay.cycle, period: audio.sampleRate / overlay.hz }
							: null
					});
				} else if (audio.freq) {
					const spectrumFrame = {
						db: audio.freq,
						binHz: audio.binHz,
						minDb: MIN_DECIBELS,
						maxDb: MAX_DECIBELS,
						maxHz: audio.sampleRate / 2,
						pitch: pitch?.frequency ?? null
					};
					if (current === 'spectrum') {
						spectrumState ??= createSpectrumState(surface.width, MIN_DECIBELS);
						drawSpectrum(surface, spectrumFrame, spectrumState);
						if (vizStore.filterOverlay) {
							let top = MIN_DECIBELS;
							for (const v of spectrumState.smoothed) if (v > top) top = v;
							drawFilterOnSpectrum(
								surface,
								f,
								Math.max(MIN_DECIBELS + 20, top),
								MIN_DECIBELS,
								MAX_DECIBELS,
								Math.min(20000, audio.sampleRate / 2)
							);
						}
					} else {
						spectrogramState ??= createSpectrogramState(
							surface.width,
							surface.height,
							Math.max(1, Math.round(surface.dpr))
						);
						if (spectrogramState) drawSpectrogram(surface, spectrumFrame, spectrogramState);
					}
				}
			} else {
				drawSynthView(current, surface, f, states, midiStore.channel);
			}

			if (now - lastReadout > 100) {
				lastReadout = now;
				const heardAt = synthStore.state.heardAt;
				heard = heardAt !== null && now - heardAt < 2500;
				chips =
					AUDIO_VIEWS.has(current) && current !== 'harmonics'
						? []
						: viewReadout(current, f, states);
				if (pitch) {
					const n = noteName(pitch.frequency);
					note = n.name;
					frequency = formatHz(pitch.frequency);
					cents = formatCents(n.cents);
				} else {
					note = '';
					frequency = '';
					cents = '';
				}
				if (current === 'scope' && shown && audio) {
					const ms = (shown.span / audio.sampleRate) * 1000;
					triggerText = shown.locked
						? `Locked · ${shown.cycles} ${shown.cycles === 1 ? 'cycle' : 'cycles'} · ${ms.toFixed(1)} ms`
						: `Free-run · ${ms.toFixed(0)} ms`;
					gainText = gain > 1.05 ? `×${gain.toFixed(1)}` : '';
				}
				levelText =
					peak > 0
						? `${Math.max(-99, 20 * Math.log10(peak))
								.toFixed(0)
								.replace('-', '−')} dBFS peak`
						: '−∞ dBFS';
				// Never "No signal" over a trace the scope is locked to; a quiet lock gets its own hint.
				noSignal = !!audio && !preview && !shown?.locked && signal.silent(now);
				quietInput = !!audio && !preview && !!shown?.locked && tooQuiet(peak);
			}
		};
		raf = requestAnimationFrame(frame);

		return () => {
			cancelAnimationFrame(raf);
			observer.disconnect();
			surfaceRef = null;
			vizStore.live = null;
			// Preview has no controls once the panel is gone (the faceplate hidden): stop it.
			previewStore.disable();
		};
	});
</script>

<section class="viz" class:viz--preview={previewStore.on} aria-label="S-1 visualizer">
	<VizNav onclose={closeVisualizer} />

	<div
		class="viz__stage"
		class:viz__stage--tall={def.tall && view !== 'voices'}
		class:viz__stage--xtall={view === 'voices'}
		class:viz__stage--pad={view === 'dmotion'}
	>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="viz__screen"
			role={view === 'dmotion' ? 'application' : 'img'}
			aria-label={view === 'dmotion'
				? 'D-Motion pad: drag, or use the arrow keys (Shift for bigger steps, Escape to centre)'
				: canvasLabel}
			tabindex={view === 'dmotion' ? 0 : undefined}
			onkeydown={onStageKey}
			onblur={() => view === 'dmotion' && !vizStore.settings.pad.latch && restPad()}
		>
			<canvas
				bind:this={canvas}
				class="viz__canvas"
				aria-hidden="true"
				onpointerdown={onPointerDown}
				onpointermove={onPointerMove}
				onpointerup={() => view === 'dmotion' && padRelease()}
				onpointercancel={() => view === 'dmotion' && padRelease()}
			></canvas>
		</div>

		{#if showPitch || readoutChips.length > 0 || previewStore.on}
			<div class="viz__readout viz__readout--pitch" aria-live="off">
				{#if previewStore.on}
					<span class="viz__pill" title="The page’s stand-in voice and demo notes, not your S-1"
						>Preview</span
					>
				{/if}
				{#if showPitch}
					{#if note}
						<span class="viz__note">{note}</span>
						<span class="viz__hz">{frequency}</span>
						<span class="viz__cents">{cents}</span>
					{:else}
						<span class="viz__hz viz__muted">No stable pitch</span>
					{/if}
				{/if}
				{#each readoutChips as chip, i (i)}
					<span class="viz__chip-text" class:viz__chip-text--lead={i === 0 && !showPitch}
						>{chip}</span
					>
				{/each}
			</div>
		{/if}
		{#if view === 'scope' && audioSource && vizStore.overlay}
			<div class="viz__readout viz__readout--target">
				<span class="viz__target-swatch" aria-hidden="true"></span>Target: {targetText}
			</div>
		{/if}
		{#if view === 'scope' && audioSource}
			<div class="viz__readout viz__readout--trigger">
				<span class:viz__locked={triggerText.startsWith('Locked')}>{triggerText}</span>
				{#if gainText}<span class="viz__muted" title="Auto vertical gain">{gainText}</span>{/if}
			</div>
		{/if}

		{#if needsAudioOverlay}
			<div class="viz__overlay" role="status">
				{#if audioStore.status === 'requesting'}
					<p>{audioStore.message || 'Starting the audio input…'}</p>
				{:else}
					<p>
						{audioStore.message ||
							`${def.label} measures the audio input, which is off. Start it to see the S-1’s USB audio, or try Preview.`}
					</p>
					<div class="viz__overlay-actions">
						{#if audioStore.status !== 'unsupported'}
							<button type="button" class="viz__retry" onclick={startAudio}>
								{retryable ? 'Try again' : 'Start audio'}
							</button>
						{/if}
						<button
							type="button"
							class="viz__retry viz__retry--preview"
							onclick={() => previewStore.enable()}
						>
							Preview
						</button>
					</div>
				{/if}
			</div>
		{:else if def.midi === 'needs' && !midiOn && !previewStore.on}
			<div class="viz__overlay viz__overlay--soft viz__overlay--top" role="status">
				Connect S-1 (MIDI) to see its notes, voices and steps, or try Preview.
			</div>
		{:else if AUDIO_VIEWS.has(view) && noSignal}
			<p class="viz__overlay viz__overlay--soft">
				No signal. Play a note or start a pattern on the S-1 and turn up its VOLUME knob (USB audio
				follows it unless USB Direct Out is set in the menu).
			</p>
		{:else if AUDIO_VIEWS.has(view) && quietInput}
			<p class="viz__overlay viz__overlay--soft">
				Quiet input ({levelText}): even at ×16 the trace stays small. Turn up the S-1’s VOLUME knob.
			</p>
		{/if}
	</div>

	<SourceStrip {heard} />

	<ParamStrip ccs={def.ccs} />

	<div class="viz__footer">
		{#if view === 'scope'}
			<div class="viz__cycles" role="group" aria-label="Cycles shown">
				<span>Cycles</span>
				{#each CYCLE_OPTIONS as n (n)}
					<button
						type="button"
						class="viz__chip"
						class:viz__chip--active={vizStore.cycles === n}
						aria-pressed={vizStore.cycles === n}
						onclick={() => (vizStore.cycles = n)}
					>
						{n}
					</button>
				{/each}
			</div>
			<span class="viz__hint">Trigger locks to the fundamental’s rising zero crossing.</span>
		{:else if view === 'spectrum'}
			<button
				type="button"
				class="viz__chip viz__chip--toggle"
				class:viz__chip--active={vizStore.filterOverlay}
				aria-pressed={vizStore.filterOverlay}
				onclick={() => (vizStore.filterOverlay = !vizStore.filterOverlay)}
				title="Draw the filter model (FREQ, RESO) over the live spectrum"
			>
				Filter curve
			</button>
			<span class="viz__hint">
				Green markers: the fundamental (f₀) and its harmonics.{vizStore.filterOverlay
					? ' The bright curve: the filter model at its cutoff right now, hung from the strongest level.'
					: ''}
			</span>
		{:else if view === 'envelope'}
			<button
				type="button"
				class="viz__chip viz__chip--toggle"
				class:viz__chip--active={vizStore.audioTrace}
				aria-pressed={vizStore.audioTrace}
				onclick={() => (vizStore.audioTrace = !vizStore.audioTrace)}
				title="Draw the measured audio level of the newest note"
			>
				Audio trace
			</button>
			<span class="viz__hint">{HINTS.envelope}</span>
		{:else}
			<span class="viz__hint">{HINTS[view]}</span>
		{/if}
		{#if audioRunning && !previewStore.on && AUDIO_VIEWS.has(view)}
			{#if !audioStore.s1Selected}
				<span class="viz__warn">
					No input named “S-1” found; showing “{audioStore.deviceLabel || 'default input'}”.
				</span>
			{:else}
				<span class="viz__muted viz__meta">{levelText}</span>
			{/if}
		{/if}
	</div>

	<SetHere {view} />
</section>

<style>
	.viz {
		container-type: inline-size;
		container-name: viz;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-inline-size: 0;
		padding: 0.55rem 0.6rem 0.6rem;
		background: #0b0d11;
		border: 1px solid #1d3b2a;
		border-radius: 0.6rem;
	}

	.viz--preview {
		border-color: rgba(251, 191, 36, 0.45);
	}

	.viz__stage {
		container-type: inline-size;
		container-name: viz-stage;
		position: relative;
		border-radius: 0.5rem;
		overflow: hidden;
		box-shadow:
			inset 0 0 0 1px #1a2230,
			0 0 0 1px rgba(0, 0, 0, 0.4);
	}

	.viz--preview .viz__stage {
		box-shadow:
			inset 0 0 0 1px rgba(251, 191, 36, 0.35),
			0 0 0 1px rgba(0, 0, 0, 0.4);
	}

	.viz__screen {
		outline: none;
	}

	.viz__screen:focus-visible {
		box-shadow: inset 0 0 0 2px #fbbf24;
	}

	.viz__canvas {
		display: block;
		inline-size: 100%;
		block-size: clamp(170px, 30cqi, 250px);
		background: #06080b;
	}

	.viz__stage--tall .viz__canvas {
		block-size: clamp(260px, 50cqi, 360px);
	}

	.viz__stage--xtall .viz__canvas {
		block-size: clamp(330px, 62cqi, 440px);
	}

	/* Phones: diagrams and pads need height more than width. */
	@container viz (max-width: 520px) {
		.viz__stage--tall .viz__canvas {
			block-size: clamp(300px, 92cqi, 400px);
		}

		.viz__stage--xtall .viz__canvas {
			block-size: clamp(360px, 112cqi, 460px);
		}
	}

	.viz__stage--pad .viz__canvas {
		touch-action: none;
		cursor: crosshair;
	}

	.viz__readout {
		position: absolute;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.2rem 0.45rem;
		max-inline-size: calc(100% - 0.8rem);
		padding: 0.2rem 0.45rem;
		font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
		font-size: 0.7rem;
		color: #cbd5e1;
		background: rgba(6, 8, 11, 0.62);
		border-radius: 0.35rem;
		pointer-events: none;
		backdrop-filter: blur(2px);
	}

	.viz__readout--pitch {
		top: 0.4rem;
		left: 0.4rem;
	}

	.viz__readout--trigger {
		top: 0.4rem;
		right: 0.4rem;
	}

	/* Narrow screens: keep the pitch readout alone at the top. */
	@container viz-stage (max-width: 540px) {
		.viz__readout--trigger {
			top: auto;
			bottom: 0.4rem;
			right: auto;
			left: 0.4rem;
		}
	}

	.viz__readout--target {
		bottom: 0.4rem;
		right: 0.4rem;
		align-items: center;
		color: #fdba74;
	}

	.viz__target-swatch {
		display: inline-block;
		inline-size: 1rem;
		block-size: 3px;
		background: #fb923c;
		border-radius: 2px;
		box-shadow: 0 0 6px rgba(251, 146, 60, 0.8);
	}

	.viz__note {
		font-size: 1.05rem;
		font-weight: 800;
		color: #bbf7d0;
		text-shadow: 0 0 10px rgba(74, 222, 128, 0.55);
	}

	.viz__hz {
		font-weight: 700;
		color: #e2e8f0;
	}

	.viz__cents {
		color: #94a3b8;
	}

	.viz__chip-text {
		color: #cbd5e1;
	}

	.viz__chip-text:not(:first-child)::before {
		content: '·';
		margin-inline-end: 0.45rem;
		color: #475569;
	}

	.viz__chip-text--lead {
		font-weight: 800;
		color: #e2e8f0;
	}

	.viz__pill {
		align-self: center;
		padding: 0 0.4rem;
		font-family:
			system-ui,
			-apple-system,
			'Segoe UI',
			sans-serif;
		font-size: 0.6rem;
		font-weight: 800;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: #1c1300;
		background: #fbbf24;
		border-radius: 0.25rem;
	}

	.viz__locked {
		color: #86efac;
	}

	.viz__muted {
		color: #64748b;
	}

	.viz__overlay {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.6rem;
		margin: 0;
		padding: 1rem 1.5rem;
		font-size: 0.78rem;
		line-height: 1.5;
		text-align: center;
		color: #fcd34d;
		background: rgba(6, 8, 11, 0.8);
	}

	.viz__overlay p {
		margin: 0;
		max-inline-size: 46ch;
	}

	.viz__overlay-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.45rem;
	}

	.viz__overlay--soft {
		inset: auto 0.5rem 2.1rem 0.5rem;
		padding: 0.4rem 0.75rem;
		font-size: 0.72rem;
		color: #e2e8f0;
		background: rgba(6, 8, 11, 0.78);
		border-radius: 0.4rem;
	}

	.viz__overlay--top {
		inset: auto 0.5rem 0.5rem 0.5rem;
	}

	.viz__retry {
		padding: 0.3rem 0.8rem;
		font-size: 0.72rem;
		font-weight: 700;
		color: #dcfce7;
		background: rgba(74, 222, 128, 0.14);
		border: 1px solid rgba(74, 222, 128, 0.5);
		border-radius: 999px;
		cursor: pointer;
		margin: 0;
	}

	.viz__retry--preview {
		color: #fde68a;
		background: rgba(251, 191, 36, 0.1);
		border-color: rgba(251, 191, 36, 0.5);
	}

	.viz__footer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem 0.8rem;
		min-inline-size: 0;
		font-size: 0.7rem;
		color: #94a3b8;
	}

	.viz__cycles {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-weight: 700;
	}

	.viz__cycles > span {
		margin-inline-end: 0.15rem;
	}

	.viz__chip {
		min-inline-size: 1.7rem;
		padding: 0.15rem 0.45rem;
		font-size: 0.7rem;
		font-weight: 700;
		color: #94a3b8;
		background: #171b22;
		border: 1px solid #2e3543;
		border-radius: 0.35rem;
		cursor: pointer;
		margin: 0;
	}

	.viz__chip--active {
		color: #dcfce7;
		background: rgba(74, 222, 128, 0.16);
		border-color: rgba(74, 222, 128, 0.55);
	}

	.viz__chip--toggle.viz__chip--active {
		color: #cffafe;
		background: rgba(34, 211, 238, 0.14);
		border-color: rgba(34, 211, 238, 0.55);
	}

	.viz__hint {
		flex: 1 1 16rem;
		min-inline-size: 0;
		line-height: 1.45;
		color: #64748b;
	}

	.viz__warn {
		color: #fcd34d;
	}

	.viz__meta {
		margin-inline-start: auto;
	}

	@media (pointer: coarse) {
		.viz__chip,
		.viz__retry {
			min-block-size: 2.25rem;
		}
	}
</style>
