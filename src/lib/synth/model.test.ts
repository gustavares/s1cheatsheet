import { describe, expect, it } from 'vitest';
import { paramsFromValues } from '#lib/synth/voice.js';
import { choiceValue } from './params.js';
import {
	MANUAL_CHOP,
	MANUAL_FORM,
	chopGain,
	delayModel,
	delayTaps,
	drawValue,
	envelopeAxis,
	envelopeCutoff,
	envelopeLevel,
	envelopeModel,
	envelopeShape,
	envelopeStage,
	envelopeX,
	filterModel,
	filterResponseDb,
	lfoRate,
	lfoValue,
	lfoWaveOf,
	LFO_WAVES,
	mixCycles,
	modulatedCutoff,
	oscCycle,
	oscModel,
	oscSourceAt,
	type OscModel
} from './model.js';

describe('the filter model', () => {
	const flat = filterModel({ 74: 64, 71: 0 });

	it('is the stand-in voice’s cutoff (20 Hz × 1000^(FREQ/127))', () => {
		expect(flat.cutoff).toBeCloseTo(paramsFromValues({ '74': 64, '71': 0 }).cutoff, 9);
		expect(filterModel({ 74: 0 }).cutoff).toBeCloseTo(20, 6);
		expect(filterModel({ 74: 127 }).cutoff).toBeCloseTo(20000, 3);
	});

	it('passes the lows and falls about 24 dB per octave above the cutoff', () => {
		// Well below Nyquist, where the digital biquads behave like the analog 4-pole they model.
		const fc = 250;
		expect(Math.abs(filterResponseDb(25, fc, 0.7))).toBeLessThan(0.3);
		const slope = filterResponseDb(1000, fc, 0.7) - filterResponseDb(2000, fc, 0.7);
		expect(slope).toBeGreaterThan(22);
		expect(slope).toBeLessThan(26);
	});

	it('peaks at the cutoff as RESO rises (the stand-in’s Q in dB)', () => {
		const q = filterModel({ 74: 64, 71: 127 }).qDb;
		expect(q).toBeCloseTo(17.7, 1);
		const fc = 1000;
		expect(filterResponseDb(fc, fc, q)).toBeGreaterThan(17);
		expect(filterResponseDb(fc, fc, q)).toBeGreaterThan(filterResponseDb(fc * 0.5, fc, q) + 10);
		expect(filterModel({ 71: 127 }).selfOscillating).toBe(true);
		expect(filterModel({ 71: 64 }).selfOscillating).toBe(false);
	});

	it('sweeps the cutoff with the envelope exactly as voice.ts schedules it', () => {
		// FREQ 40, ENV full, SUSTAIN 0: a big sweep, as in a plucked bass.
		const values = { 74: 40, 24: 127, 73: 30, 75: 70, 30: 0, 72: 60 };
		const m = filterModel(values);
		const e = envelopeModel(values);
		const base = m.cutoff;
		const peak = base * 2 ** m.envOctaves;
		const held = base * 2 ** (m.envOctaves * e.sustain);
		expect(envelopeCutoff(m, e, 0, null)).toBeCloseTo(base, 6);
		// linearRampToValueAtTime(peak, attack): linear in Hz.
		expect(envelopeCutoff(m, e, e.attack / 2, null)).toBeCloseTo(base + (peak - base) / 2, 6);
		expect(envelopeCutoff(m, e, e.attack, null)).toBeCloseTo(peak, 6);
		// setTargetAtTime(held, attack, decay / 3).
		const t = e.attack + e.decay / 3;
		expect(envelopeCutoff(m, e, t, null)).toBeCloseTo(held + (peak - held) * Math.exp(-1), 4);
		// setTargetAtTime(base, max(gate, attack), release / 3) from wherever it had got to.
		const gate = e.attack + e.decay;
		const atGate = envelopeCutoff(m, e, gate, null);
		const r = gate + e.release / 3;
		expect(envelopeCutoff(m, e, r, gate)).toBeCloseTo(base + (atGate - base) * Math.exp(-1), 4);
		// No envelope depth: the cutoff stays put.
		const flat = filterModel({ 74: 40 });
		expect(envelopeCutoff(flat, e, e.attack, null)).toBe(flat.cutoff);
	});

	it('adds the LFO and the keyboard as octaves on top (the page’s model)', () => {
		const m = filterModel({ 74: 30, 25: 127, 26: 127 });
		// KYBD 255 (CC 127): an octave up the keyboard is an octave up the cutoff.
		expect(modulatedCutoff(m, m.cutoff, 0, 12) / m.cutoff).toBeCloseTo(2, 6);
		expect(modulatedCutoff(m, m.cutoff, 1, 0) / m.cutoff).toBeCloseTo(4, 6);
		expect(modulatedCutoff(filterModel({ 74: 30 }), m.cutoff, 1, 12)).toBeCloseTo(m.cutoff, 6);
		// Never past the top of the audio band.
		expect(modulatedCutoff(m, 20000, 1, 24)).toBe(24000);
	});
});

