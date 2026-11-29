/**
 * @file flow.ts (view)
 * @description Signal flow view: the manual's signal-flow diagram (p.72) as blocks, with each
 * modulation route lit by its depth (dashed while that CC is unknown, faded out when a switch
 * routes it elsewhere) and the audio path flowing while the input is live.
 */
import { C, alpha, chipText, font, label, roundRect, shortHz, type Surface } from '../draw.js';
import type { FrameInput } from '../frame.js';
import {
	edgeState,
	FLOW_EDGES,
	FLOW_NODES,
	flowLayout,
	type FlowEdge,
	type FlowNodeId,
	type Rect
} from '../flow.js';
import { envelopeNow, liveVoices, newestVoice } from '../live.js';
import { noteLabel } from '#lib/music/theory.js';
import { filterModel } from '#lib/synth/model.js';
import { ccDisplay, choice, decodeChoice, isLive } from '#lib/synth/params.js';
import { legend, midiColor } from './common.js';
import { cutoffNow } from './filter.js';

type Px = Rect;

/** Where each kind of modulation lands on its target, as a fraction of the target's width. */
const PORT_X: Record<string, number> = { pitch: 0.64, pwm: 0.22, cutoff: 0.5, gain: 0.5 };
const PORT_WORD: Record<string, string> = {
	pitch: 'pitch',
	pwm: 'PWM',
	cutoff: 'cutoff',
	gain: 'level'
};
/** Each source's horizontal bus between its row and the chain, as a fraction of that gap. */
const CHANNEL: Partial<Record<FlowNodeId, number>> = {
	lfo: 0.22,
	key: 0.4,
	env: 0.58,
	mod: 0.76,
	bend: 0.9
};

interface Rows {
	/** Top and bottom of the chain row (OSC, FILTER, AMP). */
	top: number;
	bottom: number;
}

/**
 * An edge's polyline. Modulation leaves its source on one bus per source (its own height in the
 * gap), then drops onto the target's port, so routes from different sources never share a line
 * and every route into the same port lands on the same spot.
 */
function edgePoints(edge: FlowEdge, a: Px, b: Px, rows: Rows): number[] {
	const acx = a.x + a.w / 2;
	const acy = a.y + a.h / 2;
	const bcy = b.y + b.h / 2;
	if (edge.kind === 'mod') {
		if (edge.port === 'trigger') {
			// LFO → ENV retrigger: just under the modulator row.
			const y = Math.max(a.y + a.h, b.y + b.h) + (rows.top - (a.y + a.h)) * 0.08;
			const sx = a.x + a.w * 0.85;
			const tx = b.x + b.w * 0.15;
			return [sx, a.y + a.h, sx, y, tx, y, tx, b.y + b.h];
		}
		const tx = b.x + b.w * (PORT_X[edge.port] ?? 0.5);
		const frac = CHANNEL[edge.from] ?? 0.5;
		if (a.y + a.h <= rows.top) {
			const y = a.y + a.h + (rows.top - (a.y + a.h)) * frac;
			return [acx, a.y + a.h, acx, y, tx, y, tx, b.y];
		}
		const y = rows.bottom + (a.y - rows.bottom) * (1 - frac);
		return [acx, a.y, acx, y, tx, y, tx, b.y + b.h];
	}
	if (edge.kind === 'send') {
		const sx = a.x + a.w * (edge.to === 'delay' ? 0.3 : 0.7);
		const y = a.y + a.h + (b.y - (a.y + a.h)) * (edge.to === 'delay' ? 0.35 : 0.65);
		return [sx, a.y + a.h, sx, y, b.x + b.w / 2, y, b.x + b.w / 2, b.y];
	}
	// Audio: left to right, down a column, or right to left when the chain wraps.
	if (b.x >= a.x + a.w) {
		const mx = (a.x + a.w + b.x) / 2;
		return [a.x + a.w, acy, mx, acy, mx, bcy, b.x, bcy];
	}
	if (b.x + b.w <= a.x) {
		const mx = (b.x + b.w + a.x) / 2;
		return [a.x, acy, mx, acy, mx, bcy, b.x + b.w, bcy];
	}
	return [acx, a.y + a.h, acx, b.y];
}

function pathOf(points: number[]): Path2D {
	const p = new Path2D();
	for (let i = 0; i + 1 < points.length; i += 2) {
		if (i === 0) p.moveTo(points[i], points[i + 1]);
		else p.lineTo(points[i], points[i + 1]);
	}
	return p;
}

