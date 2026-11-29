<script lang="ts">
	/**
	 * @file ParamStrip.svelte
	 * @description The current view's S-1 parameters. Live: a chip per CC showing its value and
	 * where it came from (sent by the S-1, sent from this page, not moved yet, or from before a
	 * pattern change). Preview: the same parameters as on-screen knobs for the stand-in voice.
	 */
	import { CC_BY_NUMBER } from '#lib/midi.js';
	import {
		CHOICE_DEFS,
		ccDisplay,
		ccName,
		choiceIndex,
		choiceValue,
		decodeChoice,
		placeholder,
		type ChoiceDef
	} from '#lib/synth/params.js';
	import { PREVIEW_AUDIBLE, previewStore } from '#lib/stores/preview.svelte.js';
	import { synthStore } from '#lib/stores/synth.svelte.js';
	import { vizStore } from '#lib/stores/viz.svelte.js';

	interface Props {
		ccs: readonly number[];
	}

	let { ccs }: Props = $props();

	const CHOICE_BY_CC = new Map<number, ChoiceDef>(
		CHOICE_DEFS.filter((d) => d.id !== 'lfoSyncRate' && d.id !== 'delaySyncTime').map((d) => [
			d.cc,
			d
		])
	);

	type ChipState = 'in' | 'out' | 'stale' | 'unknown' | 'preview';

	const preview = $derived(previewStore.on);
	const valueOf = (cc: number): number =>
		preview
			? (previewStore.values[cc] ?? placeholder(cc))
			: (synthStore.known[cc]?.value ?? placeholder(cc));
	const context = $derived({
		lfoSync: decodeChoice('lfoSync', valueOf(106)) === 1,
		delaySync: vizStore.settings.delaySync
	});

	function stateOf(cc: number): ChipState {
		if (preview) return 'preview';
		const known = synthStore.known[cc];
		if (!known) return 'unknown';
		if (synthStore.patternAt !== null && known.at < synthStore.patternAt) return 'stale';
		return known.source === 'in' ? 'in' : 'out';
	}

	const STATE_TEXT: Record<ChipState, string> = {
		in: 'sent by the S-1',
		out: 'sent from this page',
		stale: 'from before the S-1 changed pattern',
		unknown: 'not moved since connecting',
		preview: 'Preview knob (not sent to the S-1)'
	};

	function title(cc: number, state: ChipState): string {
		const entry = CC_BY_NUMBER.get(cc);
		const parts = [`CC ${cc} · ${entry?.parameter ?? ''} · ${STATE_TEXT[state]}`];
		if (CHOICE_BY_CC.has(cc)) {
			parts.push('Roland publishes no value table: decoded in the manual’s order');
		}
		return parts.join('. ');
	}

	const chips = $derived(
		ccs.map((cc) => {
			const state = stateOf(cc);
			return {
				cc,
				state,
				name: ccName(cc),
				text: state === 'unknown' ? '?' : ccDisplay(cc, valueOf(cc), context)
			};
		})
	);
	const unknown = $derived(chips.filter((c) => c.state === 'unknown'));
	const stale = $derived(chips.some((c) => c.state === 'stale'));
</script>

