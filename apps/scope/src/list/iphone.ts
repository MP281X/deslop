import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Order, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaneLeaf, Selection} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import type {DuoDisplayParts} from '@deslop/components/native/duo'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {neutralTint} from '@deslop/components/native/expo-ui'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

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
export type PhoneList = ListOptions<PhoneLeaf> & {readonly search?: BrowserParts | Absent}

// The iPhone's list and detail on the Duo, or with no operation chosen and the list not asked for the home.
export function NativeWorkspace(
	host: Native.H<never>,
	source: ScopeScreen,
	filter: BrowserParts,
	pose: DuoDisplayParts,
	scheme: Scheme,
	system: ExpoUi
) {
	const chart = Boolean.match(source.detail.state === 'ready', {
		onFalse: Function.constUndefined,
		onTrue: () => source.detail.chart
	})
	const flat = pose.display === 'inner' && !pose.halfOpen
	const selected = Boolean.match(source.inspecting, {
		onFalse: Option.none<TraceSpan>,
		onTrue: () => Array.findFirst(chart?.spans ?? [], span => spanKey(span) === chart?.active)
	})
	// With a span chosen on the open Duo the waterfall narrows into the list's column.
	const narrow = Option.isSome(selected) && pose.display === 'inner'
	const timeline = Option.match(Option.fromUndefinedOr(chart), {
		onNone: Array.empty,
		onSome: value => timelineOf(value.spans, value.duration, flat && !narrow)
	})
	const surface = {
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
	const ranges = Array.filter(source.detailToolbar, action => action.id === 'ranges')
	// With a run list the sidebar is the screen of an operation, the waterfall only a page beyond it.
	const runs = source.operationHeading !== undefined && source.depth > 0
	const compact = pose.display === 'cover'
	const screen = {
		...source,
		defaultId: Boolean.match(runs, {onFalse: () => source.defaultId, onTrue: () => source.activeTrace}),
		detailToolbar: Boolean.match(flat, {
			onFalse: () =>
				Array.map(source.detailToolbar, action => {
					if (action.id === 'ranges') return {...action, repeatsList: true}
					return action
				}),
			onTrue: () => Array.filter(source.detailToolbar, action => action.id !== 'ranges')
		}),
		selection: {
			...source.selection,
			id: Boolean.match(runs, {
				onFalse: () => source.selection.id,
				onTrue: () =>
					Boolean.match(compact && source.depth === 1, {
						onFalse: () => source.activeTrace ?? source.selection.id,
						onTrue: Function.constUndefined
					})
			})
		},
		toolbar: {...source.toolbar, actions: [...source.toolbar.actions, ...ranges]}
	}
	const ui: PhoneUi = {
		...nativeComponents<never>({hue: hues.scope, scheme}),
		button: (_host, options) =>
			options
				.press(system.Button<never>(), 'buttonPress')
				.key(options.key ?? options.label)
				.prop('label', options.label)
				.prop(
					'buttonRole',
					Boolean.match(options.destructive === true, {
						onFalse: Function.constUndefined,
						onTrue: Function.constant('destructive')
					})
				)
				.prop('modifiers', [
					{$type: 'buttonStyle', style: 'glass'},
					{$type: 'disabled', disabled: options.disabled === true},
					{$type: 'accessibilityLabel', label: options.description ?? options.label},
					neutralTint
				])
	}
	const problem = shellProblem<Native.H<never>, PhoneLeaf, View.Content<never>>(host, ui, screen)
	if (problem !== undefined) return problem
	if (Option.isSome(screen.failure)) {
		return problemScreen<Native.H<never>, PhoneLeaf, View.Content<never>>(host, ui, {
			retry: screen.retry,
			text: 'Couldn’t load operations'
		})
	}
	if (source.selection.id === undefined && !source.listed) return ScopeBoard(host, {scheme, screen: source, system})
	const query = String.toLowerCase(String.trim(filter.value))
	const operations = Array.filter(screen.operations, row => String.includes(String.toLowerCase(row.item.title), query))
	const quiet =
		!filter.logs &&
		!screen.loading &&
		screen.outOfDate === undefined &&
		screen.detail.state === 'empty' &&
		Array.isReadonlyArrayEmpty(screen.operations)
	const empty = ui.empty(host, {
		line: Boolean.match(quiet || query === '', {
			onFalse: Function.constant('No matching operations'),
			onTrue: () => directoryEmptyLine(screen)
		}),
		mark: MARKS.scope
	})
	const options: PhoneList = {
		defaultId: screen.defaultId,
		detail: Boolean.match(quiet || (filter.logs && source.selection.id === undefined), {
			onFalse: () => ({
				content: waterfallView(host, screen, ui, surface),
				rail: {
					at: 2560,
					content: fieldsView(screen, surface),
					empty: Boolean.match(screen.detail.state === 'loading', {
						onFalse: () => ui.notice(host, 'No span fields'),
						onTrue: Function.constUndefined
					}),
					label: 'Span fields',
					primaryLabel: 'Waterfall'
				},
				state: {state: 'ready'} as const,
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			}),
			onTrue: Function.constUndefined
		}),
		list: {
			empty,
			leading: ui.image(host, {pixel: true, size: 22, source: MARKS.scope}),
			// A failed refresh takes the place of the empty view.
			rows: Boolean.match(Array.isReadonlyArrayEmpty(screen.operations) && screen.outOfDate !== undefined, {
				onFalse: () => (activeId: Selection['id']) => {
					if (runs) return runsSection(host, ui, screen, activeId)
					if (filter.logs) return logResults(host, ui, surface, screen, query)
					if (Array.isReadonlyArrayEmpty(operations)) return empty
					return operationSection(host, ui, surface, screen, operations, activeId)
				},
				onTrue: Function.constUndefined
			}),
			state: Boolean.match(screen.loading, {
				onFalse: () =>
					Option.match(Option.fromUndefinedOr(screen.outOfDate), {
						onNone: () => ({state: 'ready'}),
						onSome: text => ({retry: screen.retry, state: 'stale', text})
					}),
				onTrue: () => ({state: 'loading'})
			}),
			title: Boolean.match(runs, {onFalse: Function.constant('Scope'), onTrue: Function.constant('')}),
			toolbar: screen.toolbar,
			top: Boolean.match(runs, {
				onFalse: () => directoryTop(surface, screen),
				onTrue: () => runsHeading(surface, screen)
			})
		},
		search: Boolean.match(runs, {onFalse: () => filter, onTrue: Function.constUndefined}),
		selection: screen.selection,
		sheet: pipe(
			Option.fromUndefinedOr(filter.inspected),
			Option.map(item => logSheet(host, ui, surface, item)),
			Option.getOrUndefined
		)
	}
	return DuoList(host, screen, options, surface)
}
