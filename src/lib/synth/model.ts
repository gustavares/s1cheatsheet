/**
 * @file model.ts
 * @description The curves the synth-section views draw from knob values. Roland publishes no
 * Hz, ms or dB scale for the S-1's knobs, so these are models and every view says so:
 * - filter, envelope and the envelope's sweep of the cutoff: exactly the page's stand-in voice
 *   (voice.ts, what Preview plays and the drills render): two Web Audio low-pass biquads, a
 *   linear ramp and `setTargetAtTime` segments. The LFO's and the keyboard's pull on the cutoff
 *   are this page's own model (the stand-in voice has neither);
 * - oscillator: the manual's own drawings of the source mixer, OSC DRAW (STEP / SLOPE, MULTIPLY)
 *   and OSC CHOP (OVERTONE, COMB) on pp. 14 and 29–31;
 * - LFO: the six WAVE FORM shapes (p.5) and, with LFO Sync on, the note lengths of p.22 at the
 *   tempo of the S-1's MIDI clock; a free-running RATE has no published Hz, so its speed is
 *   illustrative unless the audio shows it (see `modrate.ts`);
 * - delay: repeats at DELAY TIME (1–740 ms, p.26) with the feedback you set on screen.
 */
import { paramsFromValues } from '#lib/synth/voice.js';
import { choice, choiceIndex, decodeChoice, noteBeats, range, scaleRange } from './params.js';

/** Sample rate the model's digital filters run at (the stand-in voice's usual rate). */
export const MODEL_SAMPLE_RATE = 48000;

/** CC number → value (0–127), unknown ones already replaced by placeholders. */
export type CcValues = Readonly<Record<number, number>>;

const toVoiceValues = (values: CcValues): Record<string, number> => {
	const out: Record<string, number> = {};
	for (const [cc, v] of Object.entries(values)) out[cc] = v;
	return out;
};

const norm = (values: CcValues, cc: number, fallback = 0) =>
	Math.max(0, Math.min(127, values[cc] ?? fallback)) / 127;

// ── Filter ───────────────────────────────────────────────────────────────────

/** Gain (linear) at `f` of Web Audio's 'lowpass' biquad, whose Q is given in dB. */
export function biquadLowpassGain(
	f: number,
	cutoff: number,
	qDb: number,
	sampleRate = MODEL_SAMPLE_RATE
): number {
	const w0 = (2 * Math.PI * Math.min(cutoff, sampleRate * 0.4999)) / sampleRate;
	const alpha = Math.sin(w0) / (2 * Math.pow(10, qDb / 20));
	const cos0 = Math.cos(w0);
	const a0 = 1 + alpha;
	const b0 = (1 - cos0) / 2 / a0;
	const b1 = (1 - cos0) / a0;
	const a1 = (-2 * cos0) / a0;
	const a2 = (1 - alpha) / a0;
	const w = (2 * Math.PI * f) / sampleRate;
	const c1 = Math.cos(w);
	const s1 = Math.sin(w);
	const c2 = Math.cos(2 * w);
	const s2 = Math.sin(2 * w);
	const nr = b0 + b1 * c1 + b0 * c2;
	const ni = -(b1 * s1 + b0 * s2);
	const dr = 1 + a1 * c1 + a2 * c2;
	const di = -(a1 * s1 + a2 * s2);
	return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
}

export interface FilterModel {
	/** Cutoff in Hz from FREQ (CC 74). */
	cutoff: number;
	/** Q of the resonant stage, in dB (RESO, CC 71). */
	qDb: number;
	/** Octaves the envelope opens the cutoff at full level (ENV, CC 24). */
	envOctaves: number;
	/** Octaves the LFO swings the cutoff either way (FILTER LFO, CC 25). Model. */
	lfoOctaves: number;
	/** Keyboard follow 0–1 (FILTER KYBD, CC 26; 255 on the S-1 = 1: follows the pitch exactly). */
	kybd: number;
	/** RESO near maximum: the manual says the filter then oscillates at the cutoff. */
	selfOscillating: boolean;
}

