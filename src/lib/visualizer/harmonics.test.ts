import { describe, expect, it } from 'vitest';
import { A2, lowpass, saw, spectrumDb, square } from '#lib/testing/signals.js';
import {
	evenShare,
	harmonicCharacter,
	harmonicLevels,
	relativeLevels,
	sawReferenceDb,
	squareReferenceDb
} from './harmonics.js';

/** Harmonic levels relative to the fundamental, read the way the Harmonics view reads them. */
function measure(x: Float32Array, f0 = A2) {
	const { db, binHz } = spectrumDb(x);
	const levels = harmonicLevels(db, binHz, f0);
	return { levels, rel: Array.from(levels, (v) => v - levels[0]) };
}

describe('harmonic levels from the spectrum', () => {
	it('read a sawtooth as every harmonic at 1/n (manual p.12)', () => {
		const { rel } = measure(saw(A2, 0.4));
		for (let k = 2; k <= 12; k++) {
			expect(rel[k - 1], `harmonic ${k}`).toBeCloseTo(sawReferenceDb(k), 0);
		}
	});

	it('read a square as odd harmonics at 1/n and no even ones', () => {
		const { rel } = measure(square(A2, 0.4));
		for (let k = 3; k <= 11; k += 2) expect(rel[k - 1]).toBeCloseTo(squareReferenceDb(k), 0);
		for (let k = 2; k <= 12; k += 2) expect(rel[k - 1]).toBeLessThan(-50);
	});

	it('tell odd-only from all harmonics, before and after a filter', () => {
		expect(evenShare(measure(square(A2, 0.4)).levels)).toBeLessThan(0.02);
		expect(evenShare(measure(saw(A2, 0.4)).levels)).toBeCloseTo(0.65, 1);
		expect(harmonicCharacter(measure(square(A2, 0.4)).levels)).toBe('odd');
		expect(harmonicCharacter(measure(saw(A2, 0.4)).levels)).toBe('all');
		// A low cutoff tilts the levels down, but the odd/even pattern stays.
		const dull = lowpass(lowpass(saw(A2, 0.4), 600, 0.7), 600, 0.7);
		const { rel } = measure(dull);
		expect(rel[7]).toBeLessThan(sawReferenceDb(8) - 15);
		expect(harmonicCharacter(measure(dull).levels)).toBe('all');
	});

	it('call a lone sine pure', () => {
		const n = 0.4 * 48000;
		const sine = Float32Array.from({ length: n }, (_, i) =>
			Math.sin((2 * Math.PI * A2 * i) / 48000)
		);
		expect(harmonicCharacter(measure(sine).levels)).toBe('pure');
	});

	it('stop at the top of the band and never pick up a neighbouring harmonic', () => {
		const { db, binHz } = spectrumDb(saw(A2, 0.4));
		const levels = harmonicLevels(db, binHz, 2000, 16, 20000);
		expect(Number.isNaN(levels[10])).toBe(true);
		expect(Number.isFinite(levels[9])).toBe(true);
		expect(Array.from(relativeLevels([-10, -20, NaN]))).toEqual([0, -10, NaN]);
	});
});
