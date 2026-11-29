/**
 * @file draw.ts
 * @description Shared Canvas 2D drawing for every Visualizer view: the bench-instrument palette,
 * the phosphor glow stroke, labels on dark chips, and helpers for the honest-state styles
 * (dashed while a value is unknown). Everything is in device pixels: a Surface is the canvas
 * size × devicePixelRatio, and sizes given in CSS pixels are multiplied by `dpr`.
 */

export interface Surface {
	ctx: CanvasRenderingContext2D;
	width: number;
	height: number;
	dpr: number;
}

/**
 * The palette. Its meanings are the same in the canvas and in the page around it:
 * AUDIO green = measured from the input; MIDI cyan = a value the S-1 (or this page) sent;
 * SET violet = a setting you enter here because the S-1 doesn't transmit it;
 * UNKNOWN slate = not moved yet (drawn dashed); PREVIEW amber = the stand-in voice.
 */
export const C = {
	bg: '#06080b',
	gridMinor: 'rgba(148, 163, 184, 0.07)',
	gridMajor: 'rgba(148, 163, 184, 0.15)',
	axis: 'rgba(148, 163, 184, 0.3)',
	/** Neutral light ink (hex, so `alpha()` can tint it). */
	ink: '#e2e8f0',
	text: 'rgba(226, 232, 240, 0.85)',
	textDim: 'rgba(148, 163, 184, 0.75)',
	audio: '#4ade80',
	audioCore: 'rgba(209, 250, 229, 0.96)',
	midi: '#22d3ee',
	midiCore: 'rgba(207, 250, 254, 0.96)',
	set: '#c4b5fd',
	unknown: '#64748b',
	preview: '#fbbf24',
	warm: '#fb923c',
	warmCore: 'rgba(254, 215, 170, 0.95)',
	hot: '#f43f5e'
} as const;

export const MINUS = '−';

