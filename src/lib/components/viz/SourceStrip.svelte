<script lang="ts">
	/**
	 * @file SourceStrip.svelte
	 * @description Where the Visualizer's data comes from right now: the audio input (measured),
	 * the S-1's MIDI (its knob values and notes), or Preview (the page's stand-in voice). Each can
	 * be started or stopped here, and the views work with any one of them. Monitor, next to the
	 * input, plays the S-1 through this computer's speakers or headphones (off by default).
	 */
	import {
		Cable,
		HeadphoneOff,
		Headphones,
		Mic,
		MicOff,
		Sparkles,
		Volume2,
		VolumeX
	} from '@lucide/svelte';
	import { audioStore } from '#lib/stores/audio.svelte.js';
	import { midiStore } from '#lib/stores/midi.svelte.js';
	import { previewStore } from '#lib/stores/preview.svelte.js';
	import { vizStore } from '#lib/stores/viz.svelte.js';

	interface Props {
		/** The S-1 sent something (Active Sensing included) in the last couple of seconds. */
		heard: boolean;
	}

	let { heard }: Props = $props();

	const audioRunning = $derived(audioStore.status === 'running');
	const audioBusy = $derived(audioStore.status === 'requesting');
	const audioText = $derived.by(() => {
		switch (audioStore.status) {
			case 'running':
				return `${audioStore.deviceLabel || 'input'} · ${(audioStore.sampleRate / 1000).toFixed(1)} kHz${audioStore.channelCount ? ` · ${audioStore.channelCount} ch` : ''}`;
			case 'requesting':
				return 'waiting for permission…';
			case 'idle':
				return 'off';
			case 'denied':
				return 'blocked';
			case 'no-device':
				return 'no input found';
			case 'disconnected':
				return 'disconnected';
			case 'unsupported':
				return 'not available here';
			default:
				return 'error';
		}
	});
	/** Monitor is on but silent: the running input isn't the S-1. */
	const monitorHeld = $derived(audioRunning && audioStore.monitor && !audioStore.s1Selected);
	const monitorNote = $derived.by(() => {
		if (!audioRunning || !audioStore.monitor) return '';
		if (!audioStore.s1Selected) {
			return `Monitor only plays an input named S-1, so “${audioStore.deviceLabel || 'this input'}” stays silent: a microphone would feed back into your speakers.`;
		}
		if (audioStore.outputIsS1) {
			return 'This computer’s sound goes out through the S-1 itself, so Monitor plays the S-1 twice in its PHONES and MIX OUT, the second time a little late. Choose other speakers or headphones as the computer’s sound output, or turn Monitor off.';
		}
		return '';
	});
	const midiOn = $derived(midiStore.status === 'connected');
	const midiText = $derived(
		!midiOn
			? midiStore.status === 'requesting'
				? 'waiting for permission…'
				: 'not connected'
			: heard
				? `S-1 · ch ${midiStore.channel} · live`
				: `ch ${midiStore.channel} · nothing heard yet`
	);

	function startAudio() {
		vizStore.open = true;
		void audioStore.start();
	}

	function stopAudio() {
		vizStore.open = true;
		audioStore.stop();
	}
</script>

