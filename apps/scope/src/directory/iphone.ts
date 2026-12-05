import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import type {Selection, SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {hosted, neutralTint} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Tone} from '@deslop/components/styles'
import {clockOf} from '@deslop/runtime/shared/format'

import type {ScopeScreen} from '#app'

import {sourceFilters} from './screen.ts'

import {appTile} from '#activity/iphone.ts'
import {appTextColor} from '#activity/screen.ts'
import type {PhoneLeaf, PhoneUi, Surface} from '#list/iphone.ts'
import {problemDot, rangeLabel} from '#operations/screen.ts'
import type {SourceLog} from '#telemetry/contract.ts'

const GLYPHS = {
	debug: 'ladybug',
	error: 'exclamationmark.octagon.fill',
	info: 'info.circle',
	trace: 'text.alignleft',
	warn: 'exclamationmark.triangle.fill'
} satisfies Record<SourceLog['level'], string>
// The severities that stand out from the rest, which are quiet.
const TONES: Partial<Record<SourceLog['level'], Tone>> = {error: 'error', warn: 'warning'}
const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}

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

// The directory's controls above its rows: the app to read, in the system's menu of the apps, and what to search.
export function directoryTop(surface: Surface, screen: ScopeScreen) {
	const system: ExpoUi = surface.system
	const name: string = screen.directorySource ?? 'All apps'
	return system
		.Stack<never>()
		.key('directory-top')
		.prop('spacing', 8)
		.children(
			system
				.Menu<never>()
				.key('apps')
				.prop('label', name)
				.prop('modifiers', [{$type: 'accessibilityLabel', label: `App: ${name}`}, neutralTint])
				.children(
					system
						.Slot<never>()
						.prop('name', 'label')
						.children(
							system
								.Stack<never>()
								.prop('spacing', 10)
								.children(
									Option.match(Option.fromUndefinedOr(screen.directorySource), {
										onNone: () =>
											LogoTile<never>(system, {
												scheme: surface.scheme,
												symbol: 'square.grid.2x2',
												tint: palettes[surface.scheme].ink
											}),
										onSome: app => appTile(system, surface.scheme, app, surface.apps)
									}),
									systemText<never>(system, name, 'headline'),
									system
										.Image<never>()
										.prop('systemName', 'chevron.up.chevron.down')
										.prop('modifiers', [{$type: 'font', textStyle: 'footnote', weight: 'semibold'}, SECONDARY])
								)
						),
					Array.map(sourceFilters(screen), app =>
						screen.pickApp(
							system
								.Button<never>()
								.key(app.id)
								.prop(
									'label',
									Boolean.match(app.id === 'all-apps', {onFalse: () => app.name, onTrue: Function.constant('All apps')})
								)
								.prop(
									'systemImage',
									Boolean.match(app.active, {onFalse: Function.constUndefined, onTrue: Function.constant('checkmark')})
								),
							'buttonPress',
							app.id
						)
					)
				),
			system.Spacer<never>(),
			system
				.Menu<never>()
				.key('mode')
				.prop(
					'label',
					Boolean.match(surface.filter.logs, {
						onFalse: Function.constant('Operations'),
						onTrue: Function.constant('Logs')
					})
				)
				.prop(
					'systemImage',
					Boolean.match(surface.filter.logs, {
						onFalse: Function.constant('list.bullet'),
						onTrue: Function.constant('text.alignleft')
					})
				)
				.prop('modifiers', [neutralTint])
				.children(
					Array.map([false, true], logs =>
						surface.filter.changeMode(
							system
								.Button<never>()
								.key(Boolean.match(logs, {onFalse: Function.constant('operations'), onTrue: Function.constant('logs')}))
								.prop(
									'label',
									Boolean.match(logs, {onFalse: Function.constant('Operations'), onTrue: Function.constant('Logs')})
								)
								.prop(
									'systemImage',
									Boolean.match(logs === surface.filter.logs, {
										onFalse: Function.constUndefined,
										onTrue: Function.constant('checkmark')
									})
								),
							'buttonPress',
							logs
						)
					)
				)
		)
}

export function directoryEmptyLine(screen: ScopeScreen) {
	const range = rangeLabel(screen.range)
	return Option.match(Option.fromUndefinedOr(screen.directorySource), {
		onNone: () => `No operations in the ${range}`,
		onSome: name => `No traces for ${name} in the ${range}`
	})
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
			cover: appTile(surface.system, surface.scheme, row.key.app, surface.apps),
			item: {
				...row.item,
				...Boolean.match(surface.flat, {onFalse: () => ({}), onTrue: () => ({line: ''})}),
				...problemDot(row.failed, Boolean.match(surface.flat, {onFalse: () => row.hint, onTrue: Function.constant('')}))
			},
			...Boolean.match(surface.flat, {
				onFalse: () => ({trailing: columns(surface.system, row.count, row.latency)}),
				onTrue: () => ({})
			}),
			select: screen.selection.select
		})
	)
	if (surface.flat) return ui.view(host, {key: 'operations'}, rows)
	return surface.system
		.Section<never>()
		.key('operations')
		.prop('title', '')
		.children(
			surface.system
				.Slot<never>()
				.prop('name', 'content')
				.children(
					Array.map([columns(surface.system, 'Failures / total', 'p50', 'Operations'), ...rows], row =>
						hosted(host, surface.system, row)
					)
				)
		)
}

