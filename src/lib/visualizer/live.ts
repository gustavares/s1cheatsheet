/**
 * @file live.ts
 * @description What is happening right now, from a frame's inputs, shared by the views:
 * the four voices, each voice's place on the envelope, and the LFO's phase.
 *
 * The LFO's phase is integrated frame by frame (so turning RATE doesn't make it jump) and
 * restarts on a note-on while LFO Key Trigger (CC 105) is on. Its speed comes, in order of
 * trust, from: the vibrato measured in the audio; LFO Sync's note length at the clock tempo;
 * else an illustrative speed (Roland gives no Hz for RATE), and the views say which.
 */
import {
	envelopeLevel,
	envelopeModel,
	envelopeStage,
	lfoRate,
	lfoValue,
	lfoWaveOf,
	type EnvelopeModel,
	type EnvelopeStage,
	type LfoRate,
	type LfoWave
} from '#lib/synth/model.js';
import { decodeChoice, scaleRange, range } from '#lib/synth/params.js';
import type { NoteSpan } from '#lib/synth/state.js';
import {
	allocateVoices,
	POLY_MODES,
	type ChordSettings,
	type PolyMode,
	type Voice
} from '#lib/synth/voices.js';
import type { FrameInput } from './frame.js';
import type { Vibrato } from './modrate.js';

export type LfoBasis = LfoRate['basis'] | 'measured';

export interface LfoFrame {
	wave: LfoWave;
	hz: number;
	basis: LfoBasis;
	/** RATE as the S-1 shows it ("≈r174", or a note length). */
	display: string;
	/** Phase in cycles (grows without bound). */
	phase: number;
	/** The shape's value now, −1…1. */
	value: number;
}

/** Keeps the LFO's phase between frames. */
export class LfoClock {
	#phase = 0;
	#last: number | null = null;
	#lastNoteOn = -Infinity;

	advance(
		values: Readonly<Record<number, number>>,
		bpm: number | null,
		vibrato: Vibrato | null,
		now: number,
		latestNoteOn: number | null
	): LfoFrame {
		const rate = lfoRate(values, bpm);
		const measured = vibrato && rate.basis === 'illustrative' ? vibrato.hz : null;
		const hz = measured ?? rate.hz;
		const dt = this.#last === null ? 0 : Math.min(0.25, (now - this.#last) / 1000);
		this.#last = now;
		this.#phase += hz * dt;
		const keyTrigger = decodeChoice('lfoKeyTrigger', values[105] ?? 0) === 1;
		if (latestNoteOn !== null && latestNoteOn > this.#lastNoteOn && latestNoteOn <= now) {
			this.#lastNoteOn = latestNoteOn;
			if (keyTrigger) this.#phase = ((now - latestNoteOn) / 1000) * hz;
		}
		const wave = lfoWaveOf(values[12] ?? 0);
		return {
			wave,
			hz,
			basis: measured ? 'measured' : rate.basis,
			display: rate.display,
			phase: this.#phase,
			value: lfoValue(wave, this.#phase)
		};
	}
}

export function polyModeOf(f: FrameInput): PolyMode {
	return POLY_MODES[decodeChoice('polyMode', f.values[80] ?? 0)];
}

export function chordOf(f: FrameInput): ChordSettings {
	const on = (cc: number) =>
		decodeChoice(`chordVoice${cc - 79}` as 'chordVoice2', f.values[cc] ?? 0) === 1;
	const shift = (cc: number) => Math.round(scaleRange(range('chordKeyShift2'), f.values[cc] ?? 64));
	return { on: [on(81), on(82), on(83)], shift: [shift(85), shift(86), shift(87)] };
}

/** How long a released note keeps sounding in the model: the envelope's release, about −40 dB. */
export const releaseMs = (e: EnvelopeModel) => Math.min(8000, e.release * 1000 * 1.6);

/**
 * The four voices now. Note Priority (menu n.Pri, set on screen) applies only while ENV TRG is LFO
 * or Gate: with Gate+Trig the S-1 always gives the last note priority (manual p.21).
 */
export function liveVoices(f: FrameInput): (Voice | null)[] {
	const env = envelopeModel(f.values);
	const gateTrig = decodeChoice('envTrigger', f.values[29] ?? 0) === 2;
	return allocateVoices(
		f.synth.notes,
		f.now,
		polyModeOf(f),
		releaseMs(env),
		chordOf(f),
		gateTrig ? 'last' : f.settings.notePriority
	);
}

export interface EnvelopeNow {
	/** Seconds since the envelope (re)started. */
	t: number;
	/** Seconds from that start to the release, or null while held. */
	gate: number | null;
	level: number;
	stage: EnvelopeStage;
	voice: Voice;
}

/**
 * Where a voice is on the envelope. ENV TRG (CC 29): Gate+Trig restarts on every note; Gate
 * doesn't restart for a note played legato over a held one (single-voice modes); LFO restarts
 * every LFO cycle while the key is down (manual pp. 20–21).
 */
export function envelopeNow(
	f: FrameInput,
	voice: Voice,
	lfo: LfoFrame | null,
	notes: readonly NoteSpan[] = f.synth.notes
): EnvelopeNow {
	const env = envelopeModel(f.values);
	const trigger = decodeChoice('envTrigger', f.values[29] ?? 0);
	let start = voice.on;
	const mode = polyModeOf(f);
	if (trigger === 1 && mode !== 'poly') {
		// Gate: walk back through notes overlapping each other (legato) to the first.
		let changed = true;
		while (changed) {
			changed = false;
			for (const span of notes) {
				if (span.on < start && (span.off === null || span.off >= start)) {
					start = span.on;
					changed = true;
				}
			}
		}
	}
	const held = voice.off === null;
	if (trigger === 0 && held && lfo && lfo.hz > 0) {
		const period = 1000 / lfo.hz;
		if (period > 20) start = voice.on + Math.floor((f.now - voice.on) / period) * period;
	}
	const t = (f.now - start) / 1000;
	const gate = voice.off === null ? null : Math.max(0, (voice.off - start) / 1000);
	return { t, gate, level: envelopeLevel(env, t, gate), stage: envelopeStage(env, t, gate), voice };
}

/** The voice whose note started last, or null. */
export function newestVoice(voices: readonly (Voice | null)[]): Voice | null {
	let best: Voice | null = null;
	for (const v of voices) if (v && (!best || v.on > best.on)) best = v;
	return best;
}
