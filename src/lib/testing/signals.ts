/**
 * @file signals.ts
 * @description Synthetic signals for the unit tests (nothing in the app imports this): band-limited
 * squares, the filters that shape a real capture (AC coupling, edge ringing), level scaling, and one
 * Visualizer frame (pitch, drawn window, published copy) through the real modules.
 */
import { PitchDetector, type Pitch } from '#lib/visualizer/dsp.js';
import {
	captureLive,
	scopeWindow,
	type LiveScope,
	type ScopeWindow
} from '#lib/visualizer/scope.js';
import { cycleAt } from '#lib/synth/voice.js';

export const SAMPLE_RATE = 48000;
/** The scope buffer's length (audio.svelte.ts: SCOPE_FFT_SIZE). */
export const SCOPE_SIZE = 16384;

export const noteHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
/** The drills' note (MIDI 45, 110 Hz). */
export const A2 = noteHz(45);
/** A perfect fourth above it (146.8 Hz), what the scope read in issue #9. */
export const D3 = noteHz(50);

/** A band-limited square (odd harmonics below `maxHz`, peak about 1), `seconds` long. */
export function square(frequency: number, seconds = 0.5, maxHz = 20000): Float32Array {
	const n = Math.round(seconds * SAMPLE_RATE);
	const out = new Float64Array(n);
	for (let k = 1; k * frequency < maxHz; k += 2) {
		// Rotating phasor: sin(w·i) without a Math.sin per sample.
		const w = (2 * Math.PI * k * frequency) / SAMPLE_RATE;
		const cw = Math.cos(w);
		const sw = Math.sin(w);
		const a = 4 / (Math.PI * k);
		let c = 1;
		let s = 0;
		for (let i = 0; i < n; i++) {
			out[i] += a * s;
			const next = c * cw - s * sw;
			s = s * cw + c * sw;
			c = next;
		}
	}
	return Float32Array.from(out);
}

/** RBJ biquad low-pass with a linear Q (Web Audio's lowpass takes Q in dB: 10^(dB / 20)). */
export function lowpass(x: Float32Array, cutoff: number, q: number): Float32Array {
	const w0 = (2 * Math.PI * cutoff) / SAMPLE_RATE;
	const cos = Math.cos(w0);
	const alpha = Math.sin(w0) / (2 * q);
	const a0 = 1 + alpha;
	const b0 = (1 - cos) / 2 / a0;
	const b1 = (1 - cos) / a0;
	const a1 = (-2 * cos) / a0;
	const a2 = (1 - alpha) / a0;
	const y = new Float32Array(x.length);
	let x1 = 0;
	let x2 = 0;
	let y1 = 0;
	let y2 = 0;
	for (let i = 0; i < x.length; i++) {
		const v = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
		x2 = x1;
		x1 = x[i];
		y2 = y1;
		y1 = v;
		y[i] = v;
	}
	return y;
}

/** One-pole high-pass: the AC coupling of an output stage. */
export function highpass(x: Float32Array, cutoff: number): Float32Array {
	const rc = 1 / (2 * Math.PI * cutoff);
	const a = rc / (rc + 1 / SAMPLE_RATE);
	const y = new Float32Array(x.length);
	let px = x[0] ?? 0;
	let py = 0;
	for (let i = 0; i < x.length; i++) {
		py = a * (py + x[i] - px);
		px = x[i];
		y[i] = py;
	}
	return y;
}

/** The newest `n` samples of `x` (what the scope's analyser holds), scaled to peak at `dbfs`. */
export function scopeBuffer(x: Float32Array, dbfs: number, n = SCOPE_SIZE): Float32Array {
	const tail = x.subarray(x.length - n);
	let peak = 0;
	for (const v of tail) peak = Math.max(peak, Math.abs(v));
	const gain = peak > 0 ? 10 ** (dbfs / 20) / peak : 0;
	return tail.map((v) => v * gain);
}

/** One Visualizer frame on `buffer`, as Visualizer.svelte runs it. */
export function scopeFrame(
	buffer: Float32Array,
	cycles = 2
): { pitch: Pitch | null; shown: ScopeWindow; live: LiveScope | null } {
	const pitch = new PitchDetector(8192).detect(buffer, SAMPLE_RATE);
	const shown = scopeWindow(buffer, SAMPLE_RATE, pitch?.period ?? null, cycles);
	return { pitch, shown, live: captureLive(buffer, shown, pitch, SAMPLE_RATE) };
}

/**
 * The "Hollow square" drill's target the way renderTarget makes it: Web Audio's square on A2 (here
 * additive, band-limited) through the voice's two 20 kHz low-pass stages (Q 0.7071 dB and 0.7 dB),
 * measured by the same `cycleAt`.
 */
export function hollowSquareTarget() {
	const dbQ = (db: number) => 10 ** (db / 20);
	const audio = lowpass(lowpass(square(A2, 0.7), 20000, dbQ(0.7071)), 20000, dbQ(0.7));
	return cycleAt(audio, SAMPLE_RATE, 0.477, A2);
}