export const font = (dpr: number, size = 10.5, weight = 400) =>
	`${weight} ${Math.round(size * dpr)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

/** A colour (#rrggbb, or rgb()/rgba()) at opacity `a`. */
export function alpha(color: string, a: number): string {
	const fn = /^rgba?\(([^)]+)\)$/.exec(color);
	if (fn) {
		const [r, g, b] = fn[1].split(',').map((part) => part.trim());
		return `rgba(${r}, ${g}, ${b}, ${a})`;
	}
	const n = Number.parseInt(color.slice(1), 16);
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export function clear(s: Surface) {
	s.ctx.fillStyle = C.bg;
	s.ctx.fillRect(0, 0, s.width, s.height);
}

export function line(s: Surface, x1: number, y1: number, x2: number, y2: number, style: string) {
	const { ctx } = s;
	ctx.strokeStyle = style;
	ctx.beginPath();
	ctx.moveTo(x1, y1);
	ctx.lineTo(x2, y2);
	ctx.stroke();
}

/** Strokes a path three times (wide glow, halo, bright core) for a phosphor look. */
export function glowStroke(s: Surface, path: Path2D, glow: string, halo: string, core: string) {
	const { ctx, dpr } = s;
	ctx.save();
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	ctx.globalCompositeOperation = 'lighter';
	ctx.strokeStyle = glow;
	ctx.lineWidth = 9 * dpr;
	ctx.stroke(path);
	ctx.strokeStyle = halo;
	ctx.lineWidth = 3.6 * dpr;
	ctx.stroke(path);
	ctx.globalCompositeOperation = 'source-over';
	ctx.strokeStyle = core;
	ctx.lineWidth = 1.4 * dpr;
	ctx.stroke(path);
	ctx.restore();
}

/** A phosphor trace in one palette colour (the core is a pale tint of it). */
export function glowIn(s: Surface, path: Path2D, hex: string, strength = 1) {
	glowStroke(
		s,
		path,
		alpha(hex, 0.09 * strength),
		alpha(hex, 0.26 * strength),
		alpha(hex, Math.min(1, 0.55 + 0.4 * strength))
	);
}

/** A thin dashed stroke: the look of anything drawn from an unknown or placeholder value. */
export function dashedStroke(s: Surface, path: Path2D, style: string, width = 1.4) {
	const { ctx, dpr } = s;
	ctx.save();
	ctx.setLineDash([5 * dpr, 4 * dpr]);
	ctx.lineWidth = width * dpr;
	ctx.lineJoin = 'round';
	ctx.strokeStyle = style;
	ctx.stroke(path);
	ctx.restore();
}

/** Glow when known, dashed slate while unknown. */
export function honestStroke(s: Surface, path: Path2D, hex: string, known: boolean, strength = 1) {
	if (known) glowIn(s, path, hex, strength);
	else dashedStroke(s, path, alpha(C.unknown, 0.95));
}

/** Text with a translucent dark chip behind it, so labels stay readable over bright data. */
export function chipText(
	s: Surface,
	text: string,
	x: number,
	y: number,
	align: 'left' | 'center' | 'right' = 'left',
	color: string = C.text
) {
	const { ctx, dpr } = s;
	const tw = ctx.measureText(text).width;
	const left = align === 'center' ? x - tw / 2 : align === 'right' ? x - tw : x;
	ctx.save();
	ctx.textBaseline = 'middle';
	ctx.fillStyle = 'rgba(6, 8, 11, 0.66)';
	ctx.fillRect(left - 3 * dpr, y - 7 * dpr, tw + 6 * dpr, 14 * dpr);
	ctx.fillStyle = color;
	ctx.textAlign = 'left';
	ctx.fillText(text, left, y);
	ctx.restore();
}

/** A plain label (no chip). */
export function label(
	s: Surface,
	text: string,
	x: number,
	y: number,
	color: string = C.textDim,
	align: CanvasTextAlign = 'left',
	size = 10,
	weight = 400
) {
	const { ctx, dpr } = s;
	ctx.save();
	ctx.font = font(dpr, size, weight);
	ctx.textAlign = align;
	ctx.textBaseline = 'middle';
	ctx.fillStyle = color;
	ctx.fillText(text, x, y);
	ctx.restore();
}

/** Rounded rectangle path. */
export function roundRect(x: number, y: number, w: number, h: number, r: number): Path2D {
	const p = new Path2D();
	const rr = Math.max(0, Math.min(r, w / 2, h / 2));
	p.moveTo(x + rr, y);
	p.arcTo(x + w, y, x + w, y + h, rr);
	p.arcTo(x + w, y + h, x, y + h, rr);
	p.arcTo(x, y + h, x, y, rr);
	p.arcTo(x, y, x + w, y, rr);
	p.closePath();
	return p;
}

/** A light rectangular grid (`cols` × `rows` divisions) inside a box. */
export function grid(
	s: Surface,
	x: number,
	y: number,
	w: number,
	h: number,
	cols: number,
	rows: number
) {
	s.ctx.lineWidth = Math.max(1, Math.round(s.dpr));
	for (let i = 1; i < cols; i++) {
		const gx = Math.round(x + (i * w) / cols) + 0.5;
		line(s, gx, y, gx, y + h, C.gridMinor);
	}
	for (let j = 1; j < rows; j++) {
		const gy = Math.round(y + (j * h) / rows) + 0.5;
		line(s, x, gy, x + w, gy, C.gridMinor);
	}
}

/** A glowing dot (playheads, the D-Motion puck). */
export function dot(s: Surface, x: number, y: number, r: number, hex: string, filled = true) {
	const { ctx, dpr } = s;
	ctx.save();
	ctx.fillStyle = alpha(hex, 0.22);
	ctx.beginPath();
	ctx.arc(x, y, r * 2.2, 0, Math.PI * 2);
	ctx.fill();
	ctx.beginPath();
	ctx.arc(x, y, r, 0, Math.PI * 2);
	if (filled) {
		ctx.fillStyle = hex;
		ctx.fill();
	} else {
		ctx.lineWidth = 1.5 * dpr;
		ctx.strokeStyle = hex;
		ctx.stroke();
	}
	ctx.restore();
}

/** A polyline through (x, y) pairs already in canvas pixels. */
export function polyline(points: ArrayLike<number>): Path2D {
	const p = new Path2D();
	for (let i = 0; i + 1 < points.length; i += 2) {
		if (i === 0) p.moveTo(points[i], points[i + 1]);
		else p.lineTo(points[i], points[i + 1]);
	}
	return p;
}

/** "1.2 kHz", "640 Hz", "38 Hz". */
export function shortHz(f: number): string {
	if (f >= 10000) return `${(f / 1000).toFixed(0)} kHz`;
	if (f >= 1000) return `${(f / 1000).toFixed(1)} kHz`;
	return `${f.toFixed(0)} Hz`;
}

/** "4 ms", "120 ms", "1.8 s". */
export function shortTime(seconds: number): string {
	if (seconds < 0.995) return `${Math.round(seconds * 1000)} ms`;
	return `${seconds.toFixed(seconds < 9.95 ? 1 : 0)} s`;
}
