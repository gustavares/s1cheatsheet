/**
 * @file state.ts
 * @description What the visualizers know from MIDI, as a plain reducer (no DOM, no Svelte):
 * every message the S-1 sends (`in`) or this page sends it (`out`), and Preview's demo notes.
 *
 * Grounded in the S-1's MIDI implementation chart (data/midi.json):
 * - Note On is transmitted with velocity. The chart's "Velocity: Note Off ×" means no release
 *   velocity, not no note-offs: they arrive as 8n or as 9n with velocity 0, and both end a note.
 * - CCs arrive only when a control moves; Program Change (when the S-1's Tx Program Change menu
 *   is on) means a new pattern, and patterns hold their own sound, so earlier values go stale.
 * - Clock, Start and Stop are transmitted: the tempo and the step position come from them.
 *   Active Sensing is transmitted too, so a quiet but connected S-1 still counts as heard.
 * - Pitch Bend and CC 1, 10, 11 are receive-only: only this page's own sends of them are kept.
 */
import type { KnownValue, ValueSource } from './params.js';

export interface NoteSpan {
	note: number;
	velocity: number;
	/** performance.now() times. */
	on: number;
	off: number | null;
	source: ValueSource;
	/** Clock position (ticks since Start; the first tick is 0) when it began, if the clock ran. */
	tick: number | null;
}

export interface CcEvent {
	cc: number;
	value: number;
	at: number;
	source: ValueSource;
}

export interface ClockState {
	/** Times of recent ticks, for the tempo. */
	times: number[];
	/** Ticks received since Start. */
	ticks: number;
	lastTickAt: number | null;
	playing: boolean;
	/** When Start arrived. */
	startedAt: number | null;
}

/** Receive-only performance messages this page last sent (D-MOTION stand-in, KeyStep thru). */
export interface PerformanceState {
	/** Pitch bend −1…1. */
	bend: number;
	/** CC 1, 10, 11 as 0–127. */
	mod: number;
	pan: number;
	expression: number;
	at: number | null;
}

export interface SynthState {
	values: Map<number, KnownValue>;
	history: CcEvent[];
	notes: NoteSpan[];
	held: Map<number, NoteSpan>;
	/** Clock from the S-1, and the clock this page sends it (the browser sequencer). */
	clockIn: ClockState;
	clockOut: ClockState;
	/** When the S-1 last changed pattern (Program Change received). */
	patternAt: number | null;
	program: number | null;
	/** When anything (including Active Sensing) last arrived from the S-1. */
	heardAt: number | null;
	/** When the S-1's Active Sensing last arrived (it sends it while connected). */
	sensingAt: number | null;
	performance: PerformanceState;
}

const PPQN = 24;
const CLOCK_TIMEOUT_MS = 600;
/** Active Sensing comes at least every 300 ms; this long without it means the S-1 is gone. */
const SENSING_TIMEOUT_MS = 1000;
const HISTORY_MS = 12000;
const MAX_HISTORY = 2000;
const MAX_NOTES = 512;

const newClock = (): ClockState => ({
	times: [],
	ticks: 0,
	lastTickAt: null,
	playing: false,
	startedAt: null
});

export function createSynthState(): SynthState {
	return {
		values: new Map(),
		history: [],
		notes: [],
		held: new Map(),
		clockIn: newClock(),
		clockOut: newClock(),
		patternAt: null,
		program: null,
		heardAt: null,
		sensingAt: null,
		performance: { bend: 0, mod: 0, pan: 64, expression: 127, at: null }
	};
}

/** Forget everything (disconnect). */
export function resetSynthState(state: SynthState) {
	Object.assign(state, createSynthState());
}

/** The tempo from a clock's recent ticks (24 per quarter note), or null when it isn't running. */
export function clockBpm(clock: ClockState, now: number): number | null {
	const { times, lastTickAt } = clock;
	if (lastTickAt === null || now - lastTickAt > CLOCK_TIMEOUT_MS || times.length < 7) return null;
	const perTick = (times[times.length - 1] - times[0]) / (times.length - 1);
	return perTick > 0 ? Math.round((60000 / (perTick * PPQN)) * 10) / 10 : null;
}

/**
 * Position in ticks since Start at `now` (the first tick after Start is 0), interpolated since
 * the last tick; null unless the clock is running after a Start. Ticks stamped later than `now`
 * don't count yet: this page sends its clock ahead of time, with Web MIDI timestamps.
 */
export function clockPosition(clock: ClockState, now: number): number | null {
	if (!clock.playing) return null;
	const { times } = clock;
	let future = 0;
	let lastAt: number | null = null;
	for (let i = times.length - 1; i >= 0; i--) {
		if (times[i] > now) future++;
		else {
			lastAt = times[i];
			break;
		}
	}
	const ticks = clock.ticks - future;
	// After Start, before the first tick: the downbeat (unless no clock ever follows).
	if (ticks <= 0) {
		const since = lastAt ?? clock.startedAt;
		return since !== null && now - since <= CLOCK_TIMEOUT_MS ? 0 : null;
	}
	if (lastAt === null || now - lastAt > CLOCK_TIMEOUT_MS) return null;
	const perTick =
		times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : 1000 / 48;
	return ticks - 1 + Math.min(1, Math.max(0, (now - lastAt) / perTick));
}

