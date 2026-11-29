/**
 * @file flow.ts
 * @description The Signal flow view's graph, after the manual's signal-flow diagram (p.72):
 * OSCILLATOR (square or OSC DRAW, saw, sub, noise, each through OSC CHOP) → FILTER → AMP →
 * CHORUS → PAN, with DELAY and REVERB fed from the stereo bus, → VOLUME → USB / MIX OUT.
 * Modulation: the LFO (via WAVE FORM) into pitch, cutoff and PWM; the envelope into cutoff, AMP
 * and PWM; the keyboard into pitch and cutoff; MIDI modulation (via the LFO's sine and LFO Mod
 * Depth) and pitch bend (via the bend sensitivities) into pitch and cutoff.
 *
 * Each edge names the CC that scales it, so the view can light it by its depth, dash it while
 * that CC is unknown, and switch it off when a switch (PWM SRC, AMP, ENV TRG) routes elsewhere.
 * Layout rectangles are fractions of the canvas, one set for wide screens, one for phones.
 */
import type { ChoiceId } from '#lib/synth/params.js';

export type FlowNodeId =
	| 'lfo'
	| 'env'
	| 'key'
	| 'mod'
	| 'bend'
	| 'osc'
	| 'filter'
	| 'amp'
	| 'chorus'
	| 'delay'
	| 'reverb'
	| 'out';

export type FlowNodeKind = 'mod' | 'rx' | 'osc' | 'block' | 'fx' | 'out';

export interface FlowNode {
	id: FlowNodeId;
	label: string;
	/** Second line (what drives it). */
	sub: string;
	kind: FlowNodeKind;
}

export const FLOW_NODES: readonly FlowNode[] = [
	{ id: 'lfo', label: 'LFO', sub: 'WAVE FORM', kind: 'mod' },
	{ id: 'key', label: 'KEY', sub: 'note', kind: 'mod' },
	{ id: 'env', label: 'ENV', sub: 'ADSR', kind: 'mod' },
	{ id: 'mod', label: 'MOD', sub: 'CC 1 in', kind: 'rx' },
	{ id: 'bend', label: 'BEND', sub: 'pitch bend in', kind: 'rx' },
	{ id: 'osc', label: 'OSC', sub: 'mixer', kind: 'osc' },
	{ id: 'filter', label: 'FILTER', sub: 'low-pass', kind: 'block' },
	{ id: 'amp', label: 'AMP', sub: 'ENV / GATE', kind: 'block' },
	{ id: 'chorus', label: 'CHORUS', sub: 'then PAN', kind: 'fx' },
	{ id: 'delay', label: 'DELAY', sub: 'send', kind: 'fx' },
	{ id: 'reverb', label: 'REVERB', sub: 'send', kind: 'fx' },
	{ id: 'out', label: 'OUT', sub: 'USB · MIX', kind: 'out' }
];

/** Where a modulation lands on its target. */
export type FlowPort = 'pitch' | 'pwm' | 'cutoff' | 'gain' | 'trigger' | 'audio';

export interface FlowEdge {
	id: string;
	from: FlowNodeId;
	to: FlowNodeId;
	kind: 'audio' | 'send' | 'mod';
	port: FlowPort;
	label: string;
	/** CC whose value (0–127) is the edge's depth or level. */
	depth?: number;
	/** The edge only exists while a switch selects it. */
	when?: { choice: ChoiceId; cc: number; index: number };
}