// The opened operation over its runs: its app's tile, its name and how it ran.
export function runsHeading(surface: Surface, screen: ScopeScreen) {
	if (screen.operationHeading === undefined) return undefined
	const system: ExpoUi = surface.system
	const palette = palettes[surface.scheme]
	function figure(text: string, color: string) {
		return system
			.Text<never>()
			.prop('text', text)
			.prop('modifiers', [
				{$type: 'monospacedDigit'},
				{$type: 'font', textStyle: 'subheadline'},
				{$type: 'foregroundStyle', style: {color, type: 'color'}}
			])
	}
	return system
		.Stack<never>()
		.key('operation')
		.prop('alignment', 'center')
		.prop('spacing', 10)
		.prop('modifiers', [{$type: 'accessibilityElement', children: 'combine'}])
		.children(
			appTile(system, surface.scheme, screen.operationHeading.app, surface.apps),
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 2)
				.children(
					system
						.Text<never>()
						.prop('text', screen.operationHeading.name)
						.prop('modifiers', [
							{$type: 'font', textStyle: 'headline'},
							{$type: 'lineLimit', limit: 2}
						]),
					system
						.Text<never>()
						.prop('text', `${screen.operationHeading.app} · ${screen.operationHeading.side}`)
						.prop('modifiers', [{$type: 'font', textStyle: 'subheadline'}, SECONDARY, {$type: 'lineLimit', limit: 1}])
				),
			system.Spacer<never>(),
			system
				.Column<never>()
				.prop('alignment', 'trailing')
				.prop('spacing', 2)
				.children(
					figure(
						screen.operationHeading.runsLabel,
						appTextColor(surface.scheme, screen.operationHeading.app, surface.apps)
					),
					figure(
						screen.operationHeading.failuresLabel,
						Boolean.match(screen.operationHeading.failures > 0, {
							onFalse: () => palette.secondary,
							onTrue: () => palette.error
						})
					)
				)
		)
}

// The opened operation's runs in the overview's order, the chosen one marked beside the trace.
export function runsSection(host: Native.H<never>, ui: PhoneUi, screen: ScopeScreen, activeId: Selection['id']) {
	if (!Array.isReadonlyArrayNonEmpty(screen.runs)) return ui.notice(host, `No runs in the last ${screen.range}`)
	return Array.map(screen.runs, item =>
		ui.row(host, {active: item.id === activeId, item, select: screen.selection.select})
	)
}

// What the log search found: a row for each entry, its severity first, which opens its trace or, with none, its context.
export function logResults(host: Native.H<never>, ui: PhoneUi, surface: Surface, screen: ScopeScreen, query: string) {
	if (query === '') return ui.notice(host, 'Search log text')
	if (surface.filter.failed) return ui.notice(host, 'Couldn’t search logs', screen.retry)
	if (surface.filter.loading) return ui.skeleton(host)
	if (Array.isReadonlyArrayEmpty(surface.filter.rows)) return ui.notice(host, 'No matching logs')
	return Array.map(surface.filter.rows, row =>
		ui.row(host, {
			active: false,
			cover: surface.system
				.Image<never>()
				.prop('size', 18)
				.prop('systemName', GLYPHS[row.level])
				.prop('modifiers', [
					{$type: 'accessibilityLabel', label: row.level},
					{$type: 'frame', width: 30},
					{
						$type: 'foregroundStyle',
						style: {
							color: Option.match(Option.fromUndefinedOr(TONES[row.level]), {
								onNone: () => palettes[surface.scheme].secondary,
								onSome: tone => palettes[surface.scheme][tone]
							}),
							type: 'color'
						}
					}
				]),
			item: {
				id: `log:${row.id}`,
				line: pipe(
					[
						clockOf(row.time, 'millisecond'),
						Option.match(row.spanName, {onNone: () => row.operation, onSome: name => `${name} · ${row.operation}`})
					],
					Array.filter(String.isNonEmpty),
					Array.join(' · ')
				),
				title: row.message
			},
			select: (el, event) =>
				Option.match(row.trace, {
					onNone: () => surface.filter.inspect(el, event, row),
					onSome: trace => screen.logTarget(el, event, trace, row.span)
				})
		})
	)
}

// A log entry with its context, over the search.
export function logSheet(
	host: Native.H<never>,
	ui: PhoneUi,
	surface: Surface,
	item: SourceLog
): SheetOptions<PhoneLeaf> {
	return {
		body: [
			ui.paragraph(host, item.message),
			...ui.facts(host, {
				values: [
					{label: 'Time', value: clockOf(item.time, 'millisecond')},
					{label: 'Level', value: String.capitalize(item.level)},
					{label: 'Operation', value: item.operation},
					...Option.toArray(Option.map(item.spanName, value => ({label: 'Span', value})))
				]
			})
		],
		dismiss: (el, event) => surface.filter.inspect(el, event),
		label: item.operation,
		open: true,
		toolbar: {
			actions: [{id: 'close', label: 'Close', symbol: 'xmark'}],
			choose: (el, event) => surface.filter.inspect(el, event)
		}
	}
}
