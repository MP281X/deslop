import {Array, Number, Schema} from 'effect'

import type {Rect} from './controls.ts'

import {clamp, larger, smaller} from '#rules/math.ts'

// The least a finger finds.
const TOUCH = 44
// The faces it always has room for: every kind of enemy, and the one that clears them all.
export const TILES = 8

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

function portraits(
	column: number,
	inset: number,
	room: number,
	layout: {readonly across: boolean; readonly lines: number; readonly tiles: number}
) {
	const faceColumns = column < layout.tiles * TOUCH ? Math.ceil(layout.tiles / 2) : layout.tiles
	const rows = Math.ceil(layout.tiles / faceColumns)
	// Two rows of them shrink before the sheet has to scroll.
	const others = layout.across ? 126 : 141 + layout.lines * 48
	const widest = smaller(column / faceColumns - 8, (room - others) / rows - 32)
	const faceHeight = Number.round(clamp(widest, 38, 68), 0) + 32
	return {faceColumns, faceHeight, faces: [inset, 16, column, faceHeight * rows] satisfies Rect}
}

// CSS points, never a scaled hit surface. Wrap the two groups onto one line
// when height is short. Both grids wrap before any target gets too small.
export function paper(free: number, room: number, tiles = TILES) {
	const across = room < 460 && free >= 480
	const wide = Number.round(smaller(free - 8, across ? 748 : clamp(free * 0.84, 372, 585)), 0)
	const gap = 8
	const least = 6 * TOUCH
	const minimum = across ? least + gap + 4 * TOUCH : least
	const inset = clamp((wide - minimum) / 2, 12, 20)
	const span = wide - inset * 2
	const column = across ? larger(least, (span - gap) / 2) : span
	const unit = clamp(column / 250, 1.4, 1.7)
	const toolsX = across ? inset + column + gap : inset
	const toolWidth = wide - inset - toolsX
	const lines = toolWidth < least ? 4 : 3
	const grid = portraits(column, inset, room, {across, lines, tiles})
	const faces: Rect = grid.faces
	const rule = faces[1] + faces[3] + 2
	const weather: Rect = [inset, rule + 2, column, 46]
	const end = weather[1] + weather[3]
	const top = across ? faces[1] + 13 : end + 15
	const tools: Rect = [toolsX, top, toolWidth, across ? larger(lines * 44, end - top) : lines * 48]
	const tabs: Rect = [inset, top + tools[3] + 5, span, 48]
	const high = tabs[1] + tabs[3] + 7
	const settings: Rect = [inset, faces[1] + 4, column, end - faces[1] - 8]
	const resultsTools: Rect = [inset, tabs[1] - 49, span, 46]
	// Keep the outer headings inside the turned paper corners.
	const margin = wide * 0.105
	return {
		...grid,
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