function onRealtime(clock: ClockState, status: number, at: number) {
	if (status === 0xf8) {
		clock.times.push(at);
		if (clock.times.length > PPQN + 1) clock.times.shift();
		clock.lastTickAt = at;
		if (clock.playing) clock.ticks++;
	} else if (status === 0xfa) {
		clock.playing = true;
		clock.ticks = 0;
		clock.startedAt = at;
	} else if (status === 0xfc) {
		clock.playing = false;
	} else if (status === 0xfb) {
		// Continue (the S-1 neither sends nor receives it; another device might).
		clock.playing = true;
	}
}

function noteOff(state: SynthState, note: number, at: number) {
	const span = state.held.get(note);
	if (!span) return;
	span.off = at;
	state.held.delete(note);
}

function noteOn(
	state: SynthState,
	note: number,
	velocity: number,
	at: number,
	source: ValueSource
) {
	noteOff(state, note, at);
	// Its own clock first, then the other one (the S-1 may follow this page's clock).
	const [own, other] =
		source === 'in' ? [state.clockIn, state.clockOut] : [state.clockOut, state.clockIn];
	const span: NoteSpan = {
		note,
		velocity,
		on: at,
		off: null,
		source,
		tick: clockPosition(own, at) ?? clockPosition(other, at)
	};
	state.held.set(note, span);
	state.notes.push(span);
	if (state.notes.length > MAX_NOTES) state.notes.splice(0, state.notes.length - MAX_NOTES);
}

/** Ends every held note (All Notes Off, All Sound Off, a lost connection). */
export function releaseAll(state: SynthState, at: number) {
	for (const note of [...state.held.keys()]) noteOff(state, note, at);
}

/**
 * The S-1 sends Active Sensing while it's connected. When it stops (cable pulled, power off),
 * no note-off will come for the notes still held, so they end where the sensing stopped.
 */
export function expireSilentInput(state: SynthState, now: number) {
	if (state.sensingAt === null || now - state.sensingAt <= SENSING_TIMEOUT_MS) return;
	releaseAll(state, state.sensingAt + 300);
	state.sensingAt = null;
}

/** Records a CC value with where it came from (Preview's knobs and on-screen settings too). */
export function setValue(
	state: SynthState,
	cc: number,
	value: number,
	at: number,
	source: ValueSource
) {
	const v = Math.max(0, Math.min(127, Math.round(value)));
	state.values.set(cc, { value: v, source, at });
	state.history.push({ cc, value: v, at, source });
	if (state.history.length > MAX_HISTORY)
		state.history.splice(0, state.history.length - MAX_HISTORY);
}

/**
 * Applies one MIDI message. Channel messages count only on `channel` (1–16, the S-1's synth
 * channel); Program Change counts on any channel (the S-1 uses its own Pc.Ch, default 16).
 */
export function applyMidi(
	state: SynthState,
	data: ArrayLike<number>,
	at: number,
	source: ValueSource,
	channel: number
) {
	if (data.length < 1) return;
	const status = data[0];
	if (source === 'in') state.heardAt = at;
	if (status === 0xfe && source === 'in') state.sensingAt = at;
	if (status >= 0xf8) {
		onRealtime(source === 'in' ? state.clockIn : state.clockOut, status, at);
		return;
	}
	if (status >= 0xf0 || data.length < 2) return;
	const type = status & 0xf0;
	if (type === 0xc0) {
		if (source === 'in') {
			state.patternAt = at;
			state.program = data[1];
		}
		return;
	}
	if ((status & 0x0f) !== channel - 1 || data.length < 3) return;
	const d1 = data[1];
	const d2 = data[2];
	if (type === 0x90 && d2 > 0) noteOn(state, d1, d2, at, source);
	else if (type === 0x80 || type === 0x90) noteOff(state, d1, at);
	else if (type === 0xe0) {
		if (source !== 'in')
			state.performance = { ...state.performance, bend: (((d2 << 7) | d1) - 8192) / 8192, at };
	} else if (type === 0xb0) {
		if (d1 === 120 || d1 === 123) {
			releaseAll(state, at);
		} else if (d1 === 1 || d1 === 10 || d1 === 11) {
			if (source !== 'in') {
				const key = d1 === 1 ? 'mod' : d1 === 10 ? 'pan' : 'expression';
				state.performance = { ...state.performance, [key]: d2, at };
			}
		} else {
			setValue(state, d1, d2, at, source);
		}
	}
}

/** Drops notes and CC history older than the views draw (about 12 seconds). */
export function pruneSynthState(state: SynthState, now: number) {
	const cutoff = now - HISTORY_MS;
	let i = 0;
	while (i < state.history.length && state.history[i].at < cutoff) i++;
	if (i > 0) state.history.splice(0, i);
	state.notes = state.notes.filter((n) => n.off === null || n.off >= cutoff);
}

/** The newest note-on at or before `now`, or null. */
export function lastNote(state: SynthState, now: number): NoteSpan | null {
	for (let i = state.notes.length - 1; i >= 0; i--) {
		if (state.notes[i].on <= now) return state.notes[i];
	}
	return null;
}
