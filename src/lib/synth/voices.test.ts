import { describe, expect, it } from 'vitest';
import { activeNote, allocateVoices, POLY_MODES } from './voices.js';
import { choice } from './params.js';
import type { NoteSpan } from './state.js';

const span = (note: number, on: number, off: number | null = null, velocity = 100): NoteSpan => ({
	note,
	velocity,
	on,
	off,
	source: 'in',
	tick: null
});
const notesOf = (voices: ReturnType<typeof allocateVoices>) => voices.map((v) => v?.note ?? null);

describe('POLY MODE', () => {
	it('decodes in the manual’s order', () => {
		expect(POLY_MODES).toEqual(['mono', 'unison', 'poly', 'chord']);
		expect(choice('polyMode').options).toHaveLength(POLY_MODES.length);
	});
});

describe('Poly: up to four voices (manual p.71)', () => {
	it('gives each note its own voice', () => {
		const notes = [span(60, 0), span(64, 10), span(67, 20)];
		expect(notesOf(allocateVoices(notes, 100, 'poly', 200))).toEqual([60, 64, 67, null]);
	});

	it('takes the oldest note’s voice for a fifth note', () => {
		const notes = [span(60, 0), span(62, 10), span(64, 20), span(65, 30), span(67, 40)];
		expect(notesOf(allocateVoices(notes, 100, 'poly', 200))).toEqual([67, 62, 64, 65]);
	});

	it('lets a released note ring through its release, then frees the voice', () => {
		const notes = [span(60, 0, 50), span(64, 10)];
		const ringing = allocateVoices(notes, 100, 'poly', 200);
		expect(notesOf(ringing)).toEqual([60, 64, null, null]);
		expect(ringing[0]?.off).toBe(50);
		expect(notesOf(allocateVoices(notes, 300, 'poly', 200))).toEqual([null, 64, null, null]);
	});

	it('rotates through the voices, taking the one idle longest (never used counts as longest)', () => {
		const notes = [span(60, 0, 10), span(62, 20, 30), span(64, 40)];
		expect(notesOf(allocateVoices(notes, 50, 'poly', 5))).toEqual([null, null, 64, null]);
		const more = [...notes, span(65, 60), span(67, 70)];
		// Voices 0 and 1 are free again (release 5 ms); voice 0 has been free longer.
		expect(notesOf(allocateVoices(more, 80, 'poly', 5))).toEqual([67, null, 64, 65]);
	});

	it('takes a releasing voice before a held one when all four are busy', () => {
		const notes = [span(60, 0), span(62, 10, 30), span(64, 20), span(65, 25), span(67, 40)];
		expect(notesOf(allocateVoices(notes, 45, 'poly', 1000))).toEqual([60, 67, 64, 65]);
	});
});

describe('Mono, Unison and Chord', () => {
	const notes = [span(60, 0), span(55, 10)];

	it('Mono plays the last note held (Note Priority “Last”), or the lowest (“Low”)', () => {
		expect(notesOf(allocateVoices(notes, 20, 'mono', 100))).toEqual([55, null, null, null]);
		expect(activeNote([span(60, 0), span(64, 10)], 20, 100, 'low')?.note).toBe(60);
		expect(activeNote([span(60, 0), span(64, 10)], 20, 100, 'last')?.note).toBe(64);
	});

	it('Mono falls back to the held note when the last one is released', () => {
		const back = [span(60, 0), span(55, 10, 15)];
		expect(notesOf(allocateVoices(back, 20, 'mono', 100))).toEqual([60, null, null, null]);
	});

	it('Unison stacks every voice on the note', () => {
		const voices = allocateVoices(notes, 20, 'unison', 100);
		expect(notesOf(voices)).toEqual([55, 55, 55, 55]);
		expect(voices.slice(1).every((v) => v?.role === 'unison')).toBe(true);
	});

	it('Chord adds voices 2–4 at their key shifts when switched on', () => {
		const chord = { on: [true, false, true] as const, shift: [4, 7, -12] as const };
		const voices = allocateVoices([span(60, 0)], 5, 'chord', 100, chord);
		expect(notesOf(voices)).toEqual([60, 64, null, 48]);
		expect(voices[1]?.role).toBe('chord');
	});

	it('keeps the last note through its release, then goes silent', () => {
		const released = [span(60, 0, 10)];
		expect(notesOf(allocateVoices(released, 50, 'mono', 100))).toEqual([60, null, null, null]);
		expect(allocateVoices(released, 50, 'mono', 100)[0]?.off).toBe(10);
		expect(notesOf(allocateVoices(released, 200, 'mono', 100))).toEqual([null, null, null, null]);
	});
});
