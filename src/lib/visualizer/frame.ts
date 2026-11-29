/**
 * @file frame.ts
 * @description What the Visualizer's animation loop hands every view each frame: the audio it
 * measured (or null when no input runs), the S-1's values with where each came from, the notes
 * and clock it sent, and the settings you set here. Views draw only from this, so a value the
 * page doesn't have can't sneak into a drawing.
 */
import type { Pitch } from './dsp.js';
import type { LevelHistory } from './levels.js';
import type { LfoFrame } from './live.js';
import type { Vibrato } from './modrate.js';
import type { VizSettings } from './settings.js';
import type { CcValues } from '#lib/synth/model.js';
import { isLive, PLACEHOLDERS, type Reading } from '#lib/synth/params.js';
import type { SynthState } from '#lib/synth/state.js';

export interface StereoFrame {
	l: Float32Array;
	r: Float32Array;
}

export interface AudioFrame {
	sampleRate: number;
	/** The scope analyser's buffer (newest last). */
	time: Float32Array;
	pitch: Pitch | null;
	/** Peak of the newest 4096 samples. */
	peak: number;
	/** Spectrum dB per bin when the view needs it, else null. */
	freq: Float32Array | null;
	binHz: number;
	minDb: number;
	maxDb: number;
	/** Left and right channels when the view needs them and the input has two, else null. */
	stereo: StereoFrame | null;
	channels: number;
	levels: LevelHistory;
	vibrato: Vibrato | null;
	/** One locked cycle of the input (resampled, peak-normalized) while the scope is locked. */
	cycle: Float32Array | null;
}

export interface ClockFrame {
	/** Tempo from MIDI clock (the S-1's, or Preview's), or null. */
	bpm: number | null;
	/** Ticks since Start, or null when the clock isn't running. */
	position: number | null;
}

/** State of on-screen controls drawn into the canvas (the D-Motion pad's puck). */
export interface UiFrame {
	pad: { x: number; y: number; held: boolean; trail: readonly { x: number; y: number }[] };
	/** Envelope view: draw the measured level under the model. */
	audioTrace: boolean;
	/** Spectrum view: draw the filter model over the live spectrum. */
	filterOverlay: boolean;
}

export interface FrameInput {
	now: number;
	/** Preview mode: the stand-in voice and demo notes, never the S-1. */
	preview: boolean;
	/** The LFO's shape, speed and phase this frame (see live.ts). */
	lfo: LfoFrame;
	ui: UiFrame;
	/** An external keyboard's pitch bend (−1…1) and mod wheel (0…1), when one is connected. */
	keyboard: { bend: number; mod: number } | null;
	audio: AudioFrame | null;
	read: (cc: number) => Reading;
	/** Every parameter's value for the models: the known value, or its placeholder. */
	values: CcValues;
	synth: SynthState;
	clock: ClockFrame;
	settings: VizSettings;
	midiConnected: boolean;
	/** An S-1 output port is selected and connected: messages sent from the page arrive. */
	midiOutput: boolean;
	reducedMotion: boolean;
}

/** Values for the models from a reader: every CC with a placeholder, known or not. */
export function valuesFrom(read: (cc: number) => Reading): CcValues {
	const out: Record<number, number> = {};
	for (const key of Object.keys(PLACEHOLDERS)) out[Number(key)] = read(Number(key)).value;
	return out;
}

/** True when every CC in `ccs` is known and current. */
export const allLive = (f: FrameInput, ccs: readonly number[]) =>
	ccs.every((cc) => isLive(f.read(cc)));

/** The CCs in `ccs` that aren't known (or are stale). */
export const unknownOf = (f: FrameInput, ccs: readonly number[]) =>
	ccs.filter((cc) => !isLive(f.read(cc)));