describe('the envelope model', () => {
	const e = envelopeModel({ 73: 40, 75: 60, 30: 64, 72: 50 });

	it('ramps to the peak, decays to the sustain level and releases to zero', () => {
		expect(envelopeLevel(e, 0, null)).toBe(0);
		expect(envelopeLevel(e, e.attack / 2, null)).toBeCloseTo(0.5, 6);
		expect(envelopeLevel(e, e.attack, null)).toBeCloseTo(1, 6);
		expect(envelopeLevel(e, e.attack + e.decay * 3, null)).toBeCloseTo(e.sustain, 3);
		const gate = e.attack + e.decay * 3;
		expect(envelopeLevel(e, gate + e.release * 3, gate)).toBeLessThan(0.001);
	});

	it('matches voice.ts: decay and release are setTargetAtTime with time constants D/3 and R/3', () => {
		const t = e.attack + e.decay / 3;
		expect(envelopeLevel(e, t, null)).toBeCloseTo(e.sustain + (1 - e.sustain) * Math.exp(-1), 9);
	});

	it('finishes the attack before releasing a note let go early', () => {
		const gate = e.attack / 4;
		expect(envelopeLevel(e, e.attack, gate)).toBeCloseTo(1, 6);
		expect(envelopeStage(e, e.attack / 2, gate)).toBe('attack');
		expect(envelopeStage(e, e.attack * 1.01, gate)).toBe('release');
	});

	it('keeps its shape when DECAY moves with SUSTAIN at maximum (manual p.19)', () => {
		const a = envelopeModel({ 73: 20, 75: 10, 30: 127, 72: 50 });
		const b = envelopeModel({ 73: 20, 75: 120, 30: 127, 72: 50 });
		for (const t of [0.01, 0.1, 0.5, 2]) {
			expect(envelopeLevel(a, t, null)).toBeCloseTo(envelopeLevel(b, t, null), 9);
		}
	});

	it('lays out onset, hold and release so each is readable, in order', () => {
		for (const values of [
			{ 73: 0, 75: 0, 72: 127 },
			{ 73: 127, 75: 127, 72: 0 },
			{ 73: 64, 75: 64, 72: 64 }
		]) {
			const env = envelopeModel({ 30: 64, ...values });
			const axis = envelopeAxis(env);
			const { onset, hold, release } = axis.widths;
			expect(onset + hold + release).toBeCloseTo(1, 9);
			expect(Math.min(onset, release)).toBeGreaterThanOrEqual(0.22 - 1e-9);
			let prev = -1;
			const gate = axis.onset + axis.hold;
			for (let t = 0; t < gate + axis.release; t += (gate + axis.release) / 200) {
				const x = envelopeX(axis, env, t, gate);
				expect(x).toBeGreaterThanOrEqual(prev - 1e-9);
				expect(x).toBeLessThanOrEqual(1 + 1e-9);
				prev = x;
			}
			const shape = envelopeShape(env, axis);
			expect(shape[0]).toBe(0);
			expect(shape[shape.length - 2]).toBeCloseTo(1, 9);
		}
	});
});

