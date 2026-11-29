/**
 * @file drills.ts
 * @description Scoring for the cycle drills of "Recreate this sound" (pure, no DOM), shared by the
 * drill panel and the unit tests.
 *
 * Score = timbre × pitch factor.
 * - Timbre (`timbreSimilarity`): the harmonic levels of one live cycle against the target's. Both
 *   cycles are resampled to one period first, so on its own it can't tell a D3 square from an A2
 *   square. That is the pitch factor's job.
 * - Pitch: the scope's detected fundamental against the drill's note, in cents. Within
 *   ±IN_TUNE_CENTS it costs nothing; the factor then falls linearly to WRONG_NOTE_FACTOR at
 *   ±WRONG_NOTE_CENTS, where the nearest note is another note, and stays there. So the right timbre
 *   on the wrong note scores half at best: never "Very close", never enough to mark a drill done.
 *   A reading one or two octaves under the note still counts as the note: with SUB OCT on −1 or −2
 *   oct the wave repeats at the sub oscillator's period, and that is what the detector reports. The
 *   timbre part compares the sub's harmonics too, so a missing or extra sub still costs points.
 *
 * Edge overshoot and ringing are left out of the score on purpose. They come from phase shifts
 * (AC coupling and the output stages of the S-1 or an audio interface tilt and peak a square's
 * edges) and from the top of the audio band (band-limiting rings near 20 kHz; the in-browser target
 * has its own spikes from its 20 kHz filter stages). Neither changes the harmonic levels up to about
 * 2.6 kHz that the timbre part compares, the ear hardly hears them in a held note, and no knob in
 * these drills sets them, so counting them would score the cable and the interface rather than the
 * sound. Both traces still show them: the drill panel draws the real capture, like the scope.
 *
 * What to hold and set comes from the S-1's own pitch rules (Owner's Manual v1.02), so the
 * instructions, the hints and the score all point at the same frequency:
 * - p. 13, [RANGE] knob: "When this is set to 8′, the pitch of the lowest C (keyboard pad [2]) is
 *   equivalent to middle C (MIDI note number: 60) on a piano (with Transpose set to "0")." RANGE
 *   steps in octaves from 64′ to 2′, and SHIFT + RANGE is FINE TUNE (±1 octave).
 * - p. 8: SHIFT + OCT− / OCT+ moves the keyboard pads −4 to +4 octaves.
 * - pp. 24–25 and 68: Transpose (SHIFT + STEP, the KEY TRANSPOSE button; menu trAn) moves "the
 *   sounds made by the sound generator" ±60 half steps, and is saved with each pattern.
 * - p. 69: master tune (tUnE) 433–448 Hz, 440.0 Hz by default.
 * So at 8′ a MIDI note sounds at concert pitch, while the white pads [1]–[16] play B3 C4 D4 … C6
 * at octave 0: pad 7, the A, is A4 (440 Hz), two octaves above the drills' A2.
 */
import { noteLabel, pcName } from '#lib/music/theory.js';
import { formatCents, formatHz, noteName, timbreSimilarity } from '#lib/visualizer/dsp.js';
import { liveCycle, type LiveScope } from '#lib/visualizer/scope.js';

/** Octaves each RANGE setting moves the oscillator from 8′ (manual p. 13). */
export const RANGE_OCTAVES = {
	'64′': -3,
	'32′': -2,
	'16′': -1,
	'8′': 0,
	'4′': 1,
	'2′': 2
} as const;
export type RangeSetting = keyof typeof RANGE_OCTAVES;
/** The RANGE the drills ask for: concert pitch. */
export const DRILL_RANGE: RangeSetting = '8′';

