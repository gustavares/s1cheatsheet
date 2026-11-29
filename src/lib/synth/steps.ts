/**
 * @file steps.ts
 * @description The Voices view's grid and lanes, rebuilt from what the S-1 transmits:
 * - `stepGrid`: notes placed on 16 steps by the S-1's MIDI clock (24 ticks per quarter note).
 *   The S-1 can't send its pattern (no SysEx), so the grid shows the last bar of notes that
 *   actually arrived. A step is 6 ticks at Pattern Scale 1_16; Pattern Scale has no CC, so
 *   other scales are set on screen.
 * - `ccLanes`: the most recently moved CCs over the last few seconds (knob moves, and motion
 *   playback if the S-1 sends it as CC).
 */
import type { CcEvent, NoteSpan } from './state.js';

/** Clock ticks per step at Pattern Scale 1_16 (a sixteenth note at 24 PPQN). */
export const TICKS_PER_STEP = 6;
export const GRID_STEPS = 16;

/** Ticks per step for each Pattern Scale setting (menu P.SCL, p.68). */
export const PATTERN_SCALE_TICKS: Readonly<Record<string, number>> = {
	'1_8': 12,
	'1_16': 6,
	'1_32': 3,
	'8t': 8,
	'16t': 4,
	'32t': 2
};

export interface StepGrid {
	/** Notes that started on each step during the last `steps` steps. */
	cells: number[][];
	/** The step playing now (0–15). */
	playhead: number;
	/** Absolute step count since Start. */
	step: number;
}

export function stepGrid(
	notes: readonly NoteSpan[],
	position: number,
	ticksPerStep = TICKS_PER_STEP,
	steps = GRID_STEPS
): StepGrid {
	const current = Math.floor(position / ticksPerStep);
	const cells: number[][] = Array.from({ length: steps }, () => []);
	for (const span of notes) {
		if (span.tick === null) continue;
		const abs = Math.round(span.tick / ticksPerStep);
		if (abs > current || abs <= current - steps) continue;
		const cell = cells[((abs % steps) + steps) % steps];
		if (!cell.includes(span.note)) cell.push(span.note);
	}
	for (const cell of cells) cell.sort((a, b) => a - b);
	return { cells, playhead: ((current % steps) + steps) % steps, step: current };
}

export interface CcLane {
	cc: number;
	/** Values over the window, oldest first; the first point may be from before it (continuity). */
	points: { at: number; value: number }[];
	last: CcEvent;
}

/** Up to `max` CCs moved in the last `windowMs`, the most recently moved first. */
export function ccLanes(
	history: readonly CcEvent[],
	now: number,
	windowMs = 4000,
	max = 3
): CcLane[] {
	const from = now - windowMs;
	const lanes = new Map<number, CcLane>();
	const before = new Map<number, CcEvent>();
	for (const event of history) {
		if (event.at > now) continue;
		if (event.at < from) {
			before.set(event.cc, event);
			continue;
		}
		let lane = lanes.get(event.cc);
		if (!lane) {
			lane = { cc: event.cc, points: [], last: event };
			const prior = before.get(event.cc);
			if (prior) lane.points.push({ at: from, value: prior.value });
			lanes.set(event.cc, lane);
		}
		lane.points.push({ at: event.at, value: event.value });
		lane.last = event;
	}
	return [...lanes.values()].sort((a, b) => b.last.at - a.last.at).slice(0, max);
}
