import { describe, expect, it } from 'vitest';
import {
	applyMidi,
	clockBpm,
	clockPosition,
	createSynthState,
	expireSilentInput,
	lastNote,
	pruneSynthState,
	resetSynthState
} from './state.js';

const CH = 3;
const S = 0x90 | (CH - 1);
const OFF = 0x80 | (CH - 1);
const CC = 0xb0 | (CH - 1);

/** MIDI clock ticks every `ms` from `from`, `count` of them. */
function ticks(
	state: ReturnType<typeof createSynthState>,
	from: number,
	ms: number,
	count: number
) {
	for (let i = 0; i < count; i++) applyMidi(state, [0xf8], from + i * ms, 'in', CH);
}

describe('notes from the S-1', () => {
	it('start on Note On and end on Note Off, sent as 8n or as 9n with velocity 0', () => {
		const s = createSynthState();
		applyMidi(s, [S, 60, 100], 10, 'in', CH);
		applyMidi(s, [S, 64, 90], 20, 'in', CH);
		expect([...s.held.keys()]).toEqual([60, 64]);
		applyMidi(s, [OFF, 60, 0], 30, 'in', CH);
		applyMidi(s, [S, 64, 0], 40, 'in', CH);
		expect(s.held.size).toBe(0);
		expect(s.notes.map((n) => [n.note, n.on, n.off, n.velocity])).toEqual([
			[60, 10, 30, 100],
			[64, 20, 40, 90]
		]);
	});

	it('ignore other channels, but not Program Change (the S-1 uses its own Pc.Ch)', () => {
		const s = createSynthState();
		applyMidi(s, [0x90, 60, 100], 10, 'in', CH);
		applyMidi(s, [0xb1, 74, 10], 10, 'in', CH);
		expect(s.notes).toHaveLength(0);
		expect(s.values.size).toBe(0);
		applyMidi(s, [0xcf, 5], 50, 'in', CH);
		expect(s.patternAt).toBe(50);
		expect(s.program).toBe(5);
	});

	it('end when All Notes Off arrives, and restart when a held note is struck again', () => {
		const s = createSynthState();
		applyMidi(s, [S, 60, 100], 10, 'in', CH);
		applyMidi(s, [S, 60, 80], 20, 'in', CH);
		expect(s.notes.map((n) => n.off)).toEqual([20, null]);
		applyMidi(s, [CC, 123, 0], 30, 'out', CH);
		expect(s.held.size).toBe(0);
		expect(lastNote(s, 100)?.off).toBe(30);
	});
});

describe('control changes', () => {
	it('record the value, where it came from and when', () => {
		const s = createSynthState();
		applyMidi(s, [CC, 74, 90], 10, 'in', CH);
		applyMidi(s, [CC, 71, 30], 20, 'out', CH);
		expect(s.values.get(74)).toEqual({ value: 90, source: 'in', at: 10 });
		expect(s.values.get(71)).toEqual({ value: 30, source: 'out', at: 20 });
		expect(s.history.map((e) => e.cc)).toEqual([74, 71]);
	});

	it('keep only this page’s own receive-only performance messages (bend, mod, pan, expression)', () => {
		const s = createSynthState();
		// The chart: the S-1 never transmits these; a stray one from the S-1 port is ignored.
		applyMidi(s, [0xe0 | (CH - 1), 0, 127], 10, 'in', CH);
		applyMidi(s, [CC, 1, 99], 10, 'in', CH);
		expect(s.performance.at).toBeNull();
		applyMidi(s, [0xe0 | (CH - 1), 0x7f, 0x7f], 20, 'out', CH);
		applyMidi(s, [CC, 1, 64], 21, 'out', CH);
		applyMidi(s, [CC, 10, 0], 22, 'out', CH);
		expect(s.performance.bend).toBeCloseTo(8191 / 8192, 9);
		expect(s.performance).toMatchObject({ mod: 64, pan: 0, expression: 127, at: 22 });
		expect(s.values.has(1)).toBe(false);
	});

	it('count Active Sensing as hearing from the S-1', () => {
		const s = createSynthState();
		applyMidi(s, [0xfe], 123, 'in', CH);
		expect(s.heardAt).toBe(123);
		applyMidi(s, [0xfe], 200, 'out', CH);
		expect(s.heardAt).toBe(123);
	});
});

