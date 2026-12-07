import type {Native} from '@effect/ui-native'

import {Array, Function, Option, String, pipe} from 'effect'

import type {Selection, SheetOptions, SFSymbol} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {choice, hosted} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {LogoTile} from '@deslop/components/native/tile'
import {choiceMenu} from '@deslop/components/native/toolbar-control'
import {palettes} from '@deslop/components/styles'
import type {Tone} from '@deslop/components/styles'
import {inZone} from '@deslop/runtime/shared/format'

import type {ScopeScreen} from '#app'

import {sourceFilters} from './screen.ts'

import {appTile} from '#activity/iphone.ts'
import {appTextColor} from '#activity/screen.ts'
import type {PhoneLeaf, PhoneUi, Surface} from '#list/iphone.ts'
import {problemDot} from '#operations/screen.ts'
import type {SourceLog} from '#telemetry/contract.ts'

const GLYPHS = {
	debug: 'ladybug',
	error: 'exclamationmark.octagon.fill',
	info: 'info.circle',
	trace: 'text.alignleft',
	warn: 'exclamationmark.triangle.fill'
} satisfies Record<SourceLog['level'], SFSymbol>
// The severities that stand out from the rest, which are quiet.
const TONES: Partial<Record<SourceLog['level'], Tone>> = {error: 'error', warn: 'warning'}
const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}

// A figure column, or with a heading the header over the columns.
function columns(system: ExpoUi, count: string, latency: string, heading: Option.Option<string>) {
	const font = Option.isNone(heading) ? 'subheadline' : 'caption'
	return system
		.Stack<never>()
		.prop('spacing', 8)
		.children(
			...Option.match(heading, {
				onNone: Array.empty,
				onSome: text => [systemText<never>(system, text, font), system.Spacer<never>()]
			}),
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
	const name: string = Option.getOrElse(screen.directorySource, Function.constant('All apps'))
	return system
		.Stack<never>()
		.key('directory-top')
		.prop('spacing', 8)
		.children(
			choiceMenu<never>(system, {
				choices: Array.map(sourceFilters(screen), app =>
					screen.pickApp(
						choice<never>(system, {
							checked: app.active,
							id: app.id,
							label: app.id === 'all-apps' ? 'All apps' : app.name
						}),
						'isOnChange',
						app.id
					)
				),
				description: `App: ${name}`,
				face: system
					.Stack<never>()
					.prop('spacing', 10)
					.children(
						Option.match(screen.directorySource, {
							onNone: () =>
								LogoTile<never>(system, {
									scheme: surface.scheme,
									symbol: 'square.grid.2x2',
									tint: palettes[surface.scheme].ink
								}),
							onSome: app => appTile(system, surface.scheme, app, surface.apps)
						}),
						// The chosen app reads whole; the mode beside it is its symbol alone.
						systemText<never>(system, name, 'headline').prop('modifiers', [
							{$type: 'font', textStyle: 'headline'},
							{$type: 'fixedSize', horizontal: true, vertical: false}
						]),
						system
							.Image<never>()
							.prop('systemName', 'chevron.up.chevron.down')
							.prop('modifiers', [{$type: 'font', textStyle: 'footnote', weight: 'semibold'}, SECONDARY])
					),
				key: 'apps',
				label: name
			}),
			system.Spacer<never>(),
			choiceMenu<never>(system, {
				choices: Array.map([false, true], logs =>
					surface.filter.changeMode(
						choice<never>(system, {
							checked: logs === surface.filter.logs,
							id: logs ? 'logs' : 'operations',
							label: logs ? 'Logs' : 'Operations'
						}),
						'isOnChange',
						logs
					)
				),
				description: surface.filter.logs ? 'Logs' : 'Operations',
				face: system.Image<never>().prop('systemName', surface.filter.logs ? 'text.alignleft' : 'list.bullet'),
				key: 'mode',
				label: surface.filter.logs ? 'Logs' : 'Operations'
			})
		)
}

export function directoryEmptyLine(screen: ScopeScreen) {
	return Option.match(screen.directorySource, {
		onNone: Function.constant('No operations'),
		onSome: name => `No traces for ${name}`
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
			active: Option.contains(activeId, row.item.id),
			cover: appTile(surface.system, surface.scheme, row.key.app, surface.apps),
			item: {
				...row.item,
				...(surface.flat ? {line: ''} : {}),
				problem: problemDot(surface.flat ? '' : row.hint, {failed: row.failed})
			},
			...(surface.flat ? {} : {trailing: columns(surface.system, row.count, row.latency, Option.none())}),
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
					Array.map([columns(surface.system, 'Failures / total', 'p50', Option.some('Operations')), ...rows], row =>
						hosted(host, surface.system, row)
					)
				)
		)
}

// The opened operation over its runs: its app's tile, its name and how it ran.
export function runsHeading(surface: Surface, heading: Option.Option.Value<ScopeScreen['operationHeading']>) {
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
			appTile(system, surface.scheme, heading.app, surface.apps),
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 2)
				.children(
					system
						.Text<never>()
						.prop('text', heading.name)
						.prop('modifiers', [
							{$type: 'font', textStyle: 'headline'},
							{$type: 'lineLimit', limit: 2}
						]),
					system
						.Text<never>()
						.prop('text', `${heading.app} · ${heading.side}`)
						.prop('modifiers', [{$type: 'font', textStyle: 'subheadline'}, SECONDARY, {$type: 'lineLimit', limit: 1}])
				),
			system.Spacer<never>(),
			system
				.Column<never>()
				.prop('alignment', 'trailing')
				.prop('spacing', 2)
				.children(
					figure(heading.runsLabel, appTextColor(surface.scheme, heading.app, surface.apps)),
					figure(heading.failuresLabel, heading.failures > 0 ? palette.error : palette.secondary)
				)
		)
}

