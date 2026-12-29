// Unified hand-drawn paper geometry for Settings and Admin Dev tabs across folded, open and sideways layouts.
// Single source of truth for tab rects so non-admin (Settings + Close) and admin (Settings + Dev + Close)
// share identical layout math with zero duplication.
import {Array, Number, Schema} from 'effect'

import {screenKind} from './controls.ts'
import type {Rect} from './controls.ts'
import foldedDev from './folded-dev.webp?url'
import openDev from './open-dev.webp?url'
import sidewaysDev from './sideways-dev.webp?url'

export type Tab = typeof Tab.Type
export const Tab = Schema.Literals(['settings', 'dev', 'close'])

const OPEN = {
	camera: [304, 30, 256, 70] as const,
	high: 334,
	left: [21, 105, 114.455, 54] as const,
	maps: [
		[26, 192, 172, 44],
		[206, 192, 172, 44],
		[386, 192, 172, 44],
		[26, 234, 172, 44],
		[206, 234, 172, 44],
		[386, 234, 172, 44]
	] as const,
	mapsTitle: [26, 174] as const,
	name: [304, 105, 256, 54] as const,
	paper: openDev,
	rule: 164,
	sound: [26, 30, 256, 70] as const,
	tabBar: {from: 16, high: 52, tall: false, to: 569, top: 272, unit: 2} as const,
	unit: 2.3,
	wide: 585
} as const

const FOLDED = {
	camera: [200, 26, 172, 66] as const,
	high: 324,
	left: [13, 100, 105.4075, 54] as const,
	maps: [
		[18, 178, 118, 44],
		[138, 178, 118, 44],
		[258, 178, 118, 44],
		[18, 220, 118, 44],
		[138, 220, 118, 44],
		[258, 220, 118, 44]
	] as const,
	mapsTitle: [18, 162] as const,
	name: [218, 100, 156, 54] as const,
	paper: foldedDev,
	rule: 156,
	sound: [18, 26, 172, 66] as const,
	tabBar: {from: 10, high: 56, tall: false, to: 380, top: 256, unit: 1.7} as const,
	unit: 1.95,
	wide: 390
} as const

const SIDEWAYS = {
	camera: [20, 72, 220, 54] as const,
	high: 185,
	left: [259, 18, 105.4075, 54] as const,
	maps: [
		[388, 38, 110, 44],
		[500, 38, 110, 44],
		[612, 38, 110, 44],
		[388, 82, 110, 44],
		[500, 82, 110, 44],
		[612, 82, 110, 44]
	] as const,
	mapsTitle: [388, 16] as const,
	name: [500, 10, 208, 30] as const,
	paper: sidewaysDev,
	rule: 0,
	sound: [20, 16, 220, 54] as const,
	tabBar: {from: 10, high: 48, tall: false, to: 716, top: 127, unit: 1.95} as const,
	unit: 1.95,
	wide: 726
} as const

export type Plan = typeof OPEN | typeof FOLDED | typeof SIDEWAYS

const PLANS = {folded: FOLDED, open: OPEN, sideways: SIDEWAYS} as const

export function paper(wide: number, high: number): Plan {
	return PLANS[screenKind(wide, high)]
}

export function visibleTabs(options: {readonly admin: boolean}): readonly Tab[] {
	return options.admin ? ['settings', 'dev', 'close'] : ['settings', 'close']
}

// Computes evenly spaced hand-drawn tab rects inside the paper's tab bar.
export function tabRects(
	plan: Plan,
	options: {readonly admin: boolean}
): readonly {readonly rect: Rect; readonly tab: Tab}[] {
	const tabs = visibleTabs(options)
	const gap = 6
	const each = (plan.tabBar.to - plan.tabBar.from - gap * Number.decrement(tabs.length)) / tabs.length
	return Array.map(tabs, (tab, i) => ({
		rect: [plan.tabBar.from + i * (each + gap), plan.tabBar.top, each, plan.tabBar.high] as const,
		tab
	}))
}
