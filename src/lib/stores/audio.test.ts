/**
 * Monitor in the audio store, on a fake Web Audio graph (testing/webaudio.ts): off by default with
 * nothing on the speakers, the S-1 played straight to them when it's on, never a microphone,
 * never twice into a take, and the AudioContext resumed inside the click. Then switches between
 * inputs that wait for the AudioContext to resume, and what may happen in that wait.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MONITOR_RELEASE_MS } from '#lib/audio/monitor.js';
import {
	FakeAudioContext,
	FakeWorkletNode,
	MIC_INPUT,
	S1_INPUT,
	S1_OUTPUT,
	SPEAKERS_OUTPUT,
	fakeMediaDevices,
	fakeStorage,
	reaches,
	type FakeDevice,
	type FakeNode
} from '#lib/testing/webaudio.js';

const KEY = 's1-audio-monitor-v1';
const kinds = (nodes: Iterable<FakeNode>) => [...nodes].map((n) => n.kind).sort();
/** What the input fed before Monitor existed: the scope and spectrum analysers, the stereo split. */
const ANALYSERS_ONLY = ['analyser', 'analyser', 'splitter'];

/** A fresh store (Monitor's choice read from `stored`) with these devices plugged in. */
async function setup(
	devices: FakeDevice[] = [S1_INPUT, MIC_INPUT, SPEAKERS_OUTPUT],
	stored?: string
) {
	vi.resetModules();
	FakeAudioContext.instances = [];
	const media = fakeMediaDevices(devices);
	const storage = fakeStorage(stored === undefined ? {} : { [KEY]: stored });
	vi.stubGlobal('navigator', { mediaDevices: media });
	vi.stubGlobal('window', { isSecureContext: true });
	vi.stubGlobal('localStorage', storage);
	vi.stubGlobal('AudioContext', FakeAudioContext);
	vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
	const { audioStore } = await import('#lib/stores/audio.svelte.js');
	/** The store's context, its live input node and the speakers. */
	const graph = () => {
		const ctx = FakeAudioContext.instances.at(-1)!;
		const input = ctx.nodesOf('input').findLast((n) => n.outputs.size > 0) ?? null;
		return { ctx, input, speakers: ctx.destination };
	};
	return { audioStore, media, storage, graph };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Monitor', () => {
	it('is off by default, and then nothing reaches the speakers', async () => {
		const { audioStore, graph } = await setup();
		expect(audioStore.monitor).toBe(false);
		await audioStore.start();
		const { ctx, input, speakers } = graph();
		expect(audioStore.status).toBe('running');
		expect(audioStore.s1Selected).toBe(true);
		expect(audioStore.monitoring).toBe(false);
		expect(kinds(input!.outputs)).toEqual(ANALYSERS_ONLY);
		expect(speakers.inputs.size).toBe(0);
		expect(ctx.nodesOf('gain')).toHaveLength(0);
	});

	it('plays the S-1 straight to the speakers when turned on, and remembers it', async () => {
		const { audioStore, storage, graph } = await setup();
		await audioStore.start();
		audioStore.setMonitor(true);
		const { ctx, input, speakers } = graph();
		const [gain] = ctx.nodesOf('gain');
		expect(audioStore.monitoring).toBe(true);
		expect([...gain.inputs]).toEqual([input]);
		expect([...gain.outputs]).toEqual([speakers]);
		expect([...speakers.inputs]).toEqual([gain]);
		expect(storage.data.get(KEY)).toBe('true');
	});

	it('resumes the AudioContext inside the click that turns it on', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const { ctx } = graph();
		ctx.state = 'suspended';
		const before = ctx.resumeCalls;
		audioStore.setMonitor(true); // no await in between: the browser still sees the click
		expect(ctx.resumeCalls).toBe(before + 1);
		expect(ctx.state).toBe('running');
	});

	it('keeps a jam take to one copy: the tap hears the input, never the monitor', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		audioStore.setMonitor(true);
		const capture = await audioStore.startCapture();
		expect(capture).not.toBeNull();
		const { ctx, input, speakers } = graph();
		const [tap] = ctx.nodesOf('tap');
		const [gain] = ctx.nodesOf('gain');
		expect([...tap.inputs]).toEqual([input]);
		expect(tap.outputs.size).toBe(0);
		expect(reaches(gain, tap)).toBe(false);
		expect(reaches(tap, speakers)).toBe(false);
		await capture!.stop();
	});

	it('never plays an input that isn’t the S-1, so a microphone can’t feed back', async () => {
		const { audioStore, graph } = await setup([MIC_INPUT, SPEAKERS_OUTPUT], 'true');
		await audioStore.start();
		const { ctx, speakers } = graph();
		expect(audioStore.deviceLabel).toBe(MIC_INPUT.label);
		expect(audioStore.monitor).toBe(true);
		expect(audioStore.monitoring).toBe(false);
		expect(speakers.inputs.size).toBe(0);
		expect(ctx.nodesOf('gain')).toHaveLength(0);
	});

	it('goes quiet when another input is picked, and plays again with the S-1', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		audioStore.setMonitor(true);
		await audioStore.selectDevice(MIC_INPUT.deviceId);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		expect(audioStore.monitoring).toBe(false);
		expect(graph().speakers.inputs.size).toBe(0);
		await audioStore.selectDevice(S1_INPUT.deviceId);
		const { input, speakers } = graph();
		expect(audioStore.monitoring).toBe(true);
		expect(reaches(input!, speakers)).toBe(true);
	});

	it('disconnects the speakers when turned off, leaving the input as before', async () => {
		const { audioStore, storage, graph } = await setup();
		await audioStore.start();
		audioStore.setMonitor(true);
		audioStore.setMonitor(false);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		const { input, speakers } = graph();
		expect(speakers.inputs.size).toBe(0);
		expect(kinds(input!.outputs)).toEqual(ANALYSERS_ONLY);
		expect(storage.data.get(KEY)).toBe('false');
	});

	it('plays straight away next time when it was left on', async () => {
		const { audioStore, graph } = await setup(undefined, 'true');
		expect(audioStore.monitor).toBe(true);
		await audioStore.start();
		const { input, speakers } = graph();
		expect(audioStore.monitoring).toBe(true);
		expect(reaches(input!, speakers)).toBe(true);
	});

	it('goes quiet when the S-1 is unplugged and plays again when it comes back', async () => {
		const { audioStore, media, graph } = await setup(undefined, 'true');
		await audioStore.start();
		media.streams.at(-1)!.track.end();
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		expect(audioStore.status).toBe('disconnected');
		expect(graph().speakers.inputs.size).toBe(0);
		await media.change();
		const { input, speakers } = graph();
		expect(audioStore.status).toBe('running');
		expect(reaches(input!, speakers)).toBe(true);
	});

	it('closes with the Visualizer but keeps the choice', async () => {
		const { audioStore, graph } = await setup(undefined, 'true');
		await audioStore.start();
		const { ctx, speakers } = graph();
		audioStore.stop();
		expect(ctx.state).toBe('closed');
		expect(speakers.inputs.size).toBe(0);
		expect(audioStore.monitor).toBe(true);
		expect(audioStore.monitoring).toBe(false);
	});

	it('knows when the computer plays through the S-1 itself (Chrome and Edge)', async () => {
		const s1Out = await setup([S1_INPUT, S1_OUTPUT]);
		await s1Out.audioStore.start();
		expect(s1Out.audioStore.outputIsS1).toBe(true);
		const speakers = await setup([S1_INPUT, SPEAKERS_OUTPUT]);
		await speakers.audioStore.start();
		expect(speakers.audioStore.outputIsS1).toBe(false);
	});
});

