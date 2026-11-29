/**
 * @file levels.ts
 * @description Loudness over time, measured from the audio: an RMS level every 5 ms kept for
 * the last seconds (the envelope's audio trace, the delay's echoes, the reverb's tail), and the
 * rate a tail decays at.
 */

const DB_FLOOR = -120;

/** RMS level (dBFS) of `x[from…to)`. */
export function rmsDb(x: ArrayLike<number>, from = 0, to = x.length): number {
	let sum = 0;
	const a = Math.max(0, from);
	const b = Math.min(x.length, to);
	for (let i = a; i < b; i++) sum += x[i] * x[i];
	const n = b - a;
	return n > 0 ? Math.max(DB_FLOOR, 10 * Math.log10(sum / n + 1e-14)) : DB_FLOOR;
}

/** A ring of (time in ms, level in dBFS) points, one per `hop` seconds of audio. */
export class LevelHistory {
	readonly hop: number;
	readonly capacity: number;
	#times: Float64Array;
	#db: Float32Array;
	#head = 0;
	#count = 0;
	#sum = 0;
	#n = 0;

	constructor(seconds = 12, hop = 0.005) {
		this.hop = hop;
		this.capacity = Math.ceil(seconds / hop);
		this.#times = new Float64Array(this.capacity);
		this.#db = new Float32Array(this.capacity);
	}

	get size(): number {
		return this.#count;
	}

	clear() {
		this.#head = 0;
		this.#count = 0;
		this.#sum = 0;
		this.#n = 0;
	}

	add(at: number, db: number) {
		this.#times[this.#head] = at;
		this.#db[this.#head] = db;
		this.#head = (this.#head + 1) % this.capacity;
		this.#count = Math.min(this.capacity, this.#count + 1);
	}

	/**
	 * Adds the newest `fresh` samples of `samples` (an analyser's buffer, newest last), whose last
	 * sample was heard at `now` (ms). Samples carry over between calls until a hop is full.
	 */
	push(samples: ArrayLike<number>, fresh: number, now: number, sampleRate: number) {
		const n = Math.min(samples.length, Math.max(0, Math.round(fresh)));
		const hopSamples = Math.max(1, Math.round(this.hop * sampleRate));
		for (let i = samples.length - n; i < samples.length; i++) {
			this.#sum += samples[i] * samples[i];
			this.#n++;
			if (this.#n >= hopSamples) {
				const at = now - ((samples.length - 1 - i) / sampleRate) * 1000;
				this.add(at, Math.max(DB_FLOOR, 10 * Math.log10(this.#sum / this.#n + 1e-14)));
				this.#sum = 0;
				this.#n = 0;
			}
		}
	}

	/** Calls `fn` for every point with `from ≤ time ≤ to`, oldest first. */
	forEach(from: number, to: number, fn: (at: number, db: number) => void) {
		const start = (this.#head - this.#count + this.capacity) % this.capacity;
		for (let k = 0; k < this.#count; k++) {
			const i = (start + k) % this.capacity;
			const at = this.#times[i];
			if (at >= from && at <= to) fn(at, this.#db[i]);
		}
	}

	/** The newest point, or null. */
	latest(): { at: number; db: number } | null {
		if (this.#count === 0) return null;
		const i = (this.#head - 1 + this.capacity) % this.capacity;
		return { at: this.#times[i], db: this.#db[i] };
	}

	/** Loudest level between `from` and `to`. */
	peak(from: number, to: number): number {
		let max = DB_FLOOR;
		this.forEach(from, to, (_, db) => {
			if (db > max) max = db;
		});
		return max;
	}
}

export interface Decay {
	/** Slope of the level, dB per second (negative while decaying). */
	dbPerSecond: number;
	/** Seconds to fall 60 dB at that slope (RT60), extrapolated. */
	rt60: number;
}

/**
 * The straight line through the levels between `from` and `to` (least squares), counting only
 * points above `floorDb` (the noise floor would flatten it). Null without a clear fall.
 */
export function decayRate(
	history: LevelHistory,
	from: number,
	to: number,
	floorDb = -80
): Decay | null {
	let n = 0;
	let st = 0;
	let sd = 0;
	let stt = 0;
	let std = 0;
	history.forEach(from, to, (at, db) => {
		if (db <= floorDb) return;
		const t = (at - from) / 1000;
		n++;
		st += t;
		sd += db;
		stt += t * t;
		std += t * db;
	});
	if (n < 8) return null;
	const denom = n * stt - st * st;
	if (denom <= 1e-12) return null;
	const slope = (n * std - st * sd) / denom;
	if (slope > -3) return null;
	return { dbPerSecond: slope, rt60: 60 / -slope };
}
