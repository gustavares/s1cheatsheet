<script lang="ts">
	/**
	 * @file CompareChart.svelte
	 * @description Small HiDPI chart comparing a target (orange) with the live S-1 (green).
	 * - Cycle drills: the window the oscilloscope drew, as captured (its real pitch and time scale),
	 *   and the target from the same trigger at its own pitch and at your average (RMS) level, with
	 *   the scope's own alignment and drawing code. Only the height is zoomed, to fit the chart.
	 * - Envelope drills: the loudness curves, aligned at the note's onset.
	 */
	import { envelopeOnset, formatHz, noteName } from '#lib/visualizer/dsp.js';
	import { pointsPath, tracePath } from '#lib/visualizer/render.js';
	import { overlayFor, overlayPoints, type LiveScope } from '#lib/visualizer/scope.js';

	interface Props {
		kind: 'cycle' | 'envelope';
		/** Cycle drills: one target cycle. Envelope drills: the target's loudness curve. */
		target: Float32Array | null;
		/** Cycle drills: the fundamental of the target cycle (Hz), so it keeps its own pitch. */
		targetHz?: number | null;
		/** Cycle drills: the window the oscilloscope drew; null until it locks. */
		scope?: LiveScope | null;
		/** Envelope drills: the live loudness curve. */
		live?: Float32Array | null;
		label: string;
	}

	let { kind, target, targetHz = null, scope = null, live = null, label }: Props = $props();
	let canvas = $state<HTMLCanvasElement | null>(null);
	let size = $state({ w: 0, h: 0, dpr: 1 });

	const WAITING = 'Your S-1 (waiting…)';
	const pitchText = (hz: number) => `${noteName(hz).name} ${formatHz(hz)}`;
	const targetKey = $derived(
		kind === 'cycle' && targetHz ? `Target · ${pitchText(targetHz)}` : 'Target'
	);
	const liveKey = $derived.by(() => {
		if (kind === 'cycle') return scope ? `Your S-1 · ${pitchText(scope.frequency)}` : WAITING;
		return live ? 'Your S-1' : WAITING;
	});
	const windowMs = $derived(
		kind === 'cycle' && scope ? (scope.span / scope.sampleRate) * 1000 : null
	);
	const ariaLabel = $derived(
		kind === 'cycle'
			? `${label}. ${targetKey}. ${liveKey}${windowMs ? `, over ${windowMs.toFixed(1)} ms` : ''}.`
			: label
	);

	$effect(() => {
		const el = canvas;
		if (!el) return;
		const resize = () => {
			const rect = el.getBoundingClientRect();
			const dpr = Math.min(window.devicePixelRatio || 1, 3);
			size = { w: Math.round(rect.width * dpr), h: Math.round(rect.height * dpr), dpr };
		};
		resize();
		const observer = new ResizeObserver(resize);
		observer.observe(el);
		return () => observer.disconnect();
	});

	function series(data: Float32Array, start: number, length: number) {
		const out: number[] = [];
		for (let i = 0; i < length; i++) out.push(data[(start + i) % data.length] ?? 0);
		return out;
	}

	$effect(() => {
		const el = canvas;
		const { w, h, dpr } = size;
		if (!el || w === 0 || h === 0) return;
		el.width = w;
		el.height = h;
		const ctx = el.getContext('2d');
		if (!ctx) return;
		ctx.fillStyle = '#06080b';
		ctx.fillRect(0, 0, w, h);
		ctx.lineWidth = Math.max(1, Math.round(dpr));
		ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
		for (let i = 1; i < 8; i++) {
			const x = Math.round((i * w) / 8) + 0.5;
			ctx.beginPath();
			ctx.moveTo(x, 0);
			ctx.lineTo(x, h);
			ctx.stroke();
		}
		const baseline = kind === 'cycle' ? h / 2 : h - 6 * dpr;
		ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
		ctx.beginPath();
		ctx.moveTo(0, Math.round(baseline) + 0.5);
		ctx.lineTo(w, Math.round(baseline) + 0.5);
		ctx.stroke();

		const stroke = (path: Path2D, core: string, glow: string) => {
			ctx.save();
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.strokeStyle = glow;
			ctx.lineWidth = 6 * dpr;
			ctx.stroke(path);
			ctx.strokeStyle = core;
			ctx.lineWidth = 1.6 * dpr;
			ctx.stroke(path);
			ctx.restore();
		};
		const strokeTarget = (path: Path2D) =>
			stroke(path, 'rgba(253, 186, 116, 0.9)', 'rgba(251, 146, 60, 0.22)');
		const strokeLive = (path: Path2D) =>
			stroke(path, 'rgba(209, 250, 229, 0.95)', 'rgba(74, 222, 128, 0.25)');
		const polyline = (values: number[], y: (v: number) => number) => {
			const path = new Path2D();
			if (values.length < 2) return path;
			values.forEach((v, i) => {
				const x = (i / (values.length - 1)) * w;
				if (i === 0) path.moveTo(x, y(v));
				else path.lineTo(x, y(v));
			});
			return path;
		};

		if (kind === 'cycle') {
			const mid = h / 2;
			if (scope) {
				const overlay =
					target && targetHz
						? overlayFor(scope.samples, scope.start, scope.span, {
								cycle: target,
								period: scope.sampleRate / targetHz
							})
						: null;
				// Zoom so the taller of the two traces spans 0.4 of the height either side of the middle.
				let peak = 0;
				const last = Math.min(scope.samples.length - 1, Math.ceil(scope.start + scope.span));
				for (let i = Math.max(0, Math.floor(scope.start)); i <= last; i++) {
					peak = Math.max(peak, Math.abs(scope.samples[i]));
				}
				if (overlay) {
					for (let k = 1; k < overlay.length; k += 2) peak = Math.max(peak, Math.abs(overlay[k]));
				}
				const zoom = peak > 1e-9 ? (h * 0.4) / peak : 0;
				const y = (v: number) => mid - v * zoom;
				if (overlay) strokeTarget(pointsPath(overlay, w / scope.span, y));
				strokeLive(tracePath(scope.samples, scope.start, scope.span, w, y));
			} else if (target) {
				// Until the scope locks: two cycles of the target alone.
				strokeTarget(pointsPath(overlayPoints(target, 1, 2), w / 2, (v) => mid - v * h * 0.4));
			}
		} else if (target) {
			const y = (v: number) => baseline - Math.max(0, v) * (h - 14 * dpr);
			const t0 = envelopeOnset(target);
			const l0 = live ? envelopeOnset(live) : 0;
			// Show where something is audible (plus a margin) rather than seconds of silence.
			let last = 0;
			for (let i = 0; t0 + i < target.length; i++) {
				if (target[t0 + i] > 0.02 || (live && (live[l0 + i] ?? 0) > 0.02)) last = i;
			}
			const length = Math.min(target.length - t0, Math.max(50, Math.ceil(last * 1.25) + 10));
			strokeTarget(polyline(series(target, t0, length), y));
			if (live) {
				const values: number[] = [];
				for (let i = 0; i < length; i++) values.push(live[l0 + i] ?? 0);
				strokeLive(polyline(values, y));
			}
		}
	});
