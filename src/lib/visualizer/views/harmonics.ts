/**
 * @file harmonics.ts (view)
 * @description Harmonics view, all measured from the audio: bars for the fundamental and its
 * harmonics 2–16 relative to the strongest, odd ones green and even ones amber, with the ideal
 * sawtooth (every harmonic at 1/n) and square (odd ones at 1/n) from the manual's p.12 charts as
 * reference lines, so "square vs saw" and the filter's roll-off are readable at a glance.
 */
import { C, alpha, chipText, font, label, line, roundRect, type Surface } from '../draw.js';
import type { FrameInput } from '../frame.js';
import {
	HARMONIC_COUNT,
	harmonicLevels,
	relativeLevels,
	sawReferenceDb,
	squareReferenceDb
} from '../harmonics.js';
import { legend } from './common.js';

const FLOOR_DB = -60;

export interface HarmonicsState {
	smoothed: Float64Array;
	/** When a pitch was last seen (bars fade out after it's lost). */
	heardAt: number;
}

export const createHarmonicsState = (): HarmonicsState => ({
	smoothed: new Float64Array(HARMONIC_COUNT).fill(FLOOR_DB),
	heardAt: -Infinity
});

/** The bars' current levels (dB relative to the strongest), smoothed: fast up, slower down. */
export function updateHarmonics(f: FrameInput, st: HarmonicsState): Float64Array | null {
	const audio = f.audio;
	if (!audio?.freq || !audio.pitch) {
		for (let k = 0; k < st.smoothed.length; k++)
			st.smoothed[k] += (FLOOR_DB - st.smoothed[k]) * 0.08;
		return null;
	}
	st.heardAt = f.now;
	const rel = relativeLevels(
		harmonicLevels(
			audio.freq,
			audio.binHz,
			audio.pitch.frequency,
			HARMONIC_COUNT,
			Math.min(20000, audio.sampleRate / 2)
		)
	);
	for (let k = 0; k < rel.length; k++) {
		const v = Number.isFinite(rel[k]) ? Math.max(FLOOR_DB, rel[k]) : FLOOR_DB;
		const prev = st.smoothed[k];
		st.smoothed[k] = v > prev ? prev + (v - prev) * 0.6 : prev + (v - prev) * 0.18;
	}
	return rel;
}

export function drawHarmonics(s: Surface, f: FrameInput, st: HarmonicsState) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const rel = updateHarmonics(f, st);
	const left = 34 * dpr;
	const right = 10 * dpr;
	const top = 38 * dpr;
	const bottom = 40 * dpr;
	const w = s.width - left - right;
	const h = s.height - top - bottom;
	const yOf = (db: number) => top + (Math.min(0, Math.max(FLOOR_DB, db)) / FLOOR_DB) * h;

	ctx.lineWidth = Math.max(1, Math.round(dpr));
	for (let db = 0; db >= FLOOR_DB; db -= 12) {
		const y = Math.round(yOf(db)) + 0.5;
		line(s, left, y, left + w, y, db === 0 ? C.axis : C.gridMinor);
		label(s, db === 0 ? '0 dB' : `−${-db}`, left - 5 * dpr, y, C.textDim, 'right', 9);
	}

	const slot = w / HARMONIC_COUNT;
	const barW = Math.max(3 * dpr, slot * 0.62);
	const centre = (k: number) => left + (k - 0.5) * slot;
	for (let k = 1; k <= HARMONIC_COUNT; k++) {
		const v = st.smoothed[k - 1];
		const odd = k % 2 === 1;
		const hex = odd ? C.audio : C.warm;
		const y = yOf(v);
		const x = centre(k) - barW / 2;
		ctx.fillStyle = alpha(hex, 0.12);
		ctx.fill(roundRect(x, top, barW, h, 2 * dpr));
		if (v > FLOOR_DB + 0.5) {
			const grad = ctx.createLinearGradient(0, y, 0, top + h);
			grad.addColorStop(0, alpha(hex, 0.95));
			grad.addColorStop(1, alpha(hex, 0.25));
			ctx.fillStyle = grad;
			ctx.fill(roundRect(x, y, barW, top + h - y, 2 * dpr));
		}
		label(
			s,
			k === 1 ? 'f₀' : String(k),
			centre(k),
			top + h + 11 * dpr,
			odd ? alpha(C.audio, 0.9) : alpha(C.warm, 0.9),
			'center',
			9.5,
			k === 1 ? 700 : 400
		);
	}

	// Ideal waves (manual p.12). Saw: every harmonic at 1/n, a dashed line across the bars.
	// Square: odd harmonics at the same 1/n (so a tick on each odd bar) and none even (a mark on
	// the floor), since on a line it would hide under the saw's.
	const sawPath = new Path2D();
	for (let k = 1; k <= HARMONIC_COUNT; k++) {
		const y = yOf(sawReferenceDb(k));
		if (k === 1) sawPath.moveTo(centre(k), y);
		else sawPath.lineTo(centre(k), y);
	}
	ctx.save();
	ctx.setLineDash([2 * dpr, 3 * dpr]);
	ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
	ctx.lineWidth = 1.2 * dpr;
	ctx.stroke(sawPath);
	ctx.restore();
	ctx.fillStyle = 'rgba(196, 181, 253, 0.9)';
	for (let k = 1; k <= HARMONIC_COUNT; k++) {
		const v = squareReferenceDb(k);
		const y = Number.isFinite(v) ? yOf(v) : top + h - 2 * dpr;
		const tw = Number.isFinite(v) ? barW + 4 * dpr : barW * 0.5;
		ctx.fillRect(centre(k) - tw / 2, y - dpr, tw, 2 * dpr);
	}

	if (!rel && f.now - st.heardAt > 1500) {
		ctx.font = font(dpr, 10);
		chipText(
			s,
			f.audio ? 'No stable pitch: hold a note' : 'Harmonics need the audio input',
			left + w / 2,
			top + h / 2,
			'center',
			C.textDim
		);
	}
	legend(s, [
		{ color: C.audio, text: 'odd', style: 'bar' },
		{ color: C.warm, text: 'even', style: 'bar' },
		{ color: 'rgba(226, 232, 240, 0.7)', text: 'ideal saw 1/n', short: 'saw', style: 'dashed' },
		{
			color: 'rgba(196, 181, 253, 0.9)',
			text: 'ideal square (odd only)',
			short: 'square',
			style: 'bar'
		}
	]);
}
