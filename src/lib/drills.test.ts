import { describe, expect, it } from 'vitest';
import drillData from '#lib/data/drills.json';
import {
	checkPitch,
	DRILL_RANGE,
	drillNote,
	IN_TUNE_CENTS,
	octaveKeys,
	padFor,
	padNote,
	pitchFactor,
	pitchHint,
	s1Frequency,
	scoreCycleDrill,
	setupText,
	verdict,
	WRONG_NOTE_CENTS,
	WRONG_NOTE_FACTOR
} from '#lib/drills.js';
import {
	A2,
	D3,
	highpass,
	hollowSquareTarget,
	lowpass,
	noteHz,
	scopeBuffer,
	scopeFrame,
	square
} from '#lib/testing/signals.js';

const target = hollowSquareTarget();
const note = drillNote(drillData.note);
const detune = (hz: number, cents: number) => hz * 2 ** (cents / 1200);
const ringing = (x: Float32Array) => lowpass(x, 8000, 3); // edge overshoot + ringing near 8 kHz
const acCoupled = (x: Float32Array) => highpass(x, 20); // tilted tops

/** What the scope locks onto for a square at `frequency`, peaking at `dbfs`. */
function liveSquare(frequency: number, dbfs = -12, shape = (x: Float32Array) => x) {
	const { live } = scopeFrame(scopeBuffer(shape(square(frequency)), dbfs));
	if (!live) throw new Error('the scope did not lock');
	return live;
}

describe('cycle drill score', () => {
	it('does not give a 146.8 Hz square 100% against the A2 target: it is a wrong note', () => {
		const result = scoreCycleDrill(target, liveSquare(D3), A2);
		// The shape matches, which is how the old score reached 100%; the pitch doesn't.
		expect(result.timbre).toBeGreaterThan(0.95);
		expect(Math.round(result.score * 100)).toBeLessThan(100);
		expect(result.score).toBeLessThanOrEqual(WRONG_NOTE_FACTOR);
		expect(result.pitch.status).toBe('wrong-note');
		expect(result.pitch.note).toBe('D3');
		expect(verdict(result.score, result.pitch.status)).toBe('Wrong note');
		expect(pitchHint(result.pitch, note)).toMatch(
			/^Wrong note: you’re on D3 \(146\.8 Hz\), 5 semitones above the target A2 \(110\.0 Hz\)\./
		);
		expect(pitchHint(result.pitch, note)).toContain('FINE TUNE (SHIFT + RANGE)');
	});

	it('scores the same square on A2 Spot on', () => {
		const result = scoreCycleDrill(target, liveSquare(A2), A2);
		expect(result.pitch.status).toBe('in-tune');
		expect(result.pitch.factor).toBe(1);
		expect(result.score).toBeGreaterThanOrEqual(0.92);
		expect(verdict(result.score, result.pitch.status)).toBe('Spot on!');
		expect(pitchHint(result.pitch, note)).toBe('On the note: A2 110.0 Hz +0¢.');
	});

	it('gives the same score at any input level', () => {
		for (const frequency of [A2, D3]) {
			const scores = [-50, -30, -10, -1].map(
				(dbfs) => scoreCycleDrill(target, liveSquare(frequency, dbfs), A2).score
			);
			for (const score of scores) expect(score).toBeCloseTo(scores[0], 4);
		}
	});

	it('leaves edge overshoot, ringing and AC coupling out of the score on purpose', () => {
		for (const shape of [ringing, acCoupled]) {
			const result = scoreCycleDrill(target, liveSquare(A2, -12, shape), A2);
			expect(result.score).toBeGreaterThanOrEqual(0.92);
			expect(verdict(result.score, result.pitch.status)).toBe('Spot on!');
		}
	});

	it('still draws the overshoot: the published capture keeps the spikes', () => {
		const live = liveSquare(A2, -12, ringing);
		let peak = 0;
		for (const v of live.samples) peak = Math.max(peak, Math.abs(v));
		// The middle of the high half-cycle, well clear of the edges.
		const top: number[] = [];
		for (let t = 0.2; t <= 0.3; t += 0.01)
			top.push(live.samples[Math.round(live.start + t * live.period)]);
		top.sort((a, b) => a - b);
		expect(peak / top[Math.floor(top.length / 2)]).toBeGreaterThan(1.3);
	});

	it('halves a perfect timbre on the wrong note, and costs part of it slightly out of tune', () => {
		const inTune = scoreCycleDrill(target, liveSquare(A2), A2);
		const sharp = scoreCycleDrill(target, liveSquare(detune(A2, 35)), A2);
		expect(sharp.pitch.status).toBe('out-of-tune');
		expect(sharp.pitch.factor).toBeGreaterThan(0.73);
		expect(sharp.pitch.factor).toBeLessThan(0.77);
		expect(sharp.score).toBe(sharp.timbre * sharp.pitch.factor);
		expect(sharp.score).toBeLessThan(inTune.score);
		const wrong = scoreCycleDrill(target, liveSquare(D3), A2);
		expect(wrong.score).toBeCloseTo(wrong.timbre * WRONG_NOTE_FACTOR, 6);
	});
});

