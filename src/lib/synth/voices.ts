/**
 * @file voices.ts
 * @description Which of the S-1's four voices (manual p.71: "Maximum Polyphony 4 voices") play
 * which notes, from the notes seen over MIDI and the POLY mode (CC 80, p.24):
 * - Mono: one voice, the note held by priority: "Last" or "Low" (menu n.Pri). The caller picks
 *   it: with ENV TRG on Gate+Trig the S-1 always gives the last note priority (p.21);
 * - Unison: every voice on that note ("stacks multiple tones");
 * - Poly: a voice per note, up to four;
 * - Chord: voice 1 plays the note, voices 2–4 the note plus their Key Shift (CC 85–87), each
 *   when its switch (CC 81–83) is on.
 * The S-1's voice assignment and stealing aren't documented: Poly here takes the voice idle
 * longest and steals the oldest note, which is a model.
 */
import type { NoteSpan } from './state.js';

export type PolyMode = 'mono' | 'unison' | 'poly' | 'chord';

/** POLY MODE options in the manual's order (synth.json "polyMode"). */
export const POLY_MODES: readonly PolyMode[] = ['mono', 'unison', 'poly', 'chord'];

export const VOICE_COUNT = 4;

export interface ChordSettings {
	/** Voices 2, 3 and 4 switched on. */
	on: readonly [boolean, boolean, boolean];
	/** Their key shifts in semitones (−12…12). */
	shift: readonly [number, number, number];
}

export type VoiceRole = 'key' | 'unison' | 'chord';

export interface Voice {
	note: number;
	velocity: number;
	on: number;
	off: number | null;
	role: VoiceRole;
}

export type NotePriority = 'last' | 'low';

interface Slot {
	span: NoteSpan;
	off: number | null;
}

/** Poly: replays note-ons and note-offs up to `now` across four voices. */
function polyVoices(notes: readonly NoteSpan[], now: number, releaseMs: number): (Voice | null)[] {
	type Event = { t: number; on: boolean; span: NoteSpan };
	const events: Event[] = [];
	for (const span of notes) {
		if (span.on > now) continue;
		events.push({ t: span.on, on: true, span });
		if (span.off !== null && span.off <= now) events.push({ t: span.off, on: false, span });
	}
	// Note-offs first at the same instant, so a re-struck note can reuse its voice.
	events.sort((a, b) => a.t - b.t || Number(a.on) - Number(b.on));

	const slots: (Slot | null)[] = Array.from({ length: VOICE_COUNT }, () => null);
	/** When voice `i` is (or became) free: never used = −∞, still held = +∞. */
	const freeAt = (i: number) => {
		const slot = slots[i];
		if (slot === null) return -Infinity;
		return slot.off === null ? Infinity : slot.off + releaseMs;
	};
	for (const event of events) {
		if (!event.on) {
			const i = slots.findIndex((s) => s?.span === event.span);
			if (i >= 0) slots[i] = { span: event.span, off: event.t };
			continue;
		}
		// The voice free longest; if none is free, steal one still releasing, else the oldest.
		let pick = -1;
		for (let i = 0; i < VOICE_COUNT; i++) {
			if (freeAt(i) <= event.t && (pick < 0 || freeAt(i) < freeAt(pick))) pick = i;
		}
		if (pick < 0) {
			for (let i = 0; i < VOICE_COUNT; i++) {
				const s = slots[i]!;
				const p = pick < 0 ? null : slots[pick]!;
				const sooner =
					!p ||
					(s.off !== null && (p.off === null || s.off < p.off)) ||
					(s.off === null && p.off === null && s.span.on < p.span.on);
				if (sooner) pick = i;
			}
		}
		slots[pick] = { span: event.span, off: null };
	}
	return slots.map((slot) => {
		if (!slot || (slot.off !== null && slot.off + releaseMs < now)) return null;
		const { span } = slot;
		return { note: span.note, velocity: span.velocity, on: span.on, off: slot.off, role: 'key' };
	});
}

/** The note a single-voice mode plays at `now`: a held one by priority, else the last released. */
export function activeNote(
	notes: readonly NoteSpan[],
	now: number,
	releaseMs: number,
	priority: NotePriority = 'last'
): NoteSpan | null {
	let held: NoteSpan | null = null;
	let released: NoteSpan | null = null;
	for (const span of notes) {
		if (span.on > now) continue;
		const down = span.off === null || span.off > now;
		if (down) {
			if (!held || (priority === 'last' ? span.on >= held.on : span.note < held.note)) {
				held = span;
			}
		} else if (span.off! + releaseMs >= now && (!released || span.off! >= released.off!)) {
			released = span;
		}
	}
	return held ?? released;
}

/**
 * The four voices at `now` (null = silent). `releaseMs` is how long a released note keeps its
 * voice (the envelope's release); `chord` matters in Chord mode only.
 */
export function allocateVoices(
	notes: readonly NoteSpan[],
	now: number,
	mode: PolyMode,
	releaseMs: number,
	chord: ChordSettings = { on: [false, false, false], shift: [0, 0, 0] },
	priority: NotePriority = 'last'
): (Voice | null)[] {
	if (mode === 'poly') return polyVoices(notes, now, releaseMs);
	const span = activeNote(notes, now, releaseMs, priority);
	const voices: (Voice | null)[] = [null, null, null, null];
	if (!span) return voices;
	const off = span.off !== null && span.off <= now ? span.off : null;
	const base: Voice = { note: span.note, velocity: span.velocity, on: span.on, off, role: 'key' };
	voices[0] = base;
	if (mode === 'unison') {
		for (let i = 1; i < VOICE_COUNT; i++) voices[i] = { ...base, role: 'unison' };
	} else if (mode === 'chord') {
		for (let i = 0; i < 3; i++) {
			if (!chord.on[i]) continue;
			const note = base.note + chord.shift[i];
			if (note >= 0 && note <= 127) voices[i + 1] = { ...base, note, role: 'chord' };
		}
	}
	return voices;
}
