/**
 * @file filter.ts
 * @description Filter view: the low-pass response from FREQ and RESO (the stand-in voice's two
 * Web Audio biquads, a model: Roland publishes no Hz or dB scale), where ENV, LFO and KYBD move
 * the cutoff, and, when audio runs, the live spectrum and harmonics underneath (measured), with
 * the passband laid on the strongest harmonic so the real roll-off can be compared.
 */
import {
	C,
	alpha,
	chipText,
	dot,
	font,
	glowIn,
	honestStroke,
	label,
	line,
	shortHz,
	type Surface
} from '../draw.js';
import type { FrameInput } from '../frame.js';
import { harmonicLevels } from '../harmonics.js';
import { envelopeNow, liveVoices, newestVoice } from '../live.js';
import {
	filterModel,
	filterResponseDb,
	KYBD_PIVOT_NOTE,
	modulatedCutoff,
	envelopeCutoff,
	envelopeModel,
	type FilterModel
} from '#lib/synth/model.js';
import { isLive } from '#lib/synth/params.js';
import {
	dbAxis,
	frequencyAxis,
	hzOfX,
	legend,
	midiColor,
	plotBox,
	unknownNote,
	xOfHz,
	type Box
} from './common.js';

const DB_MIN = -48;
const DB_MAX = 24;
const CCS = [74, 71, 24, 25, 26];

export interface FilterState {
	/** Smoothed spectrum level per plot column. */
	spectrum: Float32Array | null;
}

export const createFilterState = (): FilterState => ({ spectrum: null });

/**
 * Where the cutoff is right now: the newest voice's envelope sweep (as the stand-in voice
 * schedules it), then the LFO and that voice's note (the page's model).
 */
export function cutoffNow(f: FrameInput, m: FilterModel): { hz: number; moving: boolean } {
	const voice = newestVoice(liveVoices(f));
	let hz = m.cutoff;
	if (voice) {
		const en = envelopeNow(f, voice, f.lfo);
		hz = envelopeCutoff(m, envelopeModel(f.values), en.t, en.gate);
	}
	const semitones = voice ? voice.note - KYBD_PIVOT_NOTE : 0;
	hz = modulatedCutoff(m, hz, f.lfo.value, semitones);
	return { hz, moving: Math.abs(hz - m.cutoff) / m.cutoff > 0.01 };
}

function responsePath(
	b: Box,
	cutoff: number,
	qDb: number,
	yOf: (db: number) => number,
	step: number
): Path2D {
	const p = new Path2D();
	for (let x = b.x; x <= b.x + b.w + 0.5; x += step) {
		const y = yOf(filterResponseDb(hzOfX(b, x), cutoff, qDb));
		if (x === b.x) p.moveTo(x, y);
		else p.lineTo(x, y);
	}
	return p;
}

/** The live spectrum as a faint area, shifted so its strongest level sits on 0 dB. */
function drawSpectrum(
	s: Surface,
	f: FrameInput,
	b: Box,
	st: FilterState,
	yOf: (db: number) => number
) {
	const audio = f.audio;
	if (!audio?.freq) return null;
	const cols = Math.max(1, Math.floor(b.w / s.dpr));
	if (!st.spectrum || st.spectrum.length !== cols) st.spectrum = new Float32Array(cols).fill(-140);
	const { freq, binHz } = audio;
	let top = -Infinity;
	for (let c = 0; c < cols; c++) {
		const fa = hzOfX(b, b.x + (c / cols) * b.w);
		const fb = hzOfX(b, b.x + ((c + 1) / cols) * b.w);
		let v = -Infinity;
		const i0 = Math.max(1, Math.floor(fa / binHz));
		const i1 = Math.min(freq.length - 1, Math.max(i0, Math.ceil(fb / binHz)));
		for (let i = i0; i <= i1; i++) if (freq[i] > v) v = freq[i];
		// Silent bins come back as −Infinity; −∞ − −∞ would turn the column into NaN for good.
		if (!Number.isFinite(v)) v = audio.minDb - 20;
		const prev = Number.isFinite(st.spectrum[c]) ? st.spectrum[c] : v;
		st.spectrum[c] = v > prev ? v : prev + (v - prev) * 0.25;
		if (st.spectrum[c] > top) top = st.spectrum[c];
	}
	if (!(top > audio.minDb + 6)) return null;
	const area = new Path2D();
	area.moveTo(b.x, b.y + b.h);
	for (let c = 0; c < cols; c++) {
		area.lineTo(b.x + (c / cols) * b.w, Math.min(b.y + b.h, yOf(st.spectrum[c] - top)));
	}
	area.lineTo(b.x + b.w, b.y + b.h);
	area.closePath();
	const grad = s.ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
	grad.addColorStop(0, alpha(C.warm, 0.38));
	grad.addColorStop(1, alpha(C.warm, 0.02));
	s.ctx.fillStyle = grad;
	s.ctx.fill(area);
	return top;
}