/**
 * A switch connects the new input, then waits for the AudioContext when it's suspended. Whatever
 * comes during that wait (a newer switch, a click on Monitor, Stop, an unplug), Monitor plays
 * only the S-1, and the store ends up describing the input that's really connected.
 */
describe('switching inputs while the AudioContext resumes', () => {
	/** Lets pending promises settle (getUserMedia and the like); timers stay where they are. */
	const settle = () => vi.advanceTimersByTimeAsync(0);

	it.each(['browsers', 'spec'] as const)(
		'never lets an older switch put the microphone on the speakers (%s timing)',
		async (hold) => {
			const { audioStore, media, graph } = await setup(undefined, 'true');
			await audioStore.start();
			await audioStore.selectDevice(MIC_INPUT.deviceId);
			await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
			const { ctx, speakers } = graph();
			ctx.state = 'suspended';
			ctx.holdResumes = hold;

			// Back to the S-1, which waits for the context…
			const toS1 = audioStore.selectDevice(S1_INPUT.deviceId);
			await settle();
			// …and the microphone again before that switch is done.
			const toMic = audioStore.selectDevice(MIC_INPUT.deviceId);
			await settle();
			ctx.settleResumes();
			await Promise.all([toS1, toMic]);

			expect(audioStore.deviceLabel).toBe(MIC_INPUT.label);
			expect(audioStore.monitoring).toBe(false);
			expect(speakers.inputs.size).toBe(0);
			const open = media.streams.filter((stream) => !stream.track.stopped);
			expect(open.map((stream) => stream.track.device)).toEqual([MIC_INPUT]);
		}
	);

	it('plays only the input it names when Monitor is turned on mid-switch', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const { ctx, speakers } = graph();
		ctx.state = 'suspended';
		ctx.holdResumes = 'browsers';

		const toMic = audioStore.selectDevice(MIC_INPUT.deviceId);
		await settle();
		audioStore.setMonitor(true);
		expect(audioStore.deviceLabel).toBe(MIC_INPUT.label);
		expect(speakers.inputs.size).toBe(0);

		ctx.settleResumes();
		await toMic;
		expect(audioStore.status).toBe('running');
		expect(audioStore.monitoring).toBe(false);
		expect(speakers.inputs.size).toBe(0);
	});

	it('stays stopped when Stop is pressed mid-switch', async () => {
		const { audioStore, media, graph } = await setup(undefined, 'true');
		await audioStore.start();
		const { ctx, speakers } = graph();
		ctx.state = 'suspended';
		ctx.holdResumes = 'browsers';

		const toMic = audioStore.selectDevice(MIC_INPUT.deviceId);
		await settle();
		audioStore.stop(); // closing the context rejects the resume the switch waits for
		await toMic;
		expect(audioStore.status).toBe('idle');
		expect(audioStore.message).toBe('');
		expect(audioStore.deviceLabel).toBe('');
		expect(speakers.inputs.size).toBe(0);
		expect(media.streams.every((stream) => stream.track.stopped)).toBe(true);
	});

	it('stays disconnected when the S-1 is unplugged mid-switch, and plays when it’s back', async () => {
		const { audioStore, media, graph } = await setup(undefined, 'true');
		await audioStore.start();
		await audioStore.selectDevice(MIC_INPUT.deviceId);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		const { ctx } = graph();
		ctx.state = 'suspended';
		ctx.holdResumes = 'browsers';

		const toS1 = audioStore.selectDevice(S1_INPUT.deviceId);
		await settle();
		media.streams.at(-1)!.track.end();
		ctx.settleResumes();
		await toS1;
		expect(audioStore.status).toBe('disconnected');
		expect(graph().speakers.inputs.size).toBe(0);

		await media.change();
		const { input, speakers } = graph();
		expect(audioStore.status).toBe('running');
		expect(audioStore.deviceLabel).toBe(S1_INPUT.label);
		expect(reaches(input!, speakers)).toBe(true);
	});
});
