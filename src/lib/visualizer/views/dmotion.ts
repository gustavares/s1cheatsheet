/**
 * @file dmotion.ts (view)
 * @description D-Motion view. The S-1 never transmits its tilt (no tilt CC; the pitch bend,
 * modulation, pan and expression its D-MOTION imitates are receive-only in the chart), so the
 * pad works as a stand-in that sends those messages (pad.ts). It shows where the puck is and
 * what each axis sends, an external keyboard's bend and mod wheel when one is connected, and
 * what the audio measures (pitch, stereo balance), which is where the S-1's own tilt shows up.
 */
import {
	C,
	alpha,
	chipText,
	dot,
	font,
	label,
	line,
	polyline,
	roundRect,
	type Surface
} from '../draw.js';
import type { FrameInput } from '../frame.js';
import { padGeometry, padMessage } from '../pad.js';
import type { PadTarget } from '../settings.js';
import { stereoStats } from '../stereo.js';
import { formatCents, noteName } from '../dsp.js';
import { formatRange, isLive, range } from '#lib/synth/params.js';

const TARGET_WORD: Record<PadTarget, string> = {
	off: 'off',
	bend: 'pitch bend',
	mod: 'mod (CC 1)',
	pan: 'pan (CC 10)',
	expression: 'expression (CC 11)'
};

function sentText(target: PadTarget, v: number, channel: number): string {
	const msg = padMessage(target, v, channel);
	if (!msg) return '—';
	if (target === 'bend') return `PB ${((msg[2] << 7) | msg[1]) - 8192}`;
	return `CC ${msg[1]} = ${msg[2]}`;
}