export function drawFlow(s: Surface, f: FrameInput) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const color = midiColor(f);
	const box = { x: 8 * dpr, y: 28 * dpr, w: s.width - 16 * dpr, h: s.height - 28 * dpr - 24 * dpr };
	const layout = flowLayout(box.w, box.h);
	const px = (id: FlowNodeId): Px => {
		const r = layout[id];
		return { x: box.x + r.x * box.w, y: box.y + r.y * box.h, w: r.w * box.w, h: r.h * box.h };
	};
	const read = (cc: number) => {
		const r = f.read(cc);
		return { value: r.value, live: f.preview || isLive(r) };
	};
	const rows: Rows = {
		top: Math.min(...(['osc', 'filter', 'amp'] as const).map((id) => px(id).y)),
		bottom: Math.max(...(['osc', 'filter', 'amp'] as const).map((id) => px(id).y + px(id).h))
	};
	const labelled = new Set<string>();
	const audioOn = f.audio !== null && f.audio.peak > 0.002;
	const level = f.audio ? Math.min(1, f.audio.peak * 4) : 0;
	const perf = f.synth.performance;
	const sent = { mod: perf.mod / 127, bend: Math.abs(perf.bend) };

	// Edges first, so blocks sit on top of their ends.
	for (const edge of FLOW_EDGES) {
		const st = edgeState(edge, read, decodeChoice);
		let strength = st.strength;
		if (edge.from === 'osc') {
			strength = Math.max(...[19, 20, 21, 23].map((cc) => (f.values[cc] ?? 0) / 127));
		}
		if (edge.from === 'mod') strength *= sent.mod;
		if (edge.from === 'bend') strength *= sent.bend > 0.01 ? 1 : 0;
		const pts = edgePoints(edge, px(edge.from), px(edge.to), rows);
		const path = pathOf(pts);
		const isAudio = edge.kind !== 'mod';
		ctx.save();
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		// Unknown first: a route behind an unknown switch (PWM SRC, AMP, ENV TRG) or depth is
		// dashed, not drawn as switched off.
		if (!st.known) {
			ctx.setLineDash([5 * dpr, 4 * dpr]);
			ctx.strokeStyle = alpha(C.unknown, 0.85);
			ctx.lineWidth = 1.3 * dpr;
			ctx.stroke(path);
		} else if (!st.active) {
			ctx.setLineDash([1.5 * dpr, 4 * dpr]);
			ctx.strokeStyle = alpha(C.unknown, 0.35);
			ctx.lineWidth = dpr;
			ctx.stroke(path);
		} else {
			const hex = isAudio ? (audioOn ? C.audio : C.ink) : color;
			const a = 0.12 + 0.85 * strength;
			ctx.globalCompositeOperation = 'lighter';
			ctx.strokeStyle = alpha(hex, 0.12 * a);
			ctx.lineWidth = (2 + 7 * strength) * dpr;
			ctx.stroke(path);
			ctx.globalCompositeOperation = 'source-over';
			ctx.strokeStyle = alpha(hex, Math.min(1, 0.25 + 0.75 * a));
			ctx.lineWidth = (1 + 1.6 * strength) * dpr;
			if (isAudio && audioOn && !f.reducedMotion) {
				ctx.setLineDash([6 * dpr, 6 * dpr]);
				ctx.lineDashOffset = -(f.now / 1000) * (30 + 90 * level) * dpr;
			}
			ctx.stroke(path);
		}
		ctx.restore();
		// One label per port: where the routes into it land.
		const key = `${edge.to}:${edge.port}:${pts[pts.length - 1] > pts[1] ? 'top' : 'bottom'}`;
		if (
			edge.kind === 'mod' &&
			edge.port !== 'trigger' &&
			(!st.known || (st.active && strength > 0.02)) &&
			!labelled.has(key)
		) {
			labelled.add(key);
			const target = px(edge.to);
			const fromTop = pts[pts.length - 1] <= target.y + 1;
			label(
				s,
				PORT_WORD[edge.port] ?? edge.label,
				pts[pts.length - 2] + 4 * dpr,
				fromTop ? target.y - 6 * dpr : target.y + target.h + 7 * dpr,
				st.known ? alpha(color, 0.95) : C.textDim,
				'left',
				8
			);
		}
	}

	// Blocks.
	const voice = newestVoice(liveVoices(f));
	const env = voice ? envelopeNow(f, voice, f.lfo) : null;
	for (const node of FLOW_NODES) {
		const r = px(node.id);
		const rx = node.kind === 'rx';
		ctx.fillStyle = 'rgba(11, 15, 22, 0.92)';
		ctx.fill(roundRect(r.x, r.y, r.w, r.h, 6 * dpr));
		ctx.save();
		if (rx) ctx.setLineDash([3 * dpr, 3 * dpr]);
		ctx.strokeStyle =
			node.kind === 'out' && audioOn
				? alpha(C.audio, 0.8)
				: node.kind === 'mod' || rx
					? alpha(color, rx ? 0.4 : 0.55)
					: 'rgba(148, 163, 184, 0.45)';
		ctx.lineWidth = dpr;
		ctx.stroke(roundRect(r.x, r.y, r.w, r.h, 6 * dpr));
		ctx.restore();
		const small = r.h < 30 * dpr;
		label(
			s,
			node.label,
			r.x + 6 * dpr,
			r.y + (small ? r.h / 2 : 10 * dpr),
			C.text,
			'left',
			9.5,
			800
		);
		let sub = node.sub;
		switch (node.id) {
			case 'filter':
				sub = read(74).live ? `≈${shortHz(cutoffNow(f, filterModel(f.values)).hz)}` : 'FREQ ?';
				break;
			case 'amp':
				sub = !read(28).live
					? 'AMP ?'
					: decodeChoice('ampMode', f.values[28] ?? 0) === 0
						? 'GATE'
						: 'ENV';
				break;
			case 'chorus':
				sub = read(93).live ? ccDisplay(93, f.values[93] ?? 0) : 'type ?';
				break;
			case 'lfo':
				sub = read(12).live
					? (choice('lfoWave').options[decodeChoice('lfoWave', f.values[12] ?? 0)].short ?? '')
					: 'WAVE ?';
				break;
			case 'key':
				sub = voice ? noteLabel(voice.note) : '—';
				break;
			case 'env':
				sub = env ? `${Math.round(env.level * 100)}%` : 'idle';
				break;
			case 'mod':
				sub = perf.mod > 0 ? `sent ${perf.mod}` : 'rx only';
				break;
			case 'bend':
				sub =
					perf.bend !== 0
						? `sent ${perf.bend >= 0 ? '+' : '−'}${Math.abs(perf.bend).toFixed(2)}`
						: 'rx only';
				break;
			case 'out':
				sub = f.audio
					? `${f.audio.peak > 0 ? Math.max(-99, Math.round(20 * Math.log10(f.audio.peak))) : '−∞'} dB`
					: 'no input';
				break;
		}
		if (!small) label(s, sub, r.x + 6 * dpr, r.y + 23 * dpr, C.textDim, 'left', 8.5);
		else if (r.w > 70 * dpr)
			label(s, sub, r.x + r.w - 5 * dpr, r.y + r.h / 2, C.textDim, 'right', 8);
		if (node.id === 'env' && env && r.h > 26 * dpr) {
			ctx.fillStyle = alpha(color, 0.8);
			ctx.fillRect(r.x + 6 * dpr, r.y + r.h - 6 * dpr, (r.w - 12 * dpr) * env.level, 2.5 * dpr);
		}
		if (node.id === 'osc') {
			const rows = [
				{ name: decodeChoice('drawSwitch', f.values[107] ?? 0) > 0 ? 'DRAW' : 'SQR', cc: 19 },
				{ name: 'SAW', cc: 20 },
				{ name: 'SUB', cc: 21 },
				{ name: 'NOISE', cc: 23 }
			];
			const y0 = r.y + 32 * dpr;
			const rowH = Math.max(8 * dpr, (r.h - 36 * dpr) / 4);
			rows.forEach((row, i) => {
				const y = y0 + i * rowH;
				const known = f.preview || isLive(f.read(row.cc));
				label(s, row.name, r.x + 6 * dpr, y + rowH / 2, C.textDim, 'left', 8);
				const bx = r.x + 40 * dpr;
				const bw = Math.max(8, r.w - 48 * dpr);
				ctx.fillStyle = alpha(C.unknown, 0.2);
				ctx.fillRect(bx, y + rowH / 2 - 2 * dpr, bw, 4 * dpr);
				if (known) {
					ctx.fillStyle = alpha(color, 0.75);
					ctx.fillRect(bx, y + rowH / 2 - 2 * dpr, (bw * (f.values[row.cc] ?? 0)) / 127, 4 * dpr);
				}
			});
			if (decodeChoice('drawSwitch', f.values[107] ?? 0) > 0 || (f.values[103] ?? 0) > 0) {
				label(s, 'DRAW/CHOP', r.x + r.w - 5 * dpr, r.y + 10 * dpr, alpha(C.set, 0.9), 'right', 8);
			}
		}
	}

	ctx.font = font(dpr, 9);
	if (!f.midiConnected && !f.preview) {
		chipText(
			s,
			'Connect S-1 to light the routes from its knobs',
			s.width / 2,
			box.y + box.h / 2,
			'center',
			C.textDim
		);
	}
	legend(s, [
		{ color: audioOn ? C.audio : C.text, text: audioOn ? 'audio (live)' : 'audio path' },
		{ color, text: 'modulation × depth (MIDI)', short: 'modulation' },
		{ color: C.unknown, text: 'unknown depth', short: 'unknown', style: 'dashed' }
	]);
}
