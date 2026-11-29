<script lang="ts">
	/**
	 * @file VizNav.svelte
	 * @description The Visualizer's two-level navigation: four sections (Audio, Synth, Routing,
	 * Perform), then the chosen section's views. Both rows share the width equally, so twelve views
	 * fit a phone without a scrolling tab strip; labels shorten on narrow screens.
	 */
	import { AudioWaveform, Piano, SlidersVertical, Workflow, X } from '@lucide/svelte';
	import { GROUP_DEFS, viewDef, type VizGroup } from '#lib/visualizer/nav.js';
	import { vizStore } from '#lib/stores/viz.svelte.js';

	interface Props {
		onclose: () => void;
	}

	let { onclose }: Props = $props();

	const ICONS: Record<VizGroup, typeof AudioWaveform> = {
		audio: AudioWaveform,
		synth: SlidersVertical,
		routing: Workflow,
		perform: Piano
	};
	const BLURB: Record<VizGroup, string> = {
		audio: 'What the audio input measures',
		synth: 'The S-1’s sound sections, from its knobs',
		routing: 'Where the sound and the modulation go',
		perform: 'Notes, voices and D-Motion'
	};

	const current = $derived(viewDef(vizStore.view));
	const group = $derived(GROUP_DEFS.find((g) => g.id === current.group) ?? GROUP_DEFS[0]);
</script>

<nav class="vnav" aria-label="Visualizer views">
	<div class="vnav__top">
		<div class="vnav__groups" role="group" aria-label="Visualizer section">
			{#each GROUP_DEFS as g (g.id)}
				{@const Icon = ICONS[g.id]}
				<button
					type="button"
					class="vnav__group"
					class:vnav__group--on={g.id === group.id}
					aria-pressed={g.id === group.id}
					title={BLURB[g.id]}
					onclick={() => vizStore.setGroup(g.id)}
				>
					<span class="vnav__icon" aria-hidden="true"><Icon size={14} /></span>
					<span class="vnav__group-label">{g.label}</span>
				</button>
			{/each}
		</div>
		<button
			type="button"
			class="vnav__close"
			aria-label="Close visualizer"
			title="Close (stops the audio input and Preview)"
			onclick={onclose}
		>
			<X size={15} />
		</button>
	</div>
	<div
		class="vnav__views"
		role="group"
		aria-label="{group.label} views"
		style:--count={group.views.length}
	>
		{#each group.views as id (id)}
			{@const v = viewDef(id)}
			<button
				type="button"
				class="vnav__view"
				class:vnav__view--on={id === vizStore.view}
				aria-pressed={id === vizStore.view}
				aria-label={v.label}
				onclick={() => vizStore.setView(id)}
			>
				<span class="vnav__long">{v.label}</span>
				<span class="vnav__short">{v.short}</span>
			</button>
		{/each}
	</div>
</nav>

<style>
	.vnav {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-inline-size: 0;
	}

	.vnav__top {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-inline-size: 0;
	}

	.vnav__groups {
		flex: 1;
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 0.15rem;
		padding: 0.15rem;
		min-inline-size: 0;
		background: #10141a;
		border: 1px solid #222a35;
		border-radius: 0.55rem;
	}

	.vnav__group {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
		min-inline-size: 0;
		padding: 0.3rem 0.35rem;
		font-size: 0.72rem;
		font-weight: 800;
		letter-spacing: 0.02em;
		color: #94a3b8;
		background: transparent;
		border: none;
		border-radius: 0.42rem;
		cursor: pointer;
		margin: 0;
	}

	.vnav__group:hover {
		color: #e2e8f0;
	}

	.vnav__group--on {
		color: #dcfce7;
		background: rgba(74, 222, 128, 0.14);
		box-shadow: inset 0 0 0 1px rgba(74, 222, 128, 0.42);
	}

	.vnav__icon {
		display: inline-flex;
		flex: none;
	}

	.vnav__group-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.vnav__close {
		display: inline-grid;
		place-items: center;
		flex: none;
		inline-size: 1.75rem;
		block-size: 1.75rem;
		color: #94a3b8;
		background: #171b22;
		border: 1px solid #334155;
		border-radius: 999px;
		cursor: pointer;
		margin: 0;
	}

	.vnav__close:hover {
		color: #fff;
		border-color: #64748b;
	}

	.vnav__views {
		display: grid;
		grid-template-columns: repeat(var(--count, 4), minmax(0, 1fr));
		gap: 0.25rem;
		min-inline-size: 0;
	}

	.vnav__view {
		min-inline-size: 0;
		padding: 0.24rem 0.4rem;
		font-size: 0.7rem;
		font-weight: 700;
		color: #94a3b8;
		background: transparent;
		border: 1px solid #222a35;
		border-radius: 999px;
		cursor: pointer;
		margin: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.vnav__view:hover {
		color: #e2e8f0;
		border-color: #334155;
	}

	.vnav__view--on {
		color: #dcfce7;
		background: rgba(74, 222, 128, 0.12);
		border-color: rgba(74, 222, 128, 0.5);
	}

	.vnav__short {
		display: none;
	}

	/* Narrow panels: short view names, then section icons go. */
	@container viz (max-width: 430px) {
		.vnav__long {
			display: none;
		}

		.vnav__short {
			display: inline;
		}
	}

	@container viz (max-width: 360px) {
		.vnav__icon {
			display: none;
		}
	}

	@container viz (max-width: 300px) {
		.vnav__group {
			padding-inline: 0.1rem;
			font-size: 0.64rem;
			letter-spacing: 0;
		}

		.vnav__view {
			padding-inline: 0.2rem;
			font-size: 0.64rem;
		}
	}

	@media (pointer: coarse) {
		.vnav__group,
		.vnav__view,
		.vnav__close {
			min-block-size: 2.25rem;
		}
	}
</style>