/** Most the LFO swings the cutoff in the model, in octaves either way. */
export const FILTER_LFO_OCTAVES = 2;
/** Note the keyboard follow pivots on: MIDI 60, the lowest pad at RANGE 8′ (manual p.13). */
export const KYBD_PIVOT_NOTE = 60;

export function filterModel(values: CcValues): FilterModel {
	const p = paramsFromValues(toVoiceValues(values));
	return {
		cutoff: p.cutoff,
		qDb: p.resonance,
		envOctaves: p.envAmount,
		lfoOctaves: FILTER_LFO_OCTAVES * norm(values, 25),
		kybd: norm(values, 26),
		selfOscillating: (values[71] ?? 0) >= 120
	};
}

/**
 * The stand-in voice's filter response in dB at `f`: a 0.7071 dB stage and the resonant stage,
 * both at `cutoff` (kept under 0.45 × the sample rate, as voice.ts does).
 */
export function filterResponseDb(
	f: number,
	cutoff: number,
	qDb: number,
	sampleRate = MODEL_SAMPLE_RATE
): number {
	const fc = Math.min(cutoff, sampleRate * 0.45);
	const g =
		biquadLowpassGain(f, fc, 0.7071, sampleRate) * biquadLowpassGain(f, fc, qDb, sampleRate);
	return 20 * Math.log10(Math.max(1e-9, g));
}

/**
 * Cutoff moved by the LFO (`lfo` −1…1) and the keyboard (`semitones` from the pivot), as octave
 * offsets from `hz` (the cutoff the envelope has reached, see `envelopeCutoff`). This part is
 * the page's model: the stand-in voice has no LFO or keyboard follow.
 */
export function modulatedCutoff(m: FilterModel, hz: number, lfo: number, semitones = 0): number {
	const octaves = m.lfoOctaves * lfo + (semitones / 12) * m.kybd;
	return Math.max(10, Math.min(24000, hz * Math.pow(2, octaves)));
}

// ── Envelope ─────────────────────────────────────────────────────────────────

export interface EnvelopeModel {
	/** Seconds (linear ramp to the peak). */
	attack: number;
	/** Seconds to settle at the sustain level (time constant decay ÷ 3). */
	decay: number;
	/** Level 0–1. */
	sustain: number;
	/** Seconds to fade out (time constant release ÷ 3). */
	release: number;
}

export function envelopeModel(values: CcValues): EnvelopeModel {
	const p = paramsFromValues(toVoiceValues(values));
	return { attack: p.attack, decay: p.decay, sustain: p.sustain, release: p.release };
}

/** When the release starts for a note released at `gate`: the attack always finishes first. */
export const releaseStart = (e: EnvelopeModel, gate: number | null) =>
	gate === null ? Infinity : Math.max(gate, e.attack);

function heldLevel(e: EnvelopeModel, t: number): number {
	if (t < e.attack) return e.attack > 0 ? t / e.attack : 1;
	return e.sustain + (1 - e.sustain) * Math.exp(-(t - e.attack) / (e.decay / 3));
}

/**
 * Where the envelope has the cutoff `t` seconds after note-on (`gate`: when the note was
 * released), exactly as voice.ts schedules it: a linear ramp in Hz from the cutoff to its peak
 * (ENV octaves up) over the attack, then towards the held cutoff (ENV × SUSTAIN octaves up) with
 * time constant decay ÷ 3, then back to the cutoff with time constant release ÷ 3.
 */
export function envelopeCutoff(
	m: FilterModel,
	e: EnvelopeModel,
	t: number,
	gate: number | null,
	sampleRate = MODEL_SAMPLE_RATE
): number {
	const top = sampleRate * 0.45;
	const base = Math.min(m.cutoff, top);
	if (!(m.envOctaves > 0) || t < 0) return base;
	const peak = Math.min(base * Math.pow(2, m.envOctaves), top);
	const held = Math.min(base * Math.pow(2, m.envOctaves * e.sustain), top);
	const beforeRelease = (u: number) =>
		u < e.attack
			? base + (peak - base) * (u / e.attack)
			: held + (peak - held) * Math.exp(-(u - e.attack) / (e.decay / 3));
	const tr = releaseStart(e, gate);
	if (t < tr) return beforeRelease(t);
	return base + (beforeRelease(tr) - base) * Math.exp(-(t - tr) / (e.release / 3));
}

