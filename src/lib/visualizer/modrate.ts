/**
 * @file modrate.ts
 * @description The LFO's real speed, measured from the audio. Roland gives no Hz for a
 * free-running RATE (0–255), but when the LFO moves the pitch (OSCILLATOR [LFO] knob) the
 * vibrato is in the sound: the detected pitch rises and falls at the LFO's rate. The pitch is
 * sampled about 30 times a second, so rates up to about 10 Hz can be measured.
 */

interface Point {
	at: number;
	cents: number;
}

export interface Vibrato {
	/** Modulation rate in Hz. */
	hz: number;
	/** Half the peak-to-peak swing, in cents. */
	depthCents: number;
}

/** A jump this large between two readings is a new note, not vibrato: the track restarts. */
const NOTE_JUMP_CENTS = 150;
const MIN_DEPTH_CENTS = 4;

export class PitchTrack {
	#points: Point[] = [];
	readonly keepMs: number;

	constructor(keepMs = 4000) {
		this.keepMs = keepMs;
	}

	clear() {
		this.#points = [];
	}

	/** One pitch reading (Hz) at `at` ms; null = no stable pitch (the track restarts). */
	push(at: number, hz: number | null) {
		if (hz === null || !(hz > 0)) {
			this.#points = [];
			return;
		}
		const cents = 1200 * Math.log2(hz / 440);
		const last = this.#points.at(-1);
		if (last && Math.abs(cents - last.cents) > NOTE_JUMP_CENTS) this.#points = [];
		this.#points.push({ at, cents });
		while (this.#points.length > 0 && this.#points[0].at < at - this.keepMs) this.#points.shift();
	}

	/**
	 * The vibrato over the last `windowMs`: rising crossings of the pitch through its trend line
	 * (with hysteresis), which must be regular. Null without a steady, clear wobble.
	 */
	rate(now: number, windowMs = 3000): Vibrato | null {
		const pts = this.#points.filter((p) => p.at >= now - windowMs);
		if (pts.length < 16) return null;
		const span = pts[pts.length - 1].at - pts[0].at;
		if (span < windowMs * 0.6) return null;
		// Remove the trend (a glide or a drift isn't vibrato).
		const n = pts.length;
		let st = 0;
		let sc = 0;
		let stt = 0;
		let stc = 0;
		for (const p of pts) {
			const t = p.at - pts[0].at;
			st += t;
			sc += p.cents;
			stt += t * t;
			stc += t * p.cents;
		}
		const denom = n * stt - st * st;
		const slope = denom > 0 ? (n * stc - st * sc) / denom : 0;
		const icept = (sc - slope * st) / n;
		const dev = pts.map((p) => p.cents - (icept + slope * (p.at - pts[0].at)));
		const sorted = [...dev].sort((a, b) => a - b);
		const depth = (sorted[Math.floor(n * 0.95)] - sorted[Math.floor(n * 0.05)]) / 2;
		if (!(depth >= MIN_DEPTH_CENTS)) return null;

		const h = depth * 0.3;
		const rises: number[] = [];
		let armed = false;
		for (let i = 1; i < n; i++) {
			if (dev[i - 1] < -h) armed = true;
			if (armed && dev[i - 1] < 0 && dev[i] >= 0) {
				const f = -dev[i - 1] / (dev[i] - dev[i - 1]);
				rises.push(pts[i - 1].at + f * (pts[i].at - pts[i - 1].at));
				armed = false;
			}
		}
		if (rises.length < 3) return null;
		const periods = rises.slice(1).map((t, i) => t - rises[i]);
		const mean = periods.reduce((a, b) => a + b, 0) / periods.length;
		const sd = Math.sqrt(periods.reduce((a, b) => a + (b - mean) ** 2, 0) / periods.length);
		if (mean <= 0 || sd / mean > 0.35) return null;
		return { hz: 1000 / mean, depthCents: depth };
	}
}