/**
 * The model drawn over the Spectrum view, on that view's own axes (full width, 20 Hz to
 * `fMax`, `minDb`…`maxDb` top to bottom), hung from the spectrum's strongest level `topDb`.
 */
export function drawFilterOnSpectrum(
	s: Surface,
	f: FrameInput,
	topDb: number,
	minDb: number,
	maxDb: number,
	fMax: number
) {
	const { dpr } = s;
	const m = filterModel(f.values);
	const known = f.preview || (isLive(f.read(74)) && isLive(f.read(71)));
	const color = midiColor(f);
	const b: Box = { x: 0, y: 0, w: s.width, h: s.height };
	const yOf = (db: number) =>
		s.height -
		((Math.max(minDb, Math.min(maxDb, topDb + db)) - minDb) / (maxDb - minDb)) * s.height;
	const xOf = (hz: number) => (Math.log(hz / 20) / Math.log(fMax / 20)) * s.width;
	// Where the cutoff is now (envelope, LFO, key follow): what's shaping this spectrum.
	const now = cutoffNow(f, m);
	const path = new Path2D();
	for (let x = 0; x <= s.width; x += Math.max(1, 2 * dpr)) {
		const hz = 20 * Math.pow(fMax / 20, x / s.width);
		const y = yOf(filterResponseDb(hz, now.hz, m.qDb));
		if (x === 0) path.moveTo(x, y);
		else path.lineTo(x, y);
	}
	honestStroke(s, path, color, known, 0.8);
	const cx = xOf(now.hz);
	s.ctx.font = font(dpr, 9.5);
	chipText(
		s,
		`filter ≈${shortHz(now.hz)}`,
		Math.min(b.w - 60 * dpr, cx + 6 * dpr),
		30 * dpr,
		'left',
		alpha(color, 1)
	);
}