/** Envelope level 0–1 at `t` seconds after note-on; `gate` is when the note was released. */
export function envelopeLevel(e: EnvelopeModel, t: number, gate: number | null): number {
	if (t < 0) return 0;
	const tr = releaseStart(e, gate);
	if (t < tr) return heldLevel(e, t);
	return heldLevel(e, tr) * Math.exp(-(t - tr) / (e.release / 3));
}

export type EnvelopeStage = 'idle' | 'attack' | 'decay' | 'sustain' | 'release';

export function envelopeStage(e: EnvelopeModel, t: number, gate: number | null): EnvelopeStage {
	if (t < 0) return 'idle';
	const tr = releaseStart(e, gate);
	if (t >= tr) return envelopeLevel(e, t, gate) < 0.001 ? 'idle' : 'release';
	if (t < e.attack) return 'attack';
	return t < e.attack + e.decay ? 'decay' : 'sustain';
}

/**
 * The envelope view's time axis, in three labelled regions so a 1 ms attack and a 5 s release
 * are both readable: onset (attack + decay, real time), hold (sustain while the key is down) and
 * release (real time from note-off). Widths are fractions of the plot.
 */
export interface EnvelopeAxis {
	onset: number;
	release: number;
	/** Seconds the hold region stands for before the dot parks at its end. */
	hold: number;
	widths: { onset: number; hold: number; release: number };
}

/** Share of the plot the hold region takes, and the least the other two get. */
const HOLD_WIDTH = 0.14;
const MIN_REGION_WIDTH = 0.22;

export function envelopeAxis(e: EnvelopeModel): EnvelopeAxis {
	const onset = Math.max(0.005, e.attack + e.decay);
	// 1.5 × the release time: about 1 % left, so the tail visibly reaches zero.
	const release = Math.max(0.005, e.release * 1.5);
	const rest = 1 - HOLD_WIDTH;
	const onsetWidth = Math.min(
		rest - MIN_REGION_WIDTH,
		Math.max(MIN_REGION_WIDTH, (rest * onset) / (onset + release))
	);
	return {
		onset,
		release,
		hold: 0.5,
		widths: { onset: onsetWidth, hold: HOLD_WIDTH, release: rest - onsetWidth }
	};
}

/** x (0–1) of time `t` on a note released at `gate`, on `axis`. */
export function envelopeX(
	axis: EnvelopeAxis,
	e: EnvelopeModel,
	t: number,
	gate: number | null
): number {
	const { widths } = axis;
	const tr = releaseStart(e, gate);
	if (t >= tr) {
		return widths.onset + widths.hold + widths.release * Math.min(1, (t - tr) / axis.release);
	}
	if (t <= axis.onset) return widths.onset * Math.max(0, t / axis.onset);
	return widths.onset + widths.hold * Math.min(1, (t - axis.onset) / axis.hold);
}

/**
 * The envelope as drawn when no note plays: a note held through the hold region, then released.
 * Interleaved (x 0–1, level 0–1) pairs.
 */
export function envelopeShape(e: EnvelopeModel, axis: EnvelopeAxis, points = 240): Float64Array {
	const gate = axis.onset + axis.hold;
	const out = new Float64Array(points * 2);
	const tr = releaseStart(e, gate);
	for (let i = 0; i < points; i++) {
		const x = i / (points - 1);
		let t: number;
		const { widths } = axis;
		if (x <= widths.onset) t = (x / widths.onset) * axis.onset;
		else if (x <= widths.onset + widths.hold) {
			t = axis.onset + ((x - widths.onset) / widths.hold) * axis.hold;
		} else t = tr + ((x - widths.onset - widths.hold) / widths.release) * axis.release;
		out[i * 2] = x;
		out[i * 2 + 1] = envelopeLevel(e, t, gate);
	}
	return out;
}

// ── LFO ──────────────────────────────────────────────────────────────────────

export type LfoWave = 'saw' | 'inverse' | 'triangle' | 'square' | 'random' | 'noise';

