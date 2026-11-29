/**
 * @file params.ts
 * @description What the visualizers know about each S-1 parameter, from `data/synth.json`
 * (checked against the manual by scripts/validate-synth.mjs), and how a CC value becomes a
 * setting:
 * - choices: switch-type settings and knob positions, decoded in the order the manual lists them;
 * - ranges: values the S-1 shows on its own scale (0–255, 0–200, 1.0–32.0, 1–740 ms…);
 * - readings: a CC value with where it came from, or a placeholder while it is unknown.
 *
 * The S-1 has no SysEx dump and only sends a CC when a control moves, so a parameter is unknown
 * until its control moves (or this page sends it), and every value is stale after a pattern
 * change: the new pattern's sound isn't transmitted.
 */
import synthData from '#lib/data/synth.json';
import { CC_BY_NUMBER } from '#lib/midi.js';

export interface Citation {
	doc: string;
	page: number;
	quotes: string[];
}

export interface ChoiceOption {
	/** As printed in the manual (the 7-segment code, or the option's own text). */
	code: string;
	label: string;
	short?: string;
}

/**
 * knob: a pot (the LFO WAVE FORM knob, RATE, SHIFT + DELAY) sweeping 0–127 across the options;
 * step: a setting stepped with TEMPO/VALUE (SHIFT + pad, menu, SHIFT + knob).
 */
export type ChoiceEncoding = 'knob' | 'step';

export interface ChoiceDef {
	id: ChoiceId;
	cc: number;
	encoding: ChoiceEncoding;
	options: ChoiceOption[];
	note?: string;
	citation: Citation;
}

export interface RangeDef {
	id: RangeId;
	cc: number;
	min: number;
	max: number;
	decimals?: number;
	unit?: string;
	citation: Citation;
}

export interface UntransmittedDef {
	id: string;
	label: string;
	min?: number;
	max?: number;
	citation: Citation;
}

export type ChoiceId =
	| 'lfoWave'
	| 'lfoSyncRate'
	| 'lfoMode'
	| 'lfoSync'
	| 'lfoKeyTrigger'
	| 'pwmSource'
	| 'subOct'
	| 'noiseMode'
	| 'drawSwitch'
	| 'ampMode'
	| 'envTrigger'
	| 'polyMode'
	| 'chorus'
	| 'delaySyncTime'
	| 'chordVoice2'
	| 'chordVoice3'
	| 'chordVoice4';

export type RangeId =
	| 'lfoRate'
	| 'pulseWidth'
	| 'filterKybd'
	| 'overtone'
	| 'comb'
	| 'multiply'
	| 'lfoModDepth'
	| 'oscBendSens'
	| 'filterBendSens'
	| 'chordKeyShift2'
	| 'chordKeyShift3'
	| 'chordKeyShift4'
	| 'delayTime'
	| 'delayLevel'
	| 'reverbLevel'
	| 'reverbTime';

export const CHOICE_DEFS = synthData.choices as ChoiceDef[];
export const RANGE_DEFS = synthData.ranges as RangeDef[];
export const UNTRANSMITTED = synthData.untransmitted as UntransmittedDef[];

const CHOICES = new Map(CHOICE_DEFS.map((def) => [def.id, def]));
const RANGES = new Map(RANGE_DEFS.map((def) => [def.id, def]));

export function choice(id: ChoiceId): ChoiceDef {
	const def = CHOICES.get(id);
	if (!def) throw new Error(`Unknown choice ${id}`);
	return def;
}

export function range(id: RangeId): RangeDef {
	const def = RANGES.get(id);
	if (!def) throw new Error(`Unknown range ${id}`);
	return def;
}

export function untransmitted(id: string): UntransmittedDef {
	const def = UNTRANSMITTED.find((d) => d.id === id);
	if (!def) throw new Error(`Unknown untransmitted parameter ${id}`);
	return def;
}

const clamp7 = (value: number) => Math.max(0, Math.min(127, Math.round(value)));

/**
 * The option a CC value selects. Roland publishes no value table for the S-1's switch-type
 * CCs, so both likely codings are accepted: the setting's own number (0, 1, 2…) and 0–127 split
 * into equal ranges, in the manual's order. A pot (`knob`) always sweeps the equal ranges.
 */