describe('the LFO', () => {
	it('decodes WAVE FORM in the manual’s order', () => {
		expect([0, 30, 50, 70, 95, 127].map(lfoWaveOf)).toEqual([...LFO_WAVES]);
	});

	it('draws each shape between −1 and 1, repeating every cycle', () => {
		expect(lfoValue('saw', 0)).toBe(-1);
		expect(lfoValue('saw', 0.75)).toBeCloseTo(0.5, 9);
		expect(lfoValue('inverse', 0.25)).toBeCloseTo(0.5, 9);
		expect(lfoValue('triangle', 0.5)).toBe(1);
		expect(lfoValue('square', 0.25)).toBe(1);
		expect(lfoValue('square', 0.75)).toBe(-1);
		for (const wave of LFO_WAVES) {
			for (let p = 0.0005; p < 3; p += 0.013) {
				const v = lfoValue(wave, p);
				expect(v).toBeGreaterThanOrEqual(-1);
				expect(v).toBeLessThanOrEqual(1);
				if (wave !== 'random' && wave !== 'noise') {
					expect(lfoValue(wave, p + 1)).toBeCloseTo(v, 9);
				}
			}
		}
	});

	it('holds one random value per cycle (RND)', () => {
		expect(lfoValue('random', 2.1)).toBe(lfoValue('random', 2.9));
		expect(lfoValue('random', 2.1)).not.toBe(lfoValue('random', 3.1));
	});

	it('runs at the note length times the clock tempo when synced', () => {
		const sync = { 106: 127 };
		// RATE fully clockwise is the shortest length (128th note): 32 per beat.
		expect(lfoRate({ ...sync, 3: 127 }, 120)).toMatchObject({ code: '128', basis: 'synced' });
		expect(lfoRate({ ...sync, 3: 127 }, 120).hz).toBeCloseTo(64, 6);
		const quarter = lfoRate({ ...sync, 3: choiceValue(15, 31) }, 90);
		expect(quarter.code).toBe('1_4');
		expect(quarter.hz).toBeCloseTo(1.5, 9);
		expect(lfoRate({ ...sync, 3: choiceValue(15, 31) }, null).basis).toBe('synced-assumed');
	});

	it('marks a free-running rate as illustrative, with the S-1’s own 0–255 value', () => {
		const rate = lfoRate({ 3: 127 }, 120);
		expect(rate.basis).toBe('illustrative');
		expect(rate.display).toBe('≈r255');
		expect(lfoRate({ 3: 127, 79: 127 }, null).hz).toBeGreaterThan(rate.hz);
	});
});

