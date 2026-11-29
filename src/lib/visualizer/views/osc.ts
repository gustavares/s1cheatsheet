/**
 * @file osc.ts
 * @description Oscillator view: the source mixer (square or OSC DRAW, saw, sub, noise: manual
 * p.14) and one stretch of their mix before the filter, drawn from the knob values with the
 * OSC DRAW form and OSC CHOP patterns from the manual's own figures (pp. 29–31). The S-1 sends
 * MULTIPLY, OVERTONE, COMB and DRAW SW, but not the 16-step form or the chop patterns, so those
 * are shown in "set here" violet. When audio runs, one measured cycle of your S-1 (after its
 * filter) sits in the corner for comparison.
 */
import {
	C,
	alpha,
	chipText,
	font,
	honestStroke,
	label,
	line,
	roundRect,
	type Surface
} from '../draw.js';
import type { FrameInput } from '../frame.js';
import { mixCycles, oscCycle, oscModel, OSC_SOURCES, type OscSource } from '#lib/synth/model.js';
import { choice, decodeChoice, formatRange, isLive, range } from '#lib/synth/params.js';
import { legend, midiColor, unknownNote } from './common.js';

const CCS = [19, 20, 21, 23, 107, 103, 104, 102];
const LEVEL_CC: Record<OscSource, number> = { square: 19, saw: 20, sub: 21, noise: 23 };
/** Note frequency above which OSC CHOP isn't applied (manual p.31). */
const CHOP_LIMIT_HZ = 1000;

function sourceName(f: FrameInput, source: OscSource): string {
	switch (source) {
		case 'square':
			return decodeChoice('drawSwitch', f.values[107] ?? 0) > 0 ? 'DRAW' : 'SQR';
		case 'saw':
			return 'SAW';
		case 'sub':
			return `SUB ${choice('subOct').options[decodeChoice('subOct', f.values[22] ?? 0)].short}`;
		case 'noise':
			return decodeChoice('noiseMode', f.values[78] ?? 0) === 1 ? 'NOISE w' : 'NOISE p';
	}
}