</script>

<div class="chart" role="img" aria-label={ariaLabel}>
	<canvas bind:this={canvas} aria-hidden="true"></canvas>
	<div class="chart__legend" aria-hidden="true">
		<span class="chart__key chart__key--target">{targetKey}</span>
		<span class="chart__key chart__key--live">{liveKey}</span>
	</div>
	{#if windowMs}
		<span class="chart__span" aria-hidden="true"
			>{windowMs.toFixed(1)} ms · height zoomed to fit</span
		>
	{/if}
</div>

<style>
	.chart {
		position: relative;
		border-radius: 0.5rem;
		overflow: hidden;
		box-shadow: inset 0 0 0 1px #1a2230;
	}

	canvas {
		display: block;
		inline-size: 100%;
		block-size: 140px;
	}

	.chart__legend {
		position: absolute;
		top: 0.4rem;
		left: 0.5rem;
		right: 0.5rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.15rem 0.7rem;
		font-size: 0.68rem;
		font-weight: 700;
		pointer-events: none;
	}

	.chart__key::before {
		content: '';
		display: inline-block;
		inline-size: 0.9rem;
		block-size: 3px;
		margin-inline-end: 0.3rem;
		vertical-align: middle;
		border-radius: 2px;
	}

	.chart__key--target {
		color: #fdba74;
	}

	.chart__key--target::before {
		background: #fb923c;
	}

	.chart__key--live {
		color: #86efac;
	}

	.chart__key--live::before {
		background: #4ade80;
	}

	.chart__span {
		position: absolute;
		right: 0.5rem;
		bottom: 0.35rem;
		font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
		font-size: 0.64rem;
		color: #64748b;
		pointer-events: none;
	}
</style>