describe('the S-1’s MIDI clock', () => {
	it('gives the tempo (24 ticks per quarter note) and stops counting after a pause', () => {
		const s = createSynthState();
		ticks(s, 0, 1000 / 48, 30); // 120 BPM
		expect(clockBpm(s.clockIn, 29 * (1000 / 48))).toBe(120);
		expect(clockBpm(s.clockIn, 29 * (1000 / 48) + 700)).toBeNull();
	});

	it('places notes by ticks since Start (the first tick is position 0)', () => {
		const s = createSynthState();
		const tick = 1000 / 48;
		applyMidi(s, [0xfa], 0, 'in', CH);
		applyMidi(s, [S, 60, 100], 0.5, 'in', CH);
		// Messages arrive in time order: seven ticks (positions 0–6), the note, then more ticks.
		ticks(s, 1, tick, 7);
		applyMidi(s, [S, 62, 100], 1 + 6 * tick + 0.2, 'in', CH);
		ticks(s, 1 + 7 * tick, tick, 6);
		expect(s.notes[0].tick).toBe(0);
		expect(s.notes[1].tick).toBeCloseTo(6, 1);
		expect(clockPosition(s.clockIn, 1 + 12 * tick)).toBeCloseTo(12, 6);
		applyMidi(s, [0xfc], 400, 'in', CH);
		expect(clockPosition(s.clockIn, 401)).toBeNull();
	});
});

describe('clocks sent ahead of time', () => {
	it('count only ticks that have happened (the page schedules its clock with look-ahead)', () => {
		const s = createSynthState();
		const tick = 1000 / 48;
		// The browser sequencer: Start and 24 ticks queued at once, timestamped into the future.
		applyMidi(s, [0xfa], 1000, 'out', CH);
		for (let i = 0; i < 24; i++) applyMidi(s, [0xf8], 1000 + i * tick, 'out', CH);
		expect(clockPosition(s.clockOut, 1000 + 6 * tick + 1)).toBeCloseTo(6, 0);
		expect(clockPosition(s.clockOut, 1000 + 12 * tick + 1)).toBeCloseTo(12, 0);
	});

	it('place the S-1’s own notes by the page’s clock when the S-1 follows it', () => {
		const s = createSynthState();
		const tick = 1000 / 48;
		applyMidi(s, [0xfa], 0, 'out', CH);
		for (let i = 0; i < 13; i++) applyMidi(s, [0xf8], i * tick, 'out', CH);
		applyMidi(s, [S, 60, 100], 12 * tick + 1, 'in', CH);
		expect(s.notes[0].tick).toBeCloseTo(12, 0);
	});
});

describe('a lost S-1', () => {
	it('ends held notes once its Active Sensing stops', () => {
		const s = createSynthState();
		applyMidi(s, [0xfe], 0, 'in', CH);
		applyMidi(s, [S, 60, 100], 100, 'in', CH);
		applyMidi(s, [0xfe], 250, 'in', CH);
		expireSilentInput(s, 900);
		expect(s.held.size).toBe(1);
		expireSilentInput(s, 1400);
		expect(s.held.size).toBe(0);
		expect(s.notes[0].off).toBe(550);
	});

	it('leaves notes alone when sensing never arrived', () => {
		const s = createSynthState();
		applyMidi(s, [S, 60, 100], 100, 'in', CH);
		expireSilentInput(s, 99999);
		expect(s.held.size).toBe(1);
	});
});

describe('housekeeping', () => {
	it('forgets old notes and CC history but keeps held notes', () => {
		const s = createSynthState();
		applyMidi(s, [S, 60, 100], 0, 'in', CH);
		applyMidi(s, [S, 62, 100], 0, 'in', CH);
		applyMidi(s, [OFF, 62, 0], 100, 'in', CH);
		applyMidi(s, [CC, 74, 1], 100, 'in', CH);
		pruneSynthState(s, 20000);
		expect(s.notes.map((n) => n.note)).toEqual([60]);
		expect(s.history).toHaveLength(0);
		expect(s.values.get(74)?.value).toBe(1);
	});

	it('resets everything', () => {
		const s = createSynthState();
		applyMidi(s, [CC, 74, 1], 1, 'in', CH);
		resetSynthState(s);
		expect(s.values.size).toBe(0);
		expect(s.heardAt).toBeNull();
	});
});
