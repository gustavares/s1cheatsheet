import { describe, expect, it } from 'vitest';
import synthData from '#lib/data/synth.json';
import { CC_BY_NUMBER } from '#lib/midi.js';
import { VIEW_DEFS } from '#lib/visualizer/nav.js';
import {
	CHOICE_DEFS,
	RANGE_DEFS,
	choice,
	choiceIndex,
	choiceValue,
	ccDisplay,
	ccName,
	decodeChoice,
	formatRange,
	isLive,
	noteBeats,
	placeholder,
	PLACEHOLDERS,
	range,
	readValue,
	scaleRange,
	type ChoiceId,
	type KnownValue,
	type RangeId
} from './params.js';

const CHOICE_IDS: ChoiceId[] = [
	'lfoWave',
	'lfoSyncRate',
	'lfoMode',
	'lfoSync',
	'lfoKeyTrigger',
	'pwmSource',
	'subOct',
	'noiseMode',
	'drawSwitch',
	'ampMode',
	'envTrigger',
	'polyMode',
	'chorus',
	'delaySyncTime',
	'chordVoice2',
	'chordVoice3',
	'chordVoice4'
];
const RANGE_IDS: RangeId[] = [
	'lfoRate',
	'pulseWidth',
	'filterKybd',
	'overtone',
	'comb',
	'multiply',
	'lfoModDepth',
	'oscBendSens',
	'filterBendSens',
	'chordKeyShift2',
	'chordKeyShift3',
	'chordKeyShift4',
	'delayTime',
	'delayLevel',
	'reverbLevel',
	'reverbTime'
];

describe('the S-1 facts in synth.json', () => {
	it('match the ids the code uses, one to one', () => {
		expect(CHOICE_DEFS.map((c) => c.id).sort()).toEqual([...CHOICE_IDS].sort());
		expect(RANGE_DEFS.map((r) => r.id).sort()).toEqual([...RANGE_IDS].sort());
	});

	it('only decode CCs the S-1 transmits', () => {
		for (const def of [...CHOICE_DEFS, ...RANGE_DEFS]) {
			expect(CC_BY_NUMBER.get(def.cc)?.tx, `${def.id} (CC ${def.cc})`).toBe(true);
		}
	});

	it('list the WAVE FORM positions as the manual does: saw, inverted saw, triangle, square, RND, NOISE', () => {
		expect(choice('lfoWave').options.map((o) => o.short)).toEqual([
			'SAW',
			'INV',
			'TRI',
			'SQR',
			'RND',
			'NOISE'
		]);
	});

	it('give the D-MOTION stand-ins only receive-only messages', () => {
		for (const dest of synthData.dMotion.destinations) {
			if (dest.message !== 'cc') continue;
			const entry = CC_BY_NUMBER.get(dest.cc!);
			expect(entry?.rx).toBe(true);
			expect(entry?.tx).toBe(false);
		}
	});

	it('have a placeholder for every CC a view shows', () => {
		for (const view of VIEW_DEFS) {
			for (const cc of view.ccs) {
				expect(PLACEHOLDERS[cc], `${view.id}: CC ${cc}`).toBeDefined();
				expect(CC_BY_NUMBER.get(cc)?.tx, `${view.id}: CC ${cc} is transmitted`).toBe(true);
			}
		}
	});
});

describe('decoding a switch-type CC', () => {
	it('reads the setting’s own number (0, 1, 2…)', () => {
		expect([0, 1, 2, 3].map((v) => choiceIndex(v, 4, 'step'))).toEqual([0, 1, 2, 3]);
	});

	it('reads 0–127 split into equal ranges, in the manual’s order', () => {
		// 0/42/85/127 and 0/32/64/96 are both common ways to send four settings.
		expect([0, 42, 85, 127].map((v) => choiceIndex(v, 4, 'step'))).toEqual([0, 1, 2, 3]);
		expect([0, 32, 64, 96].map((v) => choiceIndex(v, 4, 'step'))).toEqual([0, 1, 2, 3]);
		expect([0, 63, 64, 127].map((v) => choiceIndex(v, 2, 'step'))).toEqual([0, 0, 1, 1]);
	});

	it('treats a pot as equal ranges only (a small value is still the first position)', () => {
		expect(choiceIndex(3, 6, 'knob')).toBe(0);
		expect(choiceIndex(22, 6, 'knob')).toBe(1);
		expect(choiceIndex(127, 6, 'knob')).toBe(5);
	});

	it('sends a value that decodes back to the same option under either coding', () => {
		for (const def of CHOICE_DEFS) {
			const n = def.options.length;
			for (let i = 0; i < n; i++) {
				const v = choiceValue(i, n);
				expect(choiceIndex(v, n, def.encoding), `${def.id} option ${i}`).toBe(i);
				expect(choiceIndex(v, n, 'knob'), `${def.id} option ${i} as ranges`).toBe(i);
			}
		}
	});

	it('decodes POLY MODE in the manual’s order: Mono, Unison, Poly, Chord', () => {
		const labels = choice('polyMode').options.map((o) => o.label);
		expect(labels).toEqual(['Mono', 'Unison', 'Poly', 'Chord']);
		expect(decodeChoice('polyMode', 2)).toBe(2);
		expect(decodeChoice('polyMode', 127)).toBe(3);
	});
});