export function drawDMotion(s: Surface, f: FrameInput, channel: number) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const g = padGeometry(s.width, s.height, dpr);
	const { pad } = f.ui;
	const sending = f.midiOutput && !f.preview;
	const puck = sending ? C.midi : C.preview;
	const X = (x: number) => g.x + ((x + 1) / 2) * g.size;
	const Y = (y: number) => g.y + ((1 - y) / 2) * g.size;

	ctx.fillStyle = '#05070a';
	ctx.fill(roundRect(g.x, g.y, g.size, g.size, 10 * dpr));
	ctx.strokeStyle = alpha(puck, pad.held ? 0.6 : 0.25);
	ctx.lineWidth = dpr;
	ctx.stroke(roundRect(g.x, g.y, g.size, g.size, 10 * dpr));
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	for (let i = 1; i < 8; i++) {
		const t = (i / 8) * g.size;
		line(s, g.x + t, g.y, g.x + t, g.y + g.size, i === 4 ? C.gridMajor : C.gridMinor);
		line(s, g.x, g.y + t, g.x + g.size, g.y + t, i === 4 ? C.gridMajor : C.gridMinor);
	}
	ctx.strokeStyle = C.gridMinor;
	ctx.beginPath();
	ctx.arc(X(0), Y(0), g.size / 4, 0, Math.PI * 2);
	ctx.stroke();

	const { x: tx, y: ty } = f.settings.pad;
	label(
		s,
		`ROLL → ${TARGET_WORD[tx]}`,
		g.x + g.size / 2,
		g.y + g.size - 9 * dpr,
		C.textDim,
		'center',
		9
	);
	ctx.save();
	ctx.translate(g.x + 10 * dpr, g.y + g.size / 2);
	ctx.rotate(-Math.PI / 2);
	label(s, `PITCH → ${TARGET_WORD[ty]}`, 0, 0, C.textDim, 'center', 9);
	ctx.restore();

	// An external keyboard's bend (x) and mod wheel (y): the same kinds of messages.
	if (f.keyboard) {
		dot(s, X(f.keyboard.bend), Y(f.keyboard.mod), 6 * dpr, C.midi, false);
		label(
			s,
			'keyboard',
			X(f.keyboard.bend),
			Y(f.keyboard.mod) - 13 * dpr,
			alpha(C.midi, 0.85),
			'center',
			8.5
		);
	}

	if (pad.trail.length > 1) {
		const pts: number[] = [];
		for (const p of pad.trail) pts.push(X(p.x), Y(p.y));
		ctx.save();
		ctx.globalAlpha = 0.5;
		ctx.strokeStyle = puck;
		ctx.lineWidth = 1.5 * dpr;
		ctx.stroke(polyline(pts));
		ctx.restore();
	}
	dot(s, X(pad.x), Y(pad.y), (pad.held ? 7 : 5.5) * dpr, puck);
	if (!pad.held && pad.x === 0 && pad.y === 0) {
		ctx.font = font(dpr, 9.5);
		chipText(s, 'Drag (or use the arrow keys)', X(0), Y(0) - 24 * dpr, 'center', C.textDim);
	}

	// Side panel (or under the pad on narrow canvases): what's sent, depths, what's measured.
	const sideX = g.x + g.size + 16 * dpr;
	const room = s.width - sideX - 8 * dpr;
	const lines: { text: string; color: string; bold?: boolean }[] = [];
	const via = sending
		? 'sent'
		: f.preview
			? 'preview, not sent'
			: f.midiConnected
				? 'not sent: pick the S-1’s MIDI output'
				: 'not sent: Connect S-1';
	lines.push({
		text: `X ${pad.x >= 0 ? '+' : '−'}${Math.abs(pad.x).toFixed(2)} → ${sentText(tx, pad.x, channel)}`,
		color: puck,
		bold: true
	});
	lines.push({
		text: `Y ${pad.y >= 0 ? '+' : '−'}${Math.abs(pad.y).toFixed(2)} → ${sentText(ty, pad.y, channel)}`,
		color: puck,
		bold: true
	});
	lines.push({ text: `(${via})`, color: C.textDim });
	const bendKnown = isLive(f.read(18));
	if (tx === 'bend' || ty === 'bend') {
		const sens = Math.round((f.values[18] / 127) * 240);
		lines.push({
			text: bendKnown
				? `bend range: OSC BEND SENS ${formatRange(range('oscBendSens'), f.values[18])} (≈±${(sens / 120).toFixed(1)} oct)`
				: 'bend range: OSC BEND SENS not moved yet',
			color: bendKnown ? C.text : C.textDim
		});
	}
	if (tx === 'mod' || ty === 'mod') {
		lines.push({
			text: isLive(f.read(17))
				? `mod depth: LFO MOD DEPTH ${formatRange(range('lfoModDepth'), f.values[17])}`
				: 'mod depth: LFO MOD DEPTH not moved yet',
			color: isLive(f.read(17)) ? C.text : C.textDim
		});
	}
	if (f.audio) {
		const pitch = f.audio.pitch;
		if (pitch) {
			const n = noteName(pitch.frequency);
			lines.push({ text: `measured pitch ${n.name} ${formatCents(n.cents)}`, color: C.audio });
		}
		if (f.audio.stereo) {
			const st = stereoStats(f.audio.stereo.l, f.audio.stereo.r);
			const side = st.balance < -0.02 ? 'L' : st.balance > 0.02 ? 'R' : 'C';
			lines.push({
				text: `measured pan ${side}${side === 'C' ? '' : ` ${Math.round(Math.abs(st.balance) * 100)}%`}`,
				color: C.audio
			});
		}
	}
	lines.push({ text: 'The S-1 doesn’t send its tilt over MIDI:', color: C.textDim });
	lines.push({ text: 'tilting it shows only in the audio.', color: C.textDim });

	if (room > 150 * dpr) {
		lines.forEach((l, i) =>
			label(
				s,
				l.text,
				sideX,
				g.y + 10 * dpr + i * 15 * dpr,
				l.color,
				'left',
				9.5,
				l.bold ? 700 : 400
			)
		);
	} else {
		// Narrow: the two "sent" lines at the bottom of the pad, clear of the readout on top.
		ctx.font = font(dpr, 9);
		chipText(s, lines[0].text, X(0), g.y + g.size - 40 * dpr, 'center', puck);
		chipText(s, lines[1].text, X(0), g.y + g.size - 25 * dpr, 'center', puck);
	}
}