// The opened operation's runs in the overview's order, the chosen one marked beside the trace.
export function runsSection(host: Native.H<never>, ui: PhoneUi, screen: ScopeScreen, activeId: Selection['id']) {
	if (!Array.isReadonlyArrayNonEmpty(screen.runs)) {
		return ui.notice(host, 'No runs', Option.none())
	}
	return Array.map(screen.runs, item =>
		ui.row(host, {active: Option.contains(activeId, item.id), item, select: screen.selection.select})
	)
}

// What the log search found: a row for each entry, its severity first, which opens its trace or, with none, its context.
export function logResults(host: Native.H<never>, ui: PhoneUi, surface: Surface, screen: ScopeScreen, query: string) {
	if (query === '') return ui.notice(host, 'Search log text', Option.none())
	if (surface.filter.failed) return ui.notice(host, 'Couldn’t search logs', Option.some(screen.retry))
	if (surface.filter.loading) return ui.skeleton(host)
	if (Array.isReadonlyArrayEmpty(surface.filter.rows)) return ui.notice(host, 'No matching logs', Option.none())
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
						inZone(row.time, 'millisecond'),
						Option.match(row.spanName, {onNone: () => row.operation, onSome: name => `${name} · ${row.operation}`})
					],
					Array.filter(String.isNonEmpty),
					Array.join(' · ')
				),
				overline: Option.none(),
				problem: Option.none(),
				summary: Option.none(),
				title: row.message,
				trailing: Option.none()
			},
			select: (el, event) =>
				Option.match(row.trace, {
					onNone: () => surface.filter.inspect(el, event, Option.some(row)),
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
			ui.paragraph(host, item.message, false),
			...ui.facts(host, {
				values: [
					{label: 'Time', value: inZone(item.time, 'millisecond')},
					{label: 'Level', value: String.capitalize(item.level)},
					{label: 'Operation', value: item.operation},
					...Option.toArray(Option.map(item.spanName, value => ({label: 'Span', value})))
				]
			})
		],
		dismiss: (el, event) => surface.filter.inspect(el, event, Option.none()),
		label: item.operation,
		open: true,
		toolbar: {
			actions: [{id: 'close', label: 'Close', symbol: 'xmark'}],
			choose: (el, event) => surface.filter.inspect(el, event, Option.none())
		}
	}
}