export function choiceIndex(value: number, count: number, encoding: ChoiceEncoding): number {
	const v = clamp7(value);
	if (encoding === 'step' && v > 0 && v < count) return v;
	return Math.min(count - 1, Math.floor((v * count) / 128));
}

/** A CC value that selects option `index` under either coding (0, or the middle of its range). */
export function choiceValue(index: number, count: number): number {
	if (index <= 0) return 0;
	return Math.min(127, Math.round(((index + 0.5) * 128) / count));
}

export function decodeChoice(id: ChoiceId, value: number): number {
	const def = choice(id);
	return choiceIndex(value, def.options.length, def.encoding);
}

/** A CC value 0–127 on the S-1's own scale for the parameter (linear: Roland gives no curve). */
export function scaleRange(def: Pick<RangeDef, 'min' | 'max'>, value: number): number {
	return def.min + ((def.max - def.min) * clamp7(value)) / 127;
}

/** "≈174", "≈12.5", "≈−3", "≈370 ms": rounded like the S-1's display, always marked approximate. */
export function formatRange(def: RangeDef, value: number): string {
	const scaled = scaleRange(def, value);
	const digits = def.decimals ?? 0;
	const text = scaled.toFixed(digits).replace('-', '−');
	return `≈${text}${def.unit ? ` ${def.unit}` : ''}`;
}

// CCs that switch meaning with a sync setting (RATE, SHIFT + DELAY) are handled in ccDisplay.
const CHOICE_BY_CC = new Map(
	CHOICE_DEFS.filter((d) => d.id !== 'lfoSyncRate' && d.id !== 'delaySyncTime').map((d) => [
		d.cc,
		d
	])
);
const RANGE_BY_CC = new Map(RANGE_DEFS.map((d) => [d.cc, d]));

export interface DisplayContext {
	/** LFO Sync is On: RATE shows a note length. */
	lfoSync?: boolean;
	/** Delay Sync is On (set on screen): SHIFT + DELAY shows a note length. */
	delaySync?: boolean;
}

/** A CC value the way the S-1 shows the setting: an option, its own scale, or plain 0–127. */
export function ccDisplay(cc: number, value: number, context: DisplayContext = {}): string {
	if (cc === 3 && context.lfoSync) {
		const def = choice('lfoSyncRate');
		return def.options[choiceIndex(value, def.options.length, def.encoding)].code;
	}
	if (cc === 90 && context.delaySync) {
		const def = choice('delaySyncTime');
		return def.options[choiceIndex(value, def.options.length, def.encoding)].code;
	}
	const choiceDef = CHOICE_BY_CC.get(cc);
	if (choiceDef) {
		const option =
			choiceDef.options[choiceIndex(value, choiceDef.options.length, choiceDef.encoding)];
		return option.short ?? option.label;
	}
	const rangeDef = RANGE_BY_CC.get(cc);
	if (rangeDef) return formatRange(rangeDef, value);
	return String(clamp7(value));
}

/** Note-length codes ("8_1", "1d", "16t", "128"…) as quarter-note beats. */
export function noteBeats(code: string): number {
	let m = /^(\d+)_(\d+)(t?)$/.exec(code);
	if (m) return ((4 * Number(m[1])) / Number(m[2])) * (m[3] ? 2 / 3 : 1);
	m = /^(\d+)([dt]?)$/.exec(code);
	if (m) {
		const base = 4 / Number(m[1]);
		return m[2] === 'd' ? base * 1.5 : m[2] === 't' ? (base * 2) / 3 : base;
	}
	throw new Error(`Not a note length: ${code}`);
}

// ── Readings: a value and where it came from ────────────────────────────────

/** in: the S-1 sent it · out: this page sent it · preview: Preview mode · set: typed in here. */
export type ValueSource = 'in' | 'out' | 'preview' | 'set';

export interface KnownValue {
	value: number;
	source: ValueSource;
	/** performance.now() time of the message. */
	at: number;
}

export interface Reading {
	cc: number;
	/** The value to draw with: the known value, or the placeholder while unknown. */
	value: number;
	/** A value arrived (or was sent) since connecting. */
	known: boolean;
	/** Known, but from before the latest pattern change (the S-1 doesn't send the new sound). */
	stale: boolean;
	source: ValueSource | null;
}

/**
 * What to draw while a CC is unknown: no modulation, no level and no effect (so nothing
 * appears that the S-1 didn't report), knob-centre for positions and times, and a neutral
 * setting for switches. Drawings show these dashed.
 */
