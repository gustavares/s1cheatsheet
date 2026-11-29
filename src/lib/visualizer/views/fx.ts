/**
 * @file fx.ts
 * @description Effects view. The S-1's sound is mono until CHORUS and PAN, then stereo through
 * DELAY and REVERB (signal flow, p.72), so width is measured from the left and right audio:
 * a goniometer (vectorscope) with correlation and balance. Delay repeats are drawn from DELAY
 * (CC 92) and its time (CC 90) with the feedback you set here (no CC), under the measured
 * level since the last note, so the echoes you hear line up (or don't) with the model. The
 * reverb tail's decay rate is measured from the level after the note ends.
 */
import {
	C,
	alpha,
	chipText,
	font,
	label,
	line,
	roundRect,
	shortTime,
	type Surface
} from '../draw.js';
import type { FrameInput } from '../frame.js';
import { decayRate } from '../levels.js';
import { stereoStats, vectorscopePoints, type StereoStats } from '../stereo.js';
import { lastNote } from '#lib/synth/state.js';
import { delayModel, delayTaps } from '#lib/synth/model.js';
import { ccDisplay, isLive } from '#lib/synth/params.js';
import { legend, midiColor, unknownNote } from './common.js';

const CCS = [93, 92, 90, 91, 89];
const TAP_FLOOR_DB = -48;

export interface FxState {
	scope: HTMLCanvasElement | null;
	gain: number;
	stats: StereoStats | null;
}

export const createFxState = (): FxState => ({ scope: null, gain: 2, stats: null });

function drawScope(s: Surface, f: FrameInput, st: FxState, x: number, y: number, size: number) {
	const { ctx, dpr } = s;
	const px = Math.max(16, Math.round(size));
	if (!st.scope || st.scope.width !== px) {
		st.scope = document.createElement('canvas');
		st.scope.width = px;
		st.scope.height = px;
	}
	const sc = st.scope.getContext('2d');
	if (!sc) return;
	// Persistence: fade the last frames, then add this one.
	sc.globalCompositeOperation = 'source-over';
	sc.fillStyle = 'rgba(6, 8, 11, 0.28)';
	sc.fillRect(0, 0, px, px);
	const stereo = f.audio?.stereo;
	if (stereo) {
		const pts = vectorscopePoints(stereo.l, stereo.r, 1024);
		let peak = 0;
		for (let i = 0; i < pts.length; i++) peak = Math.max(peak, Math.abs(pts[i]));
		const target = peak > 1e-4 ? Math.min(40, 0.9 / peak) : st.gain;
		st.gain += (target - st.gain) * 0.1;
		const half = px / 2;
		sc.globalCompositeOperation = 'lighter';
		sc.strokeStyle = alpha(C.audio, 0.55);
		sc.lineWidth = Math.max(1, dpr * 0.9);
		sc.beginPath();
		for (let i = 0; i < pts.length; i += 2) {
			const qx = half + pts[i] * st.gain * half;
			const qy = half - pts[i + 1] * st.gain * half;
			if (i === 0) sc.moveTo(qx, qy);
			else sc.lineTo(qx, qy);
		}
		sc.stroke();
		st.stats = stereoStats(stereo.l, stereo.r);
	} else {
		st.stats = null;
	}
	ctx.fillStyle = '#040608';
	ctx.fill(roundRect(x, y, size, size, 8 * dpr));
	ctx.save();
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	const c = { x: x + size / 2, y: y + size / 2 };
	line(s, c.x, y + 6 * dpr, c.x, y + size - 6 * dpr, C.gridMajor);
	line(s, x + 6 * dpr, c.y, x + size - 6 * dpr, c.y, C.gridMinor);
	line(s, x + size * 0.15, y + size * 0.15, x + size * 0.85, y + size * 0.85, C.gridMinor);
	line(s, x + size * 0.85, y + size * 0.15, x + size * 0.15, y + size * 0.85, C.gridMinor);
	ctx.restore();
	ctx.drawImage(st.scope, x, y, size, size);
	label(s, 'L', x + size * 0.12, y + size * 0.12, C.textDim, 'center', 9, 700);
	label(s, 'R', x + size * 0.88, y + size * 0.12, C.textDim, 'center', 9, 700);
	label(s, 'M', c.x + 8 * dpr, y + 10 * dpr, C.textDim, 'left', 9);
	if (!stereo) {
		ctx.font = font(dpr, 9.5);
		const why = !f.audio
			? 'Needs the audio input'
			: f.audio.channels < 2
				? 'Mono input: no stereo'
				: 'No stereo data';
		chipText(s, why, c.x, c.y, 'center', C.textDim);
	}
}

