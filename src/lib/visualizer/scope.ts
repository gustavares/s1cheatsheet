/**
 * @file scope.ts
 * @description What the oscilloscope shows, as pure functions shared by the Visualizer, the drill
 * panel and the unit tests, so the two views can't drift apart:
 * - `scopeWindow`: the samples the scope draws: whole cycles from a rising zero crossing of the
 *   detected fundamental (locked), or 20 ms free-running;
 * - `captureLive`: a copy of exactly those samples, which the drills score and draw as "Your S-1";
 * - `overlayFor`: a target cycle laid over that window at the target's own pitch and at the live
 *   trace's average (RMS) level, so a wrong note shows and the input level changes nothing;
 * - `autoGainTarget`, `tooQuiet` and `SignalWatch`: the scope's auto gain, the quiet-input hint,
 *   and when the scope may say "No signal".
 */
import { findTrigger, resampleCycle, type Pitch } from './dsp.js';

/** Span shown while no pitch is found (free-run), in seconds. */
export const FREE_RUN_SECONDS = 0.02;
/** Share of the half-height the auto gain scales the live trace's peak to. */
export const GAIN_TARGET = 0.9;
/** The most the auto gain scales a quiet input up by. */
export const MAX_GAIN = 16;
/** Peak level (about −56 dBFS) under which the input counts as silent. */
export const QUIET_PEAK = 0.0015;
/** Silent for this long before the scope says "No signal". */
export const QUIET_AFTER_MS = 1500;

export interface ScopeWindow {
	/** Fractional sample index of the left edge. */
	start: number;
	/** Samples across the screen. */
	span: number;
	/** Whole cycles across the screen when locked, else 0. */
	cycles: number;
	/** The left edge sits on a rising zero crossing of the detected fundamental. */
	locked: boolean;
}

/**
 * The window the scope draws from `samples`: `cycles` whole periods of the detected fundamental
 * (fewer if the buffer is short), starting on its rising zero crossing, the newest that fits.
 * Without a period it free-runs over 20 ms.
 */
export function scopeWindow(
	samples: Float32Array,
	sampleRate: number,
	period: number | null,
	cycles: number
): ScopeWindow {
	let span = Math.round(sampleRate * FREE_RUN_SECONDS);
	let shown = 0;
	if (period) {
		const fit = Math.max(1, Math.floor((samples.length - 2) / period) - 1);
		shown = Math.min(cycles, fit);
		span = shown * period;
	}
	const trigger = findTrigger(samples, span, period);
	return {
		start: trigger.start,
		span,
		cycles: trigger.locked ? shown : 0,
		locked: trigger.locked
	};
}

/**
 * A copy of what the scope drew while locked to a pitch: the real samples on the scope's own time
 * axis (not resampled, not normalized). The drill panel scores it and draws it as "Your S-1".
 */
export interface LiveScope {
	/** The drawn samples, with a sample or two of margin on each side for interpolation. */
	samples: Float32Array;
	/** Fractional index in `samples` of the left edge (the fundamental's rising zero crossing). */
	start: number;
	/** Samples across the window: `cycles` periods of the detected fundamental. */
	span: number;
	cycles: number;
	sampleRate: number;
	/** The detected fundamental (Hz) and its period (samples), as the scope's readout shows them. */
	frequency: number;
	period: number;
}

/** Copies the window the scope drew from `samples`; null unless it's locked to `pitch`. */
export function captureLive(
	samples: Float32Array,
	shown: ScopeWindow,
	pitch: Pitch | null,
	sampleRate: number
): LiveScope | null {
	if (!pitch || !shown.locked || shown.cycles < 1) return null;
	const from = Math.max(0, Math.floor(shown.start) - 1);
	const to = Math.min(samples.length, Math.ceil(shown.start + shown.span) + 2);
	return {
		samples: samples.slice(from, to),
		start: shown.start - from,
		span: shown.span,
		cycles: shown.cycles,
		sampleRate,
		frequency: pitch.frequency,
		period: pitch.period
	};
}

/** The window's first cycle resampled to `points` (see `resampleCycle`), for the timbre score. */
export function liveCycle(live: LiveScope, points = 256): Float32Array {
	return resampleCycle(live.samples, live.start, live.period, points);
}

export interface OverlayTarget {
	/** One target cycle from its rising zero crossing (`resampleCycle` output; any scale). */
	cycle: Float32Array;
	/** Its period in the window's samples: the window's sample rate ÷ the target cycle's Hz. */
	period: number;
}

/** Maps a target cycle's values onto a live window's: `offset + scale × value`. */
export interface OverlayFit {
	scale: number;
	offset: number;
}