describe('pitch check', () => {
	it(`counts ±${IN_TUNE_CENTS}¢ as in tune`, () => {
		for (const cents of [-IN_TUNE_CENTS, -5, 0, 10, IN_TUNE_CENTS]) {
			const check = checkPitch(detune(A2, cents), A2);
			expect(check.status).toBe('in-tune');
			expect(check.factor).toBe(1);
			expect(check.cents).toBeCloseTo(cents, 6);
		}
	});

	it(`lowers the factor linearly between ${IN_TUNE_CENTS}¢ and ${WRONG_NOTE_CENTS}¢`, () => {
		const check = checkPitch(detune(A2, 35), A2);
		expect(check.status).toBe('out-of-tune');
		expect(check.factor).toBeCloseTo(0.75, 6);
		expect(pitchFactor(-35)).toBeCloseTo(0.75, 6);
		expect(pitchHint(check, note)).toMatch(
			/^Out of tune: \+35¢ from A2 \(in tune is within ±20¢\)/
		);
	});

	it(`calls ${WRONG_NOTE_CENTS}¢ or more a wrong note and halves the score`, () => {
		expect(checkPitch(detune(A2, -WRONG_NOTE_CENTS), A2).status).toBe('wrong-note');
		expect(checkPitch(detune(A2, 49), A2).status).toBe('out-of-tune');
		for (const cents of [WRONG_NOTE_CENTS, 100, 500, 1200]) {
			expect(pitchFactor(cents)).toBe(WRONG_NOTE_FACTOR);
		}
	});

	it('counts a reading one or two octaves down (the sub oscillator) as the note', () => {
		for (const [frequency, octaves] of [
			[A2 / 2, 1],
			[A2 / 4, 2]
		]) {
			const check = checkPitch(frequency, A2);
			expect(check.status).toBe('in-tune');
			expect(check.subOctaves).toBe(octaves);
			expect(pitchHint(check, note)).toContain('the sub oscillator, or RANGE set below 8′');
		}
	});

	it('calls an octave up a wrong note', () => {
		const check = checkPitch(2 * A2, A2);
		expect(check.status).toBe('wrong-note');
		expect(check.note).toBe('A3');
		expect(pitchHint(check, note)).toContain('an octave above the target A2');
	});

	it('names how far below the target a lower note is', () => {
		const check = checkPitch(noteHz(43), A2);
		expect(check.note).toBe('G2');
		expect(pitchHint(check, note)).toContain('2 semitones below the target A2');
	});
});

