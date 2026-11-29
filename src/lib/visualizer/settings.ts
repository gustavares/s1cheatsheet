/**
 * @file settings.ts
 * @description Settings the S-1 has but never transmits (no CC in its control change list), so
 * the views can only know them if you set them here to match your S-1 (data/synth.json,
 * "untransmitted"). They're drawn in the "set here" violet and remembered in this browser.
 */
import { MANUAL_CHOP, MANUAL_FORM, OSC_SOURCES, type OscSource } from '#lib/synth/model.js';
import type { NotePriority } from '#lib/synth/voices.js';
import { PATTERN_SCALE_TICKS } from '#lib/synth/steps.js';

/** What a D-MOTION pad axis sends: the receive-only messages D-MOTION imitates (manual p.56). */
export type PadTarget = 'off' | 'bend' | 'mod' | 'pan' | 'expression';
export const PAD_TARGETS: readonly PadTarget[] = ['off', 'bend', 'mod', 'pan', 'expression'];

export interface VizSettings {
	/** Delay feedback 0–255 (menu DELAY → Fdbk). */
	delayFeedback: number;
	/** Delay Sync (menu DELAY → d.Syn). */
	delaySync: boolean;
	/** OSC DRAW form: 16 steps, −100…100. */
	form: number[];
	/** OSC CHOP patterns: true = the step plays. */
	chop: Record<OscSource, boolean[]>;
	/** Pattern Scale (step length), for placing notes on the step grid. */
	patternScale: string;
	notePriority: NotePriority;
	/** The on-screen D-MOTION pad: what each axis sends, and whether it stays put on release. */
	pad: { x: PadTarget; y: PadTarget; latch: boolean };
}

export function defaultSettings(): VizSettings {
	return {
		delayFeedback: 96,
		delaySync: false,
		form: [...MANUAL_FORM],
		chop: {
			square: [...MANUAL_CHOP.square],
			saw: [...MANUAL_CHOP.saw],
			sub: [...MANUAL_CHOP.sub],
			noise: [...MANUAL_CHOP.noise]
		},
		patternScale: '1_16',
		notePriority: 'last',
		pad: { x: 'bend', y: 'mod', latch: false }
	};
}

const int = (v: unknown, min: number, max: number, fallback: number) =>
	typeof v === 'number' && Number.isFinite(v)
		? Math.max(min, Math.min(max, Math.round(v)))
		: fallback;

/** Whatever was stored, made safe: every field checked, anything odd back to its default. */
export function sanitizeSettings(raw: unknown): VizSettings {
	const d = defaultSettings();
	if (!raw || typeof raw !== 'object') return d;
	const r = raw as Record<string, unknown>;
	const form =
		Array.isArray(r.form) && r.form.length === 16
			? r.form.map((v, i) => int(v, -100, 100, d.form[i]))
			: d.form;
	const chop = { ...d.chop };
	if (r.chop && typeof r.chop === 'object') {
		for (const source of OSC_SOURCES) {
			const steps = (r.chop as Record<string, unknown>)[source];
			if (Array.isArray(steps) && steps.length === 16) chop[source] = steps.map((s) => s !== false);
		}
	}
	const pad = (r.pad && typeof r.pad === 'object' ? r.pad : {}) as Record<string, unknown>;
	const target = (v: unknown, fallback: PadTarget) =>
		PAD_TARGETS.includes(v as PadTarget) ? (v as PadTarget) : fallback;
	return {
		delayFeedback: int(r.delayFeedback, 0, 255, d.delayFeedback),
		delaySync: r.delaySync === true,
		form,
		chop,
		patternScale:
			typeof r.patternScale === 'string' && r.patternScale in PATTERN_SCALE_TICKS
				? r.patternScale
				: d.patternScale,
		notePriority: r.notePriority === 'low' ? 'low' : 'last',
		pad: { x: target(pad.x, d.pad.x), y: target(pad.y, d.pad.y), latch: pad.latch === true }
	};
}
