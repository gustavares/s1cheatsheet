/**
 * @file lfo.ts
 * @description LFO view: the WAVE FORM shape scrolling at the LFO's speed, the sine that MIDI
 * modulation and D-MOTION's Mod use (manual pp. 22, 25), and how deep the LFO reaches into
 * pitch (OSCILLATOR LFO), cutoff (FILTER LFO) and pulse width (PWM DEPTH with PWM SRC on LFO),
 * each with a needle moving by the LFO. The speed is labelled by where it comes from: measured
 * vibrato, LFO Sync at the clock tempo, or illustrative (no Hz published for RATE).
 */
import {
	C,
	alpha,
	chipText,
	dot,
	font,
	honestStroke,
	label,
	line,
	roundRect,
	type Surface
} from '../draw.js';
import type { FrameInput } from '../frame.js';
import { lfoValue } from '#lib/synth/model.js';
import { ccName, choice, decodeChoice, isLive } from '#lib/synth/params.js';
import { legend, midiColor, unknownNote } from './common.js';

const CCS = [12, 3, 13, 25, 15, 16, 17];
/** Cycles across the scrolling trace. */
const CYCLES = 3;

export function lfoSpeedText(f: FrameInput): string {
	const { lfo } = f;
	const hz = lfo.hz >= 10 ? lfo.hz.toFixed(1) : lfo.hz.toFixed(2);
	switch (lfo.basis) {
		case 'measured':
			return `${hz} Hz measured from the vibrato`;
		case 'synced':
			return `${lfo.display} at ${f.clock.bpm} BPM = ${hz} Hz`;
		case 'synced-assumed':
			return `${lfo.display} (no MIDI clock: drawn at 120 BPM)`;
		case 'illustrative':
			return `RATE ${lfo.display}: speed illustrative (no Hz published)`;
	}
}

