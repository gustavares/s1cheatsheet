/**
 * @file audio.svelte.ts
 * @description Opt-in audio input for the Visualizer (the S-1 is a USB audio interface).
 *
 * Nothing is requested until `start()` runs from a click. The input feeds the AnalyserNodes and,
 * while something records, capture taps (`startCapture`). It reaches the speakers only through
 * Monitor (`setMonitor`, audio/monitor.ts): off by default, remembered in this browser, and only
 * for an input named S-1. The S-1's USB audio carries its own sound and never what the computer
 * plays into it (that goes to MIX OUT only, manual p.72), so it can't loop back; any other input
 * may be a microphone, which would feed back.
 * Browser processing (echo cancellation, noise suppression, auto gain) is switched off so the
 * analysers see the S-1's real waveform.
 */
import { createCapture, type AudioCapture, type CaptureOptions } from '#lib/audio/capture.js';
import { MonitorRoute } from '#lib/audio/monitor.js';

export type AudioStatus =
	| 'idle'
	| 'requesting'
	| 'running'
	| 'denied'
	| 'no-device'
	| 'disconnected'
	| 'unsupported'
	| 'error';

export interface AudioDeviceInfo {
	deviceId: string;
	label: string;
}

const S1_DEVICE_LABEL = /\bS-1\b/i;
/** Time-domain buffer for the oscilloscope and pitch detection (~0.34 s at 48 kHz). */
export const SCOPE_FFT_SIZE = 16384;
/** Frequency analysis for the spectrum and spectrogram (~2.9–5.9 Hz bins). */
export const SPECTRUM_FFT_SIZE = 8192;
export const MIN_DECIBELS = -100;
export const MAX_DECIBELS = -10;

const MONITOR_KEY = 's1-audio-monitor-v1';

/** Monitor's remembered choice (best effort: private windows simply start with it off). */
function loadMonitor(): boolean {
	try {
		return typeof localStorage !== 'undefined' && localStorage.getItem(MONITOR_KEY) === 'true';
	} catch {
		return false;
	}
}

function saveMonitor(on: boolean) {
	try {
		localStorage.setItem(MONITOR_KEY, String(on));
	} catch {
		// storage blocked or full: the choice just isn't remembered
	}
}

