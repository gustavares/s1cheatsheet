/**
 * @file synth.svelte.ts
 * @description The Visualizer's live picture of the S-1, kept from every MIDI message in and
 * out of `midiStore` (see synth/state.ts): CC values with where they came from, notes, clock,
 * pattern changes. The canvas reads `state` every frame (plain, not reactive); the page around
 * it reads the reactive `known` copy of the CC values and `patternAt`.
 */
import { midiStore } from '#lib/stores/midi.svelte.js';
import type { KnownValue } from '#lib/synth/params.js';
import {
	applyMidi,
	createSynthState,
	pruneSynthState,
	releaseAll,
	resetSynthState
} from '#lib/synth/state.js';

class SynthStore {
	readonly state = createSynthState();
	/** CC values seen since connecting, with their source (reactive copy of `state.values`). */
	known = $state<Record<number, KnownValue>>({});
	/** When the S-1 last changed pattern: earlier values describe the previous pattern's sound. */
	patternAt = $state<number | null>(null);
	#lastPrune = 0;

	constructor() {
		midiStore.listen({
			message: (data, at, direction) => this.#message(data, at, direction),
			reset: () => {
				resetSynthState(this.state);
				this.known = {};
				this.patternAt = null;
			},
			release: () => releaseAll(this.state, performance.now())
		});
	}

	#message(data: ArrayLike<number>, at: number, direction: 'in' | 'out') {
		applyMidi(this.state, data, at, direction, midiStore.channel);
		const type = data[0] & 0xf0;
		if (type === 0xb0 && data.length >= 3) {
			const value = this.state.values.get(data[1]);
			if (value && this.known[data[1]] !== value) this.known[data[1]] = value;
		} else if (type === 0xc0 && direction === 'in') {
			this.patternAt = this.state.patternAt;
		}
		if (at - this.#lastPrune > 2000) {
			this.#lastPrune = at;
			pruneSynthState(this.state, at);
		}
	}
}

export const synthStore = new SynthStore();
