/**
 * @file preview.svelte.ts
 * @description Preview mode: every view without an S-1. A demo phrase plays the page's stand-in
 * voice (synth/voice.ts: oscillator mix → 24 dB low-pass → envelope, no LFO, OSC DRAW, OSC CHOP
 * or chorus) through a simple ping-pong delay and a generated reverb, into its own analysers,
 * with on-screen knobs instead of the S-1's. It is never the S-1: the views tint it amber, it
 * sends nothing over MIDI, drills don't score it, and it's silent unless you choose Listen.
 */
import { choiceValue } from '#lib/synth/params.js';
import { delayModel } from '#lib/synth/model.js';
import { createSynthState, setValue, type NoteSpan } from '#lib/synth/state.js';
import { paramsFromValues, scheduleVoice } from '#lib/synth/voice.js';
import {
	SCOPE_FFT_SIZE,
	SPECTRUM_FFT_SIZE,
	MIN_DECIBELS,
	MAX_DECIBELS
} from '#lib/stores/audio.svelte.js';
import { vizStore } from '#lib/stores/viz.svelte.js';

/** A sound that shows every section moving: saw + sub, resonant filter with envelope, effects. */
export const PREVIEW_PATCH: Readonly<Record<number, number>> = {
	19: 0,
	20: 108,
	21: 58,
	22: choiceValue(2, 3),
	23: 0,
	74: 58,
	71: 72,
	24: 66,
	25: 20,
	26: 64,
	73: 4,
	75: 64,
	30: 52,
	72: 48,
	12: choiceValue(2, 6),
	3: 70,
	13: 5,
	79: 0,
	105: 0,
	106: 0,
	17: 40,
	15: 0,
	16: choiceValue(1, 3),
	18: 30,
	27: 0,
	28: choiceValue(1, 2),
	29: choiceValue(2, 3),
	78: 0,
	80: choiceValue(2, 4),
	81: 127,
	82: 127,
	83: 0,
	85: 85,
	86: 101,
	87: 127,
	89: 70,
	90: 40,
	91: 46,
	92: 52,
	93: choiceValue(1, 5),
	102: 0,
	103: 0,
	104: 0,
	107: 0
};

/**
 * The knobs the stand-in voice actually plays: the source levels, FREQ/RESO/ENV, A/D/S/R and the
 * delay and reverb. The rest (LFO, OSC DRAW/CHOP, SUB OCT, PWM, KYBD, AMP, ENV TRG, CHORUS,
 * POLY) only move the drawings.
 */
export const PREVIEW_AUDIBLE: readonly number[] = [
	19, 20, 21, 23, 74, 71, 24, 73, 75, 30, 72, 92, 90, 91, 89
];

export const PREVIEW_BPM = 112;
const STEP_TICKS = 6;
/** A bar of sixteenths: a bass line, then a held four-note chord (Poly shows four voices). */
const PHRASE: { notes: number[]; steps: number }[] = [
	{ notes: [45], steps: 1 },
	{ notes: [], steps: 1 },
	{ notes: [57], steps: 1 },
	{ notes: [], steps: 1 },
	{ notes: [52], steps: 1 },
	{ notes: [], steps: 1 },
	{ notes: [57], steps: 1 },
	{ notes: [60], steps: 1 },
	{ notes: [45], steps: 1 },
	{ notes: [], steps: 1 },
	{ notes: [57], steps: 1 },
	{ notes: [], steps: 1 },
	{ notes: [48, 55, 60, 64], steps: 3 },
	{ notes: [], steps: 1 }
];
const LOOKAHEAD = 0.15;
const TICK_MS = 25;
const noteHz = (n: number) => 440 * 2 ** ((n - 69) / 12);

class PreviewStore {
	on = $state(false);
	/** Route the preview voice to the speakers. */
	listen = $state(false);
	values = $state<Record<number, number>>({ ...PREVIEW_PATCH });
	message = $state('');
	/** Demo notes and the preview knob values (source "preview"), read by the views. */
	readonly state = createSynthState();
	scope: AnalyserNode | null = null;
	spectrum: AnalyserNode | null = null;
	stereo: { left: AnalyserNode; right: AnalyserNode } | null = null;
	sampleRate = 0;