function inputsOf(all: MediaDeviceInfo[]): AudioDeviceInfo[] {
	return all
		.filter(
			(d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'
		)
		.map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Audio input ${i + 1}` }));
}

/** Chrome and Edge list the output the computer plays through as "Default - <name>". */
const isS1Output = (d: MediaDeviceInfo) =>
	d.kind === 'audiooutput' && d.deviceId === 'default' && S1_DEVICE_LABEL.test(d.label);

class AudioInputStore {
	open = $state(false);
	status = $state<AudioStatus>('idle');
	message = $state('');
	devices = $state<AudioDeviceInfo[]>([]);
	deviceId = $state('');
	deviceLabel = $state('');
	sampleRate = $state(0);
	channelCount = $state(0);
	/**
	 * Monitor: play the S-1's input through this computer's audio output. Off by default, since
	 * you may already hear the S-1 on its PHONES or MIX OUT; remembered in this browser.
	 */
	monitor = $state(loadMonitor());
	/** The computer's sound output is the S-1 itself (only Chrome and Edge say). */
	outputIsS1 = $state(false);

	/** Read by the canvas renderer every frame (deliberately not reactive). */
	scope: AnalyserNode | null = null;
	spectrum: AnalyserNode | null = null;
	/** Left and right channels on their own, for the Effects view's stereo measurements. */
	stereo: { left: AnalyserNode; right: AnalyserNode } | null = null;
	#splitter: ChannelSplitterNode | null = null;

	#ctx: AudioContext | null = null;
	#stream: MediaStream | null = null;
	#source: MediaStreamAudioSourceNode | null = null;
	#generation = 0;
	/** Capture taps currently recording; reconnected when the input changes. */
	#taps: AudioWorkletNode[] = [];
	/** The input → speakers branch, made the first time Monitor plays. */
	#monitorRoute: MonitorRoute | null = null;

	get isRunning(): boolean {
		return this.status === 'running';
	}

	get s1Selected(): boolean {
		return S1_DEVICE_LABEL.test(this.deviceLabel);
	}

	/** The input is playing through the speakers: Monitor is on and the running input is the S-1. */
	get monitoring(): boolean {
		return this.monitor && this.status === 'running' && this.s1Selected;
	}

	/**
	 * Opens the Visualizer and asks for the audio input. Call it straight from a click handler:
	 * the AudioContext is created before the first `await`, while the click still counts as a
	 * user gesture, so it starts running.
	 */
	async start() {
		if (this.status === 'requesting' || this.status === 'running') return;
		this.open = true;
		const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
		if (
			!media?.getUserMedia ||
			typeof AudioContext === 'undefined' ||
			typeof window === 'undefined' ||
			!window.isSecureContext
		) {
			this.status = 'unsupported';
			this.message =
				'This browser can’t capture audio input here. Use a current Chrome, Edge, Firefox or Safari on a desktop computer over HTTPS.';
			return;
		}

		this.#ctx ??= new AudioContext({ latencyHint: 'interactive' });
		this.status = 'requesting';
		this.message = 'Waiting for permission to use the audio input…';
		media.addEventListener('devicechange', this.#onDeviceChange);

		try {
			// Device names are hidden until permission is granted. If they're already visible,
			// open the S-1 straight away; otherwise open the default input first, then switch.
			const known = await this.#listInputs();
			const s1 = known.find((d) => S1_DEVICE_LABEL.test(d.label));
			await this.#openStream(s1?.deviceId);
			if (!s1 && this.open) {
				const listed = await this.#refreshDevices();
				const found = listed.find((d) => S1_DEVICE_LABEL.test(d.label));
				if (found && found.deviceId !== this.deviceId) await this.#openStream(found.deviceId);
			}
		} catch (err) {
			this.#fail(err);
		}
	}

	/** Switches to another input chosen in the picker. */
	async selectDevice(deviceId: string) {
		if (!this.open || !deviceId) return;
		try {
			await this.#openStream(deviceId);
		} catch (err) {
			this.#fail(err);
		}
	}

	/**
	 * Turns Monitor on or off, and remembers it. Call it straight from the click: turning it on
	 * resumes the AudioContext before anything else, while the browser still counts the click as
	 * permission to play sound. While the input isn't running, it's only the choice for next time
	 * (`start()` makes the AudioContext in a click too).
	 */
	setMonitor(on: boolean) {
		const ctx = this.#ctx;
		if (on && ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
			void ctx.resume().catch(() => undefined);
		}
		this.monitor = on;
		saveMonitor(on);
		this.#routeMonitor();
	}

	/**
	 * Starts recording the raw input: every channel, no processing, never routed to the speakers.
	 * Taps hang off the input itself, not off Monitor's branch, so a take holds the input once
	 * whether Monitor is on or not. Resolves to null when the input isn't running. Recording
	 * follows the input if the device changes, and ends (keeping what was captured) when the
	 * Visualizer closes.
	 */
	async startCapture(options: CaptureOptions = {}): Promise<AudioCapture | null> {
		const ctx = this.#ctx;
		if (!ctx || this.status !== 'running' || !this.#source) return null;
		try {
			return await createCapture(
				ctx,
				(node) => {
					this.#taps = [...this.#taps, node];
					if (this.#ctx === ctx) this.#source?.connect(node);
				},
				(node) => {
					this.#taps = this.#taps.filter((tap) => tap !== node);
				},
				options
			);
		} catch {
			return null;
		}
	}

	/**
	 * Closes the Visualizer: stops the tracks, disconnects the analysers and Monitor, closes the
	 * AudioContext. Monitor's choice stays for next time.
	 */
	stop() {
		this.#generation++;
		this.#taps = [];
		this.#monitorRoute?.close();
		this.#monitorRoute = null;
		this.#teardownStream();
		if (typeof navigator !== 'undefined') {
			navigator.mediaDevices?.removeEventListener('devicechange', this.#onDeviceChange);
		}
		this.scope?.disconnect();
		this.spectrum?.disconnect();
		this.#splitter?.disconnect();
		this.stereo?.left.disconnect();
		this.stereo?.right.disconnect();
		this.scope = null;
		this.spectrum = null;
		this.#splitter = null;
		this.stereo = null;
		if (this.#ctx && this.#ctx.state !== 'closed') void this.#ctx.close();
		this.#ctx = null;
		this.open = false;
		this.status = 'idle';
		this.message = '';
		this.devices = [];
		this.deviceId = '';
		this.deviceLabel = '';
		this.sampleRate = 0;
		this.channelCount = 0;
		this.outputIsS1 = false;
	}

	async #openStream(deviceId?: string) {
		const generation = ++this.#generation;
		const stream = await navigator.mediaDevices.getUserMedia({
			audio: {
				echoCancellation: false,
				noiseSuppression: false,
				autoGainControl: false,
				channelCount: { ideal: 2 },
				...(deviceId ? { deviceId: { exact: deviceId } } : {})
			}
		});
		const ctx = this.#ctx;
		if (generation !== this.#generation || !this.open || !ctx) {
			for (const track of stream.getTracks()) track.stop();
			return;
		}

		this.#teardownStream();
		const track = stream.getAudioTracks()[0];
		track?.addEventListener('ended', this.#onTrackEnded);
		this.#stream = stream;
		this.#source = ctx.createMediaStreamSource(stream);

		if (!this.scope) {
			this.scope = ctx.createAnalyser();
			this.scope.fftSize = SCOPE_FFT_SIZE;
			this.scope.smoothingTimeConstant = 0;
		}
		if (!this.spectrum) {
			this.spectrum = ctx.createAnalyser();
			this.spectrum.fftSize = SPECTRUM_FFT_SIZE;
			this.spectrum.minDecibels = MIN_DECIBELS;
			this.spectrum.maxDecibels = MAX_DECIBELS;
			this.spectrum.smoothingTimeConstant = 0.6;
		}
		if (!this.#splitter || !this.stereo) {
			const left = ctx.createAnalyser();
			const right = ctx.createAnalyser();
			left.fftSize = right.fftSize = 2048;
			left.smoothingTimeConstant = right.smoothingTimeConstant = 0;
			this.#splitter = ctx.createChannelSplitter(2);
			this.#splitter.connect(left, 0);
			this.#splitter.connect(right, 1);
			this.stereo = { left, right };
		}
		// Analysers and taps only: none of them is connected to ctx.destination. The speakers get
		// the input only through Monitor's own branch (#routeMonitor, below).
		this.#source.connect(this.scope);
		this.#source.connect(this.spectrum);
		this.#source.connect(this.#splitter);
		for (const tap of this.#taps) this.#source.connect(tap);
		// Named along with the connection, before any wait: Monitor goes by the name, so it must
		// never be another input's.
		const settings = track?.getSettings() ?? {};
		this.deviceId = settings.deviceId ?? deviceId ?? '';
		this.deviceLabel = track?.label ?? '';
		this.channelCount = settings.channelCount ?? 0;
		if (ctx.state === 'suspended') {
			try {
				await ctx.resume();
			} catch (err) {
				if (this.#stream === stream) throw err;
			}
			// A newer switch, Stop or an unplug replaced this input while the context resumed (Stop
			// closes the context, which rejects the resume): leave things as they made them.
			if (this.#stream !== stream) return;
		}

		this.sampleRate = ctx.sampleRate;
		this.status = 'running';
		this.message = '';
		this.#routeMonitor();
		await this.#refreshDevices();
	}

	/**
	 * Connects Monitor's branch to the input while `monitoring` (made on first use, so with
	 * Monitor off the graph is exactly as without it), and fades it out and disconnects it
	 * otherwise.
	 */
	#routeMonitor() {
		const ctx = this.#ctx;
		const input = this.monitoring ? this.#source : null;
		if (ctx && input) (this.#monitorRoute ??= new MonitorRoute(ctx)).play(input);
		else this.#monitorRoute?.play(null);
	}

	#teardownStream() {
		this.#source?.disconnect();
		this.#source = null;
		this.#monitorRoute?.play(null);
		if (this.#stream) {
			for (const track of this.#stream.getTracks()) {
				track.removeEventListener('ended', this.#onTrackEnded);
				track.stop();
			}
			this.#stream = null;
		}
	}

	async #listInputs(): Promise<AudioDeviceInfo[]> {
		return inputsOf(await navigator.mediaDevices.enumerateDevices());
	}

	async #refreshDevices(): Promise<AudioDeviceInfo[]> {
		const all = await navigator.mediaDevices.enumerateDevices();
		const list = inputsOf(all);
		if (this.open) {
			this.devices = list;
			this.outputIsS1 = all.some(isS1Output);
		}
		return list;
	}

	#onDeviceChange = async () => {
		if (!this.open) return;
		try {
			const list = await this.#refreshDevices();
			// Resume automatically when the input that was unplugged comes back.
			if (this.status === 'disconnected' && list.some((d) => d.deviceId === this.deviceId)) {
				await this.#openStream(this.deviceId);
			}
		} catch (err) {
			this.#fail(err);
		}
	};

	#onTrackEnded = () => {
		if (!this.open) return;
		this.#teardownStream();
		this.status = 'disconnected';
		this.message =
			'The audio input disconnected. Reconnect the S-1’s USB cable and the Visualizer resumes, or pick another input.';
	};

	#fail(err: unknown) {
		this.#teardownStream();
		const name = err instanceof Error ? err.name : '';
		if (name === 'NotAllowedError' || name === 'SecurityError') {
			this.status = 'denied';
			this.message =
				'Audio input access was blocked. Allow the microphone (audio input) for this site in your browser’s site settings — the icon left of the address bar — then press Try again.';
		} else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
			this.status = 'no-device';
			this.message =
				'No audio input found. Connect the S-1 with a USB cable, turn it on, then press Try again.';
		} else if (name === 'NotReadableError' || name === 'AbortError') {
			this.status = 'error';
			this.message =
				'The audio input couldn’t be opened; another app may be using it. Close that app and press Try again.';
		} else {
			this.status = 'error';
			this.message = `Couldn’t start the audio input: ${err instanceof Error ? err.message : String(err)}`;
		}
	}
}

export const audioStore = new AudioInputStore();
