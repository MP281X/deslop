import type {Native} from '@effect/ui-native'

import {Array, Option, Order, Schema, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {ListOptions, PaneLeaf, Selection} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import type {DuoDisplayParts} from '@deslop/components/native/duo'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {neutralTint} from '@deslop/components/native/expo-ui'
import {rangePicker, unavailable} from '@deslop/components/native/navigation'
import {shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {ScopeBoard} from '#activity/iphone.ts'
import {MARKS} from '#activity/screen.ts'
import {fieldsView, waterfallView} from '#detail/iphone.ts'
import {
	directoryEmptyLine,
	directoryTop,
	logResults,
	logSheet,
	operationSection,
	runsHeading,
	runsSection
} from '#directory/iphone.ts'
import {DuoList} from '#inspector/iphone.ts'
import type {BrowserParts} from '#search/screen.ts'
import {spanKey} from '#telemetry/contract.ts'
import type {TraceSpan} from '#telemetry/contract.ts'
import {timelineOf} from '#traces/screen.ts'
import type {TimelineRow} from '#traces/screen.ts'

export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type PhoneUi = Components<Native.H<never>, PhoneLeaf, View.Content<never>>

// What the iPhone draws from: the Duo's pose and what the timeline shows of the chosen trace.
export type Surface = {
	// The apps' names in order, which give each its colour.
	readonly apps: readonly string[]
	readonly filter: BrowserParts
	readonly flat: boolean
	readonly hideColdTrace: boolean
	readonly narrow: boolean
	readonly pose: DuoDisplayParts
	readonly scheme: Scheme
	readonly selected: Option.Option<TraceSpan>
	readonly system: ExpoUi
	readonly timeline: readonly TimelineRow[]
}

// The list options the Duo's list and detail draw from.
export type PhoneListOptions = ListOptions<PhoneLeaf> & {readonly search?: BrowserParts | undefined}

// The surface of one pose, with the timeline of the chosen trace.
function surfaceOf(source: ScopeScreen, filter: BrowserParts, pose: DuoDisplayParts, scheme: Scheme, system: ExpoUi) {
	const chart = source.detail.state === 'ready' ? Option.some(source.detail.chart) : Option.none()
	const flat = pose.display === 'inner' && !pose.halfOpen
	const selected = source.inspecting
		? Option.flatMap(chart, value => Array.findFirst(value.spans, span => Option.contains(value.active, spanKey(span))))
		: Option.none<TraceSpan>()
	// With a span chosen on the open Duo the waterfall narrows into the list's column.
	const narrow = Option.isSome(selected) && pose.display === 'inner'
	const timeline = Option.match(chart, {
		onNone: Array.empty,
		onSome: value => timelineOf(value.spans, value.duration, {flat: flat && !narrow})
	})
	return {
		apps: pipe(
			source.apps,
			Array.map(app => app.name),
			Array.sort(Order.String)
		),
		filter,
		flat,
		hideColdTrace: source.hideInitialPlaceholder && !source.interactiveTrace,
		narrow,
		pose,
		scheme,
		selected,
		system,
		timeline
	} satisfies Surface
}

// The screen as the Duo shows it: with a run list the sidebar is the screen of an operation, the waterfall only a page beyond it.
function screenOf(source: ScopeScreen, surface: Surface, options: {readonly runs: boolean}) {
	const traceId =
		surface.pose.display === 'cover' && source.depth === 1
			? Option.none()
			: Option.orElse(Option.fromUndefinedOr(source.activeTrace), () => source.selection.id)
	return {
		...source,
		defaultId: options.runs ? source.activeTrace : source.defaultId,
		selection: {...source.selection, id: options.runs ? traceId : source.selection.id}
	}
}

// The waterfall and its span fields, which stay out while the list stands alone.
function detailPane(host: Native.H<never>, screen: ReturnType<typeof screenOf>, ui: PhoneUi, surface: Surface) {
	return {
		content: waterfallView(host, screen, ui, surface),
		rail: {
			at: 2560,
			content: fieldsView(screen, surface),
			empty: screen.detail.state === 'loading' ? undefined : ui.notice(host, 'No span fields', Option.none()),
			label: 'Span fields',
			primaryLabel: 'Waterfall'
		},
		state: {state: 'ready'} as const,
		toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
	}
}

// The rows of the list: an operation's runs, the log results, or the operations that match.
function listRows(
	host: Native.H<never>,
	ui: PhoneUi,
	surface: Surface,
	screen: ReturnType<typeof screenOf>,
	list: {
		readonly empty: ReturnType<PhoneUi['empty']>
		readonly operations: ScopeScreen['operations']
		readonly query: string
		readonly runs: boolean
	}
) {
	// A failed refresh takes the place of the empty view.
	if (Array.isReadonlyArrayEmpty(screen.operations) && screen.outOfDate !== undefined) return undefined
	return (activeId: Selection['id']) => {
		if (list.runs) return runsSection(host, ui, screen, activeId)
		if (surface.filter.logs) return logResults(host, ui, surface, screen, list.query)
		if (Array.isReadonlyArrayEmpty(list.operations)) return list.empty
		return operationSection(host, ui, surface, screen, list.operations, activeId)
	}
}

// Nothing to show: no logs searched, no read on its way or failed, and no operation or detail.
function quietOf(screen: ReturnType<typeof screenOf>, filter: BrowserParts) {
	return (
		!filter.logs &&
		!screen.loading &&
		screen.outOfDate === undefined &&
		screen.detail.state === 'empty' &&
		Array.isReadonlyArrayEmpty(screen.operations)
	)
}

function listState(screen: ReturnType<typeof screenOf>) {
	if (screen.loading) return {state: 'loading'} as const
	if (screen.outOfDate === undefined) return {state: 'ready'} as const
	return {retry: screen.retry, state: 'stale', text: screen.outOfDate} as const
}

// The iPhone's list and detail on the Duo, or with no operation chosen and the list not asked for the home.
export function NativeWorkspace(
	host: Native.H<never>,
	source: ScopeScreen,
	filter: BrowserParts,
	pose: DuoDisplayParts,
	scheme: Scheme,
	system: ExpoUi
) {
	const surface = surfaceOf(source, filter, pose, scheme, system)
	const runs = Option.isSome(source.operationHeading) && source.depth > 0
	const screen = screenOf(source, surface, {runs})
	const ui = {
		...nativeComponents<never>({hue: hues.scope, scheme}),
		button: (_host, options) =>
			options
				.press(system.Button<never>(), 'buttonPress')
				.key(options.key ?? options.label)
				.prop('label', options.label)
				.prop('buttonRole', options.destructive === true ? 'destructive' : undefined)
				.prop('modifiers', [
					{$type: 'buttonStyle', style: 'glass'},
					{$type: 'disabled', disabled: options.disabled === true},
					{$type: 'accessibilityLabel', label: options.description ?? options.label},
					neutralTint
				])
	} satisfies PhoneUi
	return Option.getOrElse(
		shellProblem<Native.H<never>, PhoneLeaf, View.Content<never>>(host, ui, screen, Option.none()),
		() => {
			if (Option.isSome(screen.failure)) {
				return ui.layout(host, {
					content: unavailable(
						system,
						'Couldn’t load operations',
						Option.some({label: 'Retry', press: screen.retry}),
						'exclamationmark.triangle'
					)
				})
			}
			if (Option.isNone(source.selection.id) && !source.listed) {
				return ScopeBoard(host, {scheme, screen: source, system})
			}
			const query = String.toLowerCase(String.trim(filter.value))
			const operations = Array.filter(screen.operations, row =>
				String.includes(String.toLowerCase(row.item.title), query)
			)
			const quiet = quietOf(screen, filter)
			const empty = ui.empty(host, {
				line: quiet || query === '' ? directoryEmptyLine(screen) : 'No matching operations',
				mark: MARKS.scope
			})
			const options: PhoneListOptions = {
				defaultId: screen.defaultId,
				detail:
					quiet || (filter.logs && Option.isNone(source.selection.id))
						? undefined
						: detailPane(host, screen, ui, surface),
				list: {
					empty,
					leading: ui.image(host, {pixel: true, size: 22, source: MARKS.scope}),
					rows: listRows(host, ui, surface, screen, {empty, operations, query, runs}),
					state: listState(screen),
					title: runs ? '' : 'Scope',
					toolbar: screen.toolbar,
					// The range under the title, then the operation's heading or the directory's controls. Search results leave the range out, as Stash's do, so the first result stands clear of the field over the keyboard.
					top: system
						.Column<never>()
						.key('top')
						.prop('alignment', 'leading')
						.prop('spacing', 12)
						.children(
							runs || query === ''
								? rangePicker<never>(system, {
										choose: (el, event, idOf) =>
											screen.toolbar.choose(el, event, payload =>
												pipe(
													idOf(payload),
													Option.filter(Schema.is(TimeFrame)),
													Option.map(id => `range:${id}`)
												)
											),
										ranges: TimeFrame.literals,
										selected: screen.range
									})
								: undefined,
							runs
								? Option.getOrUndefined(Option.map(screen.operationHeading, heading => runsHeading(surface, heading)))
								: directoryTop(surface, screen)
						)
				},
				search: runs ? undefined : filter,
				selection: screen.selection,
				sheet: Option.getOrUndefined(Option.map(filter.inspected, item => logSheet(host, ui, surface, item)))
			}
			return DuoList(host, screen, options, surface)
		}
	)
}
