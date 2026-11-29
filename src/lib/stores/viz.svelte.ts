/**
 * @file viz.svelte.ts
 * @description Visualizer state shared with the studio tools: whether it's open, which view is
 * shown (and the last view of each section), how many cycles the scope draws, an optional
 * target overlay (drills), what the scope last locked onto, and the settings you set here
 * because the S-1 doesn't transmit them. The view and those settings are remembered in this
 * browser (best effort: private windows simply start fresh).
 */
import type { LiveScope } from '#lib/visualizer/scope.js';
import { groupOf, isView, type VizGroup, type VizView } from '#lib/visualizer/nav.js';
import { defaultSettings, sanitizeSettings, type VizSettings } from '#lib/visualizer/settings.js';

export type { VizView, VizGroup } from '#lib/visualizer/nav.js';

export interface ScopeOverlay {
	/** One cycle of the target wave, starting at its rising zero crossing, peak-normalized. */
	cycle: Float32Array;
	/** Fundamental of that cycle (Hz): the overlay keeps this pitch, whatever the live pitch is. */
	hz: number;
	label: string;
}

const VIEW_KEY = 's1-viz-view-v1';
const SETTINGS_KEY = 's1-viz-settings-v1';

function load<T>(key: string, parse: (raw: unknown) => T, fallback: T): T {
	try {
		if (typeof localStorage === 'undefined') return fallback;
		const raw = localStorage.getItem(key);
		return raw === null ? fallback : parse(JSON.parse(raw));
	} catch {
		return fallback;
	}
}

function save(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// storage blocked or full: the choice just isn't remembered
	}
}

const DEFAULT_LAST: Record<VizGroup, VizView> = {
	audio: 'scope',
	synth: 'filter',
	routing: 'flow',
	perform: 'voices'
};

class VizStore {
	/** The panel is open (the audio input may or may not be running). */
	open = $state(false);
	view = $state<VizView>(load(VIEW_KEY, (raw) => (isView(raw) ? raw : 'scope'), 'scope'));
	/** The view each section returns to. */
	lastByGroup = $state<Record<VizGroup, VizView>>({ ...DEFAULT_LAST });
	cycles = $state(2);
	overlay = $state.raw<ScopeOverlay | null>(null);
	/** Spectrum view: the filter model over the live spectrum. */
	filterOverlay = $state(false);
	/** Envelope view: the measured level under the model. */
	audioTrace = $state(true);
	/** Values the S-1 has but never sends, set here to match it. */
	settings = $state<VizSettings>(load(SETTINGS_KEY, sanitizeSettings, defaultSettings()));

	/**
	 * The window the scope last drew while locked to a pitch (a copy of the real samples, updated
	 * ~10×/s in every view), or null when it isn't locked or the Visualizer is closed.
	 */
	live = $state.raw<LiveScope | null>(null);

	constructor() {
		this.lastByGroup[groupOf(this.view)] = this.view;
	}

	setView(view: VizView) {
		this.view = view;
		this.lastByGroup[groupOf(view)] = view;
		save(VIEW_KEY, view);
	}

	setGroup(group: VizGroup) {
		this.setView(this.lastByGroup[group]);
	}

	updateSettings(patch: Partial<VizSettings>) {
		this.settings = sanitizeSettings({ ...$state.snapshot(this.settings), ...patch });
		save(SETTINGS_KEY, this.settings);
	}
}

export const vizStore = new VizStore();
