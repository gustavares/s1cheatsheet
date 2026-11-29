/**
 * @file viz.svelte.ts
 * @description Visualizer state shared with the studio tools: which view is shown, how many
 * cycles the scope draws, an optional target overlay (drills), and what the scope last locked onto.
 */
import type { LiveScope } from '#lib/visualizer/scope.js';

export type VizView = 'scope' | 'spectrum' | 'spectrogram';

export interface ScopeOverlay {
	/** One cycle of the target wave, starting at its rising zero crossing, peak-normalized. */
	cycle: Float32Array;
	/** Fundamental of that cycle (Hz): the overlay keeps this pitch, whatever the live pitch is. */
	hz: number;
	label: string;
}

class VizStore {
	view = $state<VizView>('scope');
	cycles = $state(2);
	overlay = $state.raw<ScopeOverlay | null>(null);

	/**
	 * The window the scope last drew while locked to a pitch (a copy of the real samples, updated
	 * ~10×/s in every view), or null when it isn't locked or the Visualizer is closed.
	 */
	live = $state.raw<LiveScope | null>(null);
}

export const vizStore = new VizStore();
