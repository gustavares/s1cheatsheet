<script lang="ts">
	/**
	 * @file SetHere.svelte
	 * @description Settings the S-1 has but never transmits (no CC in its MIDI implementation),
	 * which a view needs to draw them right: set them here to match your S-1. Shown folded under
	 * the views that use them, in the "set here" violet, and remembered in this browser.
	 */
	import { MANUAL_CHOP, MANUAL_FORM, OSC_SOURCES, type OscSource } from '#lib/synth/model.js';
	import { PATTERN_SCALE_TICKS } from '#lib/synth/steps.js';
	import type { VizView } from '#lib/visualizer/nav.js';
	import { PAD_TARGETS, type PadTarget } from '#lib/visualizer/settings.js';
	import { vizStore } from '#lib/stores/viz.svelte.js';

	interface Props {
		view: VizView;
	}

	let { view }: Props = $props();

	const settings = $derived(vizStore.settings);
	const SOURCE_NAME: Record<OscSource, string> = {
		square: 'Square',
		saw: 'Saw',
		sub: 'Sub',
		noise: 'Noise'
	};
	const TARGET_NAME: Record<PadTarget, string> = {
		off: 'Off',
		bend: 'Pitch bend',
		mod: 'Mod (CC 1)',
		pan: 'Pan (CC 10)',
		expression: 'Expression (CC 11)'
	};
	let chopSource = $state<OscSource>('square');
	const has = $derived(['osc', 'fx', 'voices', 'dmotion'].includes(view));

	function setForm(i: number, value: number) {
		const form = [...settings.form];
		form[i] = Math.max(-100, Math.min(100, Math.round(value / 5) * 5));
		vizStore.updateSettings({ form });
	}

	function toggleChop(i: number) {
		const steps = [...settings.chop[chopSource]];
		steps[i] = !steps[i];
		vizStore.updateSettings({ chop: { ...settings.chop, [chopSource]: steps } });
	}

	let dragging = false;
	function formFromPointer(e: PointerEvent, svg: SVGSVGElement) {
		const rect = svg.getBoundingClientRect();
		const i = Math.max(0, Math.min(15, Math.floor(((e.clientX - rect.left) / rect.width) * 16)));
		const v = (0.5 - (e.clientY - rect.top) / rect.height) * 200;
		setForm(i, v);
	}

	function formKey(e: KeyboardEvent, i: number) {
		const step = e.shiftKey ? 25 : 5;
		const v = settings.form[i];
		const next =
			e.key === 'ArrowUp' || e.key === 'ArrowRight'
				? v + step
				: e.key === 'ArrowDown' || e.key === 'ArrowLeft'
					? v - step
					: e.key === 'Home'
						? -100
						: e.key === 'End'
							? 100
							: null;
		if (next === null) return;
		e.preventDefault();
		setForm(i, next);
	}
</script>