/**
 * Scales a target cycle to a live window's average level: equal RMS around the means, and the
 * window's mean as the offset. It follows the input level exactly, so neither VOLUME nor the auto
 * gain can change how the two traces compare. RMS rather than peak because a peak is usually a
 * narrow edge spike, which would decide where the rest of the wave is drawn; a whole cycle's RMS
 * hardly notices one.
 */
export function fitOverlay(
	samples: Float32Array,
	start: number,
	span: number,
	cycle: Float32Array
): OverlayFit {
	const meanAndRms = (x: ArrayLike<number>, i0: number, i1: number) => {
		let sum = 0;
		let sq = 0;
		for (let i = i0; i < i1; i++) {
			sum += x[i];
			sq += x[i] * x[i];
		}
		const n = Math.max(1, i1 - i0);
		const mean = sum / n;
		return { mean, rms: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
	};
	const live = meanAndRms(
		samples,
		Math.max(0, Math.ceil(start)),
		Math.min(samples.length, Math.floor(start + span))
	);
	const target = meanAndRms(cycle, 0, cycle.length);
	const scale = target.rms > 1e-12 ? live.rms / target.rms : 0;
	return { scale, offset: live.mean - target.mean * scale };
}

/**
 * A target cycle laid over a window `span` samples long, as interleaved (t, value) pairs with t in
 * samples from the left edge and values mapped by `fit`. The cycle starts on its own rising zero
 * crossing, as the window does, and repeats every `period` samples: the target's own pitch, not
 * stretched onto the live cycles. On the right note the two traces line up cycle for cycle; on
 * another note they drift apart, the way two signals do on a two-channel scope.
 */
export function overlayPoints(
	cycle: Float32Array,
	period: number,
	span: number,
	fit: OverlayFit = { scale: 1, offset: 0 }
): Float64Array {
	const n = cycle.length;
	if (n === 0 || !(period > 0) || !(span > 0)) return new Float64Array(0);
	const value = (i: number) => fit.offset + fit.scale * cycle[i % n];
	const step = period / n;
	const whole = Math.floor(span / step);
	const out = new Float64Array((whole + 2) * 2);
	let k = 0;
	for (let i = 0; i <= whole; i++) {
		out[k++] = i * step;
		out[k++] = value(i);
	}
	// End exactly at the right edge.
	const rest = span / step - whole;
	if (rest > 1e-9) {
		out[k++] = span;
		out[k++] = value(whole) + (value(whole + 1) - value(whole)) * rest;
	}
	return out.subarray(0, k);
}

/** The target overlay for a live window, as both the scope and the drill panel draw it. */
export function overlayFor(
	samples: Float32Array,
	start: number,
	span: number,
	target: OverlayTarget
): Float64Array {
	return overlayPoints(
		target.cycle,
		target.period,
		span,
		fitOverlay(samples, start, span, target.cycle)
	);
}

/**
 * Display gain the scope eases towards for a window peaking at `peak`: GAIN_TARGET ÷ peak, kept
 * between ×1 and ×MAX_GAIN. Near silence it holds `current`.
 */
export function autoGainTarget(peak: number, current: number): number {
	return peak > 1e-4 ? Math.min(MAX_GAIN, Math.max(1, GAIN_TARGET / peak)) : current;
}

/**
 * True when a note peaks too low for the auto gain to draw it at even half its usual height (about
 * −31 dBFS): worth asking for more VOLUME. The comparison with a target doesn't depend on the level,
 * but a tiny trace is hard to read.
 */
export function tooQuiet(peak: number): boolean {
	return peak * MAX_GAIN < GAIN_TARGET / 2;
}

/**
 * When the scope may say "No signal": after QUIET_AFTER_MS with neither a peak above QUIET_PEAK
 * nor a detected pitch. The pitch detector hears a steady note down to about −80 dBFS and the auto
 * gain scales it up, so a quiet note can be locked on screen while its peak stays under QUIET_PEAK.
 * A detected pitch therefore counts as a signal, and the Visualizer never shows the hint while the
 * scope is locked.
 */
export class SignalWatch {
	#heardAt: number;

	constructor(now: number) {
		this.#heardAt = now;
	}

	/** Call once per frame with the newest peak level and whether a pitch is detected. */
	hear(now: number, peak: number, pitched: boolean) {
		if (pitched || peak > QUIET_PEAK) this.#heardAt = now;
	}

	/** True once nothing has been heard for QUIET_AFTER_MS. */
	silent(now: number): boolean {
		return now - this.#heardAt > QUIET_AFTER_MS;
	}
}
