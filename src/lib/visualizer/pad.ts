/**
 * @file pad.ts
 * @description The D-Motion view's on-screen pad. The S-1 never transmits its tilt: there's no
 * tilt CC, and the messages its D-MOTION imitates (manual p.56: MIDI modulation, pitch bend,
 * pan and expression) are all receive-only in its MIDI implementation chart. So this pad works
 * the other way round: it sends those receive-only messages to the S-1, shaped the way D-MOTION
 * applies them, so you can drive the same effects from the screen.
 * - Pitch bend: both directions (14-bit, centre 8192).
 * - Mod (CC 1): "the same for both positive and negative directions": the tilt's size.
 * - Pan (CC 10): left to right, centre 64.
 * - Expression (CC 11): "only in the negative direction": full volume until tilted that way.
 */
import type { PadTarget } from './settings.js';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The message an axis at `v` (−1…1) sends on `channel` (1–16), or null for "off". */
export function padMessage(target: PadTarget, v: number, channel: number): number[] | null {
	const x = clamp(v, -1, 1);
	const ch = (channel - 1) & 0x0f;
	switch (target) {
		case 'bend': {
			const value = clamp(Math.round(8192 + x * 8191), 0, 16383);
			return [0xe0 | ch, value & 0x7f, value >> 7];
		}
		case 'mod':
			return [0xb0 | ch, 1, Math.round(Math.abs(x) * 127)];
		case 'pan':
			return [0xb0 | ch, 10, clamp(Math.round(((x + 1) / 2) * 127), 0, 127)];
		case 'expression':
			return [0xb0 | ch, 11, Math.round(127 * (1 + Math.min(0, x)))];
		case 'off':
			return null;
	}
}

/** The message that returns an axis to rest (no bend, no mod, centre pan, full expression). */
export const padRest = (target: PadTarget, channel: number) => padMessage(target, 0, channel);

export interface PadGeometry {
	x: number;
	y: number;
	size: number;
}

/** The square pad inside a canvas, with room on the right for the readouts. */
export function padGeometry(width: number, height: number, dpr: number): PadGeometry {
	const margin = 14 * dpr;
	const side = width > height * 1.35 ? width * 0.36 : 0;
	const size = Math.max(40, Math.min(height - margin * 2, width - margin * 2 - side));
	return {
		x: margin + Math.max(0, (width - side - margin * 2 - size) / 2),
		y: (height - size) / 2,
		size
	};
}

/** A canvas point as pad position: x −1 (left) … 1 (right), y −1 (bottom) … 1 (top). */
export function padPosition(g: PadGeometry, px: number, py: number): { x: number; y: number } {
	return {
		x: clamp(((px - g.x) / g.size) * 2 - 1, -1, 1),
		y: clamp(1 - ((py - g.y) / g.size) * 2, -1, 1)
	};
}
