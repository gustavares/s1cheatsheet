import { describe, expect, it } from 'vitest';
import type { LessonView } from '#lib/lessons.js';
import lessonData from '#lib/data/lessons.json';
import { GROUP_DEFS, groupOf, isView, VIEW_DEFS, viewDef, type VizView } from './nav.js';

describe('the Visualizer’s views', () => {
	it('sit in exactly one section each, at most four to a section', () => {
		const grouped = GROUP_DEFS.flatMap((g) => g.views);
		expect(grouped.slice().sort()).toEqual(VIEW_DEFS.map((v) => v.id).sort());
		expect(new Set(grouped).size).toBe(grouped.length);
		for (const group of GROUP_DEFS) {
			expect(group.views.length).toBeLessThanOrEqual(4);
			for (const id of group.views) expect(groupOf(id)).toBe(group.id);
		}
	});

	it('include every view a lesson can ask for', () => {
		const lessonViews = new Set(
			lessonData.lessons.flatMap((l) => l.steps.map((s) => s.view as LessonView))
		);
		for (const view of lessonViews) expect(isView(view), view).toBe(true);
		const asViz: VizView = 'scope' satisfies LessonView;
		expect(viewDef(asViz).group).toBe('audio');
	});

	it('keep short labels short enough for a phone row', () => {
		for (const view of VIEW_DEFS) expect(view.short.length, view.id).toBeLessThanOrEqual(9);
		expect(isView('nope')).toBe(false);
	});
});
