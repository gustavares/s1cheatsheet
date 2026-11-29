import { describe, expect, it } from 'vitest';
import {
	A2,
	D3,
	hollowSquareTarget,
	lowpass,
	SAMPLE_RATE,
	SCOPE_SIZE,
	scopeBuffer,
	scopeFrame,
	square
} from '#lib/testing/signals.js';
import {
	autoGainTarget,
	MAX_GAIN,
	overlayFor,
	QUIET_AFTER_MS,
	QUIET_PEAK,
	SignalWatch,
	tooQuiet,
	type LiveScope
} from './scope.js';

const target = hollowSquareTarget();
const targetOn = (live: LiveScope) => ({
	cycle: target.cycle,
	period: live.sampleRate / target.cycleHz
});

function locked(buffer: Float32Array) {
	const frame = scopeFrame(buffer);
	if (!frame.live) throw new Error('the scope did not lock');
	return { ...frame, live: frame.live };
}

/** t (samples from the left edge) of the first falling zero crossing of (t, value) pairs. */
function firstFall(points: ArrayLike<number>, mean = 0): number {
	for (let k = 2; k + 1 < points.length; k += 2) {
		const a = points[k - 1] - mean;
		const b = points[k + 1] - mean;
		if (a > 0 && b <= 0) return points[k - 2] + ((points[k] - points[k - 2]) * a) / (a - b);
	}
	return NaN;
}

/** The live window as (t, value) pairs on the same axis as the overlay. */
function livePoints(live: LiveScope): Float64Array {
	const out: number[] = [];
	for (let i = Math.ceil(live.start); i <= live.start + live.span; i++) {
		out.push(i - live.start, live.samples[i]);
	}
	return Float64Array.from(out);
}

function rms(values: ArrayLike<number>, step = 1, offset = 0): number {
	let sum = 0;
	let sq = 0;
	let n = 0;
	for (let i = offset; i < values.length; i += step) {
		sum += values[i];
		sq += values[i] * values[i];
		n++;
	}
	return Math.sqrt(sq / n - (sum / n) ** 2);
}

describe('what the scope publishes', () => {
	it('is a copy of exactly the samples it drew, on its own time axis', () => {
		const buffer = scopeBuffer(square(D3), -12);
		const { pitch, shown, live } = locked(buffer);
		expect(shown.locked).toBe(true);
		expect(shown.cycles).toBe(2);
		expect(pitch?.frequency).toBeCloseTo(D3, 1);
		// Two real D3 cycles: 13.6 ms, like the scope's "Locked · 2 cycles · 13.6 ms".
		expect((live.span / SAMPLE_RATE) * 1000).toBeCloseTo(13.62, 1);
		expect(live.span).toBe(shown.span);
		expect(live.frequency).toBe(pitch?.frequency);
		const from = Math.floor(shown.start) - 1;
		expect(live.start + from).toBeCloseTo(shown.start, 9);
		expect(live.samples.length).toBeGreaterThan(live.span);
		for (let i = 0; i < live.samples.length; i++) expect(live.samples[i]).toBe(buffer[from + i]);
	});

	it('is nothing while the scope is not locked', () => {
		expect(scopeFrame(new Float32Array(SCOPE_SIZE)).live).toBeNull();
	});
});