export function drawFilter(s: Surface, f: FrameInput, st: FilterState) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const b = plotBox(s, 34, 34, 30, 10);
	const yOf = (db: number) =>
		b.y + ((DB_MAX - Math.max(DB_MIN, Math.min(DB_MAX, db))) / (DB_MAX - DB_MIN)) * b.h;
	frequencyAxis(s, b);
	dbAxis(s, b, DB_MIN, DB_MAX, 12, yOf);

	const m = filterModel(f.values);
	const color = midiColor(f);
	const known = ['74', '71'].every((cc) => isLive(f.read(Number(cc)))) || f.preview;

	// Measured: the live spectrum and the harmonics of the detected pitch, under the model.
	const top = drawSpectrum(s, f, b, st, yOf);
	if (top !== null && f.audio?.pitch && f.audio.freq) {
		const levels = harmonicLevels(f.audio.freq, f.audio.binHz, f.audio.pitch.frequency, 24);
		for (let k = 1; k <= levels.length; k++) {
			const v = levels[k - 1];
			if (!Number.isFinite(v)) continue;
			dot(s, xOfHz(b, f.audio.pitch.frequency * k), yOf(v - top), 2.2 * dpr, C.audio);
		}
	}

	// Modulation ranges along the top: how far ENV opens the cutoff, how far the LFO swings it.
	const bandY = b.y + 4 * dpr;
	const envTop = Math.min(24000, m.cutoff * Math.pow(2, m.envOctaves));
	if (m.envOctaves > 0.01) {
		const x0 = xOfHz(b, m.cutoff);
		const x1 = xOfHz(b, envTop);
		ctx.fillStyle = alpha(color, isLive(f.read(24)) || f.preview ? 0.22 : 0.1);
		ctx.fillRect(x0, bandY, x1 - x0, 5 * dpr);
		label(s, 'ENV', x1 + 4 * dpr, bandY + 2.5 * dpr, alpha(color, 0.9), 'left', 9);
	}
	if (m.lfoOctaves > 0.01) {
		const x0 = xOfHz(b, Math.max(10, m.cutoff / Math.pow(2, m.lfoOctaves)));
		const x1 = xOfHz(b, Math.min(24000, m.cutoff * Math.pow(2, m.lfoOctaves)));
		ctx.fillStyle = alpha(C.set, 0.18);
		ctx.fillRect(x0, bandY + 8 * dpr, x1 - x0, 4 * dpr);
		label(s, 'LFO ±', x1 + 4 * dpr, bandY + 10 * dpr, alpha(C.set, 0.9), 'left', 9);
	}

	// The model at the knob positions, then where modulation has the cutoff now.
	const step = Math.max(1, 2 * dpr);
	const base = responsePath(b, m.cutoff, m.qDb, yOf, step);
	const now = cutoffNow(f, m);
	if (now.moving) {
		// The knobs' own position as a thin line; where modulation has the cutoff now, bright.
		if (known) {
			ctx.save();
			ctx.strokeStyle = alpha(color, 0.38);
			ctx.lineWidth = 1.2 * dpr;
			ctx.stroke(base);
			ctx.restore();
		} else {
			honestStroke(s, base, color, false);
		}
		glowIn(s, responsePath(b, now.hz, m.qDb, yOf, step), color, 1);
	} else {
		honestStroke(s, base, color, known, 1);
	}
	const cx = xOfHz(b, now.hz);
	ctx.save();
	ctx.setLineDash([3 * dpr, 4 * dpr]);
	ctx.lineWidth = Math.max(1, dpr);
	line(
		s,
		Math.round(cx) + 0.5,
		b.y + 16 * dpr,
		Math.round(cx) + 0.5,
		b.y + b.h,
		alpha(color, 0.55)
	);
	ctx.restore();
	ctx.font = font(dpr, 9.5);
	chipText(
		s,
		known ? `≈${shortHz(now.hz)}` : 'FREQ ?',
		cx,
		b.y + b.h - 9 * dpr,
		'center',
		known ? alpha(color, 1) : C.textDim
	);
	if (m.selfOscillating) {
		chipText(
			s,
			'self-oscillates at max RESO (p.15)',
			Math.min(b.x + b.w - 4 * dpr, cx + 8 * dpr),
			yOf(DB_MAX - 4),
			'left',
			C.warmCore
		);
	}

	const legendEnd = legend(s, [
		{
			color,
			text: f.preview ? 'Preview model' : '≈ model from FREQ · RESO',
			short: '≈ model',
			style: known ? 'line' : 'dashed'
		},
		...(top !== null
			? [
					{ color: C.warm, text: 'live spectrum', short: 'spectrum', style: 'bar' as const },
					{ color: C.audio, text: 'harmonics', short: 'harm.', style: 'dot' as const }
				]
			: [])
	]);
	unknownNote(s, f, CCS, legendEnd);
}
