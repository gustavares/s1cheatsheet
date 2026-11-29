/**
 * @file voices.ts (view)
 * @description Voices view, from the notes the S-1 sends: its four voices (manual p.71) as POLY
 * MODE assigns them (Mono, Unison, Poly, Chord with voice 2–4 key shifts, p.24), the keys
 * sounding on a keyboard strip, a 16-step grid rebuilt from the notes and the S-1's MIDI clock,
 * and lanes for the CCs that just moved (knob moves, or motion playback if sent as CC). The
 * arpeggiator has no CC: it shows up only as the notes it plays.
 */
import { C, alpha, chipText, font, label, roundRect, type Surface } from '../draw.js';
import type { FrameInput } from '../frame.js';
import { envelopeNow, liveVoices, polyModeOf } from '../live.js';
import { isBlackKey, noteLabel } from '#lib/music/theory.js';
import { ccLanes, PATTERN_SCALE_TICKS, stepGrid } from '#lib/synth/steps.js';
import { ccName, isLive } from '#lib/synth/params.js';
import { midiColor } from './common.js';

const MODE_WORD = { mono: 'MONO', unison: 'UNISON', poly: 'POLY', chord: 'CHORD' };

export function drawVoices(s: Surface, f: FrameInput) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const color = midiColor(f);
	const m = 10 * dpr;
	const top = 30 * dpr;
	const w = s.width - 2 * m;
	const mode = polyModeOf(f);
	const modeKnown = f.preview || isLive(f.read(80));
	const voices = liveVoices(f);

	// Four voice cards.
	const cardH = Math.min(54 * dpr, s.height * 0.22);
	const gap = 6 * dpr;
	const cardW = (w - gap * 3) / 4;
	voices.forEach((voice, i) => {
		const x = m + i * (cardW + gap);
		const y = top;
		ctx.fillStyle = voice ? alpha(color, 0.1) : 'rgba(15, 23, 42, 0.5)';
		ctx.fill(roundRect(x, y, cardW, cardH, 6 * dpr));
		ctx.strokeStyle = voice ? alpha(color, voice.off === null ? 0.7 : 0.3) : alpha(C.unknown, 0.35);
		ctx.lineWidth = dpr;
		ctx.stroke(roundRect(x, y, cardW, cardH, 6 * dpr));
		label(s, `V${i + 1}`, x + 6 * dpr, y + 9 * dpr, C.textDim, 'left', 8.5, 700);
		if (!voice) return;
		label(
			s,
			voice.role === 'key' ? '' : voice.role === 'chord' ? 'chord' : 'unison',
			x + cardW - 6 * dpr,
			y + 9 * dpr,
			alpha(color, 0.8),
			'right',
			8.5
		);
		label(
			s,
			noteLabel(voice.note),
			x + cardW / 2,
			y + cardH * 0.48,
			voice.off === null ? C.text : C.textDim,
			'center',
			cardH / dpr > 44 ? 15 : 12,
			800
		);
		// Velocity and the voice's envelope level.
		const env = envelopeNow(f, voice, f.lfo);
		const bw = cardW - 12 * dpr;
		ctx.fillStyle = alpha(C.unknown, 0.25);
		ctx.fillRect(x + 6 * dpr, y + cardH - 12 * dpr, bw, 3 * dpr);
		ctx.fillRect(x + 6 * dpr, y + cardH - 7 * dpr, bw, 3 * dpr);
		ctx.fillStyle = alpha(color, 0.9);
		ctx.fillRect(x + 6 * dpr, y + cardH - 12 * dpr, bw * (voice.velocity / 127), 3 * dpr);
		ctx.fillStyle = alpha(C.ink, 0.75);
		ctx.fillRect(x + 6 * dpr, y + cardH - 7 * dpr, bw * env.level, 3 * dpr);
	});

	// Keyboard strip: two octaves around the sounding notes.
	const sounding = voices.filter((v) => v !== null).map((v) => v!.note);
	const lowest = sounding.length ? Math.min(...sounding) : 48;
	const highest = sounding.length ? Math.max(...sounding) : 71;
	let low = Math.floor(Math.min(lowest, highest - 23) / 12) * 12;
	if (highest - low > 35) low = Math.floor(lowest / 12) * 12;
	const span = highest - low >= 24 ? 36 : 24;
	const kbY = top + cardH + 10 * dpr;
	const kbH = Math.min(46 * dpr, s.height * 0.2);
	const whites: number[] = [];
	for (let n = low; n < low + span; n++) if (!isBlackKey(n)) whites.push(n);
	const kw = w / whites.length;
	const pressed = (n: number) => voices.find((v) => v && v.note === n) ?? null;
	whites.forEach((n, i) => {
		const v = pressed(n);
		ctx.fillStyle = v ? (v.off === null ? alpha(color, 0.85) : alpha(color, 0.35)) : '#cfd3d8';
		ctx.fillRect(m + i * kw + 0.5 * dpr, kbY, kw - dpr, kbH);
		if (n % 12 === 0)
			label(s, noteLabel(n), m + i * kw + kw / 2, kbY + kbH - 7 * dpr, '#334155', 'center', 8);
	});
	let wi = 0;
	for (let n = low; n < low + span; n++) {
		if (!isBlackKey(n)) {
			wi++;
			continue;
		}
		const v = pressed(n);
		const bx = m + wi * kw - kw * 0.3;
		ctx.fillStyle = v ? (v.off === null ? color : alpha(color, 0.5)) : '#1e2229';
		ctx.fillRect(bx, kbY, kw * 0.6, kbH * 0.6);
	}

	// Step grid from the S-1's MIDI clock (the pattern itself isn't transmitted).
	const gridY = kbY + kbH + 12 * dpr;
	const lanesH = Math.max(0, s.height - gridY - 34 * dpr - 30 * dpr);
	const gridH = 24 * dpr;
	const ticks = PATTERN_SCALE_TICKS[f.settings.patternScale] ?? 6;
	const cellW = w / 16;
	if (f.clock.position !== null) {
		const grid = stepGrid(f.synth.notes, f.clock.position, ticks);
		for (let i = 0; i < 16; i++) {
			const x = m + i * cellW;
			const notes = grid.cells[i];
			const on = i === grid.playhead;
			ctx.fillStyle = notes.length
				? alpha(color, on ? 0.9 : 0.45)
				: on
					? alpha(C.ink, 0.18)
					: 'rgba(15, 23, 42, 0.6)';
			ctx.fill(roundRect(x + dpr, gridY, cellW - 2 * dpr, gridH, 3 * dpr));
			if (notes.length && cellW > 22 * dpr) {
				label(
					s,
					noteLabel(notes[0]).replace(/\d+$/, ''),
					x + cellW / 2,
					gridY + gridH / 2,
					on ? C.bg : C.text,
					'center',
					8,
					700
				);
			}
			if (i % 4 === 0)
				label(s, String(i + 1), x + cellW / 2, gridY + gridH + 7 * dpr, C.textDim, 'center', 8);
		}
		label(
			s,
			`${f.clock.bpm ?? '—'} BPM · ${f.settings.patternScale} steps`,
			m + w,
			gridY - 6 * dpr,
			C.textDim,
			'right',
			8.5
		);
	} else {
		ctx.fillStyle = 'rgba(15, 23, 42, 0.5)';
		ctx.fill(roundRect(m, gridY, w, gridH, 4 * dpr));
		label(
			s,
			f.preview
				? 'Preview clock stopped'
				: 'Steps appear while the S-1 plays a pattern (it sends MIDI clock)',
			m + w / 2,
			gridY + gridH / 2,
			C.textDim,
			'center',
			9
		);
	}

	// Roll: the last 4 s of notes, whatever played them (pads, arpeggiator, sequencer).
	const rollY = gridY + gridH + 14 * dpr;
	const rollH = lanesH > 90 * dpr ? Math.min(90 * dpr, lanesH * 0.55) : 0;
	if (rollH > 0) {
		const from = f.now - 4000;
		const recent = f.synth.notes.filter((n) => n.on <= f.now && (n.off ?? f.now) >= from);
		ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
		ctx.fill(roundRect(m, rollY, w, rollH, 4 * dpr));
		if (recent.length) {
			let lo = Math.min(...recent.map((n) => n.note)) - 2;
			let hi = Math.max(...recent.map((n) => n.note)) + 2;
			if (hi - lo < 12) {
				const mid = (hi + lo) / 2;
				lo = Math.floor(mid - 6);
				hi = Math.ceil(mid + 6);
			}
			const rowH = rollH / (hi - lo + 1);
			for (const n of recent) {
				const x0 = m + Math.max(0, (n.on - from) / 4000) * w;
				const x1 = m + Math.min(1, ((n.off ?? f.now) - from) / 4000) * w;
				const y = rollY + (hi - n.note) * rowH;
				ctx.fillStyle =
					n.source === 'out' ? alpha(C.ink, 0.6) : alpha(color, n.off === null ? 0.95 : 0.6);
				ctx.fill(
					roundRect(
						x0,
						y + 0.5 * dpr,
						Math.max(2 * dpr, x1 - x0),
						Math.max(2 * dpr, rowH - dpr),
						1.5 * dpr
					)
				);
			}
			label(s, noteLabel(hi), m + 4 * dpr, rollY + 7 * dpr, C.textDim, 'left', 8);
			label(s, noteLabel(lo), m + 4 * dpr, rollY + rollH - 7 * dpr, C.textDim, 'left', 8);
		} else {
			label(
				s,
				'Notes from the last 4 s show here',
				m + w / 2,
				rollY + rollH / 2,
				C.textDim,
				'center',
				8.5
			);
		}
	}

	// Lanes: the CCs that moved in the last 4 s.
	if (lanesH - rollH > 16 * dpr) {
		const lanes = ccLanes(f.synth.history, f.now, 4000, 3);
		const laneY = rollY + rollH + (rollH > 0 ? 10 * dpr : 2 * dpr);
		const laneH = Math.min(22 * dpr, (lanesH - rollH) / 3);
		lanes.forEach((lane, i) => {
			const y = laneY + i * laneH;
			label(s, ccName(lane.cc), m, y + laneH / 2, C.textDim, 'left', 8.5, 700);
			const lx = m + 64 * dpr;
			const lw = w - 64 * dpr - 30 * dpr;
			// A step line: a CC holds its value until the next message.
			const p = new Path2D();
			const pts = [...lane.points, { at: f.now, value: lane.points.at(-1)!.value }];
			let prevY = 0;
			pts.forEach((pt, k) => {
				const x = lx + ((pt.at - (f.now - 4000)) / 4000) * lw;
				const yy = y + laneH - 3 * dpr - (pt.value / 127) * (laneH - 6 * dpr);
				if (k === 0) p.moveTo(x, yy);
				else {
					p.lineTo(x, prevY);
					p.lineTo(x, yy);
				}
				prevY = yy;
			});
			ctx.strokeStyle = alpha(lane.last.source === 'in' ? color : C.ink, 0.85);
			ctx.lineWidth = 1.4 * dpr;
			ctx.stroke(p);
			label(s, String(lane.last.value), lx + lw + 6 * dpr, y + laneH / 2, C.text, 'left', 8.5);
		});
		if (lanes.length === 0) {
			label(
				s,
				'Turn a knob: its moves show here (motions too, if the S-1 sends them as CC)',
				m + w / 2,
				laneY + 8 * dpr,
				C.textDim,
				'center',
				8.5
			);
		}
	}

	ctx.font = font(dpr, 9.5, 700);
	chipText(
		s,
		`${MODE_WORD[mode]}${modeKnown ? '' : ' ?'} · ${sounding.length}/4 voices`,
		s.width - 8 * dpr,
		s.height - 8 * dpr,
		'right',
		alpha(color, 1)
	);
	label(
		s,
		'Arpeggiator: no CC, so only its notes show',
		8 * dpr,
		s.height - 8 * dpr,
		C.textDim,
		'left',
		8.5
	);
}
