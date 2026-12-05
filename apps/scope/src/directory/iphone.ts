import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, String} from 'effect'

import type {Selection} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {hosted} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'

import type {ScopeScreen} from '#app'

import {sourceFilters} from './screen.ts'

import {sourceMark} from '#activity/screen.ts'
import type {PhoneLeaf, PhoneUi, Surface} from '#list/iphone.ts'
import {problemDot, rangeLabel} from '#operations/screen.ts'

function letterChip(host: Native.H<never>, ui: PhoneUi, name: string) {
	return ui.chip(host, {text: String.toUpperCase(String.slice(name, 0, 1))})
}

// A section of rows the list draws natively.
function listSection(system: ExpoUi, host: Native.H<never>, key: string, title: string, rows: readonly PhoneLeaf[]) {
	return system
		.Section<never>()
		.key(key)
		.prop('title', title)
		.children(
			system
				.Slot<never>()
				.prop('name', 'content')
				.children(Array.map(rows, row => hosted(host, system, row)))
		)
}

// A figure column, or with a heading the header over the columns.
function columns(system: ExpoUi, count: string, latency: string, heading?: string) {
	const font = Boolean.match(heading === undefined, {
		onFalse: Function.constant('caption'),
		onTrue: Function.constant('subheadline')
	})
	return system
		.Stack<never>()
		.prop('spacing', 8)
		.children(
			heading !== undefined && systemText<never>(system, heading, font),
			heading !== undefined && system.Spacer<never>(),
			systemText<never>(system, count, font),
			system
				.Text<never>()
				.prop('text', latency)
				.prop('modifiers', [
					{$type: 'font', textStyle: font},
					{$type: 'frame', alignment: 'trailing', minWidth: 52}
				])
		)
}

// The tile above the list: the chosen app and the time frame, opening the apps to choose from.
export function picker(host: Native.H<never>, screen: ScopeScreen, ui: PhoneUi) {
	const source = screen.directorySource ?? 'All apps'
	return ui.section(
		host,
		'',
		ui.row(host, {
			active: false,
			chevron: 'down',
			cover: letterChip(host, ui, source),
			item: {id: 'apps', line: rangeLabel(screen.range), title: source},
			select: screen.openPicker
		})
	)
}

export function pickerSheet(host: Native.H<never>, screen: ScopeScreen, ui: PhoneUi) {
	if (!screen.picking) return undefined
	return {
		body: [
			ui.section(
				host,
				'',
				ui.view(
					host,
					{key: 'apps'},
					Array.map(sourceFilters(screen), app =>
						ui.row(host, {
							active: app.active,
							cover: letterChip(host, ui, app.name),
							item: {id: app.id, line: '', title: app.name},
							select: screen.pickApp
						})
					)
				)
			),
			ui.button(host, {label: 'Close', press: screen.closePicker})
		],
		dismiss: screen.closePicker,
		height: 0.5,
		label: 'Apps',
		open: true
	} as const
}

// The operations: with the Duo flat, plain rows; otherwise each row's figures beside it under a header.
export function operationSection(
	host: Native.H<never>,
	ui: PhoneUi,
	surface: Surface,
	screen: ScopeScreen,
	operations: ScopeScreen['operations'],
	activeId: Selection['id']
) {
	const rows = Array.map(operations, row =>
		ui.row(host, {
			active: row.item.id === activeId,
			item: {
				...row.item,
				...Boolean.match(surface.flat, {onFalse: () => ({}), onTrue: () => ({line: ''})}),
				...problemDot(row.failed, Boolean.match(surface.flat, {onFalse: () => row.hint, onTrue: Function.constant('')}))
			},
			...Boolean.match(surface.flat, {
				onFalse: () => ({trailing: columns(surface.system, row.count, row.latency)}),
				onTrue: () =>
					Option.match(Option.fromUndefinedOr(sourceMark(row.key.app)), {
						onNone: () => ({cover: letterChip(host, ui, row.key.app)}),
						onSome: source => ({logo: source})
					})
			}),
			select: screen.selection.select
		})
	)
	if (surface.flat) return ui.view(host, {key: 'operations'}, rows)
	return listSection(surface.system, host, 'operations', '', [
		columns(surface.system, 'Failures / total', 'p50', 'Operations'),
		...rows
	])
}

// The chosen operation's traces, below its operations.
export function traceSection(host: Native.H<never>, system: ExpoUi, screen: ScopeScreen, ui: PhoneUi, active: boolean) {
	if (!Array.isReadonlyArrayNonEmpty(screen.traces)) return undefined
	return listSection(
		system,
		host,
		'traces',
		'Traces',
		Array.map(screen.traces, item =>
			ui.row(host, {active: active && item.id === screen.activeTrace, item, select: screen.selection.select})
		)
	)
}
