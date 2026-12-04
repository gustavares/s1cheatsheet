/**
 * @file webaudio.ts
 * @description A fake Web Audio graph and a fake S-1 for the unit tests (nothing in the app
 * imports this). Nodes remember their connections, so a test can follow every path from the
 * input to the speakers; gains keep their automation; contexts resume and close like the
 * browser's, and can hold a resume back to test what happens while it waits.
 * `fakeMediaDevices` stands in for `navigator.mediaDevices` with an S-1, a microphone, or both,
 * and `fakeStorage` for `localStorage`.
 */

export class FakeNode {
	readonly context: FakeAudioContext;
	readonly kind: string;
	readonly outputs = new Set<FakeNode>();
	readonly inputs = new Set<FakeNode>();

	constructor(context: FakeAudioContext, kind: string) {
		this.context = context;
		this.kind = kind;
		context.nodes.push(this);
	}

	connect<T extends FakeNode>(destination: T): T {
		this.outputs.add(destination);
		destination.inputs.add(this);
		return destination;
	}

	/** Like the browser: no argument drops every output; naming a node that isn't connected throws. */
	disconnect(destination?: FakeNode) {
		if (!destination) {
			for (const node of this.outputs) node.inputs.delete(this);
			this.outputs.clear();
			return;
		}
		if (!this.outputs.has(destination)) {
			throw new DOMException('Not connected to that node', 'InvalidAccessError');
		}
		this.outputs.delete(destination);
		destination.inputs.delete(this);
	}
}

/** An AudioParam that keeps its automation, newest last. */
export class FakeParam {
	value: number;
	readonly automation: { value: number; time: number; timeConstant: number }[] = [];

	constructor(value: number) {
		this.value = value;
	}

	setTargetAtTime(value: number, time: number, timeConstant: number): this {
		this.automation.push({ value, time, timeConstant });
		return this;
	}

	/** Where the level is heading: the newest target, or the value when nothing is scheduled. */
	get target(): number {
		return this.automation.at(-1)?.value ?? this.value;
	}
}

export class FakeGain extends FakeNode {
	readonly gain = new FakeParam(1);

	constructor(context: FakeAudioContext) {
		super(context, 'gain');
	}
}

export class FakeAnalyser extends FakeNode {
	fftSize = 2048;
	smoothingTimeConstant = 0.8;
	minDecibels = -100;
	maxDecibels = -30;

	constructor(context: FakeAudioContext) {
		super(context, 'analyser');
	}

	get frequencyBinCount(): number {
		return this.fftSize / 2;
	}
}

export class FakeStreamSource extends FakeNode {
	readonly mediaStream: FakeStream;

	constructor(context: FakeAudioContext, stream: FakeStream) {
		super(context, 'input');
		this.mediaStream = stream;
	}
}

/** The capture tap (`new AudioWorkletNode(...)`): answers a flush with 'done', like the real one. */
export class FakeWorkletNode extends FakeNode {
	readonly port = {
		onmessage: null as ((event: { data: unknown }) => void) | null,
		postMessage: (data: unknown) => {
			if (data === 'flush') queueMicrotask(() => this.port.onmessage?.({ data: 'done' }));
		}
	};

	constructor(context: FakeAudioContext) {
		super(context, 'tap');
	}
}

export class FakeAudioContext {
	/** The state new contexts start in. */
	static startState: AudioContextState = 'running';
	/** Every context created, oldest first (the test resets it). */
	static instances: FakeAudioContext[] = [];

	state: AudioContextState;
	currentTime = 0;
	readonly sampleRate = 48000;
	readonly options: AudioContextOptions;
	/** Every node created on this context, oldest first. */
	readonly nodes: FakeNode[] = [];
	readonly destination: FakeNode;
	readonly audioWorklet = { addModule: async () => undefined };
	resumeCalls = 0;
	/**
	 * Makes resume() wait for `settleResumes()` instead of settling at once. 'browsers': `state`
	 * stays as it is until then, as in Chrome, Firefox and Safari. 'spec': `state` turns
	 * 'running' inside the call, as the Web Audio spec's text has it.
	 */
	holdResumes: 'browsers' | 'spec' | null = null;
	readonly #held: { resolve: () => void; reject: (error: DOMException) => void }[] = [];

	constructor(options: AudioContextOptions = {}) {
		this.options = options;
		this.state = FakeAudioContext.startState;
		this.destination = new FakeNode(this, 'destination');
		FakeAudioContext.instances.push(this);
	}

	createGain() {
		return new FakeGain(this);
	}

	createAnalyser() {
		return new FakeAnalyser(this);
	}

	createChannelSplitter() {
		return new FakeNode(this, 'splitter');
	}

	createMediaStreamSource(stream: FakeStream) {
		return new FakeStreamSource(this, stream);
	}