describe('target overlay', () => {
	it('keeps the target’s own pitch, so a wrong note drifts out of line', () => {
		const { live } = locked(scopeBuffer(square(D3), -12));
		const points = overlayFor(live.samples, live.start, live.span, targetOn(live));
		const targetPeriod = SAMPLE_RATE / target.cycleHz;
		// It spans the window: 1.5 A2 cycles across two D3 cycles (it used to be stretched to 2).
		expect(points[points.length - 2]).toBeCloseTo(live.span, 6);
		expect(live.span / targetPeriod).toBeCloseTo(1.5, 1);
		// The falling edges land where each wave really has them: 3.41 ms and 4.55 ms in.
		expect(firstFall(livePoints(live))).toBeCloseTo(live.period / 2, -1);
		expect(firstFall(points, live.samples[0] * 0)).toBeCloseTo(targetPeriod / 2, -1);
		expect(targetPeriod / 2 - live.period / 2).toBeGreaterThan(50);
	});

	it('lines up with the live trace on the right note', () => {
		const { live } = locked(scopeBuffer(square(A2), -12));
		const points = overlayFor(live.samples, live.start, live.span, targetOn(live));
		expect(Math.abs(firstFall(points) - firstFall(livePoints(live)))).toBeLessThan(2);
		expect(points[points.length - 2] / (SAMPLE_RATE / target.cycleHz)).toBeCloseTo(2, 2);
	});

	it('is drawn at the live trace’s RMS level, whatever the input level', () => {
		const ratios = [-50, -30, -10, -1].map((dbfs) => {
			const { live } = locked(scopeBuffer(lowpass(square(A2), 8000, 3), dbfs));
			const points = overlayFor(live.samples, live.start, live.span, targetOn(live));
			const liveRms = rms(
				live.samples.subarray(Math.ceil(live.start), Math.floor(live.start + live.span))
			);
			const overlayRms = rms(points, 2, 1);
			expect(overlayRms / liveRms).toBeCloseTo(1, 1);
			let livePeak = 0;
			for (const v of live.samples) livePeak = Math.max(livePeak, Math.abs(v));
			let overlayPeak = 0;
			for (let k = 1; k < points.length; k += 2) {
				overlayPeak = Math.max(overlayPeak, Math.abs(points[k]));
			}
			return overlayPeak / livePeak;
		});
		// The old overlay had a fixed height, so this ratio moved with VOLUME; now it can't.
		for (const ratio of ratios) expect(ratio).toBeCloseTo(ratios[0], 4);
	});

	it('follows the live trace’s offset', () => {
		const { live } = locked(scopeBuffer(square(A2), -12).map((v) => v + 0.1));
		const points = overlayFor(live.samples, live.start, live.span, targetOn(live));
		let sum = 0;
		for (let k = 1; k < points.length; k += 2) sum += points[k];
		expect(sum / (points.length / 2)).toBeCloseTo(0.1, 2);
	});

	it('is the same from the published copy as from the scope buffer, so both views agree', () => {
		const buffer = scopeBuffer(lowpass(square(D3), 8000, 3), -20);
		const { shown, live } = locked(buffer);
		const onScope = overlayFor(buffer, shown.start, shown.span, targetOn(live));
		const onPanel = overlayFor(live.samples, live.start, live.span, targetOn(live));
		expect(onPanel.length).toBe(onScope.length);
		for (let i = 0; i < onScope.length; i++) expect(onPanel[i]).toBeCloseTo(onScope[i], 9);
	});
});

describe('auto gain and the quiet-input hint', () => {
	it('scales a window’s peak to 0.9, between ×1 and ×16', () => {
		expect(autoGainTarget(0.5, 1)).toBeCloseTo(1.8, 9);
		expect(autoGainTarget(10 ** (-40 / 20), 1)).toBe(MAX_GAIN);
		expect(autoGainTarget(1, 3)).toBe(1);
		expect(autoGainTarget(0, 3)).toBe(3);
	});

	it('asks for more VOLUME when a note is too quiet to draw at half height (about −31 dBFS)', () => {
		expect(tooQuiet(10 ** (-40 / 20))).toBe(true);
		expect(tooQuiet(10 ** (-32 / 20))).toBe(true);
		expect(tooQuiet(10 ** (-30 / 20))).toBe(false);
		expect(tooQuiet(10 ** (-6 / 20))).toBe(false);
	});
});

describe('"No signal"', () => {
	it('is never shown while a quiet note is locked', () => {
		// −60 dBFS: under the silence threshold, yet the pitch detector hears it and the scope locks.
		const buffer = scopeBuffer(square(D3), -60);
		const { pitch, shown } = scopeFrame(buffer);
		let peak = 0;
		for (let i = buffer.length - 4096; i < buffer.length; i++)
			peak = Math.max(peak, Math.abs(buffer[i]));
		expect(peak).toBeLessThan(QUIET_PEAK);
		expect(shown.locked).toBe(true);
		const watch = new SignalWatch(0);
		for (let now = 0; now <= 3 * QUIET_AFTER_MS; now += 16) watch.hear(now, peak, pitch !== null);
		expect(watch.silent(3 * QUIET_AFTER_MS)).toBe(false);
		expect(tooQuiet(peak)).toBe(true);
	});

	it('is shown after 1.5 s with neither a level nor a pitch, and cleared by either', () => {
		const watch = new SignalWatch(0);
		for (let now = 0; now <= QUIET_AFTER_MS; now += 16) watch.hear(now, 0, false);
		expect(watch.silent(QUIET_AFTER_MS)).toBe(false);
		watch.hear(QUIET_AFTER_MS + 100, 0, false);
		expect(watch.silent(QUIET_AFTER_MS + 100)).toBe(true);
		watch.hear(QUIET_AFTER_MS + 116, 0.2, false);
		expect(watch.silent(QUIET_AFTER_MS + 116)).toBe(false);
		watch.hear(4 * QUIET_AFTER_MS, 0, true);
		expect(watch.silent(4 * QUIET_AFTER_MS)).toBe(false);
	});
});