describe('the oscillator model (manual pp. 14, 29–31)', () => {
	const base = (values: Record<number, number>, chop = MANUAL_CHOP): OscModel =>
		oscModel({ 19: 127, 20: 0, 21: 0, 23: 0, ...values }, MANUAL_FORM, chop);

	it('draws a square, narrowing with PULSE WIDTH only while PWM SRC is manual', () => {
		const manual = base({ 16: choiceValue(1, 3), 15: 127 });
		expect(manual.duty).toBeCloseTo(0.05, 9);
		expect(base({ 16: choiceValue(2, 3), 15: 127 }).duty).toBe(0.5);
		expect(oscSourceAt(base({}), 'square', 0.25)).toBe(1);
		expect(oscSourceAt(base({}), 'square', 0.75)).toBe(-1);
	});

	it('puts the sub an octave or two down, so the mix repeats over 2 or 4 cycles', () => {
		const sub1 = base({ 21: 127, 22: choiceValue(2, 3) });
		expect(mixCycles(sub1)).toBe(2);
		expect(oscSourceAt(sub1, 'sub', 0.5)).toBe(1);
		expect(oscSourceAt(sub1, 'sub', 1.5)).toBe(-1);
		const sub2a = base({ 21: 127, 22: 0 });
		expect(mixCycles(sub2a)).toBe(4);
		// −2 oct asymmetrical: a narrow pulse.
		expect(oscSourceAt(sub2a, 'sub', 0.5)).toBe(1);
		expect(oscSourceAt(sub2a, 'sub', 1.5)).toBe(-1);
	});

	it('steps through the form with OSC DRAW STEP and joins the steps with SLOPE', () => {
		const step = base({ 107: choiceValue(1, 3) });
		for (let i = 0; i < 16; i++) {
			expect(drawValue(step, (i + 0.5) / 16)).toBeCloseTo(MANUAL_FORM[i] / 100, 9);
		}
		const slope = base({ 107: choiceValue(2, 3) });
		expect(drawValue(slope, 8.5 / 16)).toBeCloseTo((100 + 75) / 2 / 100, 9);
		// The square knob sets the level of the drawn wave; PWM doesn't apply (p.29).
		expect(oscSourceAt(step, 'square', 8.5 / 16)).toBeCloseTo(1, 9);
	});

	it('repeats the form from both sides with MULTIPLY, as in the p.30 figures', () => {
		const step = base({ 107: choiceValue(1, 3) });
		// 1.0: one form per cycle, its peak (step 9) in the middle.
		expect(drawValue(step, 0.5)).toBeCloseTo(MANUAL_FORM[8] / 100, 9);
		expect(drawValue(step, 0.01)).toBeCloseTo(MANUAL_FORM[0] / 100, 9);
		// 2.0: two whole forms, peaks at the start and the middle of the cycle.
		const twice = { ...step, multiply: 2 };
		expect(drawValue(twice, 0.001)).toBeCloseTo(1, 9);
		expect(drawValue(twice, 0.501)).toBeCloseTo(1, 9);
		expect(drawValue(twice, 0.251)).toBeCloseTo(-1, 9);
		// 1.5: a whole form in the middle; at the cycle's edges only the form's ends play,
		// so the side copies peak at half height (the figure's smaller side peaks).
		const half = { ...step, multiply: 1.5 };
		expect(drawValue(half, 0.5)).toBeCloseTo(1, 9);
		expect(drawValue(half, 0.001)).toBeCloseTo(MANUAL_FORM[12] / 100, 9);
		let side = -Infinity;
		for (let p = 0; p < 0.16; p += 0.002) side = Math.max(side, drawValue(half, p));
		expect(side).toBeCloseTo(0, 9);
	});

	it('mutes chopped steps at OVERTONE 100 and flips them at 200 (p.31)', () => {
		const chop = { ...MANUAL_CHOP, square: Array.from({ length: 16 }, (_, i) => i !== 11) };
		const at100 = { ...base({}, chop), overtone: 100 };
		const at200 = { ...base({}, chop), overtone: 200 };
		const inStep12 = 11.5 / 16;
		expect(oscSourceAt(at100, 'square', inStep12)).toBeCloseTo(0, 9);
		expect(oscSourceAt(at200, 'square', inStep12)).toBeCloseTo(1, 9);
		expect(oscSourceAt({ ...at100, overtone: 0 }, 'square', inStep12)).toBe(-1);
		expect(chopGain(at100, 'square', 0.05)).toBe(1);
	});

	it('repeats the chop pattern COMB times per cycle', () => {
		const chop = { ...MANUAL_CHOP, square: Array.from({ length: 16 }, (_, i) => i !== 11) };
		const m = { ...base({}, chop), overtone: 100, comb: 2 };
		expect(chopGain(m, 'square', 11.5 / 32)).toBe(0);
		expect(chopGain(m, 'square', 0.5 + 11.5 / 32)).toBe(0);
		expect(chopGain(m, 'square', 11.5 / 16)).toBe(1);
	});

	it('chops the sub on the oscillator’s own cycle (twice per −1 oct wavelength)', () => {
		const chop = { ...MANUAL_CHOP, sub: Array.from({ length: 16 }, (_, i) => i !== 2) };
		const m = { ...base({ 21: 127, 22: choiceValue(2, 3) }, chop), overtone: 100 };
		expect(oscSourceAt(m, 'sub', 2.5 / 16)).toBeCloseTo(0, 12);
		expect(oscSourceAt(m, 'sub', 1 + 2.5 / 16)).toBeCloseTo(0, 12);
		expect(Math.abs(oscSourceAt(m, 'sub', 1 + 4.5 / 16))).toBe(1);
	});

	it('mixes the sources at their levels', () => {
		const m = base({ 19: 0, 20: 127 });
		const cycle = oscCycle(m, null, 1, 64);
		expect(cycle[0]).toBeCloseTo(-1, 9);
		expect(cycle[48]).toBeCloseTo(0.5, 9);
		expect(oscCycle(base({ 19: 0, 20: 0 }), null, 1, 16).every((v) => v === 0)).toBe(true);
	});
});

describe('the delay model', () => {
	it('repeats every DELAY TIME, each repeat quieter by the feedback you set', () => {
		const m = delayModel({ 92: 127, 90: 127 }, 128, false, null);
		expect(m.ms).toBe(740);
		const taps = delayTaps(m, 4000);
		expect(taps.map((t) => t.ms)).toEqual([740, 1480, 2220, 2960, 3700]);
		expect(taps[1].gain / taps[0].gain).toBeCloseTo(128 / 255, 9);
	});

	it('times a synced delay as a note length at the clock tempo', () => {
		const eighth = delayModel({ 92: 100, 90: choiceValue(12, 16) }, 0, true, 120);
		expect(eighth.display).toBe('1_8');
		expect(eighth.ms).toBeCloseTo(250, 9);
		expect(delayTaps(eighth, 2000)).toHaveLength(1);
		expect(delayModel({ 92: 100, 90: 0 }, 0, true, null).assumedTempo).toBe(true);
	});

	it('has no repeats at DELAY 0', () => {
		expect(delayTaps(delayModel({ 92: 0 }, 255, false, null), 5000)).toEqual([]);
	});
});