/** WAVE FORM positions in the order the manual lists them (p.5, synth.json "lfoWave"). */
export const LFO_WAVES: readonly LfoWave[] = [
	'saw',
	'inverse',
	'triangle',
	'square',
	'random',
	'noise'
];

export function lfoWaveOf(value: number): LfoWave {
	return LFO_WAVES[decodeChoice('lfoWave', value)];
}

/** Integer → [0, 1), well mixed: the RND and NOISE shapes stay put frame to frame. */
export function hash01(n: number): number {
	let x = Math.imul(n | 0, 0x9e3779b1) ^ 0x7f4a7c15;
	x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
	x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
	x ^= x >>> 15;
	return (x >>> 0) / 4294967296;
}

/** Steps per cycle the NOISE shape is drawn with. */
const NOISE_STEPS = 48;

/** The LFO shape at `phase` (in cycles, any real number): −1…1. */
export function lfoValue(wave: LfoWave, phase: number): number {
	const cycle = Math.floor(phase);
	const f = phase - cycle;
	switch (wave) {
		case 'saw':
			return 2 * f - 1;
		case 'inverse':
			return 1 - 2 * f;
		case 'triangle':
			return 1 - 4 * Math.abs(f - 0.5);
		case 'square':
			return f < 0.5 ? 1 : -1;
		case 'random':
			return hash01(cycle) * 2 - 1;
		case 'noise':
			return hash01(Math.floor(phase * NOISE_STEPS) + 0x5bd1e995) * 2 - 1;
	}
}

export type RateBasis = 'synced' | 'synced-assumed' | 'illustrative';

export interface LfoRate {
	hz: number;
	basis: RateBasis;
	/** RATE as the S-1 shows it: "≈r174", or the note length while synced ("1_8"). */
	display: string;
	/** Synced: the note length's code. */
	code?: string;
}

/** Tempo the synced rate assumes while no MIDI clock arrives. */
export const ASSUMED_BPM = 120;

/**
 * The LFO's speed. Synced (LFO Sync On, CC 106): the RATE knob's note length (p.22) at the S-1's
 * MIDI clock tempo, or at 120 BPM while no clock arrives. Free-running: Roland gives no Hz for
 * RATE 0–255, so the speed is illustrative (0.1–30 Hz, ×8 in Fast mode).
 */
export function lfoRate(values: CcValues, bpm: number | null): LfoRate {
	const rate = values[3] ?? 64;
	if (decodeChoice('lfoSync', values[106] ?? 0) === 1) {
		const def = choice('lfoSyncRate');
		const code = def.options[choiceIndex(rate, def.options.length, def.encoding)].code;
		const tempo = bpm ?? ASSUMED_BPM;
		return {
			hz: tempo / 60 / noteBeats(code),
			basis: bpm ? 'synced' : 'synced-assumed',
			display: code,
			code
		};
	}
	const fast = decodeChoice('lfoMode', values[79] ?? 0) === 1;
	const hz = 0.1 * Math.pow(300, rate / 127) * (fast ? 8 : 1);
	return {
		hz,
		basis: 'illustrative',
		display: `≈r${Math.round(scaleRange(range('lfoRate'), rate))}`
	};
}

// ── Oscillator, OSC DRAW and OSC CHOP ────────────────────────────────────────

export type OscSource = 'square' | 'saw' | 'sub' | 'noise';
export const OSC_SOURCES: readonly OscSource[] = ['square', 'saw', 'sub', 'noise'];

/** The manual's example OSC DRAW form (p.29 figure): a stepped triangle, −100 to 100. */
export const MANUAL_FORM: readonly number[] = [
	-100, -75, -50, -25, 0, 25, 50, 75, 100, 75, 50, 25, 0, -25, -50, -75
];

const keepAll = () => Array.from({ length: 16 }, () => true);
const chopSteps = (...off: [number, number][]) =>
	Array.from({ length: 16 }, (_, i) => !off.some(([a, b]) => i + 1 >= a && i + 1 <= b));

/** The manual's example chop patterns (p.31 figure): square steps 1–4 and 13–16, saw 5–12 off. */
export const MANUAL_CHOP: Readonly<Record<OscSource, readonly boolean[]>> = {
	square: chopSteps([1, 4], [13, 16]),
	saw: chopSteps([5, 12]),
	sub: keepAll(),
	noise: keepAll()
};