export function drawOsc(s: Surface, f: FrameInput) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const color = midiColor(f);
	const model = oscModel(f.values, f.settings.form, f.settings.chop);
	const narrow = s.width / dpr < 460;
	const m = 10 * dpr;
	const top = 30 * dpr;

	// Mixer: four faders (a column on wide screens, a row of bars on phones).
	const mixW = narrow ? s.width - 2 * m : Math.min(200 * dpr, s.width * 0.32);
	const mixH = narrow ? 52 * dpr : s.height - top - 40 * dpr;
	OSC_SOURCES.forEach((source, i) => {
		const reading = f.read(LEVEL_CC[source]);
		const live = f.preview || isLive(reading);
		const level = reading.value / 127;
		if (narrow) {
			const rowH = mixH / 4;
			const y = top + i * rowH;
			const bx = m + 70 * dpr;
			const bw = mixW - 70 * dpr - 34 * dpr;
			label(s, sourceName(f, source), m, y + rowH / 2, live ? C.text : C.textDim, 'left', 9, 700);
			ctx.fillStyle = alpha(C.unknown, 0.18);
			ctx.fill(roundRect(bx, y + rowH * 0.25, bw, rowH * 0.5, 3 * dpr));
			if (live) {
				ctx.fillStyle = alpha(color, 0.6);
				ctx.fill(
					roundRect(bx, y + rowH * 0.25, Math.max(2 * dpr, bw * level), rowH * 0.5, 3 * dpr)
				);
			}
			label(
				s,
				live ? String(reading.value) : '?',
				bx + bw + 6 * dpr,
				y + rowH / 2,
				C.textDim,
				'left',
				9
			);
		} else {
			const colW = mixW / 4;
			const x = m + i * colW;
			const trackX = x + colW / 2 - 5 * dpr;
			const trackTop = top + 6 * dpr;
			const trackH = mixH - 34 * dpr;
			ctx.fillStyle = alpha(C.unknown, 0.16);
			ctx.fill(roundRect(trackX, trackTop, 10 * dpr, trackH, 5 * dpr));
			if (live) {
				const h = Math.max(3 * dpr, trackH * level);
				ctx.fillStyle = alpha(color, 0.65);
				ctx.fill(roundRect(trackX, trackTop + trackH - h, 10 * dpr, h, 5 * dpr));
			} else {
				ctx.save();
				ctx.setLineDash([3 * dpr, 3 * dpr]);
				ctx.strokeStyle = alpha(C.unknown, 0.9);
				ctx.lineWidth = dpr;
				ctx.stroke(roundRect(trackX, trackTop, 10 * dpr, trackH, 5 * dpr));
				ctx.restore();
			}
			label(
				s,
				live ? String(reading.value) : '?',
				x + colW / 2,
				trackTop + trackH + 10 * dpr,
				live ? C.text : C.textDim,
				'center',
				9.5
			);
			label(
				s,
				sourceName(f, source),
				x + colW / 2,
				trackTop + trackH + 23 * dpr,
				C.textDim,
				'center',
				9,
				700
			);
		}
	});

	// The mix, before the filter: MIX_CYCLES OSC cycles (the sub's whole period when it plays).
	const waveX = narrow ? m : m + mixW + 14 * dpr;
	const waveY = narrow ? top + mixH + 8 * dpr : top;
	const showSteps = model.draw > 0 || model.overtone > 0;
	const stripH = showSteps ? Math.min(54 * dpr, s.height * 0.22) : 0;
	const waveW = s.width - waveX - m;
	const waveH = Math.max(24 * dpr, s.height - waveY - 30 * dpr - stripH);
	const cycles = Math.max(2, mixCycles(model));
	const n = Math.max(128, Math.round(waveW / dpr));
	const samples = oscCycle(model, null, cycles, n, Math.floor(f.now / 60));
	let peak = 0;
	for (const v of samples) peak = Math.max(peak, Math.abs(v));
	const mid = waveY + waveH / 2;
	const amp = (waveH * 0.42) / Math.max(1e-6, peak);
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	line(s, waveX, Math.round(mid) + 0.5, waveX + waveW, Math.round(mid) + 0.5, C.axis);
	for (let c = 1; c < cycles; c++) {
		const gx = Math.round(waveX + (c * waveW) / cycles) + 0.5;
		line(s, gx, waveY, gx, waveY + waveH, C.gridMinor);
	}
	const known = f.preview || OSC_SOURCES.every((src) => isLive(f.read(LEVEL_CC[src])));
	if (peak > 1e-6) {
		const path = new Path2D();
		for (let i = 0; i < n; i++) {
			const x = waveX + (i / (n - 1)) * waveW;
			const y = mid - samples[i] * amp;
			if (i === 0) path.moveTo(x, y);
			else path.lineTo(x, y);
		}
		honestStroke(s, path, color, known);
	} else {
		ctx.font = font(dpr, 10);
		chipText(
			s,
			f.preview ? 'All four levels are at 0' : 'Turn a source level knob (SQR, SAW, SUB, NOISE)',
			waveX + waveW / 2,
			mid,
			'center',
			C.textDim
		);
	}
	ctx.font = font(dpr, 9);
	chipText(
		s,
		`${cycles} OSC cycles · before the filter`,
		waveX + waveW,
		waveY + 8 * dpr,
		'right',
		C.textDim
	);

	// Measured: one locked cycle of the live input (after the S-1's filter), in the corner.
	const cycle = f.audio?.cycle;
	if (cycle) {
		const iw = Math.min(120 * dpr, waveW * 0.3);
		const ih = Math.min(54 * dpr, waveH * 0.4);
		const ix = waveX + waveW - iw;
		const iy = waveY + waveH - ih;
		ctx.fillStyle = 'rgba(6, 8, 11, 0.85)';
		ctx.fill(roundRect(ix, iy, iw, ih, 6 * dpr));
		ctx.strokeStyle = alpha(C.audio, 0.35);
		ctx.lineWidth = dpr;
		ctx.stroke(roundRect(ix, iy, iw, ih, 6 * dpr));
		const p = new Path2D();
		for (let i = 0; i < cycle.length; i++) {
			const x = ix + 4 * dpr + (i / (cycle.length - 1)) * (iw - 8 * dpr);
			const y = iy + ih / 2 - cycle[i] * (ih * 0.36);
			if (i === 0) p.moveTo(x, y);
			else p.lineTo(x, y);
		}
		honestStroke(s, p, C.audio, true, 0.8);
		label(
			s,
			f.preview ? 'stand-in, 1 cycle' : 'your S-1, 1 cycle',
			ix + iw / 2,
			iy - 7 * dpr,
			alpha(C.audio, 0.9),
			'center',
			8.5
		);
	}

	// The 16 steps the S-1 doesn't transmit: the DRAW form and the chop patterns (set here).
	if (showSteps) {
		const sy = waveY + waveH + 8 * dpr;
		const cellW = waveW / 16;
		const rows = model.overtone > 0 ? OSC_SOURCES.filter((src) => model.levels[src] > 0) : [];
		const formH = model.draw > 0 ? (rows.length ? stripH * 0.55 : stripH) : 0;
		if (model.draw > 0) {
			for (let i = 0; i < 16; i++) {
				const v = model.form[i] / 100;
				const h = (formH / 2 - dpr) * Math.abs(v);
				ctx.fillStyle = alpha(C.set, 0.55);
				const cy = sy + formH / 2;
				ctx.fillRect(
					waveX + i * cellW + dpr,
					v >= 0 ? cy - h : cy,
					cellW - 2 * dpr,
					Math.max(dpr, h)
				);
			}
			label(s, 'FORM · set here', waveX - 4 * dpr, sy + formH / 2, alpha(C.set, 0.9), 'right', 8.5);
		}
		const rowH = rows.length ? (stripH - formH) / rows.length : 0;
		rows.forEach((src, r) => {
			const y = sy + formH + r * rowH;
			for (let i = 0; i < 16; i++) {
				ctx.fillStyle = model.chop[src][i] ? alpha(C.set, 0.12) : alpha(C.set, 0.7);
				ctx.fillRect(
					waveX + i * cellW + dpr,
					y + dpr,
					cellW - 2 * dpr,
					Math.max(dpr, rowH - 2 * dpr)
				);
			}
		});
	}

	// What the manual says doesn't happen.
	const notes: string[] = [];
	if (model.draw > 0 && decodeChoice('pwmSource', f.values[16] ?? 0) !== 1)
		notes.push('PWM isn’t applied to OSC DRAW (p.29)');
	if (model.overtone > 0 && (f.audio?.pitch?.frequency ?? 0) > CHOP_LIMIT_HZ)
		notes.push('OSC CHOP is off above 1 kHz (p.31)');
	if (notes.length) {
		ctx.font = font(dpr, 9);
		chipText(
			s,
			notes.join(' · '),
			waveX + waveW / 2,
			waveY + waveH - 8 * dpr,
			'center',
			C.warmCore
		);
	}

	const extras = [
		model.draw > 0 ? `MULT ${formatRange(range('multiply'), f.values[102] ?? 0)}` : null,
		model.overtone > 0
			? `OVTN ${formatRange(range('overtone'), f.values[103] ?? 0)} · COMB ${formatRange(range('comb'), f.values[104] ?? 0)}`
			: null
	].filter(Boolean);
	const legendEnd = legend(s, [
		{
			color,
			text: f.preview ? 'Preview mix' : '≈ model from the mixer',
			short: '≈ model',
			style: known ? 'line' : 'dashed'
		},
		...(showSteps
			? [
					{
						color: C.set,
						text: 'chopped / form (set here)',
						short: 'set here',
						style: 'bar' as const
					}
				]
			: []),
		...(cycle ? [{ color: C.audio, text: 'audio' }] : [])
	]);
	if (extras.length) {
		ctx.font = font(dpr, 9);
		chipText(
			s,
			extras.join(' · '),
			s.width - 8 * dpr,
			top - 12 * dpr + 2 * dpr,
			'right',
			C.textDim
		);
	}
	unknownNote(s, f, CCS, legendEnd);
}
