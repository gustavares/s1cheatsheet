/**
 * @file common.ts
 * @description Layout and labelling shared by the synth views: plot boxes that leave room for
 * the HTML readouts, the log-frequency axis, and the legend that says what each colour is.
 */
import { logFrequency, logPosition } from '../dsp.js';
import { C, chipText, font, label, line, type Surface } from '../draw.js';
import type { FrameInput } from '../frame.js';
import { ccName, isLive } from '#lib/synth/params.js';

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** The plot area: room on top for the HTML readout row, labels below and on the left. */
export function plotBox(s: Surface, left = 34, bottom = 22, top = 30, right = 10): Box {
	const { dpr } = s;
	return {
		x: left * dpr,
		y: top * dpr,
		w: Math.max(10, s.width - (left + right) * dpr),
		h: Math.max(10, s.height - (top + bottom) * dpr)
	};
}

export const FREQ_MIN = 20;
export const FREQ_MAX = 20000;

export const xOfHz = (b: Box, f: number) => b.x + logPosition(f, FREQ_MIN, FREQ_MAX) * b.w;
export const hzOfX = (b: Box, x: number) => logFrequency((x - b.x) / b.w, FREQ_MIN, FREQ_MAX);

const DECADES = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];

/** Frequency grid and labels along the bottom of a log-frequency plot. */
export function frequencyAxis(s: Surface, b: Box) {
	const { ctx, dpr } = s;
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	for (const decade of [10, 100, 1000, 10000]) {
		for (let m = 1; m < 10; m++) {
			const f = decade * m;
			if (f < FREQ_MIN || f > FREQ_MAX) continue;
			const x = Math.round(xOfHz(b, f)) + 0.5;
			line(s, x, b.y, x, b.y + b.h, m === 1 ? C.gridMajor : C.gridMinor);
		}
	}
	ctx.font = font(dpr, 9.5);
	for (const f of DECADES) {
		if (f === 20 || f === 20000) continue;
		label(
			s,
			f >= 1000 ? `${f / 1000}k` : String(f),
			xOfHz(b, f),
			b.y + b.h + 11 * dpr,
			C.textDim,
			'center',
			9.5
		);
	}
}

/** Horizontal dB grid with labels on the left, every `step` dB from `min` to `max`. */
export function dbAxis(
	s: Surface,
	b: Box,
	min: number,
	max: number,
	step: number,
	yOf: (db: number) => number
) {
	const { ctx, dpr } = s;
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	for (let v = Math.ceil(min / step) * step; v <= max; v += step) {
		const y = Math.round(yOf(v)) + 0.5;
		line(s, b.x, y, b.x + b.w, y, v === 0 ? C.axis : C.gridMinor);
		label(
			s,
			`${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`,
			b.x - 5 * dpr,
			y,
			C.textDim,
			'right',
			9
		);
	}
}

export interface LegendItem {
	color: string;
	text: string;
	/** Shorter words for narrow canvases. */
	short?: string;
	/** Drawn dashed (unknown) or as a dot. */
	style?: 'line' | 'dashed' | 'dot' | 'bar';
}

/**
 * One row of colour swatches and words along the bottom-left of the canvas. On a narrow canvas
 * it switches to the short words, then drops items from the end, so it never runs off the
 * edge. Returns the x where it ends.
 */
export function legend(s: Surface, items: LegendItem[], y?: number): number {
	const { ctx, dpr } = s;
	ctx.save();
	ctx.font = font(dpr, 9.5);
	const gap = 12 * dpr;
	const sw = 14 * dpr;
	const room = s.width - 16 * dpr;
	const measure = (list: LegendItem[], short: boolean) =>
		list.map((it) => sw + 5 * dpr + ctx.measureText(short ? (it.short ?? it.text) : it.text).width);
	const total = (widths: number[]) =>
		widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, widths.length - 1);
	let shown = items;
	const short = total(measure(shown, false)) > room;
	while (short && shown.length > 1 && total(measure(shown, true)) > room)
		shown = shown.slice(0, -1);
	const widths = measure(shown, short);
	let x = 8 * dpr;
	const yy = y ?? s.height - 8 * dpr;
	shown.forEach((it, i) => {
		ctx.strokeStyle = it.color;
		ctx.fillStyle = it.color;
		ctx.lineWidth = 2 * dpr;
		if (it.style === 'dot') {
			ctx.beginPath();
			ctx.arc(x + sw / 2, yy, 3 * dpr, 0, Math.PI * 2);
			ctx.fill();
		} else if (it.style === 'bar') {
			ctx.fillRect(x, yy - 4 * dpr, sw, 8 * dpr);
		} else {
			ctx.setLineDash(it.style === 'dashed' ? [4 * dpr, 3 * dpr] : []);
			ctx.beginPath();
			ctx.moveTo(x, yy);
			ctx.lineTo(x + sw, yy);
			ctx.stroke();
			ctx.setLineDash([]);
		}
		ctx.fillStyle = C.textDim;
		ctx.textBaseline = 'middle';
		ctx.textAlign = 'left';
		ctx.fillText(short ? (it.short ?? it.text) : it.text, x + sw + 5 * dpr, yy);
		x += widths[i] + gap;
	});
	ctx.restore();
	return x - gap;
}

/** The colour of values from MIDI in this mode: cyan live, amber in Preview. */
export const midiColor = (f: FrameInput) => (f.preview ? C.preview : C.midi);

/**
 * "RESO, ENV: not moved yet" at the right end of the legend row, when the view has unknown
 * CCs and there's room after the legend (`after`). The parameter strip under the canvas always
 * says the same, so on a narrow canvas this simply isn't drawn.
 */
export function unknownNote(s: Surface, f: FrameInput, ccs: readonly number[], after: number) {
	if (f.preview) return;
	const missing = ccs.filter((cc) => !isLive(f.read(cc)));
	if (missing.length === 0) return;
	const stale = missing.some((cc) => f.read(cc).stale);
	const names = missing.slice(0, 3).map(ccName).join(', ') + (missing.length > 3 ? '…' : '');
	const text = `${names}: ${stale ? 'old pattern' : 'not moved yet'} (dashed)`;
	s.ctx.font = font(s.dpr, 9.5);
	const w = s.ctx.measureText(text).width;
	const right = s.width - 8 * s.dpr;
	if (right - w - 6 * s.dpr < after + 16 * s.dpr) return;
	chipText(s, text, right, s.height - 8 * s.dpr, 'right', '#94a3b8');
}