export const FLOW_EDGES: readonly FlowEdge[] = [
	{ id: 'osc-filter', from: 'osc', to: 'filter', kind: 'audio', port: 'audio', label: 'MIX' },
	{ id: 'filter-amp', from: 'filter', to: 'amp', kind: 'audio', port: 'audio', label: '' },
	{ id: 'amp-chorus', from: 'amp', to: 'chorus', kind: 'audio', port: 'audio', label: '' },
	{ id: 'chorus-out', from: 'chorus', to: 'out', kind: 'audio', port: 'audio', label: '' },
	{
		id: 'delay',
		from: 'chorus',
		to: 'delay',
		kind: 'send',
		port: 'audio',
		label: 'DELAY',
		depth: 92
	},
	{
		id: 'reverb',
		from: 'chorus',
		to: 'reverb',
		kind: 'send',
		port: 'audio',
		label: 'REVERB',
		depth: 91
	},
	{
		id: 'lfo-pitch',
		from: 'lfo',
		to: 'osc',
		kind: 'mod',
		port: 'pitch',
		label: 'pitch',
		depth: 13
	},
	{
		id: 'lfo-pwm',
		from: 'lfo',
		to: 'osc',
		kind: 'mod',
		port: 'pwm',
		label: 'PWM',
		depth: 15,
		when: { choice: 'pwmSource', cc: 16, index: 2 }
	},
	{
		id: 'lfo-cutoff',
		from: 'lfo',
		to: 'filter',
		kind: 'mod',
		port: 'cutoff',
		label: 'cutoff',
		depth: 25
	},
	{
		id: 'lfo-trigger',
		from: 'lfo',
		to: 'env',
		kind: 'mod',
		port: 'trigger',
		label: 'retrigger',
		when: { choice: 'envTrigger', cc: 29, index: 0 }
	},
	{ id: 'key-pitch', from: 'key', to: 'osc', kind: 'mod', port: 'pitch', label: 'pitch' },
	{
		id: 'key-cutoff',
		from: 'key',
		to: 'filter',
		kind: 'mod',
		port: 'cutoff',
		label: 'KYBD',
		depth: 26
	},
	{
		id: 'env-cutoff',
		from: 'env',
		to: 'filter',
		kind: 'mod',
		port: 'cutoff',
		label: 'cutoff',
		depth: 24
	},
	{
		id: 'env-gain',
		from: 'env',
		to: 'amp',
		kind: 'mod',
		port: 'gain',
		label: 'level',
		when: { choice: 'ampMode', cc: 28, index: 1 }
	},
	{
		id: 'env-pwm',
		from: 'env',
		to: 'osc',
		kind: 'mod',
		port: 'pwm',
		label: 'PWM',
		depth: 15,
		when: { choice: 'pwmSource', cc: 16, index: 0 }
	},
	{
		id: 'mod-pitch',
		from: 'mod',
		to: 'osc',
		kind: 'mod',
		port: 'pitch',
		label: 'vibrato',
		depth: 17
	},
	{
		id: 'mod-cutoff',
		from: 'mod',
		to: 'filter',
		kind: 'mod',
		port: 'cutoff',
		label: 'growl',
		depth: 17
	},
	{
		id: 'bend-pitch',
		from: 'bend',
		to: 'osc',
		kind: 'mod',
		port: 'pitch',
		label: 'pitch',
		depth: 18
	},
	{
		id: 'bend-cutoff',
		from: 'bend',
		to: 'filter',
		kind: 'mod',
		port: 'cutoff',
		label: 'cutoff',
		depth: 27
	}
];

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export type FlowLayout = Readonly<Record<FlowNodeId, Rect>>;

const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** Wide screens: modulators above, the chain across the middle, MIDI-in and sends below. */
export const WIDE_LAYOUT: FlowLayout = {
	lfo: r(0.03, 0.04, 0.13, 0.15),
	key: r(0.2, 0.04, 0.11, 0.15),
	env: r(0.36, 0.04, 0.13, 0.15),
	osc: r(0.02, 0.29, 0.2, 0.46),
	filter: r(0.29, 0.39, 0.14, 0.2),
	amp: r(0.5, 0.39, 0.11, 0.2),
	chorus: r(0.67, 0.39, 0.12, 0.2),
	out: r(0.88, 0.39, 0.1, 0.2),
	mod: r(0.2, 0.83, 0.11, 0.14),
	bend: r(0.35, 0.83, 0.12, 0.14),
	delay: r(0.62, 0.79, 0.12, 0.15),
	reverb: r(0.78, 0.79, 0.12, 0.15)
};

/**
 * Phones: the five sources share the top row, the chain wraps (AMP down into CHORUS, then left
 * to OUT), and the sends sit on the last row.
 */
export const COMPACT_LAYOUT: FlowLayout = {
	lfo: r(0.02, 0.03, 0.18, 0.12),
	key: r(0.215, 0.03, 0.18, 0.12),
	env: r(0.41, 0.03, 0.18, 0.12),
	mod: r(0.605, 0.03, 0.18, 0.12),
	bend: r(0.8, 0.03, 0.18, 0.12),
	osc: r(0.02, 0.29, 0.3, 0.3),
	filter: r(0.4, 0.35, 0.26, 0.15),
	amp: r(0.74, 0.35, 0.24, 0.15),
	chorus: r(0.74, 0.65, 0.24, 0.13),
	out: r(0.02, 0.65, 0.22, 0.13),
	delay: r(0.32, 0.85, 0.24, 0.12),
	reverb: r(0.6, 0.85, 0.24, 0.12)
};

/** The layout for a canvas of this shape: compact below about 1.55 : 1. */
export function flowLayout(width: number, height: number): FlowLayout {
	return width / Math.max(1, height) >= 1.55 ? WIDE_LAYOUT : COMPACT_LAYOUT;
}

export interface EdgeState {
	/** 0–1: the depth or level (1 for plain audio connections). */
	strength: number;
	/** Every CC it depends on is known and current. */
	known: boolean;
	/** Routed: no switch sends it elsewhere. */
	active: boolean;
}

export interface FlowReading {
	value: number;
	live: boolean;
}

/** An edge's strength from the values seen so far; `read` gives a CC's value and liveness. */
export function edgeState(
	edge: FlowEdge,
	read: (cc: number) => FlowReading,
	decode: (choice: ChoiceId, value: number) => number
): EdgeState {
	let known = true;
	let active = true;
	let strength = 1;
	if (edge.when) {
		const sw = read(edge.when.cc);
		known &&= sw.live;
		active = decode(edge.when.choice, sw.value) === edge.when.index;
	}
	if (edge.depth !== undefined) {
		const d = read(edge.depth);
		known &&= d.live;
		strength = Math.max(0, Math.min(127, d.value)) / 127;
	}
	return { strength, known, active };
}