describe('display ranges', () => {
	it('scale 0–127 linearly onto the S-1’s own scale', () => {
		expect(scaleRange(range('overtone'), 0)).toBe(0);
		expect(scaleRange(range('overtone'), 127)).toBe(200);
		expect(scaleRange(range('delayTime'), 127)).toBe(740);
		expect(scaleRange(range('chordKeyShift2'), 0)).toBe(-12);
		expect(scaleRange(range('chordKeyShift2'), 127)).toBe(12);
	});

	it('are always shown as approximate, in the S-1’s units', () => {
		expect(formatRange(range('filterKybd'), 127)).toBe('≈255');
		expect(formatRange(range('comb'), 0)).toBe('≈1.0');
		expect(formatRange(range('delayTime'), 127)).toBe('≈740 ms');
		expect(formatRange(range('chordKeyShift3'), 0)).toBe('≈−12');
	});
});

describe('note lengths', () => {
	it('turn every code the manual lists into quarter-note beats', () => {
		const beats = Object.fromEntries(
			[...choice('lfoSyncRate').options, ...choice('delaySyncTime').options].map((o) => [
				o.code,
				noteBeats(o.code)
			])
		);
		expect(beats['8_1']).toBe(32);
		expect(beats['6_1']).toBe(24);
		expect(beats['8_1t']).toBeCloseTo(64 / 3, 9);
		expect(beats['1d']).toBe(6);
		expect(beats['1t']).toBeCloseTo(8 / 3, 9);
		expect(beats['1_4']).toBe(1);
		expect(beats['8d']).toBe(0.75);
		expect(beats['16t']).toBeCloseTo(1 / 6, 9);
		expect(beats['128']).toBe(1 / 32);
	});

	it('run slowest first for the LFO and shortest first for the delay, as on pp. 22 and 65', () => {
		const lfo = choice('lfoSyncRate').options.map((o) => noteBeats(o.code));
		const delay = choice('delaySyncTime').options.map((o) => noteBeats(o.code));
		for (let i = 1; i < lfo.length; i++) expect(lfo[i]).toBeLessThan(lfo[i - 1]);
		for (let i = 1; i < delay.length; i++) expect(delay[i]).toBeGreaterThan(delay[i - 1]);
		expect(lfo).toHaveLength(31);
		expect(delay).toHaveLength(16);
	});
});

describe('readings', () => {
	const known = new Map<number, KnownValue>([
		[74, { value: 90, source: 'in', at: 1000 }],
		[71, { value: 30, source: 'out', at: 3000 }]
	]);

	it('use the placeholder while a CC is unknown', () => {
		const r = readValue(known, 24);
		expect(r).toMatchObject({ value: placeholder(24), known: false, stale: false, source: null });
		expect(isLive(r)).toBe(false);
	});

	it('go stale when the S-1 changes pattern after the value arrived', () => {
		expect(readValue(known, 74, 2000)).toMatchObject({ value: 90, known: true, stale: true });
		expect(readValue(known, 71, 2000)).toMatchObject({ value: 30, stale: false, source: 'out' });
		expect(isLive(readValue(known, 71, 2000))).toBe(true);
	});

	it('show values the way the S-1 shows the setting', () => {
		expect(ccDisplay(74, 87)).toBe('87');
		expect(ccDisplay(12, 0)).toBe('SAW');
		expect(ccDisplay(80, 2)).toBe('Poly');
		expect(ccDisplay(103, 127)).toBe('≈200');
		expect(ccDisplay(3, 127)).toBe('≈255');
		expect(ccDisplay(3, 127, { lfoSync: true })).toBe('128');
		expect(ccDisplay(90, 127, { delaySync: true })).toBe('1_4');
		expect(ccDisplay(90, 127)).toBe('≈740 ms');
	});

	it('label knobs the way the panel does', () => {
		expect(ccName(74)).toBe('FREQ');
		expect(ccName(13)).toBe('OSC LFO');
		expect(ccName(25)).toBe('LFO');
		expect(ccName(80)).toBe('POLY');
	});
});