/** A −1…1 meter with a marker (correlation, balance). */
function meter(
	s: Surface,
	x: number,
	y: number,
	w: number,
	value: number | null,
	left: string,
	right: string,
	name: string
) {
	const { ctx, dpr } = s;
	const h = 5 * dpr;
	ctx.fillStyle = alpha(C.unknown, 0.2);
	ctx.fill(roundRect(x, y, w, h, h / 2));
	line(s, x + w / 2, y - 2 * dpr, x + w / 2, y + h + 2 * dpr, C.axis);
	if (value !== null && Number.isFinite(value)) {
		const mx = x + ((Math.max(-1, Math.min(1, value)) + 1) / 2) * w;
		ctx.fillStyle = C.audio;
		ctx.fill(roundRect(mx - 2 * dpr, y - 3 * dpr, 4 * dpr, h + 6 * dpr, 2 * dpr));
	}
	label(s, left, x, y + h + 9 * dpr, C.textDim, 'left', 8.5);
	label(s, name, x + w / 2, y + h + 9 * dpr, C.textDim, 'center', 8.5);
	label(s, right, x + w, y + h + 9 * dpr, C.textDim, 'right', 8.5);
}

export function drawFx(s: Surface, f: FrameInput, st: FxState) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const color = midiColor(f);
	const top = 30 * dpr;
	const bottom = 34 * dpr;
	const m = 10 * dpr;
	const wide = s.width / Math.max(1, s.height) >= 1.5;
	const avail = s.height - top - bottom;

	// Goniometer and its meters.
	const scopeSize = wide
		? Math.min(avail - 30 * dpr, s.width * 0.34)
		: Math.min(s.width * 0.42, avail * 0.44);
	drawScope(s, f, st, m, top, scopeSize);
	meter(
		s,
		m,
		top + scopeSize + 9 * dpr,
		scopeSize,
		st.stats?.correlation ?? null,
		'−1',
		'+1',
		'correlation'
	);
	if (!wide) {
		const sx = m + scopeSize + 12 * dpr;
		const stats = st.stats;
		const lines = stats
			? [
					`width ${Math.round(stats.width * 100)}%`,
					`balance ${stats.balance < -0.02 ? 'L' : stats.balance > 0.02 ? 'R' : ''}${Math.abs(Math.round(stats.balance * 100))}%`
				]
			: ['stereo: —'];
		lines.forEach((t, i) => label(s, t, sx, top + 10 * dpr + i * 14 * dpr, C.text, 'left', 9.5));
		meter(s, sx, top + 40 * dpr, s.width - sx - m, stats?.balance ?? null, 'L', 'R', 'balance');
	}

	// Delay repeats (model) over the measured level since the last note.
	const panelX = wide ? m + scopeSize + 18 * dpr : m;
	const panelW = s.width - panelX - m;
	const delayY = wide ? top : top + scopeSize + 30 * dpr;
	const restH = s.height - bottom - delayY;
	const delayH = Math.max(30 * dpr, restH * 0.56);
	const tailY = delayY + delayH + 12 * dpr;
	const tailH = Math.max(20 * dpr, s.height - bottom - tailY);
	const delay = delayModel(f.values, f.settings.delayFeedback, f.settings.delaySync, f.clock.bpm);
	const spanMs = Math.max(1200, Math.min(4000, delay.ms * 4 + 300));
	const taps = delayTaps(delay, spanMs);
	const tx = (ms: number) => panelX + (ms / spanMs) * panelW;
	const ty = (db: number) =>
		delayY + delayH - ((Math.max(TAP_FLOOR_DB, db) - TAP_FLOOR_DB) / -TAP_FLOOR_DB) * delayH;
	ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
	ctx.fill(roundRect(panelX, delayY, panelW, delayH, 6 * dpr));
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	for (let t = 0; t <= spanMs; t += spanMs > 2500 ? 1000 : 500) {
		const gx = Math.round(tx(t)) + 0.5;
		line(s, gx, delayY, gx, delayY + delayH, C.gridMinor);
		label(s, shortTime(t / 1000), gx, delayY + delayH + 8 * dpr, C.textDim, 'center', 8.5);
	}
	const note = lastNote(f.synth, f.now);
	if (f.audio && note) {
		const peak = f.audio.levels.peak(note.on, note.on + spanMs);
		if (peak > -80) {
			const p = new Path2D();
			let first = true;
			f.audio.levels.forEach(note.on, Math.min(f.now, note.on + spanMs), (at, db) => {
				const x = tx(at - note.on);
				const y = ty(db - peak);
				if (first) p.moveTo(x, y);
				else p.lineTo(x, y);
				first = false;
			});
			ctx.strokeStyle = alpha(C.audio, 0.85);
			ctx.lineWidth = 1.3 * dpr;
			ctx.stroke(p);
		}
	}
	line(s, tx(0) + 0.5, delayY, tx(0) + 0.5, delayY + delayH, alpha(C.ink, 0.5));
	const delayKnown = f.preview || (isLive(f.read(92)) && isLive(f.read(90)));
	for (const tap of taps) {
		const x = Math.round(tx(tap.ms)) + 0.5;
		const db = 20 * Math.log10(tap.gain);
		ctx.save();
		if (!delayKnown) ctx.setLineDash([3 * dpr, 3 * dpr]);
		ctx.strokeStyle = alpha(delayKnown ? color : C.unknown, 0.95);
		ctx.lineWidth = 2 * dpr;
		line(s, x, delayY + delayH, x, ty(db), ctx.strokeStyle as string);
		ctx.restore();
		ctx.fillStyle = delayKnown ? color : C.unknown;
		ctx.beginPath();
		ctx.arc(x, ty(db), 2.6 * dpr, 0, Math.PI * 2);
		ctx.fill();
	}
	// On a narrow panel the second caption of each pair takes its own row.
	const narrowPanel = panelW / dpr < 380;
	const row2 = (y: number) => (narrowPanel ? y + 15 * dpr : y);
	const rightX = narrowPanel ? panelX + 6 * dpr : panelX + panelW - 6 * dpr;
	const rightAlign = narrowPanel ? 'left' : 'right';
	ctx.font = font(dpr, 9);
	const delayText =
		delay.level > 0
			? `DELAY ${ccDisplay(92, f.values[92] ?? 0)} · every ${delay.synced ? `${delay.display}${delay.assumedTempo ? ' @120' : ''} = ` : ''}${Math.round(delay.ms)} ms`
			: 'DELAY level 0: no repeats';
	chipText(s, delayText, panelX + 6 * dpr, delayY + 9 * dpr, 'left', alpha(color, 1));
	chipText(
		s,
		`feedback ${f.settings.delayFeedback} (set here)`,
		rightX,
		row2(delayY + 9 * dpr),
		rightAlign,
		C.set
	);

	// Reverb tail: the measured level over the last 3 s, and its decay rate after the note ended.
	if (f.audio) {
		const from = f.now - 3000;
		const tl = (at: number) => panelX + ((at - from) / 3000) * panelW;
		const tyy = (db: number) => tailY + tailH - ((Math.max(-90, db) + 90) / 90) * tailH;
		const area = new Path2D();
		area.moveTo(panelX, tailY + tailH);
		f.audio.levels.forEach(from, f.now, (at, db) => area.lineTo(tl(at), tyy(db)));
		area.lineTo(panelX + panelW, tailY + tailH);
		area.closePath();
		ctx.fillStyle = alpha(C.audio, 0.22);
		ctx.fill(area);
		const ended = note && note.off !== null && note.off < f.now - 250 ? note.off : null;
		const decay =
			ended !== null ? decayRate(f.audio.levels, Math.max(ended + 60, from), f.now) : null;
		ctx.font = font(dpr, 9);
		chipText(
			s,
			decay
				? `tail ${Math.round(decay.dbPerSecond)} dB/s · RT60 ≈ ${shortTime(decay.rt60)} (measured)`
				: 'tail: release a note to measure its decay',
			panelX + 6 * dpr,
			tailY + 8 * dpr,
			'left',
			decay ? alpha(C.audio, 1) : C.textDim
		);
		chipText(
			s,
			`REVERB ${ccDisplay(91, f.values[91] ?? 0)} · time ${ccDisplay(89, f.values[89] ?? 0)}`,
			rightX,
			row2(tailY + 8 * dpr),
			rightAlign,
			alpha(color, 1)
		);
	} else {
		ctx.font = font(dpr, 9.5);
		chipText(
			s,
			`REVERB ${ccDisplay(91, f.values[91] ?? 0)} · time ${ccDisplay(89, f.values[89] ?? 0)} — the tail is measured from the audio input`,
			panelX + 6 * dpr,
			tailY + tailH / 2,
			'left',
			C.textDim
		);
	}

	const legendEnd = legend(s, [
		{ color: C.audio, text: 'audio (L/R, level)', short: 'audio' },
		{
			color,
			text: `≈ repeats · CHORUS ${ccDisplay(93, f.values[93] ?? 0)}`,
			short: 'repeats',
			style: delayKnown ? 'line' : 'dashed'
		},
		{ color: C.set, text: 'set here', style: 'bar' }
	]);
	unknownNote(s, f, CCS, legendEnd);
}
