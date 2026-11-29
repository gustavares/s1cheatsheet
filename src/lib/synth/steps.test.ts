import { describe, expect, it } from 'vitest';
import { ccLanes, PATTERN_SCALE_TICKS, stepGrid, TICKS_PER_STEP } from './steps.js';
import type { CcEvent, NoteSpan } from './state.js';

const note = (n: number, tick: number | null): NoteSpan => ({
	note: n,
	velocity: 100,
	on: 0,
	off: null,
	source: 'in',
	tick
});

describe('the step grid', () => {
	it('places notes on sixteenth steps by clock ticks (6 per step at Pattern Scale 1_16)', () => {
		expect(TICKS_PER_STEP).toBe(PATTERN_SCALE_TICKS['1_16']);
		const grid = stepGrid([note(60, 0), note(64, 6.4), note(67, 11.7), note(62, 30)], 30);
		expect(grid.playhead).toBe(5);
		expect(grid.cells[0]).toEqual([60]);
		expect(grid.cells[1]).toEqual([64]);
		expect(grid.cells[2]).toEqual([67]);
		expect(grid.cells[5]).toEqual([62]);
	});

	it('keeps only the last bar, so a changed pattern replaces the old notes', () => {
		const notes = [note(60, 0), note(72, 16 * 6)];
		const grid = stepGrid(notes, 16 * 6 + 3);
		expect(grid.cells[0]).toEqual([72]);
		expect(grid.step).toBe(16);
	});

	it('ignores notes that arrived without a running clock, and notes still to come', () => {
		const grid = stepGrid([note(60, null), note(61, 60)], 12);
		expect(grid.cells.flat()).toEqual([]);
	});

	it('merges chords on one step, low to high', () => {
		const grid = stepGrid([note(67, 12), note(60, 12.2), note(64, 11.8)], 13);
		expect(grid.cells[2]).toEqual([60, 64, 67]);
	});
});

describe('CC lanes', () => {
	const ev = (cc: number, value: number, at: number): CcEvent => ({ cc, value, at, source: 'in' });

	it('show the most recently moved CCs, newest first, up to the limit', () => {
		const history = [ev(74, 10, 100), ev(71, 20, 200), ev(24, 30, 300), ev(74, 40, 400)];
		const lanes = ccLanes(history, 500, 1000, 2);
		expect(lanes.map((l) => l.cc)).toEqual([74, 24]);
		expect(lanes[0].points.map((p) => p.value)).toEqual([10, 40]);
	});

	it('start a lane at its value from before the window, so the line is continuous', () => {
		const lanes = ccLanes([ev(74, 10, 100), ev(74, 50, 1800)], 2000, 1000);
		expect(lanes[0].points).toEqual([
			{ at: 1000, value: 10 },
			{ at: 1800, value: 50 }
		]);
	});
});