export interface OscModel {
	/** Source mixer levels 0–1 (CC 19, 20, 21, 23). */
	levels: Record<OscSource, number>;
	/** Square duty cycle 0.05–0.5 (PULSE WIDTH with PWM SRC on manual; 50 % otherwise). Model. */
	duty: number;
	/** PWM SRC index: 0 envelope, 1 manual, 2 LFO. */
	pwmSource: number;
	/** SUB OCT index: 0 −2 oct asymmetrical, 1 −2 oct, 2 −1 oct. */
	subOct: number;
	/** NOISE MODE index: 0 pink, 1 white. */
	noiseMode: number;
	/** OSC DRAW SW index: 0 off (square), 1 STEP, 2 SLOPE. */
	draw: number;
	/** OSC DRAW form: 16 steps, −100…100 (set on screen; the S-1 doesn't send it). */
	form: readonly number[];
	multiply: number;
	/** OSC CHOP OVERTONE 0–200: chopped steps are scaled by 1 − overtone ÷ 100. */
	overtone: number;
	comb: number;
	/** Chop patterns per source: true = the step plays (set on screen). */
	chop: Readonly<Record<OscSource, readonly boolean[]>>;
}

export function oscModel(
	values: CcValues,
	form: readonly number[] = MANUAL_FORM,
	chop: Readonly<Record<OscSource, readonly boolean[]>> = MANUAL_CHOP
): OscModel {
	const pwmSource = decodeChoice('pwmSource', values[16] ?? 0);
	const pw = scaleRange(range('pulseWidth'), values[15] ?? 0) / 255;
	return {
		levels: {
			square: norm(values, 19),
			saw: norm(values, 20),
			sub: norm(values, 21),
			noise: norm(values, 23)
		},
		duty: pwmSource === 1 ? 0.5 - 0.45 * pw : 0.5,
		pwmSource,
		subOct: decodeChoice('subOct', values[22] ?? 0),
		noiseMode: decodeChoice('noiseMode', values[78] ?? 0),
		draw: decodeChoice('drawSwitch', values[107] ?? 0),
		form,
		multiply: scaleRange(range('multiply'), values[102] ?? 0),
		overtone: scaleRange(range('overtone'), values[103] ?? 0),
		comb: scaleRange(range('comb'), values[104] ?? 0),
		chop
	};
}

/** OSC cycles in one cycle of the whole mix: the sub's period (−1 oct: 2, −2 oct: 4). */
export function mixCycles(m: OscModel): number {
	return m.levels.sub > 0 ? (m.subOct === 2 ? 2 : 4) : 1;
}

const frac = (x: number) => x - Math.floor(x);

/**
 * The OSC DRAW form at `phase` (OSC cycles). MULTIPLY plays the form faster, centred on the
 * cycle, so copies grow in from both sides (p.30); STEP holds each step, SLOPE joins them.
 */
export function drawValue(m: OscModel, phase: number): number {
	const u = frac((frac(phase) - 0.5) * m.multiply + 0.5);
	const pos = u * 16;
	const i = Math.min(15, Math.floor(pos));
	if (m.draw === 2) {
		const next = m.form[(i + 1) % 16];
		return (m.form[i] + (next - m.form[i]) * (pos - i)) / 100;
	}
	return m.form[i] / 100;
}

/** Gain OSC CHOP applies at `phase` to `source`: COMB repeats the 16-step pattern per cycle. */
export function chopGain(m: OscModel, source: OscSource, phase: number): number {
	if (m.overtone <= 0) return 1;
	const step = Math.min(15, Math.floor(frac(phase * m.comb) * 16));
	return m.chop[source][step] ? 1 : 1 - m.overtone / 100;
}

