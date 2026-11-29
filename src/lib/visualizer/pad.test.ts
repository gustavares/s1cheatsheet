import { describe, expect, it } from 'vitest';
import { CC_BY_NUMBER } from '#lib/midi.js';
import { padGeometry, padMessage, padPosition, padRest } from './pad.js';
import { defaultSettings, sanitizeSettings } from './settings.js';

describe('the D-Motion pad’s messages', () => {
	it('send pitch bend both ways, 14-bit around 8192', () => {
		expect(padMessage('bend', 0, 3)).toEqual([0xe2, 0, 64]);
		expect(padMessage('bend', 1, 3)).toEqual([0xe2, 0x7f, 0x7f]);
		expect(padMessage('bend', -1, 3)).toEqual([0xe2, 1, 0]);
	});

	it('send Mod by the size of the tilt, the same either way (manual p.56)', () => {
		expect(padMessage('mod', 0.5, 3)).toEqual(padMessage('mod', -0.5, 3));
		expect(padMessage('mod', -1, 1)).toEqual([0xb0, 1, 127]);
	});

	it('send Expression only in the negative direction', () => {
		expect(padMessage('expression', 0.8, 3)?.[2]).toBe(127);
		expect(padMessage('expression', -0.5, 3)?.[2]).toBe(64);
		expect(padMessage('expression', -1, 3)?.[2]).toBe(0);
	});

	it('pan from left to right and rest in the middle', () => {
		expect(padMessage('pan', -1, 3)?.[2]).toBe(0);
		expect(padMessage('pan', 1, 3)?.[2]).toBe(127);
		expect(padRest('pan', 3)?.[2]).toBe(64);
		expect(padRest('off', 3)).toBeNull();
	});

	it('only send what the S-1 receives and never transmits', () => {
		for (const target of ['mod', 'pan', 'expression'] as const) {
			const cc = padMessage(target, 0.3, 3)![1];
			expect(CC_BY_NUMBER.get(cc)).toMatchObject({ rx: true, tx: false });
		}
	});
});

describe('the pad’s geometry', () => {
	it('fits a square inside the canvas and maps it to −1…1 with y up', () => {
		for (const [w, h] of [
			[900, 300],
			[340, 300],
			[300, 500]
		]) {
			const g = padGeometry(w, h, 1);
			expect(g.x).toBeGreaterThanOrEqual(0);
			expect(g.y).toBeGreaterThanOrEqual(0);
			expect(g.x + g.size).toBeLessThanOrEqual(w);
			expect(g.y + g.size).toBeLessThanOrEqual(h);
			expect(padPosition(g, g.x + g.size / 2, g.y + g.size / 2)).toEqual({ x: 0, y: 0 });
			expect(padPosition(g, g.x, g.y)).toEqual({ x: -1, y: 1 });
			expect(padPosition(g, -50, h + 50)).toEqual({ x: -1, y: -1 });
		}
	});
});

describe('settings you set to match your S-1', () => {
	it('come back safe from storage, whatever was stored', () => {
		expect(sanitizeSettings(null)).toEqual(defaultSettings());
		const odd = sanitizeSettings({
			delayFeedback: 999,
			delaySync: 'yes',
			form: [1, 2],
			chop: { square: Array(16).fill(false), saw: 'x' },
			patternScale: '1_5',
			notePriority: 'low',
			pad: { x: 'mod', y: 'nope', latch: true }
		});
		expect(odd.delayFeedback).toBe(255);
		expect(odd.delaySync).toBe(false);
		expect(odd.form).toEqual(defaultSettings().form);
		expect(odd.chop.square.every((s) => s === false)).toBe(true);
		expect(odd.chop.saw).toEqual(defaultSettings().chop.saw);
		expect(odd.patternScale).toBe('1_16');
		expect(odd.notePriority).toBe('low');
		expect(odd.pad).toEqual({ x: 'mod', y: 'mod', latch: true });
	});
});
