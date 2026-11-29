/**
 * @file harmonics.ts
 * @description The Harmonics view, measured from the audio: the level of each harmonic of the
 * detected fundamental, read off the spectrum analyser. The manual's own harmonic charts (p.12)
 * are the references drawn with it: a sawtooth has every harmonic at 1/n, a square only the odd
 * ones at 1/n, so odd-versus-even shows which wave dominates and the fall-off shows the filter.
 */

export const HARMONIC_COUNT = 16;

/**
 * Peak level (dB) near k × `f0` for k = 1…`count`, from analyser dB values `db` whose bins are
 * `binHz` wide; NaN past `maxHz` or the end of the data. The search stays within ±45 % of f0
 * of each harmonic, so a neighbour is never picked up; the peak is refined by a parabola.
 */
export function harmonicLevels(
	db: ArrayLike<number>,
	binHz: number,
	f0: number,
	count = HARMONIC_COUNT,
	maxHz = 20000
): Float64Array {
	const out = new Float64Array(count).fill(NaN);
	if (!(f0 > 0) || !(binHz > 0)) return out;
	const reach = Math.min(0.45 * f0, Math.max(2 * binHz, 0.03 * f0));
	for (let k = 1; k <= count; k++) {
		const f = f0 * k;
		if (f > maxHz) break;
		const lo = Math.max(1, Math.floor((f - reach) / binHz));
		const hi = Math.min(db.length - 2, Math.ceil((f + reach) / binHz));
		if (hi < lo) break;
		let best = lo;
		for (let i = lo + 1; i <= hi; i++) if (db[i] > db[best]) best = i;
		const a = db[best - 1];
		const b = db[best];
		const c = db[best + 1];
		const denom = a - 2 * b + c;
		if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && denom < 0) {
			const p = (0.5 * (a - c)) / denom;
			out[k - 1] = b - 0.25 * (a - c) * p;
		} else {
			out[k - 1] = Number.isFinite(b) ? b : -Infinity;
		}
	}
	return out;
}

/** Levels relative to the strongest harmonic (0 dB), NaN kept. */
export function relativeLevels(levels: ArrayLike<number>): Float64Array {
	let max = -Infinity;
	for (let i = 0; i < levels.length; i++) if (levels[i] > max) max = levels[i];
	const out = new Float64Array(levels.length);
	for (let i = 0; i < levels.length; i++) out[i] = levels[i] - max;
	return out;
}

/** An ideal sawtooth's harmonic k relative to its fundamental: 1/k (manual p.12). */
export const sawReferenceDb = (k: number) => -20 * Math.log10(k);
/** An ideal square: odd harmonics at 1/k, none even (manual p.12). */
export const squareReferenceDb = (k: number) => (k % 2 === 1 ? -20 * Math.log10(k) : -Infinity);

/**
 * Share of the overtones' energy (harmonics 2 and up) in the even ones, 0–1: about 0 for a
 * square (odd only), about 0.65 for a sawtooth over 16 harmonics. NaN without overtones.
 */
export function evenShare(levels: ArrayLike<number>): number {
	let even = 0;
	let total = 0;
	for (let k = 2; k <= levels.length; k++) {
		const v = levels[k - 1];
		if (!Number.isFinite(v)) continue;
		const p = Math.pow(10, v / 10);
		total += p;
		if (k % 2 === 0) even += p;
	}
	return total > 0 ? even / total : NaN;
}

export type HarmonicCharacter = 'odd' | 'mixed' | 'all' | 'pure';

/** Words for `evenShare`: odd only (square-like), odd and even (saw-like), or in between. */
export function harmonicCharacter(levels: ArrayLike<number>): HarmonicCharacter {
	const rel = relativeLevels(levels);
	let overtones = 0;
	for (let k = 2; k <= rel.length; k++) if (rel[k - 1] > -40) overtones++;
	if (overtones === 0) return 'pure';
	const share = evenShare(levels);
	if (share < 0.12) return 'odd';
	return share > 0.4 ? 'all' : 'mixed';
}
