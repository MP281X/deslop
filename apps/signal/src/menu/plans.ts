import {Array, Number, Schema} from 'effect'

import type {Rect} from './controls.ts'

import {clamp, larger, smaller} from '#rules/math.ts'

// How many faces it always has room for.
const FACES = 6

// The menu sign and the always-visible frame counter occupy this corner.
export const HUD = {gap: 6, height: 38, sign: 56, width: 118} as const
export const CORNER = HUD.sign + HUD.width

export type Tab = typeof Tab.Type
export const Tab = Schema.Literals(['settings', 'friends', 'dev', 'close'])

export function cell(rect: Rect, count: number, i: number, gap = 0): Rect {
	const [x, y, w, h] = rect
	const pitch = (w + gap) / count
	return [x + i * pitch, y, pitch - gap, h]
}

// CSS points, never a scaled hit surface. Wrap the two groups onto one line
// when height is short. Both grids wrap before any target gets too small. More faces than one line holds take
// another and make the paper longer.
export function paper(free: number, room: number, faceCount = FACES) {
	const across = room < 460 && free >= 480
	const wide = Number.round(smaller(free - 8, across ? 748 : clamp(free * 0.84, 372, 585)), 0)
	const gap = 8
	const portraits = FACES * 44
	const minimum = across ? portraits + gap + 4 * 44 : portraits
	const inset = clamp((wide - minimum) / 2, 12, 20)
	const span = wide - inset * 2
	const column = across ? larger(portraits, (span - gap) / 2) : span
	const unit = clamp(column / 250, 1.4, 1.7)
	const faceColumns = column < portraits ? 3 : FACES
	const faceHeight = Number.round(clamp(column / faceColumns - 8, 38, 68), 0) + 32
	const faces: Rect = [inset, 16, column, faceHeight * Math.ceil(larger(faceCount, FACES) / faceColumns)]
	const rule = faces[1] + faces[3] + 2
	const weather: Rect = [inset, rule + 2, column, 46]
	const end = weather[1] + weather[3]
	const top = across ? faces[1] + 13 : end + 15
	const toolsX = across ? inset + column + gap : inset
	const toolWidth = wide - inset - toolsX
	const lines = toolWidth < portraits ? 4 : 3
	const tools: Rect = [toolsX, top, toolWidth, across ? larger(lines * 44, end - top) : lines * 48]
	const tabs: Rect = [inset, top + tools[3] + 5, span, 48]
	const high = tabs[1] + tabs[3] + 7
	const settings: Rect = [inset, faces[1] + 4, column, end - faces[1] - 8]
	const resultsTools: Rect = [inset, tabs[1] - 49, span, 46]
	// Keep the outer headings inside the turned paper corners.
	const margin = wide * 0.105
	return {
		faceColumns,
		faceHeight,
		faces,
		high,
		lines,
		results: [margin, 16, wide - 2 * margin, resultsTools[1] - 16] as const,
		resultsTools,
		rule,
		settings,
		tabs,
		tools,
		unit,
		weather,
		wide
	}
}

export type Plan = ReturnType<typeof paper>

// Only keyboard and pad need a bindings area. Touch can use the whole
// sheet without moving its tabs or scaling the lettering and strokes.
export function settingsRows(plan: Plan, options: {readonly touch: boolean}) {
	const [x, y, w, h] = plan.settings
	const wide = options.touch ? plan.tabs[2] : w
	const half = options.touch ? (plan.tabs[1] - y - 10) / 2 : h / 2
	const sliders: Rect = [x, y, wide, half]
	const fields: Rect = [x, y + half + (half - 54) / 2, wide, 54]
	return {
		camera: cell(sliders, 2, 1, 8),
		left: cell(fields, 2, 0, 8),
		name: options.touch ? cell(fields, 2, 1, 8) : fields,
		rule: [x, y + half, x + wide / 2, y + half - 2, x + wide, y + half],
		sound: cell(sliders, 2, 0, 8)
	}
}

export function tabRects(plan: Plan, options: {readonly admin: boolean}) {
	const [x, y, w, h] = plan.tabs
	const tabs: readonly Tab[] = options.admin ? ['settings', 'friends', 'dev'] : ['settings', 'friends']
	const pages: Rect = [x, y, w - h - 6, h]
	return [
		...Array.map(tabs, (tab, i) => ({rect: cell(pages, tabs.length, i, 6), tab})),
		{rect: [x + w - h, y, h, h] satisfies Rect, tab: 'close' as const}
	]
}
