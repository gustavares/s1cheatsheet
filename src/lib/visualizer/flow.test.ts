import { describe, expect, it } from 'vitest';
import { CC_BY_NUMBER } from '#lib/midi.js';
import { choice, decodeChoice } from '#lib/synth/params.js';
import {
	COMPACT_LAYOUT,
	edgeState,
	FLOW_EDGES,
	FLOW_NODES,
	flowLayout,
	WIDE_LAYOUT,
	type FlowLayout,
	type Rect
} from './flow.js';

const overlaps = (a: Rect, b: Rect) =>
	a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('the signal-flow graph', () => {
	it('connects only nodes that exist, each edge once', () => {
		const ids = new Set(FLOW_NODES.map((n) => n.id));
		expect(new Set(FLOW_EDGES.map((e) => e.id)).size).toBe(FLOW_EDGES.length);
		for (const edge of FLOW_EDGES) {
			expect(ids.has(edge.from), edge.id).toBe(true);
			expect(ids.has(edge.to), edge.id).toBe(true);
		}
	});

	it('scales edges only by CCs the S-1 transmits', () => {
		for (const edge of FLOW_EDGES) {
			for (const cc of [edge.depth, edge.when?.cc].filter((c) => c !== undefined)) {
				expect(CC_BY_NUMBER.get(cc!)?.tx, `${edge.id}: CC ${cc}`).toBe(true);
			}
			if (edge.when) {
				const def = choice(edge.when.choice);
				expect(def.cc).toBe(edge.when.cc);
				expect(edge.when.index).toBeLessThan(def.options.length);
			}
		}
	});

	it('follows the manual’s chain: OSC → FILTER → AMP → CHORUS → OUT, delay and reverb as sends', () => {
		const audio = FLOW_EDGES.filter((e) => e.kind === 'audio').map((e) => `${e.from}>${e.to}`);
		expect(audio).toEqual(['osc>filter', 'filter>amp', 'amp>chorus', 'chorus>out']);
		const sends = FLOW_EDGES.filter((e) => e.kind === 'send').map((e) => [e.to, e.depth]);
		expect(sends).toEqual([
			['delay', 92],
			['reverb', 91]
		]);
	});

	it('routes PWM to the LFO or the envelope by PWM SRC, and the AMP by its switch', () => {
		const read = (values: Record<number, number>) => (cc: number) => ({
			value: values[cc] ?? 0,
			live: cc in values
		});
		const lfoPwm = FLOW_EDGES.find((e) => e.id === 'lfo-pwm')!;
		const envPwm = FLOW_EDGES.find((e) => e.id === 'env-pwm')!;
		const viaLfo = read({ 16: 127, 15: 64 });
		expect(edgeState(lfoPwm, viaLfo, decodeChoice)).toMatchObject({ active: true, known: true });
		expect(edgeState(envPwm, viaLfo, decodeChoice).active).toBe(false);
		expect(edgeState(lfoPwm, viaLfo, decodeChoice).strength).toBeCloseTo(64 / 127, 9);
		const amp = FLOW_EDGES.find((e) => e.id === 'env-gain')!;
		expect(edgeState(amp, read({ 28: 0 }), decodeChoice).active).toBe(false);
		expect(edgeState(amp, read({ 28: 127 }), decodeChoice).active).toBe(true);
		expect(edgeState(amp, read({}), decodeChoice).known).toBe(false);
	});
});

describe('the layouts', () => {
	const check = (layout: FlowLayout) => {
		const rects = FLOW_NODES.map((n) => [n.id, layout[n.id]] as const);
		for (const [id, rect] of rects) {
			expect(rect.x, id).toBeGreaterThanOrEqual(0);
			expect(rect.y, id).toBeGreaterThanOrEqual(0);
			expect(rect.x + rect.w, id).toBeLessThanOrEqual(1);
			expect(rect.y + rect.h, id).toBeLessThanOrEqual(1);
		}
		for (let i = 0; i < rects.length; i++) {
			for (let j = i + 1; j < rects.length; j++) {
				expect(overlaps(rects[i][1], rects[j][1]), `${rects[i][0]} / ${rects[j][0]}`).toBe(false);
			}
		}
	};

	it('keep every block on the canvas without overlaps', () => {
		check(WIDE_LAYOUT);
		check(COMPACT_LAYOUT);
	});

	it('switch to the compact layout on phone-shaped canvases', () => {
		expect(flowLayout(900, 300)).toBe(WIDE_LAYOUT);
		expect(flowLayout(340, 260)).toBe(COMPACT_LAYOUT);
	});
});
