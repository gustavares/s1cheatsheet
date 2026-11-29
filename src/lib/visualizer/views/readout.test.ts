import { describe, expect, it } from 'vitest';
import { readValue } from '#lib/synth/params.js';
import { applyMidi, createSynthState } from '#lib/synth/state.js';
import { valuesFrom, type FrameInput } from '../frame.js';
import { LfoClock } from '../live.js';
import { defaultSettings } from '../settings.js';
import { createViewStates, viewReadout } from './index.js';

/** A frame as the Visualizer builds it, from MIDI messages the S-1 sent (channel 3). */
function frame(messages: number[][] = [], now = 1000): FrameInput {
	const synth = createSynthState();
	messages.forEach((m, i) => applyMidi(synth, m, i, 'in', 3));
	const read = (cc: number) => readValue(synth.values, cc, synth.patternAt);
	const values = valuesFrom(read);
	return {
		now,
		preview: false,
		lfo: new LfoClock().advance(values, null, null, now, null),
		ui: { pad: { x: 0, y: 0, held: false, trail: [] }, audioTrace: true, filterOverlay: false },
		keyboard: null,
		audio: null,
		read,
		values,
		synth,
		clock: { bpm: null, position: null },
		settings: defaultSettings(),
		midiConnected: true,
		midiOutput: true,
		reducedMotion: false
	};
}

const states = createViewStates();

describe('readouts never state a value the S-1 hasn’t sent', () => {
	it('say "?" for every parameter that hasn’t arrived', () => {
		const f = frame();
		expect(viewReadout('filter', f, states)).toEqual(['cutoff ?', 'RESO ?']);
		expect(viewReadout('envelope', f, states)[0]).toBe('A ? · D ? · S ? · R ?');
		expect(viewReadout('lfo', f, states)).toEqual(['WAVE ?', 'RATE ?']);
		expect(viewReadout('osc', f, states)).toEqual(['DRAW ?', 'CHOP ?']);
		expect(viewReadout('voices', f, states)).toEqual(['poly ?', '0/4 voices']);
		expect(viewReadout('flow', f, states)[0]).toMatch(/^0\/\d+ route settings known$/);
	});

	it('show the values once the knobs move', () => {
		const f = frame([
			[0xb2, 74, 64],
			[0xb2, 71, 127],
			[0xb2, 12, 127],
			[0xb2, 3, 64],
			[0xb2, 80, 0]
		]);
		const filter = viewReadout('filter', f, states);
		expect(filter[0]).toMatch(/^cutoff ≈\d/);
		expect(filter[1]).toBe('Q +17.7 dB');
		expect(viewReadout('lfo', f, states)[0]).toBe('Noise');
		expect(viewReadout('lfo', f, states)[1]).toMatch(/illustrative/);
		expect(viewReadout('voices', f, states)[0]).toBe('mono');
	});

	it('go back to "?" after the S-1 changes pattern', () => {
		const f = frame([
			[0xb2, 74, 64],
			[0xcf, 3]
		]);
		expect(viewReadout('filter', f, states)[0]).toBe('cutoff ?');
	});
});