{#if has}
	<details class="sethere">
		<summary>
			<span class="sethere__badge">Set here</span>
			{#if view === 'osc'}
				OSC DRAW form and OSC CHOP patterns
			{:else if view === 'fx'}
				Delay feedback and Delay Sync
			{:else if view === 'voices'}
				Pattern Scale and Note Priority
			{:else}
				What the pad sends
			{/if}
			<span class="sethere__why">— the S-1 doesn’t transmit these</span>
		</summary>

		<div class="sethere__body">
			{#if view === 'osc'}
				<p class="sethere__note">
					Match your S-1 (SHIFT + pad 5 OSC DRAW → ForN, SHIFT + pad 6 OSC CHOP). The defaults are
					the manual’s own examples (pp. 29, 31).
				</p>
				<div class="form">
					<span class="form__label">FORM</span>
					<svg
						class="form__svg"
						viewBox="0 0 160 60"
						preserveAspectRatio="none"
						role="group"
						aria-label="OSC DRAW form: 16 steps, −100 to 100"
						onpointerdown={(e) => {
							dragging = true;
							(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
							formFromPointer(e, e.currentTarget as SVGSVGElement);
						}}
						onpointermove={(e) => dragging && formFromPointer(e, e.currentTarget as SVGSVGElement)}
						onpointerup={() => (dragging = false)}
						onpointercancel={() => (dragging = false)}
					>
						<line x1="0" y1="30" x2="160" y2="30" class="form__axis" />
						{#each settings.form as v, i (i)}
							<rect
								x={i * 10 + 1}
								y={v >= 0 ? 30 - (v / 100) * 29 : 30}
								width="8"
								height={Math.max(0.6, (Math.abs(v) / 100) * 29)}
								class="form__bar"
								role="slider"
								tabindex="0"
								aria-label="Step {i + 1}"
								aria-valuemin={-100}
								aria-valuemax={100}
								aria-valuenow={v}
								onkeydown={(e) => formKey(e, i)}
							/>
						{/each}
					</svg>
					<button
						type="button"
						class="sethere__btn"
						onclick={() => vizStore.updateSettings({ form: [...MANUAL_FORM] })}
					>
						Manual’s example
					</button>
				</div>
				<div class="chop">
					<span class="form__label">CHOP</span>
					<div class="chop__tabs" role="group" aria-label="Chop pattern for">
						{#each OSC_SOURCES as source (source)}
							<button
								type="button"
								class="chop__tab"
								class:chop__tab--on={chopSource === source}
								aria-pressed={chopSource === source}
								onclick={() => (chopSource = source)}
							>
								{SOURCE_NAME[source]}
							</button>
						{/each}
					</div>
					<div class="chop__steps" role="group" aria-label="{SOURCE_NAME[chopSource]} chop steps">
						{#each settings.chop[chopSource] as kept, i (i)}
							<button
								type="button"
								class="chop__step"
								class:chop__step--cut={!kept}
								aria-pressed={!kept}
								aria-label="Step {i + 1} {kept ? 'plays' : 'chopped'}"
								onclick={() => toggleChop(i)}
							>
								{i + 1}
							</button>
						{/each}
					</div>
					<button
						type="button"
						class="sethere__btn"
						onclick={() =>
							vizStore.updateSettings({
								chop: {
									square: [...MANUAL_CHOP.square],
									saw: [...MANUAL_CHOP.saw],
									sub: [...MANUAL_CHOP.sub],
									noise: [...MANUAL_CHOP.noise]
								}
							})}
					>
						Manual’s example
					</button>
				</div>
			{:else if view === 'fx'}
				<label class="field">
					<span>Feedback (menu DELAY → Fdbk, 0–255)</span>
					<input
						type="range"
						min="0"
						max="255"
						value={settings.delayFeedback}
						oninput={(e) =>
							vizStore.updateSettings({ delayFeedback: Number(e.currentTarget.value) })}
					/>
					<span class="field__value">{settings.delayFeedback}</span>
				</label>
				<label class="field field--check">
					<input
						type="checkbox"
						checked={settings.delaySync}
						onchange={(e) => vizStore.updateSettings({ delaySync: e.currentTarget.checked })}
					/>
					<span
						>Delay Sync is On (SHIFT + DELAY then picks a note length, timed by the MIDI clock)</span
					>
				</label>
			{:else if view === 'voices'}
				<label class="field">
					<span>Pattern Scale (menu P.SCL): the step length the grid uses</span>
					<select
						value={settings.patternScale}
						onchange={(e) => vizStore.updateSettings({ patternScale: e.currentTarget.value })}
					>
						{#each Object.keys(PATTERN_SCALE_TICKS) as scale (scale)}
							<option value={scale}>{scale}</option>
						{/each}
					</select>
				</label>
				<label class="field">
					<span>Note Priority (menu n.Pri) for Mono, Unison and Chord</span>
					<select
						value={settings.notePriority}
						onchange={(e) =>
							vizStore.updateSettings({
								notePriority: e.currentTarget.value === 'low' ? 'low' : 'last'
							})}
					>
						<option value="last">Last</option>
						<option value="low">Low</option>
					</select>
				</label>
			{:else}
				<p class="sethere__note">
					The pad sends what D-MOTION imitates (manual p.56), all receive-only on the S-1. Pick what
					each axis sends; set your S-1’s own D-MOTION roll and pitch to the same to compare.
				</p>
				{#each ['x', 'y'] as const as axis (axis)}
					<label class="field">
						<span>{axis === 'x' ? 'Left–right (roll)' : 'Up–down (pitch)'}</span>
						<select
							value={settings.pad[axis]}
							onchange={(e) =>
								vizStore.updateSettings({
									pad: { ...settings.pad, [axis]: e.currentTarget.value as PadTarget }
								})}
						>
							{#each PAD_TARGETS as target (target)}
								<option value={target}>{TARGET_NAME[target]}</option>
							{/each}
						</select>
					</label>
				{/each}
				<label class="field field--check">
					<input
						type="checkbox"
						checked={settings.pad.latch}
						onchange={(e) =>
							vizStore.updateSettings({ pad: { ...settings.pad, latch: e.currentTarget.checked } })}
					/>
					<span>Latch: stay put on release (like the S-1’s D-Motion Latch menu item)</span>
				</label>
			{/if}
		</div>
	</details>
{/if}

<style>
	.sethere {
		min-inline-size: 0;
		font-size: 0.7rem;
		color: #cbd5e1;
		background: rgba(196, 181, 253, 0.05);
		border: 1px solid rgba(196, 181, 253, 0.22);
		border-radius: 0.45rem;
	}

	.sethere summary {
		padding: 0.35rem 0.55rem;
		cursor: pointer;
		font-weight: 700;
	}

	.sethere__badge {
		margin-inline-end: 0.35rem;
		padding: 0 0.35rem;
		font-size: 0.62rem;
		font-weight: 800;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #1e1b4b;
		background: #c4b5fd;
		border-radius: 0.25rem;
	}

	.sethere__why {
		font-weight: 400;
		color: #94a3b8;
	}

	.sethere__body {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.1rem 0.55rem 0.55rem;
	}

	.sethere__note {
		margin: 0;
		line-height: 1.45;
		color: #94a3b8;
	}

	.sethere__btn {
		flex: none;
		padding: 0.12rem 0.5rem;
		font-size: 0.66rem;
		font-weight: 700;
		color: #ddd6fe;
		background: transparent;
		border: 1px solid rgba(196, 181, 253, 0.45);
		border-radius: 999px;
		cursor: pointer;
		margin: 0;
	}

	.form,
	.chop {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		min-inline-size: 0;
	}

	.form__label {
		flex: none;
		inline-size: 2.6rem;
		font-weight: 800;
		color: #c4b5fd;
	}

	.form__svg {
		flex: 1 1 12rem;
		min-inline-size: 0;
		block-size: 3.6rem;
		background: #0b0d12;
		border: 1px solid #2a2440;
		border-radius: 0.35rem;
		touch-action: none;
		cursor: ns-resize;
	}

	.form__axis {
		stroke: rgba(148, 163, 184, 0.35);
		stroke-width: 0.4;
	}

	.form__bar {
		fill: rgba(196, 181, 253, 0.7);
		outline: none;
	}

	.form__bar:focus-visible {
		fill: #fbbf24;
	}

	.chop__tabs {
		display: inline-flex;
		gap: 0.15rem;
	}

	.chop__tab {
		padding: 0.1rem 0.45rem;
		font-size: 0.64rem;
		font-weight: 700;
		color: #94a3b8;
		background: transparent;
		border: 1px solid #2f2a45;
		border-radius: 0.3rem;
		cursor: pointer;
		margin: 0;
	}

	.chop__tab--on {
		color: #ede9fe;
		border-color: #a78bfa;
	}

	.chop__steps {
		flex: 1 1 100%;
		display: grid;
		grid-template-columns: repeat(16, minmax(0, 1fr));
		gap: 2px;
		min-inline-size: 0;
	}

	.chop__step {
		min-inline-size: 0;
		padding: 0.2rem 0;
		font-size: 0.58rem;
		color: #a5b4fc;
		background: rgba(196, 181, 253, 0.1);
		border: 1px solid rgba(196, 181, 253, 0.25);
		border-radius: 0.2rem;
		cursor: pointer;
		margin: 0;
	}

	.chop__step--cut {
		color: #1e1b4b;
		background: #c4b5fd;
	}

	.field {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem 0.5rem;
		min-inline-size: 0;
	}

	.field > span:first-child {
		flex: 1 1 14rem;
		min-inline-size: 0;
		color: #cbd5e1;
	}

	.field input[type='range'] {
		flex: 1 1 8rem;
		min-inline-size: 0;
		accent-color: #c4b5fd;
	}

	.field select {
		padding: 0.12rem 0.3rem;
		font-size: 0.68rem;
		color: #e2e8f0;
		background: #171b22;
		border: 1px solid #334155;
		border-radius: 0.3rem;
	}

	.field--check {
		flex-wrap: nowrap;
		align-items: flex-start;
	}

	.field--check input {
		margin-top: 0.15rem;
		accent-color: #c4b5fd;
	}

	.field__value {
		min-inline-size: 2rem;
		font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
		color: #ddd6fe;
	}

	@media (pointer: coarse) {
		.chop__step,
		.chop__tab,
		.sethere__btn {
			min-block-size: 2rem;
		}
	}
</style>
