import { describe, expect, it } from 'vitest';
import { decayRate, LevelHistory, rmsDb } from './levels.js';

const SR = 48000;

describe('loudness history', () => {
	it('measures a full-scale sine at −3 dBFS RMS', () => {
		const sine = Float32Array.from({ length: SR / 10 }, (_, i) =>
			Math.sin((2 * Math.PI * 440 * i) / SR)
		);
		expect(rmsDb(sine)).toBeCloseTo(-3.01, 1);
	});

	it('adds one point per 5 ms of new audio, timed back from the newest sample', () => {
		const h = new LevelHistory(1, 0.005);
		const buffer = new Float32Array(2400).fill(0.5);
		h.push(buffer, 2400, 1000, SR); // 50 ms of audio heard up to t = 1000 ms
		expect(h.size).toBe(10);
		const times: number[] = [];
		h.forEach(0, 2000, (at, db) => {
			times.push(at);
			expect(db).toBeCloseTo(20 * Math.log10(0.5), 6);
		});
		// Each point is stamped with the time of its last sample: 45 ms before the newest.
		expect(times[0]).toBeCloseTo(955, 6);
		expect(times[9]).toBeCloseTo(1000, 6);
		expect(h.latest()?.at).toBeCloseTo(1000, 6);
	});

	it('carries part of a hop over to the next call', () => {
		const h = new LevelHistory(1, 0.005);
		const buffer = new Float32Array(4096).fill(0.1);
		h.push(buffer, 120, 10, SR);
		expect(h.size).toBe(0);
		h.push(buffer, 120, 12.5, SR);
		expect(h.size).toBe(1);
	});

	it('keeps only its capacity, oldest dropped first', () => {
		const h = new LevelHistory(0.05, 0.005);
		for (let i = 0; i < 25; i++) h.add(i, -i);
		expect(h.size).toBe(10);
		const seen: number[] = [];
		h.forEach(-Infinity, Infinity, (at) => seen.push(at));
		expect(seen).toEqual([15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
		expect(h.peak(0, 100)).toBe(-15);
	});
});

describe('decay rate', () => {
	it('measures a tail falling 60 dB per second as RT60 = 1 s', () => {
		const h = new LevelHistory(4, 0.005);
		for (let t = 0; t <= 1000; t += 5) h.add(t, -10 - 0.06 * t);
		const d = decayRate(h, 100, 900);
		expect(d?.dbPerSecond).toBeCloseTo(-60, 6);
		expect(d?.rt60).toBeCloseTo(1, 6);
	});

	it('ignores the noise floor and returns nothing without a real fall', () => {
		const h = new LevelHistory(4, 0.005);
		for (let t = 0; t <= 1000; t += 5) h.add(t, t < 400 ? -10 - 0.1 * t : -100);
		expect(decayRate(h, 0, 1000)?.dbPerSecond).toBeCloseTo(-100, 4);
		const flat = new LevelHistory(4, 0.005);
		for (let t = 0; t <= 1000; t += 5) flat.add(t, -20);
		expect(decayRate(flat, 0, 1000)).toBeNull();
	});
});