/** One source at `phase` (OSC cycles), chopped, before its mixer level: −1…1 (CHOP may invert). */
export function oscSourceAt(m: OscModel, source: OscSource, phase: number, seed = 0): number {
	let v: number;
	switch (source) {
		case 'square':
			v = m.draw > 0 ? drawValue(m, phase) : frac(phase) < m.duty ? 1 : -1;
			break;
		case 'saw':
			v = 2 * frac(phase) - 1;
			break;
		case 'sub': {
			// −1 oct: a square at half the pitch; −2 oct: a quarter; −2 oct A: a narrow pulse.
			const div = m.subOct === 2 ? 2 : 4;
			const duty = m.subOct === 0 ? 0.25 : 0.5;
			v = frac(phase / div) < duty ? 1 : -1;
			break;
		}
		case 'noise': {
			const white = hash01(Math.floor(phase * 997) + seed) * 2 - 1;
			// Pink is drawn smoother than white (an average of nearby samples): an illustration.
			v =
				m.noiseMode === 1
					? white
					: (white +
							(hash01(Math.floor(phase * 997) - 1 + seed) * 2 - 1) +
							(hash01(Math.floor(phase * 499) + seed) * 2 - 1)) /
						3;
			break;
		}
	}
	return v * chopGain(m, source, phase);
}

/** The source mixer's output at `phase`: the four sources at their levels. */
export function oscMixAt(m: OscModel, phase: number, seed = 0): number {
	let sum = 0;
	for (const source of OSC_SOURCES) {
		const level = m.levels[source];
		if (level > 0) sum += level * oscSourceAt(m, source, phase, seed);
	}
	return sum;
}

/** `points` samples of `cycles` OSC cycles of one source (or the mix, `source` null). */
export function oscCycle(
	m: OscModel,
	source: OscSource | null,
	cycles: number,
	points: number,
	seed = 0
): Float32Array {
	const out = new Float32Array(points);
	for (let i = 0; i < points; i++) {
		const phase = (i / points) * cycles;
		out[i] = source ? oscSourceAt(m, source, phase, seed) : oscMixAt(m, phase, seed);
	}
	return out;
}

// ── Delay ────────────────────────────────────────────────────────────────────

export interface DelayModel {
	/** Time between repeats in ms. */
	ms: number;
	/** First repeat's level 0–1 (DELAY, CC 92). */
	level: number;
	/** Each repeat's level relative to the one before, 0–1 (set on screen: no CC). */
	feedback: number;
	synced: boolean;
	/** Synced: the note length's code; free: the S-1's own ms value. */
	display: string;
	/** Synced without MIDI clock: timed at ASSUMED_BPM. */
	assumedTempo: boolean;
}

/**
 * Delay from DELAY (CC 92) and SHIFT + DELAY time (CC 90), plus two settings the S-1 has but
 * doesn't transmit: feedback (0–255) and Delay Sync. Synced, the time is a note length (p.65)
 * at the S-1's MIDI clock tempo.
 */
export function delayModel(
	values: CcValues,
	feedback255: number,
	synced: boolean,
	bpm: number | null
): DelayModel {
	const timeValue = values[90] ?? 64;
	const level = norm(values, 92);
	const feedback = Math.max(0, Math.min(255, feedback255)) / 255;
	if (synced) {
		const def = choice('delaySyncTime');
		const code = def.options[choiceIndex(timeValue, def.options.length, def.encoding)].code;
		const tempo = bpm ?? ASSUMED_BPM;
		return {
			ms: (noteBeats(code) * 60000) / tempo,
			level,
			feedback,
			synced,
			display: code,
			assumedTempo: !bpm
		};
	}
	const ms = scaleRange(range('delayTime'), timeValue);
	return { ms, level, feedback, synced, display: `≈${Math.round(ms)} ms`, assumedTempo: false };
}

export interface DelayTap {
	ms: number;
	gain: number;
}

/** Repeats up to `maxMs`, while louder than `floor` (about −48 dB). */
export function delayTaps(m: DelayModel, maxMs: number, floor = 0.004): DelayTap[] {
	const taps: DelayTap[] = [];
	if (m.level <= 0 || m.ms <= 0) return taps;
	let gain = m.level;
	for (let n = 1; n * m.ms <= maxMs && gain >= floor && taps.length < 64; n++) {
		taps.push({ ms: n * m.ms, gain });
		gain *= m.feedback;
	}
	return taps;
}
