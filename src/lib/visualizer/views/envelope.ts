/**
 * @file envelope.ts
 * @description Envelope view: the ADSR shape from ATTACK, DECAY, SUSTAIN and RELEASE (the stand-in
 * voice's envelope: a model, as Roland gives no times for the knobs), a dot riding it for each
 * sounding voice from the S-1's Note On and Note Off, and the measured audio level of the newest
 * note on the same axes. The time axis has three regions so short and long stages both read.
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
	polyline,
	shortTime,
	type Surface
} from '../draw.js';
import type { FrameInput } from '../frame.js';
import { envelopeNow, liveVoices } from '../live.js';
import {
	envelopeAxis,
	envelopeLevel,
	envelopeModel,
	envelopeShape,
	envelopeX
} from '#lib/synth/model.js';
import { decodeChoice, isLive } from '#lib/synth/params.js';
import { legend, midiColor, plotBox, unknownNote } from './common.js';

const CCS = [73, 75, 30, 72, 28, 29];
const STAGE_WORD = {
	attack: 'ATTACK',
	decay: 'DECAY',
	sustain: 'SUSTAIN',
	release: 'RELEASE',
	idle: ''
};

export function drawEnvelope(s: Surface, f: FrameInput) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const b = plotBox(s, 14, 40, 30, 12);
	const env = envelopeModel(f.values);
	const axis = envelopeAxis(env);
	const color = midiColor(f);
	const known = f.preview || [73, 75, 30, 72].every((cc) => isLive(f.read(cc)));
	const X = (x: number) => b.x + x * b.w;
	const Y = (level: number) => b.y + b.h * (1 - 0.92 * Math.max(0, Math.min(1, level)));

	// Regions: onset (attack + decay), hold (key down), release.
	const w = axis.widths;
	const bounds = [0, w.onset, w.onset + w.hold, 1];
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	line(s, b.x, Y(0) + 0.5, b.x + b.w, Y(0) + 0.5, C.axis);
	for (const x of bounds.slice(1, 3)) {
		ctx.save();
		ctx.setLineDash([3 * dpr, 4 * dpr]);
		line(s, Math.round(X(x)) + 0.5, b.y, Math.round(X(x)) + 0.5, Y(0), C.gridMajor);
		ctx.restore();
	}
	for (const level of [0.25, 0.5, 0.75, 1]) {
		line(s, b.x, Math.round(Y(level)) + 0.5, b.x + b.w, Math.round(Y(level)) + 0.5, C.gridMinor);
	}
	const regionY = Y(0) + 11 * dpr;
	label(
		s,
		`A ${shortTime(env.attack)} · D ${shortTime(env.decay)}`,
		X(w.onset / 2),
		regionY,
		C.textDim,
		'center',
		9.5
	);
	label(s, 'key held', X(w.onset + w.hold / 2), regionY, C.textDim, 'center', 9.5);
	label(
		s,
		`R ${shortTime(env.release)}`,
		X(w.onset + w.hold + w.release / 2),
		regionY,
		C.textDim,
		'center',
		9.5
	);

	// AMP on GATE: the volume ignores the envelope (it still moves FILTER ENV and PWM).
	const gateAmp = decodeChoice('ampMode', f.values[28] ?? 0) === 0;
	const shape = envelopeShape(env, axis);
	const pts = new Float64Array(shape.length);
	for (let i = 0; i < shape.length; i += 2) {
		pts[i] = X(shape[i]);
		pts[i + 1] = Y(shape[i + 1]);
	}
	if (gateAmp) {
		const gate = new Path2D();
		gate.moveTo(X(0), Y(0));
		gate.lineTo(X(0), Y(1));
		gate.lineTo(X(w.onset + w.hold), Y(1));
		gate.lineTo(X(w.onset + w.hold), Y(0));
		ctx.save();
		ctx.setLineDash([2 * dpr, 3 * dpr]);
		ctx.strokeStyle = alpha(C.ink, 0.5);
		ctx.lineWidth = 1.2 * dpr;
		ctx.stroke(gate);
		ctx.restore();
		ctx.font = font(dpr, 9.5);
		chipText(
			s,
			'AMP: GATE — volume follows the key; the envelope still drives FILTER ENV and PWM',
			b.x + 4 * dpr,
			b.y + 4 * dpr,
			'left',
			C.text
		);
	}
	honestStroke(s, polyline(pts), color, known, gateAmp ? 0.45 : 1);
	ctx.font = font(dpr, 9);
	const sLevel = Y(env.sustain);
	chipText(
		s,
		`S ${Math.round(env.sustain * 100)}%`,
		X(w.onset + w.hold / 2),
		Math.min(Y(0) - 8 * dpr, sLevel + 10 * dpr),
		'center',
		alpha(color, 1)
	);

	// Measured: the newest note's audio level, on the same time axis.
	const voices = liveVoices(f);
	const newest = voices.reduce<(typeof voices)[number]>(
		(a, v) => (v && (!a || v.on > a.on) ? v : a),
		null
	);
	if (f.audio && f.ui.audioTrace && newest) {
		const en = envelopeNow(f, newest, f.lfo);
		const start = f.now - en.t * 1000;
		const peak = f.audio.levels.peak(start, f.now);
		if (peak > -70) {
			const trace = new Path2D();
			let first = true;
			f.audio.levels.forEach(start, f.now, (at, db) => {
				const t = (at - start) / 1000;
				const x = X(envelopeX(axis, env, t, en.gate));
				const y = Y(Math.pow(10, (db - peak) / 20));
				if (first) trace.moveTo(x, y);
				else trace.lineTo(x, y);
				first = false;
			});
			glowIn(s, trace, C.audio, 0.7);
		}
	}

	// A dot per sounding voice, riding the envelope (with a short trail).
	let stageText = '';
	voices.forEach((voice, i) => {
		if (!voice) return;
		const en = envelopeNow(f, voice, f.lfo);
		// The last 1.2 s of this trigger's path (same start and gate, so the same curve).
		const trail: number[] = [];
		const from = Math.max(0, en.t - 1.2);
		const stepT = Math.max(0.004, (en.t - from) / 48);
		for (let t = from; t <= en.t + 1e-9; t += stepT) {
			trail.push(X(envelopeX(axis, env, t, en.gate)), Y(envelopeLevel(env, t, en.gate)));
		}
		if (trail.length >= 4) glowIn(s, polyline(trail), color, 0.55);
		const x = X(envelopeX(axis, env, en.t, en.gate));
		dot(s, x, Y(en.level), (i === 0 ? 4 : 3.2) * dpr, color);
		if (voice === newest) stageText = STAGE_WORD[en.stage];
	});
	if (stageText && newest) {
		const en = envelopeNow(f, newest, f.lfo);
		ctx.font = font(dpr, 9.5, 700);
		chipText(
			s,
			stageText,
			X(envelopeX(axis, env, en.t, en.gate)),
			Math.max(b.y + 8 * dpr, Y(en.level) - 14 * dpr),
			'center',
			alpha(color, 1)
		);
	}

	const legendEnd = legend(s, [
		{
			color,
			text: f.preview ? 'Preview envelope' : '≈ model from A · D · S · R',
			short: '≈ model',
			style: known ? 'line' : 'dashed'
		},
		{ color, text: 'note (MIDI)', short: 'note', style: 'dot' },
		...(f.audio && f.ui.audioTrace ? [{ color: C.audio, text: 'audio level', short: 'audio' }] : [])
	]);
	unknownNote(s, f, CCS, legendEnd);
}