/** Semitones above the lowest C (pad [2]) of white pads [1]–[16]: B C D E F G A B C D E F G A B C. */
const WHITE_PAD_SEMITONES = [-1, 0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
/** The pads' octave setting goes from −4 to +4 (manual p. 8). */
const PAD_OCTAVES = 4;

/** MIDI note that white keyboard pad `pad` (1–16) plays with the pads' octave at `octave`. */
export function padNote(pad: number, octave = 0): number {
	return 60 + WHITE_PAD_SEMITONES[pad - 1] + 12 * octave;
}

/** The white pad and the pads' octave (nearest 0) that play MIDI `note`; null if no pad can. */
export function padFor(note: number): { pad: number; octave: number } | null {
	let found: { pad: number; octave: number } | null = null;
	for (let i = 0; i < WHITE_PAD_SEMITONES.length; i++) {
		const octave = (note - 60 - WHITE_PAD_SEMITONES[i]) / 12;
		if (!Number.isInteger(octave) || Math.abs(octave) > PAD_OCTAVES) continue;
		if (found === null || Math.abs(octave) < Math.abs(found.octave)) found = { pad: i + 1, octave };
	}
	return found;
}

/** What the S-1 sounds for MIDI `note` at `range` and `transpose` (FINE TUNE centred, 440 Hz tune). */
export function s1Frequency(note: number, range: RangeSetting = '8′', transpose = 0): number {
	return 440 * 2 ** ((note + transpose + 12 * RANGE_OCTAVES[range] - 69) / 12);
}

export interface DrillNote {
	/** The MIDI note the page sends (drills.json "note"). */
	midi: number;
	/** "A2", and its letter, "A". */
	name: string;
	letter: string;
	/** What the S-1 sounds for it at DRILL_RANGE with Transpose 0: the pitch the score checks. */
	hz: number;
	/** The white pad and the pads' octave that play the same note on the S-1 itself. */
	pad: { pad: number; octave: number } | null;
}

export function drillNote(midi: number): DrillNote {
	return {
		midi,
		name: noteLabel(midi),
		letter: pcName(midi),
		hz: s1Frequency(midi, DRILL_RANGE, 0),
		pad: padFor(midi)
	};
}

/** "+2", "−2", "0" (with a true minus sign). */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/** The keys that take the pads' octave from 0 to `octave` (manual p. 8; both together reset it). */
export const octaveKeys = (octave: number) =>
	octave < 0 ? 'SHIFT + OCT−' : octave > 0 ? 'SHIFT + OCT+' : 'SHIFT + OCT− and OCT+ together';

/** What to hold and set so the S-1 plays the drill's note, as the cycle drills show it. */
export function setupText(note: DrillNote): string {
	const pad = note.pad
		? `, or hold pad ${note.pad.pad} on the S-1 with the pads’ octave at ${signed(note.pad.octave)} (${octaveKeys(note.pad.octave)})`
		: '';
	const atZero = note.pad && note.pad.octave !== 0 ? padNote(note.pad.pad, 0) : null;
	const why =
		atZero === null
			? ''
			: ` At octave 0, pad ${note.pad?.pad} plays ${noteLabel(atZero)} (${formatHz(s1Frequency(atZero))}).`;
	return (
		`Play ${note.name} (${formatHz(note.hz)}): RANGE ${DRILL_RANGE}, KEY TRANSPOSE (SHIFT + STEP) at 0 ` +
		`and FINE TUNE (SHIFT + RANGE) centred, then press Hold ${note.name} on S-1 here${pad}. ` +
		`KEY TRANSPOSE is saved with each pattern, so check it after switching patterns.${why}`
	);
}

/** Within this many cents of the note, the pitch costs nothing. */
export const IN_TUNE_CENTS = 20;
/** From this many cents off, the nearest note is another note: a wrong note. */
export const WRONG_NOTE_CENTS = 50;
/** What a wrong note multiplies the score by. */
export const WRONG_NOTE_FACTOR = 0.5;
/** Average harmonic-level difference (dB) at which the timbre part reaches 0. */
export const TIMBRE_SPAN_DB = 24;
/** Readings this many octaves under the note count as the note (SUB OCT −1 oct, −2 oct). */
const SUB_OCTAVES = [0, 1, 2];

export type PitchStatus = 'in-tune' | 'out-of-tune' | 'wrong-note';

export interface PitchCheck {
	/** The fundamental the scope detected (Hz) and its nearest note, as the scope's readout shows. */
	frequency: number;
	note: string;
	/**
	 * Cents from the drill's note (positive = sharp). For a sub-octave reading, measured from the
	 * octave above it; for a wrong note, from the reading itself.
	 */
	cents: number;
	/** 1 or 2 when the reading is the note's sub oscillator, one or two octaves down; else 0. */
	subOctaves: number;
	status: PitchStatus;
	/** What the score is multiplied by: 1 in tune, down to WRONG_NOTE_FACTOR. */
	factor: number;
}

/** Score multiplier for a pitch `cents` away from the note. */
export function pitchFactor(cents: number): number {
	const off = Math.abs(cents);
	if (off <= IN_TUNE_CENTS) return 1;
	if (off >= WRONG_NOTE_CENTS) return WRONG_NOTE_FACTOR;
	const t = (off - IN_TUNE_CENTS) / (WRONG_NOTE_CENTS - IN_TUNE_CENTS);
	return 1 - t * (1 - WRONG_NOTE_FACTOR);
}

/** Compares a detected fundamental with the drill's note (`noteHz`). */
export function checkPitch(frequency: number, noteHz: number): PitchCheck {
	const centsFrom = (octavesUp: number) => 1200 * Math.log2((frequency * 2 ** octavesUp) / noteHz);
	let best = 0;
	for (const k of SUB_OCTAVES) if (Math.abs(centsFrom(k)) < Math.abs(centsFrom(best))) best = k;
	// Rounded to a millionth of a cent so the thresholds stay inclusive despite float error.
	const off = Math.round(Math.abs(centsFrom(best)) * 1e6) / 1e6;
	const status: PitchStatus =
		off <= IN_TUNE_CENTS ? 'in-tune' : off < WRONG_NOTE_CENTS ? 'out-of-tune' : 'wrong-note';
	const wrong = status === 'wrong-note';
	return {
		frequency,
		note: noteName(frequency).name,
		cents: centsFrom(wrong ? 0 : best),
		subOctaves: wrong ? 0 : best,
		status,
		factor: pitchFactor(off)
	};
}

const octavesText = (n: number) => (n === 1 ? 'an octave' : `${n} octaves`);

/** "5 semitones above", "an octave and 7 semitones below". */
function interval(semitones: number): string {
	const n = Math.abs(semitones);
	const parts: string[] = [];
	if (n >= 12) parts.push(octavesText(Math.floor(n / 12)));
	if (n % 12) parts.push(`${n % 12} ${n % 12 === 1 ? 'semitone' : 'semitones'}`);
	return `${parts.join(' and ')} ${semitones > 0 ? 'above' : 'below'}`;
}

/** What the drill panel says about the pitch: the detected note, and what to change when it's off. */
export function pitchHint(check: PitchCheck, note: DrillNote): string {
	const target = `${note.name} (${formatHz(note.hz)})`;
	const reading = `${check.note} ${formatHz(check.frequency)}`;
	if (check.status === 'wrong-note') {
		const semitones = Math.sign(check.cents) * Math.max(1, Math.round(Math.abs(check.cents) / 100));
		// Split the error into a different note name (−5…+6 semitones) and whole octaves.
		const pitchClass = ((semitones % 12) + 12) % 12;
		const nameShift = pitchClass > 6 ? pitchClass - 12 : pitchClass;
		const octaves = (semitones - nameShift) / 12;
		const parts = [
			`Wrong note: you’re on ${check.note} (${formatHz(check.frequency)}), ${interval(semitones)} ` +
				`the target ${target}. A wrong note halves the score.`
		];
		if (nameShift !== 0) {
			const pad = note.pad
				? `, or pad ${note.pad.pad} with the pads’ octave at ${signed(note.pad.octave)}`
				: '';
			parts.push(
				`${check.note.replace(/-?\d+$/, '')} isn’t ${note.letter}: hold ${note.name} (Hold ` +
					`${note.name} on S-1 here${pad}), with KEY TRANSPOSE (SHIFT + STEP) at 0 and FINE TUNE ` +
					`(SHIFT + RANGE) centred.`
			);
		}
		if (octaves !== 0) {
			const off = `${octavesText(Math.abs(octaves))} too ${octaves > 0 ? 'high' : 'low'}`;
			const pads = note.pad
				? ` and, on the S-1’s pads, the octave at ${signed(note.pad.octave)} (SHIFT + OCT−/OCT+)`
				: '';
			parts.push(
				nameShift !== 0
					? `It’s also ${off}: RANGE at ${DRILL_RANGE}.`
					: `Right note, ${off}: RANGE at ${DRILL_RANGE}${pads}.`
			);
		}
		return parts.join(' ');
	}
	const sub =
		check.subOctaves > 0
			? ` The scope reads ${reading}, ${octavesText(check.subOctaves)} under ${note.name}: the ` +
				`sub oscillator, or RANGE set below ${DRILL_RANGE}.`
			: '';
	if (check.status === 'out-of-tune') {
		return (
			`Out of tune: ${formatCents(check.cents)} from ${note.name} (in tune is within ` +
			`±${IN_TUNE_CENTS}¢), which costs part of the score. Check FINE TUNE (SHIFT + RANGE) and ` +
			`the master tune (tUnE in the menu, 440.0 Hz by default).${sub}`
		);
	}
	return sub ? `On the note.${sub}` : `On the note: ${reading} ${formatCents(check.cents)}.`;
}

export interface TargetCycle {
	/** One target cycle (`resampleCycle` output). */
	cycle: Float32Array;
	/** Its fundamental (Hz): an octave under the note when the target has the sub oscillator up. */
	cycleHz: number;
}

export interface CycleScore {
	/** timbre × pitch.factor, 0–1. */
	score: number;
	/** Harmonic-level match before the pitch factor, 0–1. */
	timbre: number;
	pitch: PitchCheck;
}

/** Scores what the scope locked onto (`live`) against a target cycle and the drill's note. */
export function scoreCycleDrill(target: TargetCycle, live: LiveScope, noteHz: number): CycleScore {
	const timbre = timbreSimilarity(target.cycle, target.cycleHz, liveCycle(live), live.frequency, {
		spanDb: TIMBRE_SPAN_DB
	});
	const pitch = checkPitch(live.frequency, noteHz);
	return { score: timbre * pitch.factor, timbre, pitch };
}

/** The word under the score. A wrong note says so, whatever the number. */
export function verdict(score: number, pitch: PitchStatus | null = null): string {
	if (pitch === 'wrong-note') return 'Wrong note';
	if (score >= 0.92) return 'Spot on!';
	if (score >= 0.8) return 'Very close';
	if (score >= 0.6) return 'Getting warmer';
	return 'Keep tweaking';
}
