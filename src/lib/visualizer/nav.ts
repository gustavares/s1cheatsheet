/**
 * @file nav.ts
 * @description The Visualizer's views and how they're grouped: four sections, each a short row
 * of views, so twelve views never become one long row of tabs.
 * - Audio: what the input measures (Scope, Spectrum, Spectrogram, Harmonics);
 * - Synth: the S-1's sound sections in signal order (Oscillator, Filter, Envelope, LFO);
 * - Routing: where the sound and the modulation go (Signal flow, Effects);
 * - Perform: playing gestures (Voices, D-Motion).
 * Each view lists the CCs its parameter strip shows, all from the S-1's control change list.
 */

export type VizView =
	| 'scope'
	| 'spectrum'
	| 'spectrogram'
	| 'harmonics'
	| 'osc'
	| 'filter'
	| 'envelope'
	| 'lfo'
	| 'flow'
	| 'fx'
	| 'voices'
	| 'dmotion';

export type VizGroup = 'audio' | 'synth' | 'routing' | 'perform';

/** none: doesn't use it · uses: draws it when it's there · needs: shows nothing useful without. */
export type Dependence = 'none' | 'uses' | 'needs';

export interface ViewDef {
	id: VizView;
	label: string;
	/** Label for narrow screens. */
	short: string;
	group: VizGroup;
	audio: Dependence;
	midi: Dependence;
	/** Taller stage (diagrams and pads). */
	tall: boolean;
	/** CCs in the parameter strip, in the order the S-1's panel shows them. */
	ccs: readonly number[];
	/** Spoken name for the canvas. */
	describe: string;
}

export const VIEW_DEFS: readonly ViewDef[] = [
	{
		id: 'scope',
		label: 'Scope',
		short: 'Scope',
		group: 'audio',
		audio: 'needs',
		midi: 'none',
		tall: false,
		ccs: [],
		describe: 'Oscilloscope of the audio input'
	},
	{
		id: 'spectrum',
		label: 'Spectrum',
		short: 'Spectrum',
		group: 'audio',
		audio: 'needs',
		midi: 'uses',
		tall: false,
		ccs: [],
		describe: 'Spectrum of the audio input'
	},
	{
		id: 'spectrogram',
		label: 'Spectrogram',
		short: 'Sonogram',
		group: 'audio',
		audio: 'needs',
		midi: 'none',
		tall: false,
		ccs: [],
		describe: 'Spectrogram of the audio input'
	},
	{
		id: 'harmonics',
		label: 'Harmonics',
		short: 'Harmonics',
		group: 'audio',
		audio: 'needs',
		midi: 'none',
		tall: false,
		ccs: [],
		describe: 'Harmonic levels of the audio input'
	},
	{
		id: 'osc',
		label: 'Oscillator',
		short: 'OSC',
		group: 'synth',
		audio: 'uses',
		midi: 'uses',
		tall: true,
		ccs: [19, 20, 21, 23, 22, 15, 16, 107, 102, 103, 104],
		describe: 'Oscillator mixer, OSC DRAW and OSC CHOP'
	},
	{
		id: 'filter',
		label: 'Filter',
		short: 'Filter',
		group: 'synth',
		audio: 'uses',
		midi: 'uses',
		tall: true,
		ccs: [74, 71, 24, 25, 26],
		describe: 'Low-pass filter response'
	},
	{
		id: 'envelope',
		label: 'Envelope',
		short: 'Env',
		group: 'synth',
		audio: 'uses',
		midi: 'uses',
		tall: true,
		ccs: [73, 75, 30, 72, 28, 29],
		describe: 'ADSR envelope'
	},
	{
		id: 'lfo',
		label: 'LFO',
		short: 'LFO',
		group: 'synth',
		audio: 'uses',
		midi: 'uses',
		tall: true,
		ccs: [12, 3, 79, 106, 105, 13, 25, 15, 16, 17],
		describe: 'LFO waveform and depths'
	},
	{
		id: 'flow',
		label: 'Signal flow',
		short: 'Flow',
		group: 'routing',
		audio: 'uses',
		midi: 'uses',
		tall: true,
		ccs: [],
		describe: 'Signal flow and modulation routing'
	},
	{
		id: 'fx',
		label: 'Effects',
		short: 'FX',
		group: 'routing',
		audio: 'uses',
		midi: 'uses',
		tall: true,
		ccs: [93, 92, 90, 91, 89],
		describe: 'Chorus, delay and reverb with stereo width'
	},
	{
		id: 'voices',
		label: 'Voices',
		short: 'Voices',
		group: 'perform',
		audio: 'none',
		midi: 'needs',
		tall: true,
		ccs: [80, 81, 85, 82, 86, 83, 87],
		describe: 'Voices, notes and steps'
	},
	{
		id: 'dmotion',
		label: 'D-Motion',
		short: 'D-Motion',
		group: 'perform',
		audio: 'uses',
		midi: 'uses',
		tall: true,
		ccs: [17, 18, 27],
		describe: 'D-Motion pad'
	}
];

export interface GroupDef {
	id: VizGroup;
	label: string;
	views: VizView[];
}

export const GROUP_DEFS: readonly GroupDef[] = [
	{ id: 'audio', label: 'Audio', views: ['scope', 'spectrum', 'spectrogram', 'harmonics'] },
	{ id: 'synth', label: 'Synth', views: ['osc', 'filter', 'envelope', 'lfo'] },
	{ id: 'routing', label: 'Routing', views: ['flow', 'fx'] },
	{ id: 'perform', label: 'Perform', views: ['voices', 'dmotion'] }
];

const BY_ID = new Map(VIEW_DEFS.map((v) => [v.id, v]));

export function viewDef(id: VizView): ViewDef {
	const def = BY_ID.get(id);
	if (!def) throw new Error(`Unknown view ${id}`);
	return def;
}

export function isView(id: unknown): id is VizView {
	return typeof id === 'string' && BY_ID.has(id as VizView);
}

export const groupOf = (id: VizView): VizGroup => viewDef(id).group;
