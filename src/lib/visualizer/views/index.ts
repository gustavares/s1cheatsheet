/**
 * @file index.ts
 * @description Draws the synth-section, routing and perform views, and gives each view's
 * readout (the chips over the canvas). The three audio views (scope, spectrum, spectrogram)
 * are drawn by render.ts from the Visualizer's own loop.
 */
import type { Surface } from '../draw.js';
import type { FrameInput } from '../frame.js';
import { evenShare, harmonicCharacter } from '../harmonics.js';
import { envelopeNow, liveVoices, newestVoice, polyModeOf } from '../live.js';
import type { VizView } from '../nav.js';
import { stereoStats } from '../stereo.js';
import { shortHz, shortTime } from '../draw.js';
import { envelopeModel, filterModel, oscModel } from '#lib/synth/model.js';
import { choice, decodeChoice, isLive } from '#lib/synth/params.js';
import { FLOW_EDGES } from '../flow.js';
import { drawDMotion } from './dmotion.js';
import { drawEnvelope } from './envelope.js';
import { createFilterState, cutoffNow, drawFilter, type FilterState } from './filter.js';
import { drawFlow } from './flow.js';
import { createFxState, drawFx, type FxState } from './fx.js';
import { createHarmonicsState, drawHarmonics, type HarmonicsState } from './harmonics.js';
import { drawLfo, lfoSpeedText } from './lfo.js';
import { drawOsc } from './osc.js';
import { drawVoices } from './voices.js';

export interface ViewStates {
	filter: FilterState;
	harmonics: HarmonicsState;
	fx: FxState;
}

export const createViewStates = (): ViewStates => ({
	filter: createFilterState(),
	harmonics: createHarmonicsState(),
	fx: createFxState()
});

/** Draws one of the views render.ts doesn't; false for the audio views it does. */
export function drawSynthView(
	view: VizView,
	s: Surface,
	f: FrameInput,
	st: ViewStates,
	channel: number
): boolean {
	switch (view) {
		case 'filter':
			drawFilter(s, f, st.filter);
			return true;
		case 'envelope':
			drawEnvelope(s, f);
			return true;
		case 'lfo':
			drawLfo(s, f);
			return true;
		case 'osc':
			drawOsc(s, f);
			return true;
		case 'harmonics':
			drawHarmonics(s, f, st.harmonics);
			return true;
		case 'flow':
			drawFlow(s, f);
			return true;
		case 'fx':
			drawFx(s, f, st.fx);
			return true;
		case 'voices':
			drawVoices(s, f);
			return true;
		case 'dmotion':
			drawDMotion(s, f, channel);
			return true;
		default:
			return false;
	}
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const live = (f: FrameInput, cc: number) => f.preview || isLive(f.read(cc));
const signed = (v: number, digits = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}`;

/** The chips shown over the canvas for a view (refreshed about ten times a second). */
export function viewReadout(view: VizView, f: FrameInput, st: ViewStates): string[] {
	switch (view) {
		case 'filter': {
			// A value that hasn't arrived reads "?", never a number drawn from a placeholder.
			const m = filterModel(f.values);
			const now = cutoffNow(f, m);
			return [
				live(f, 74) ? `cutoff ≈${shortHz(now.hz)}` : 'cutoff ?',
				live(f, 71) ? `Q ${signed(m.qDb)} dB` : 'RESO ?',
				...(m.envOctaves > 0.05 && live(f, 24) ? [`ENV ${signed(m.envOctaves)} oct`] : [])
			];
		}
		case 'envelope': {
			const e = envelopeModel(f.values);
			const v = newestVoice(liveVoices(f));
			const stage = v ? envelopeNow(f, v, f.lfo).stage : 'idle';
			const part = (cc: number, name: string, text: string) =>
				`${name} ${live(f, cc) ? text : '?'}`;
			return [
				[
					part(73, 'A', shortTime(e.attack)),
					part(75, 'D', shortTime(e.decay)),
					part(30, 'S', pct(e.sustain)),
					part(72, 'R', shortTime(e.release))
				].join(' · '),
				stage === 'idle' ? 'no note' : stage
			];
		}
		case 'lfo':
			return [
				live(f, 12)
					? choice('lfoWave').options[decodeChoice('lfoWave', f.values[12] ?? 0)].label
					: 'WAVE ?',
				live(f, 3) || f.lfo.basis === 'measured' ? lfoSpeedText(f) : 'RATE ?'
			];
		case 'osc': {
			const m = oscModel(f.values, f.settings.form, f.settings.chop);
			const draw = ['DRAW off', 'DRAW STEP', 'DRAW SLOPE'][m.draw];
			return [
				live(f, 107) ? draw : 'DRAW ?',
				live(f, 103) ? (m.overtone > 0 ? `CHOP ${Math.round(m.overtone)}` : 'CHOP off') : 'CHOP ?'
			];
		}
		case 'harmonics': {
			const levels = Array.from(st.harmonics.smoothed);
			// The pitch readout already says when there's no stable pitch.
			if (!f.audio?.pitch) return [];
			const share = evenShare(levels);
			const words = {
				odd: 'odd only: square-like',
				all: 'odd and even: saw-like',
				mixed: 'odd > even',
				pure: 'mostly the fundamental'
			};
			return [
				words[harmonicCharacter(levels)],
				...(Number.isFinite(share) ? [`even ${pct(share)}`] : [])
			];
		}
		case 'flow': {
			const ccs = new Set<number>();
			for (const e of FLOW_EDGES) {
				if (e.depth !== undefined) ccs.add(e.depth);
				if (e.when) ccs.add(e.when.cc);
			}
			const known = [...ccs].filter((cc) => live(f, cc)).length;
			return [`${known}/${ccs.size} route settings known`];
		}
		case 'fx': {
			const stereo = f.audio?.stereo;
			if (!stereo) return [f.audio ? 'mono input' : 'stereo: needs audio'];
			const s = stereoStats(stereo.l, stereo.r);
			return [
				`corr ${Number.isFinite(s.correlation) ? signed(s.correlation, 2) : '—'}`,
				`width ${pct(s.width)}`
			];
		}
		case 'voices': {
			const voices = liveVoices(f).filter(Boolean).length;
			const mode = polyModeOf(f);
			return [`${mode}${live(f, 80) ? '' : ' ?'}`, `${voices}/4 voices`];
		}
		case 'dmotion': {
			const { pad } = f.ui;
			return [`roll ${signed(pad.x, 2)}`, `pitch ${signed(pad.y, 2)}`];
		}
		default:
			return [];
	}
}