// Owner's Manual v1.02, p. 13: "When this is set to 8′, the pitch of the lowest C (keyboard pad
// [2]) is equivalent to middle C (MIDI note number: 60) on a piano (with Transpose set to "0")."
describe('the S-1’s pitch rules and what the drills ask you to set', () => {
	it('plays a MIDI note at concert pitch at 8′, and RANGE moves it in octaves', () => {
		expect(s1Frequency(60)).toBeCloseTo(261.63, 2);
		expect(s1Frequency(69, '8′')).toBe(440);
		expect(s1Frequency(45, '16′')).toBeCloseTo(55, 9);
		expect(s1Frequency(45, '4′')).toBeCloseTo(220, 9);
	});

	it('lays the white pads out from B below the lowest C: pad 2 is middle C, pad 7 is A4', () => {
		expect(padNote(2)).toBe(60);
		expect(padNote(1)).toBe(59);
		expect(padNote(7)).toBe(69);
		expect(padNote(16)).toBe(84);
		expect(padNote(7, -2)).toBe(45);
		expect(padFor(45)).toEqual({ pad: 7, octave: -2 });
		expect(padFor(46)).toBeNull(); // A♯ is a black key
		// A6 is reached from the upper A with the octave up one, which needs OCT+.
		expect(padFor(93)).toEqual({ pad: 14, octave: 1 });
		expect(octaveKeys(1)).toBe('SHIFT + OCT+');
		expect(octaveKeys(-2)).toBe('SHIFT + OCT−');
	});

	it('asks for exactly what plays the scored note, from the page or from the pads', () => {
		expect(note).toMatchObject({ midi: 45, name: 'A2', letter: 'A', pad: { pad: 7, octave: -2 } });
		expect(note.hz).toBeCloseTo(110, 9);
		const fromPage = s1Frequency(note.midi, DRILL_RANGE, 0);
		const fromPads = s1Frequency(padNote(note.pad!.pad, note.pad!.octave), DRILL_RANGE, 0);
		for (const hz of [fromPage, fromPads]) {
			expect(checkPitch(hz, note.hz)).toMatchObject({ status: 'in-tune', subOctaves: 0 });
		}
		const text = setupText(note);
		expect(text).toBe(
			'Play A2 (110.0 Hz): RANGE 8′, KEY TRANSPOSE (SHIFT + STEP) at 0 and FINE TUNE (SHIFT + RANGE) ' +
				'centred, then press Hold A2 on S-1 here, or hold pad 7 on the S-1 with the pads’ octave ' +
				'at −2 (SHIFT + OCT−). KEY TRANSPOSE is saved with each pattern, so check it after ' +
				'switching patterns. At octave 0, pad 7 plays A4 (440.0 Hz).'
		);
	});

	it('explains the issue’s readings and says what to change', () => {
		// The page's A2 with KEY TRANSPOSE at +5: D3 at 8′ (the issue) and D1 at 32′ (the follow-up).
		expect(s1Frequency(45, '8′', 5)).toBeCloseTo(146.83, 2);
		expect(s1Frequency(45, '32′', 5)).toBeCloseTo(36.71, 2);
		const d3 = pitchHint(checkPitch(s1Frequency(45, '8′', 5), note.hz), note);
		expect(d3).toContain('D isn’t A: hold A2');
		expect(d3).toContain('KEY TRANSPOSE (SHIFT + STEP) at 0');
		expect(d3).not.toContain('octaves too');
		const d1 = pitchHint(checkPitch(s1Frequency(45, '32′', 5), note.hz), note);
		expect(d1).toMatch(
			/^Wrong note: you’re on D1 \(36\.7 Hz\), an octave and 7 semitones below the target A2/
		);
		expect(d1).toContain('D isn’t A');
		expect(d1).toContain('It’s also 2 octaves too low: RANGE at 8′.');
		// Pad 7 at 8′ with the pads at octave 0 is A4, "very high": the right note, two octaves up.
		const a4 = checkPitch(s1Frequency(padNote(7, 0), '8′'), note.hz);
		expect(a4).toMatchObject({ status: 'wrong-note', note: 'A4' });
		expect(pitchHint(a4, note)).toContain(
			'Right note, 2 octaves too high: RANGE at 8′ and, on the S-1’s pads, the octave at −2'
		);
	});
});