<div class="src" class:src--preview={previewStore.on}>
	<div class="src__item src__item--audio" class:src__item--live={audioRunning && !previewStore.on}>
		<span class="src__dot src__dot--audio" aria-hidden="true"></span>
		<span class="src__name">Audio</span>
		<span class="src__text" title={audioStore.message || audioText}>{audioText}</span>
		{#if audioRunning}
			{#if audioStore.devices.length > 1}
				<label class="src__select">
					<span class="sr-only">Audio input</span>
					<select
						value={audioStore.deviceId}
						onchange={(e) => audioStore.selectDevice(e.currentTarget.value)}
					>
						{#if !audioStore.devices.some((d) => d.deviceId === audioStore.deviceId)}
							<!-- The browser's default input isn't in the list of named devices. -->
							<option value={audioStore.deviceId}
								>{audioStore.deviceLabel || 'Default input'}</option
							>
						{/if}
						{#each audioStore.devices as device (device.deviceId)}
							<option value={device.deviceId}>{device.label}</option>
						{/each}
					</select>
				</label>
			{/if}
			<button
				type="button"
				class="src__btn"
				class:src__btn--monitor={audioStore.monitoring}
				class:src__btn--held={monitorHeld}
				aria-pressed={audioStore.monitor}
				onclick={() => audioStore.setMonitor(!audioStore.monitor)}
				title={audioStore.monitor
					? 'Monitor is on: the S-1 plays through this computer. Turn it off when you listen on the S-1’s PHONES or MIX OUT.'
					: 'Hear the S-1 through this computer’s speakers or headphones (Bluetooth ones add a delay you can hear). Leave it off when you listen on the S-1’s PHONES or MIX OUT, or you’ll hear it twice, a little late.'}
			>
				{#if audioStore.monitor}
					<Headphones size={13} />
				{:else}
					<HeadphoneOff size={13} />
				{/if}
				<span>Monitor</span>
			</button>
			<button type="button" class="src__btn" onclick={stopAudio} title="Stop the audio input">
				<MicOff size={13} /><span>Stop</span>
			</button>
		{:else if !audioBusy && audioStore.status !== 'unsupported'}
			<button
				type="button"
				class="src__btn src__btn--go"
				onclick={startAudio}
				title="Listen to the S-1’s USB audio (or another input)"
			>
				<Mic size={13} /><span>{audioStore.status === 'idle' ? 'Start' : 'Try again'}</span>
			</button>
		{/if}
	</div>

	<div class="src__item" class:src__item--live={midiOn && heard && !previewStore.on}>
		<span class="src__dot src__dot--midi" aria-hidden="true"></span>
		<span class="src__name">MIDI</span>
		<span class="src__text">{midiText}</span>
		{#if !midiOn && midiStore.status !== 'requesting'}
			<button
				type="button"
				class="src__btn src__btn--midi"
				onclick={() => midiStore.connect()}
				title="Connect S-1 over USB MIDI (Chrome or Edge on a desktop computer)"
			>
				<Cable size={13} /><span>Connect</span>
			</button>
		{/if}
	</div>

	<div class="src__item src__item--end">
		<button
			type="button"
			class="src__btn src__btn--preview"
			class:src__btn--on={previewStore.on}
			aria-pressed={previewStore.on}
			onclick={() => previewStore.toggle()}
			title="Preview every view with the page’s stand-in voice and demo notes (not your S-1)"
		>
			<Sparkles size={13} /><span>Preview</span>
		</button>
		{#if previewStore.on}
			<button
				type="button"
				class="src__btn"
				aria-pressed={previewStore.listen}
				onclick={() => previewStore.setListen(!previewStore.listen)}
				title={previewStore.listen ? 'Mute the preview voice' : 'Hear the preview voice'}
			>
				{#if previewStore.listen}<Volume2 size={13} /><span>Mute</span>{:else}<VolumeX
						size={13}
					/><span>Listen</span>{/if}
			</button>
		{/if}
	</div>
	{#if previewStore.message}
		<p class="src__msg" role="status">{previewStore.message}</p>
	{/if}
	{#if monitorNote}
		<p class="src__msg" role="status">{monitorNote}</p>
	{/if}
</div>

<style>
	.src {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem 0.9rem;
		min-inline-size: 0;
		font-size: 0.7rem;
		color: #94a3b8;
	}

	.src__item {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		min-inline-size: 0;
		max-inline-size: 100%;
	}

	/* Picker, Monitor and Stop drop to a second line on phones rather than overflow. */
	.src__item--audio {
		flex-wrap: wrap;
	}

	.src__item--end {
		margin-inline-start: auto;
	}

	.src__dot {
		flex: none;
		inline-size: 0.5rem;
		block-size: 0.5rem;
		border-radius: 50%;
		background: #334155;
	}

	.src__item--live .src__dot--audio {
		background: #4ade80;
		box-shadow: 0 0 6px #4ade80;
	}

	.src__item--live .src__dot--midi {
		background: #22d3ee;
		box-shadow: 0 0 6px #22d3ee;
	}

	.src__name {
		font-weight: 800;
		color: #cbd5e1;
	}

	.src__text {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-inline-size: 16rem;
	}

	.src__select select {
		max-inline-size: 9rem;
		padding: 0.15rem 0.3rem;
		font-size: 0.68rem;
		color: #e2e8f0;
		background: #171b22;
		border: 1px solid #334155;
		border-radius: 0.35rem;
	}

	.src__btn {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		flex: none;
		padding: 0.16rem 0.5rem;
		font-size: 0.68rem;
		font-weight: 700;
		color: #cbd5e1;
		background: #171b22;
		border: 1px solid #334155;
		border-radius: 999px;
		cursor: pointer;
		margin: 0;
	}

	.src__btn:hover {
		color: #fff;
		border-color: #64748b;
	}

	.src__btn--go {
		color: #bbf7d0;
		border-color: rgba(74, 222, 128, 0.45);
	}

	.src__btn--midi {
		color: #a5f3fc;
		border-color: #0e7490;
	}

	.src__btn--preview {
		color: #fde68a;
		border-color: rgba(251, 191, 36, 0.4);
	}

	.src__btn--on {
		color: #1c1300;
		background: #fbbf24;
		border-color: #fbbf24;
	}

	/* Monitor playing: lit like the input's dot, since the S-1 is coming out of the speakers. */
	.src__btn--monitor,
	.src__btn--monitor:hover {
		color: #052e16;
		background: #4ade80;
		border-color: #4ade80;
	}

	/* Monitor on but silent (the input isn't the S-1): the note below says why. */
	.src__btn--held {
		color: #fcd34d;
		border-color: rgba(251, 191, 36, 0.6);
	}

	.src__msg {
		flex-basis: 100%;
		margin: 0;
		color: #fcd34d;
	}

	.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	@media (pointer: coarse) {
		.src__btn,
		.src__select select {
			min-block-size: 2.25rem;
		}
	}
</style>