	resume() {
		this.resumeCalls++;
		if (!this.holdResumes) {
			if (this.state !== 'closed') this.state = 'running';
			return Promise.resolve();
		}
		if (this.holdResumes === 'spec' && this.state !== 'closed') this.state = 'running';
		return new Promise<void>((resolve, reject) => this.#held.push({ resolve, reject }));
	}

	/** Settles the resumes held back by `holdResumes` in one go, oldest first: the context runs. */
	settleResumes() {
		if (this.state !== 'closed') this.state = 'running';
		for (const { resolve } of this.#held.splice(0)) resolve();
	}

	/** Like Chrome, rejects a resume that's still waiting. */
	close() {
		this.state = 'closed';
		for (const { reject } of this.#held.splice(0)) {
			reject(new DOMException('AudioContext is closed.', 'InvalidStateError'));
		}
		return Promise.resolve();
	}

	/** The nodes of one kind, oldest first. */
	nodesOf(kind: string): FakeNode[] {
		return this.nodes.filter((node) => node.kind === kind);
	}
}

/** Whether sound from `from` reaches `to`, following every connection. */
export function reaches(from: FakeNode, to: FakeNode): boolean {
	const seen = new Set<FakeNode>();
	const stack = [from];
	while (stack.length > 0) {
		const node = stack.pop()!;
		if (node === to) return true;
		if (seen.has(node)) continue;
		seen.add(node);
		stack.push(...node.outputs);
	}
	return false;
}

export interface FakeDevice {
	deviceId: string;
	kind: MediaDeviceKind;
	label: string;
}

export const S1_INPUT: FakeDevice = { deviceId: 's1', kind: 'audioinput', label: 'S-1' };
export const MIC_INPUT: FakeDevice = {
	deviceId: 'mic',
	kind: 'audioinput',
	label: 'Built-in Microphone'
};
/** Chrome and Edge list the output the computer uses as "Default - <name>". */
export const SPEAKERS_OUTPUT: FakeDevice = {
	deviceId: 'default',
	kind: 'audiooutput',
	label: 'Default - Built-in Speakers'
};
export const S1_OUTPUT: FakeDevice = {
	deviceId: 'default',
	kind: 'audiooutput',
	label: 'Default - S-1'
};

export class FakeTrack {
	readonly kind = 'audio';
	readonly device: FakeDevice;
	stopped = false;
	readonly #ended = new Set<() => void>();

	constructor(device: FakeDevice) {
		this.device = device;
	}

	get label(): string {
		return this.device.label;
	}

	getSettings(): MediaTrackSettings {
		return { deviceId: this.device.deviceId, channelCount: 2 };
	}

	addEventListener(_type: 'ended', listener: () => void) {
		this.#ended.add(listener);
	}

	removeEventListener(_type: 'ended', listener: () => void) {
		this.#ended.delete(listener);
	}

	stop() {
		this.stopped = true;
	}

	/** The device went away (USB cable pulled). */
	end() {
		for (const listener of [...this.#ended]) listener();
	}
}

export class FakeStream {
	readonly track: FakeTrack;

	constructor(track: FakeTrack) {
		this.track = track;
	}

	getTracks(): FakeTrack[] {
		return [this.track];
	}

	getAudioTracks(): FakeTrack[] {
		return [this.track];
	}
}

/**
 * `navigator.mediaDevices` with these devices (labels visible, as after permission). With no
 * deviceId asked for, getUserMedia opens the first input, like the browser's default.
 */
export function fakeMediaDevices(devices: FakeDevice[]) {
	const changed = new Set<() => unknown>();
	const media = {
		devices,
		/** Streams handed out, oldest first. */
		streams: [] as FakeStream[],
		async getUserMedia(constraints: MediaStreamConstraints): Promise<FakeStream> {
			const audio = typeof constraints.audio === 'object' ? constraints.audio : {};
			const asked = audio.deviceId as ConstrainDOMStringParameters | undefined;
			const wanted = typeof asked?.exact === 'string' ? asked.exact : null;
			const inputs = media.devices.filter((d) => d.kind === 'audioinput');
			const device = wanted ? inputs.find((d) => d.deviceId === wanted) : inputs[0];
			if (!device) {
				throw new DOMException('No audio input', wanted ? 'OverconstrainedError' : 'NotFoundError');
			}
			const stream = new FakeStream(new FakeTrack(device));
			media.streams.push(stream);
			return stream;
		},
		async enumerateDevices(): Promise<MediaDeviceInfo[]> {
			return media.devices.map((d) => ({ ...d, groupId: '', toJSON: () => d }));
		},
		addEventListener(_type: 'devicechange', listener: () => unknown) {
			changed.add(listener);
		},
		removeEventListener(_type: 'devicechange', listener: () => unknown) {
			changed.delete(listener);
		},
		/** Something was plugged in or out: fires devicechange and waits for the listeners. */
		async change() {
			for (const listener of [...changed]) await listener();
		}
	};
	return media;
}

/** `localStorage` backed by a Map. */
export function fakeStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		data,
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, String(value));
		},
		removeItem: (key: string) => {
			data.delete(key);
		}
	};
}