	#ctx: AudioContext | null = null;
	#bus: GainNode | null = null;
	#out: GainNode | null = null;
	#delayL: DelayNode | null = null;
	#delayR: DelayNode | null = null;
	#feedback: GainNode[] = [];
	#delaySend: GainNode | null = null;
	#reverb: ConvolverNode | null = null;
	#reverbSend: GainNode | null = null;
	#reverbTime = -1;
	#timer: ReturnType<typeof setInterval> | undefined;
	#nextTime = 0;
	#index = 0;
	#tick = 0;
	#startPerf = 0;

	/** Ticks of the demo clock since it started, at `now` (performance.now()). */
	positionAt(now: number): number | null {
		if (!this.on || this.#startPerf === 0) return null;
		return Math.max(0, ((now - this.#startPerf) / 60000) * PREVIEW_BPM * 24);
	}

	/** Call from a click: the AudioContext must start from a user gesture. */
	enable() {
		if (this.on) return;
		if (typeof AudioContext === 'undefined') {
			this.message = 'This browser has no Web Audio, so Preview can’t play.';
			return;
		}
		const ctx = new AudioContext({ latencyHint: 'interactive' });
		this.#ctx = ctx;
		this.sampleRate = ctx.sampleRate;
		const bus = ctx.createGain();
		bus.gain.value = 0.9;
		const mix = ctx.createChannelMerger(2);
		// Dry, centred.
		bus.connect(mix, 0, 0);
		bus.connect(mix, 0, 1);
		// Ping-pong delay: repeat n is feedback^(n−1) × level, alternating left and right.
		const send = ctx.createGain();
		const dl = ctx.createDelay(2);
		const dr = ctx.createDelay(2);
		const fbLR = ctx.createGain();
		const fbRL = ctx.createGain();
		bus.connect(send).connect(dl);
		dl.connect(fbLR).connect(dr);
		dr.connect(fbRL).connect(dl);
		dl.connect(mix, 0, 0);
		dr.connect(mix, 0, 1);
		// Reverb: a generated decaying stereo noise response. A merger input is mono, so the
		// stereo reverb and the merged dry/delay meet on a stereo gain instead.
		const sum = ctx.createGain();
		mix.connect(sum);
		const revSend = ctx.createGain();
		const reverb = ctx.createConvolver();
		bus.connect(revSend).connect(reverb).connect(sum);

		const scope = ctx.createAnalyser();
		scope.fftSize = SCOPE_FFT_SIZE;
		scope.smoothingTimeConstant = 0;
		const spectrum = ctx.createAnalyser();
		spectrum.fftSize = SPECTRUM_FFT_SIZE;
		spectrum.minDecibels = MIN_DECIBELS;
		spectrum.maxDecibels = MAX_DECIBELS;
		const split = ctx.createChannelSplitter(2);
		const left = ctx.createAnalyser();
		const right = ctx.createAnalyser();
		left.fftSize = right.fftSize = 2048;
		sum.connect(scope);
		sum.connect(spectrum);
		sum.connect(split);
		split.connect(left, 0);
		split.connect(right, 1);
		const out = ctx.createGain();
		out.gain.value = this.listen ? 0.8 : 0;
		sum.connect(out).connect(ctx.destination);

		Object.assign(this, { scope, spectrum, stereo: { left, right } });
		this.#bus = bus;
		this.#out = out;
		this.#delayL = dl;
		this.#delayR = dr;
		this.#feedback = [fbLR, fbRL];
		this.#delaySend = send;
		this.#reverb = reverb;
		this.#reverbSend = revSend;
		this.#reverbTime = -1;
		this.on = true;
		this.message = '';
		for (const [cc, v] of Object.entries(this.values))
			setValue(this.state, Number(cc), v, performance.now(), 'preview');
		void ctx.resume();
		this.#nextTime = ctx.currentTime + 0.12;
		this.#startPerf = performance.now() + 120;
		this.#index = 0;
		this.#tick = 0;
		this.#timer = setInterval(() => this.#schedule(), TICK_MS);
		this.#schedule();
	}

	disable() {
		clearInterval(this.#timer);
		this.#timer = undefined;
		if (this.#ctx && this.#ctx.state !== 'closed') void this.#ctx.close();
		this.#ctx = null;
		this.scope = null;
		this.spectrum = null;
		this.stereo = null;
		this.#bus = null;
		this.#out = null;
		this.#feedback = [];
		this.#delayL = null;
		this.#delayR = null;
		this.#delaySend = null;
		this.#reverb = null;
		this.#reverbSend = null;
		this.on = false;
		this.#startPerf = 0;
		this.state.notes = [];
		this.state.held.clear();
	}

	toggle() {
		if (this.on) this.disable();
		else this.enable();
	}

	setListen(on: boolean) {
		this.listen = on;
		const ctx = this.#ctx;
		if (ctx && this.#out) this.#out.gain.setTargetAtTime(on ? 0.8 : 0, ctx.currentTime, 0.03);
	}

	/** An on-screen knob moved (CC value 0–127). */
	setValue(cc: number, value: number) {
		const v = Math.max(0, Math.min(127, Math.round(value)));
		this.values[cc] = v;
		setValue(this.state, cc, v, performance.now(), 'preview');
	}

	reset() {
		for (const [cc, v] of Object.entries(PREVIEW_PATCH)) this.setValue(Number(cc), v);
	}

	#updateEffects(ctx: AudioContext) {
		const v = this.values;
		const settings = vizStore.settings;
		// The same repeats the Effects view draws: DELAY TIME, or its note length when synced.
		const delay = delayModel(v, settings.delayFeedback, settings.delaySync, PREVIEW_BPM);
		const time = Math.min(1.99, delay.ms / 1000);
		const now = ctx.currentTime;
		this.#delayL?.delayTime.setTargetAtTime(time, now, 0.05);
		this.#delayR?.delayTime.setTargetAtTime(time, now, 0.05);
		for (const g of this.#feedback)
			g.gain.setTargetAtTime(Math.min(0.92, settings.delayFeedback / 255), now, 0.05);
		this.#delaySend?.gain.setTargetAtTime(((v[92] ?? 0) / 127) * 0.8, now, 0.05);
		this.#reverbSend?.gain.setTargetAtTime(((v[91] ?? 0) / 127) * 0.9, now, 0.05);
		const rt = v[89] ?? 64;
		if (this.#reverb && Math.abs(rt - this.#reverbTime) > 3) {
			this.#reverbTime = rt;
			const seconds = 0.3 + (rt / 127) * 4;
			const length = Math.floor(ctx.sampleRate * Math.min(5, seconds));
			const ir = ctx.createBuffer(2, length, ctx.sampleRate);
			for (let c = 0; c < 2; c++) {
				const data = ir.getChannelData(c);
				let seed = 1 + c * 7919;
				for (let i = 0; i < length; i++) {
					seed = (seed * 1664525 + 1013904223) >>> 0;
					data[i] = (seed / 2 ** 31 - 1) * Math.exp((-6.9 * i) / length);
				}
			}
			this.#reverb.buffer = ir;
		}
	}

	#schedule() {
		const ctx = this.#ctx;
		const bus = this.#bus;
		if (!ctx || !bus) return;
		this.#updateEffects(ctx);
		const stepS = 60 / PREVIEW_BPM / 4;
		const p = paramsFromValues(
			Object.fromEntries(Object.entries(this.values).map(([k, v]) => [k, v]))
		);
		// After the tab was throttled, skip what was missed rather than play it all at once.
		while (this.#nextTime < ctx.currentTime - 0.05) this.#advance(stepS);
		while (this.#nextTime < ctx.currentTime + LOOKAHEAD) {
			const item = PHRASE[this.#index];
			const at = this.#nextTime;
			const gate = item.steps * stepS * 0.82;
			const perfAt = performance.now() + (at - ctx.currentTime) * 1000;
			for (const note of item.notes) {
				scheduleVoice(ctx, p, noteHz(note), at, gate, bus);
				const span: NoteSpan = {
					note,
					velocity: 100,
					on: perfAt,
					off: perfAt + gate * 1000,
					source: 'preview',
					tick: this.#tick
				};
				this.state.notes.push(span);
			}
			if (this.state.notes.length > 256) this.state.notes.splice(0, this.state.notes.length - 256);
			this.#advance(stepS);
		}
	}

	#advance(stepS: number) {
		const item = PHRASE[this.#index];
		this.#nextTime += item.steps * stepS;
		this.#tick += item.steps * STEP_TICKS;
		this.#index = (this.#index + 1) % PHRASE.length;
	}
}

export const previewStore = new PreviewStore();