{#if ccs.length > 0}
	<div class="params" class:params--preview={preview}>
		{#if preview}
			<div class="params__head">
				<span
					>Preview knobs, never sent to the S-1. ♪ = the stand-in voice plays it; the rest only move
					the drawings.</span
				>
				<button type="button" class="params__reset" onclick={() => previewStore.reset()}>
					Reset
				</button>
			</div>
			<div class="params__grid">
				{#each ccs as cc (cc)}
					{@const def = CHOICE_BY_CC.get(cc)}
					<label class="knob">
						<span
							class="knob__name"
							title={PREVIEW_AUDIBLE.includes(cc)
								? 'Heard in the stand-in voice'
								: 'Moves the drawings only: the stand-in voice doesn’t have it'}
							>{ccName(cc)}{#if PREVIEW_AUDIBLE.includes(cc)}<span
									class="knob__audible"
									aria-label="(heard)">♪</span
								>{/if}</span
						>
						{#if def}
							<select
								value={choiceIndex(valueOf(cc), def.options.length, def.encoding)}
								onchange={(e) =>
									previewStore.setValue(
										cc,
										choiceValue(Number(e.currentTarget.value), def.options.length)
									)}
							>
								{#each def.options as option, i (i)}
									<option value={i}>{option.short ?? option.label}</option>
								{/each}
							</select>
						{:else}
							<input
								type="range"
								min="0"
								max="127"
								value={valueOf(cc)}
								oninput={(e) => previewStore.setValue(cc, Number(e.currentTarget.value))}
							/>
							<span class="knob__value">{ccDisplay(cc, valueOf(cc), context)}</span>
						{/if}
					</label>
				{/each}
			</div>
		{:else}
			<ul class="params__chips" aria-label="S-1 parameters in this view">
				{#each chips as chip (chip.cc)}
					<li class="chip chip--{chip.state}" title={title(chip.cc, chip.state)}>
						<span class="chip__name">{chip.name}</span>
						<span class="chip__value"
							>{chip.state === 'stale' ? `was ${chip.text}` : chip.text}</span
						>
					</li>
				{/each}
			</ul>
			{#if stale}
				<p class="params__note">
					The S-1 changed pattern: its new sound isn’t transmitted, so these are the old values
					until you move each control.
				</p>
			{:else if unknown.length > 0}
				<p class="params__note">
					{unknown.length === chips.length
						? 'Nothing'
						: `${unknown.map((c) => c.name).join(', ')}:`}
					{unknown.length === chips.length
						? 'here has been moved yet. The S-1 only sends a knob when it moves (it has no SysEx dump), so turn them on the S-1 or drag them on the panel drawing; until then the view draws placeholders, dashed.'
						: 'not moved yet, drawn dashed with a placeholder until they are.'}
				</p>
			{/if}
		{/if}
	</div>
{/if}

<style>
	.params {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-inline-size: 0;
	}

	.params__chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.chip {
		display: inline-flex;
		align-items: baseline;
		gap: 0.3rem;
		max-inline-size: 100%;
		padding: 0.12rem 0.45rem;
		font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
		font-size: 0.68rem;
		border-radius: 0.35rem;
		border: 1px solid transparent;
	}

	.chip__name {
		font-weight: 700;
		color: #94a3b8;
	}

	.chip__value {
		font-weight: 700;
		color: #e2e8f0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.chip--in {
		background: rgba(34, 211, 238, 0.12);
		border-color: rgba(34, 211, 238, 0.5);
	}

	.chip--in .chip__value {
		color: #cffafe;
	}

	.chip--out {
		border-color: rgba(34, 211, 238, 0.45);
		border-style: dotted;
	}

	.chip--stale {
		background: rgba(100, 116, 139, 0.16);
		border-color: rgba(100, 116, 139, 0.5);
	}

	.chip--stale .chip__value {
		color: #94a3b8;
	}

	.chip--unknown {
		border: 1px dashed rgba(100, 116, 139, 0.7);
	}

	.chip--unknown .chip__value {
		color: #64748b;
	}

	.params__note {
		margin: 0;
		font-size: 0.68rem;
		line-height: 1.45;
		color: #64748b;
	}

	.params__head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.3rem 0.6rem;
		font-size: 0.68rem;
		color: #fcd34d;
	}

	.params__reset {
		padding: 0.12rem 0.5rem;
		font-size: 0.66rem;
		font-weight: 700;
		color: #fde68a;
		background: transparent;
		border: 1px solid rgba(251, 191, 36, 0.4);
		border-radius: 999px;
		cursor: pointer;
		margin: 0;
	}

	.params__grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 9.5rem), 1fr));
		gap: 0.3rem 0.7rem;
	}

	.knob {
		display: grid;
		grid-template-columns: 4.6rem minmax(0, 1fr) auto;
		align-items: center;
		gap: 0.35rem;
		min-inline-size: 0;
		font-size: 0.66rem;
		color: #cbd5e1;
	}

	.knob__audible {
		margin-inline-start: 0.2rem;
		color: #fbbf24;
	}

	.knob__name {
		font-weight: 800;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.knob input[type='range'] {
		inline-size: 100%;
		min-inline-size: 0;
		accent-color: #fbbf24;
	}

	.knob select {
		grid-column: 2 / 4;
		min-inline-size: 0;
		padding: 0.1rem 0.25rem;
		font-size: 0.66rem;
		color: #e2e8f0;
		background: #171b22;
		border: 1px solid #334155;
		border-radius: 0.3rem;
	}

	.knob__value {
		min-inline-size: 2.6rem;
		font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
		text-align: end;
		color: #fde68a;
	}
</style>