export function drawLfo(s: Surface, f: FrameInput) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const color = midiColor(f);
	const m = 10 * dpr;
	const meters = 4;
	const meterH = Math.min(20 * dpr, (s.height * 0.42) / meters);
	const top = 30 * dpr;
	const waveBottom = s.height - meters * meterH - 30 * dpr;
	const waveH = Math.max(30 * dpr, waveBottom - top);
	const x0 = m;
	const w = s.width - 2 * m;
	const mid = top + waveH / 2;
	const amp = waveH * 0.4;

	ctx.lineWidth = Math.max(1, Math.round(dpr));
	for (let c = 1; c < CYCLES; c++) {
		const gx = Math.round(x0 + (c * w) / CYCLES) + 0.5;
		line(s, gx, top, gx, top + waveH, C.gridMinor);
	}
	line(s, x0, Math.round(mid) + 0.5, x0 + w, Math.round(mid) + 0.5, C.axis);

	// The shape, newest on the right: CYCLES cycles back from the current phase.
	const known = f.preview || isLive(f.read(12));
	const path = new Path2D();
	const steps = Math.max(64, Math.round(w / (1.5 * dpr)));
	for (let i = 0; i <= steps; i++) {
		const phase = f.lfo.phase - CYCLES * (1 - i / steps);
		const y = mid - lfoValue(f.lfo.wave, phase) * amp;
		const x = x0 + (i / steps) * w;
		if (i === 0) path.moveTo(x, y);
		else path.lineTo(x, y);
	}
	honestStroke(s, path, color, known);
	dot(s, x0 + w, mid - f.lfo.value * amp, 3.5 * dpr, color);
	if (!known) {
		// The readout names the shape; while WAVE FORM is unknown, say this one is a placeholder.
		const waveName = choice('lfoWave').options[decodeChoice('lfoWave', f.values[12] ?? 0)].label;
		ctx.font = font(dpr, 9.5, 700);
		chipText(s, `${waveName.toUpperCase()} ?`, x0 + 4 * dpr, top + 8 * dpr, 'left', C.textDim);
	}

	// MIDI modulation (CC 1, and D-MOTION's Mod) uses the LFO's sine at LFO Mod Depth (CC 17).
	const modSent = f.synth.performance.mod / 127;
	const modDepth = (f.values[17] ?? 0) / 127;
	const sine = new Path2D();
	const sAmp = amp * 0.35 * Math.max(0.08, modDepth * Math.max(0.15, modSent));
	for (let i = 0; i <= steps; i++) {
		const phase = f.lfo.phase - CYCLES * (1 - i / steps);
		const y = mid + amp * 0.62 - Math.sin(2 * Math.PI * phase) * sAmp;
		if (i === 0) sine.moveTo(x0 + (i / steps) * w, y);
		else sine.lineTo(x0 + (i / steps) * w, y);
	}
	ctx.save();
	ctx.globalAlpha = modSent > 0 ? 0.9 : 0.35;
	ctx.setLineDash(modSent > 0 ? [] : [3 * dpr, 4 * dpr]);
	ctx.lineWidth = 1.2 * dpr;
	ctx.strokeStyle = C.set;
	ctx.stroke(sine);
	ctx.restore();
	ctx.font = font(dpr, 9);
	chipText(
		s,
		modSent > 0
			? `MOD sine · CC 1 sent ${f.synth.performance.mod}`
			: 'MOD sine: CC 1 / D-MOTION Mod (not transmitted)',
		x0 + w,
		mid + amp * 0.62 + 12 * dpr,
		'right',
		alpha(C.set, 0.95)
	);

	// Depth meters with needles that move by the LFO.
	const pwmOnLfo = decodeChoice('pwmSource', f.values[16] ?? 0) === 2;
	const rows: { name: string; cc: number; active: boolean; note?: string; drive: number }[] = [
		{ name: 'PITCH', cc: 13, active: true, drive: f.lfo.value },
		{ name: 'CUTOFF', cc: 25, active: true, drive: f.lfo.value },
		{
			name: 'PWM',
			cc: 15,
			active: pwmOnLfo,
			note: pwmOnLfo
				? undefined
				: `SRC ${choice('pwmSource').options[decodeChoice('pwmSource', f.values[16] ?? 0)].short}`,
			drive: f.lfo.value
		},
		{ name: 'MOD DEPTH', cc: 17, active: modSent > 0, drive: Math.sin(2 * Math.PI * f.lfo.phase) }
	];
	const labelW = 74 * dpr;
	const barX = x0 + labelW;
	const barW = Math.max(20, w - labelW - 84 * dpr);
	rows.forEach((row, i) => {
		const y = waveBottom + 12 * dpr + i * meterH;
		const reading = f.read(row.cc);
		const live = f.preview || isLive(reading);
		const depth = reading.value / 127;
		label(s, row.name, x0, y + meterH / 2 - 2 * dpr, C.textDim, 'left', 9.5, 700);
		const h = Math.max(4 * dpr, meterH * 0.45);
		const by = y + meterH / 2 - 2 * dpr - h / 2;
		ctx.fillStyle = alpha(C.unknown, 0.18);
		ctx.fill(roundRect(barX, by, barW, h, h / 2));
		if (live) {
			ctx.fillStyle = alpha(color, row.active ? 0.55 : 0.18);
			ctx.fill(roundRect(barX, by, Math.max(h, barW * depth), h, h / 2));
		} else {
			ctx.save();
			ctx.setLineDash([3 * dpr, 3 * dpr]);
			ctx.strokeStyle = alpha(C.unknown, 0.9);
			ctx.lineWidth = dpr;
			ctx.stroke(roundRect(barX, by, barW, h, h / 2));
			ctx.restore();
		}
		if (row.active && live && depth > 0) {
			const nx = barX + barW * depth * (0.5 + 0.5 * row.drive);
			line(s, nx, by - 3 * dpr, nx, by + h + 3 * dpr, alpha(color, 1));
		}
		const text = live ? `${ccName(row.cc)} ${reading.value}` : `${ccName(row.cc)} ?`;
		label(
			s,
			row.note ?? text,
			barX + barW + 8 * dpr,
			y + meterH / 2 - 2 * dpr,
			row.active ? C.text : C.textDim,
			'left',
			9.5
		);
	});

	const legendEnd = legend(s, [
		{
			color,
			text: f.preview ? 'Preview LFO' : 'WAVE FORM (MIDI)',
			style: known ? 'line' : 'dashed'
		},
		{ color: C.set, text: 'MOD sine' }
	]);
	unknownNote(s, f, CCS, legendEnd);
}