export const PLACEHOLDERS: Readonly<Record<number, number>> = {
	3: 64, // LFO RATE
	12: choiceValue(2, 6), // WAVE FORM: triangle
	13: 0, // OSC LFO
	15: 0, // PULSE WIDTH
	16: choiceValue(1, 3), // PWM SRC: manual
	17: 0, // LFO MOD DEPTH
	18: 0, // OSC BEND SENS
	19: 0, // square level
	20: 0, // saw level
	21: 0, // SUB
	22: choiceValue(2, 3), // SUB OCT: −1 oct
	23: 0, // NOISE
	24: 0, // FILTER ENV
	25: 0, // FILTER LFO
	26: 0, // FILTER KYBD
	27: 0, // FILTER BEND SENS
	28: choiceValue(1, 2), // AMP: envelope
	29: choiceValue(1, 3), // ENV TRG: gate
	30: 64, // SUSTAIN
	71: 0, // RESO
	72: 64, // RELEASE
	73: 64, // ATTACK
	74: 64, // FREQ
	75: 64, // DECAY
	78: 0, // NOISE MODE: pink
	79: 0, // LFO MODE: normal
	80: choiceValue(2, 4), // POLY MODE: poly
	81: 0,
	82: 0,
	83: 0,
	85: 64, // chord key shifts: 0
	86: 64,
	87: 64,
	89: 64, // REVERB TIME
	90: 64, // DELAY TIME
	91: 0, // REVERB LEVEL
	92: 0, // DELAY LEVEL
	93: 0, // CHORUS: off
	102: 0, // MULTIPLY 1.0
	103: 0, // OVERTONE 0
	104: 0, // COMB 1.0
	105: 0, // LFO KEY TRIGGER: off
	106: 0, // LFO SYNC: off
	107: 0 // DRAW SW: off
};

export function placeholder(cc: number): number {
	return PLACEHOLDERS[cc] ?? 64;
}

/**
 * A reading of `cc` from the values seen so far. `patternAt` is when the S-1 last changed
 * pattern (a received Program Change): values from before then are stale.
 */
export function readValue(
	known: ReadonlyMap<number, KnownValue>,
	cc: number,
	patternAt: number | null = null
): Reading {
	const entry = known.get(cc);
	if (!entry) return { cc, value: placeholder(cc), known: false, stale: false, source: null };
	const stale = entry.source !== 'preview' && patternAt !== null && entry.at < patternAt;
	return { cc, value: entry.value, known: true, stale, source: entry.source };
}

/** True when the reading is live: known and not stale. */
export const isLive = (r: Reading) => r.known && !r.stale;

/** Chip labels: the panel's own words, with the section where two knobs share a name. */
const SHORT_NAMES: Readonly<Record<number, string>> = {
	3: 'RATE',
	12: 'WAVE',
	13: 'OSC LFO',
	14: 'RANGE',
	15: 'PW',
	16: 'PWM SRC',
	17: 'MOD DEPTH',
	18: 'BEND OSC',
	19: 'SQR',
	20: 'SAW',
	21: 'SUB',
	22: 'SUB OCT',
	23: 'NOISE',
	24: 'ENV',
	25: 'LFO',
	26: 'KYBD',
	27: 'BEND FLT',
	28: 'AMP',
	29: 'ENV TRG',
	30: 'S',
	71: 'RESO',
	72: 'R',
	73: 'A',
	74: 'FREQ',
	75: 'D',
	78: 'NOISE MODE',
	79: 'LFO MODE',
	80: 'POLY',
	81: 'V2',
	82: 'V3',
	83: 'V4',
	85: 'V2 KEY',
	86: 'V3 KEY',
	87: 'V4 KEY',
	89: 'REV TIME',
	90: 'DLY TIME',
	91: 'REVERB',
	92: 'DELAY',
	93: 'CHORUS',
	102: 'MULTIPLY',
	103: 'OVERTONE',
	104: 'COMB',
	105: 'KEY TRIG',
	106: 'SYNC',
	107: 'DRAW'
};

/** Short chip label for a CC ("FREQ", "OSC LFO"), else the S-1's parameter name. */
export function ccName(cc: number): string {
	return SHORT_NAMES[cc] ?? CC_BY_NUMBER.get(cc)?.parameter ?? `CC ${cc}`;
}
