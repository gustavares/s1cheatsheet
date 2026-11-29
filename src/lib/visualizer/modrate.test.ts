import { describe, expect, it } from 'vitest';
import { PitchTrack } from './modrate.js';

/** Pitch readings every ~33 ms (every other frame at 60 fps) with vibrato. */
function track(rateHz: number, depthCents: number, ms = 3500, base = 220, jitter = 0) {
	const t = new PitchTrack();
	let seed = 7;
	for (let at = 0; at <= ms; at += 33.3) {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		const noise = jitter * (seed / 2 ** 32 - 0.5);
		const cents = depthCents * Math.sin(2 * Math.PI * rateHz * (at / 1000)) + noise;
		t.push(at, base * 2 ** (cents / 1200));
	}
	return t;
}

describe('the LFO rate measured from vibrato', () => {
	it('finds the rate of a steady vibrato within a few percent', () => {
		for (const hz of [1.5, 3, 5, 8]) {
			const v = track(hz, 30).rate(3500);
			expect(v, `${hz} Hz`).not.toBeNull();
			expect(v!.hz).toBeGreaterThan(hz * 0.95);
			expect(v!.hz).toBeLessThan(hz * 1.05);
			expect(v!.depthCents).toBeGreaterThan(25);
		}
	});

	it('holds up with some pitch-detection noise', () => {
		const v = track(4, 25, 3500, 220, 6).rate(3500);
		expect(v?.hz).toBeCloseTo(4, 0);
	});

	it('says nothing for a steady note or a glide', () => {
		expect(track(4, 1).rate(3500)).toBeNull();
		const glide = new PitchTrack();
		for (let at = 0; at <= 3500; at += 33.3) glide.push(at, 220 * 2 ** (at / 3500 / 12));
		expect(glide.rate(3500)).toBeNull();
	});

	it('starts over on a new note or a lost pitch', () => {
		const t = track(4, 30);
		t.push(3540, 440);
		expect(t.rate(3600)).toBeNull();
		const lost = track(4, 30);
		lost.push(3540, null);
		expect(lost.rate(3600)).toBeNull();
	});
});
