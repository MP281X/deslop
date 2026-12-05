import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {ListOptions, PaneLeaf, Selection} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import type {DuoDisplayParts} from '@deslop/components/native/duo'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {neutralTint} from '@deslop/components/native/expo-ui'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {clockOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {ScopeBoard} from '#activity/iphone.ts'
import {MARKS} from '#activity/screen.ts'
import {fieldsView, waterfallView} from '#detail/iphone.ts'
import {operationSection, picker, pickerSheet, traceSection} from '#directory/iphone.ts'
import {DuoList} from '#inspector/iphone.ts'
import {rangeLabel} from '#operations/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import {spanKey} from '#telemetry/contract.ts'
import type {TraceSpan} from '#telemetry/contract.ts'
import {timelineOf} from '#traces/screen.ts'
import type {TimelineRow} from '#traces/screen.ts'

export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type PhoneUi = Components<Native.H<never>, PhoneLeaf, View.Content<never>>

// What the iPhone draws from: the Duo's pose and what the timeline shows of the chosen trace.
export type Surface = {
	readonly filter: BrowserParts
	readonly flat: boolean
	readonly hideColdTrace: boolean
	readonly pose: DuoDisplayParts
	readonly scheme: Scheme
	readonly selected: Option.Option<TraceSpan>
	readonly system: ExpoUi
	readonly timeline: readonly TimelineRow[]
}

// The list options the Duo's list and detail draw from.
export type PhoneList = ListOptions<PhoneLeaf> & {readonly search: BrowserParts}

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
	const timeline = Option.match(Option.fromUndefinedOr(chart), {
		onNone: Array.empty,
		onSome: value => timelineOf(value.spans, value.duration, flat)
	})
	const selected = Boolean.match(source.inspecting, {
		onFalse: Option.none<TraceSpan>,
		onTrue: () => Array.findFirst(chart?.spans ?? [], span => spanKey(span) === chart?.active)
	})
	const surface = {
		filter,
		flat,
		hideColdTrace: source.hideInitialPlaceholder && !source.interactiveTrace,
		pose,
		scheme,
		selected,
		system,
		timeline
	} satisfies Surface
	const ranges = Array.filter(source.detailToolbar, action => action.id === 'ranges')
	const screen = {
		...source,
		detailToolbar: Boolean.match(flat, {
			onFalse: () =>
				Array.map(source.detailToolbar, action => {
					if (action.id === 'ranges') return {...action, repeatsList: true}
					return action
				}),
			onTrue: () => Array.filter(source.detailToolbar, action => action.id !== 'ranges')
		}),
		toolbar: {
			...source.toolbar,
			actions: Boolean.match(flat, {
				onFalse: () => [...source.toolbar.actions, ...ranges],
				onTrue: () => [
					...Array.map(TimeFrame.literals, frame => ({
						id: `range:${frame}`,
						label: frame,
						nativeText: frame,
						selected: frame === source.range
					})),
					...Array.filter(source.toolbar.actions, action => action.id !== 'ranges')
				]
			})
		}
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
	const range = rangeLabel(screen.range)
	const line = Option.match(Option.fromUndefinedOr(screen.directorySource), {
		onNone: () => `No operations in the ${range}`,
		onSome: name => `No traces for ${name} in the ${range}`
	})
	const empty = ui.empty(host, {
		line: Boolean.match(quiet || query === '', {
			onFalse: Function.constant('No matching operations'),
			onTrue: () => line
		}),
		mark: MARKS.scope
	})
	const options: PhoneList = {
		defaultId: screen.defaultId,
		detail: Boolean.match(quiet || (filter.logs && screen.selection.id === undefined), {
			onFalse: () => ({
				content: waterfallView(host, screen, ui, surface),
				rail: {
					at: 2560,
					content: fieldsView(host, screen, ui, scheme),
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
				onFalse: () => (activeId: Selection['id'], wide: boolean) => {
					if (filter.logs) {
						if (query === '') return ui.notice(host, 'Search log text')
						if (filter.failed) return ui.notice(host, 'Couldn’t search logs', screen.retry)
						if (filter.loading) return ui.skeleton(host)
						if (Array.isReadonlyArrayEmpty(filter.rows)) return ui.notice(host, 'No matching logs')
						return Array.map(filter.rows, row =>
							ui.row(host, {
								active: false,
								item: {
									id: `log:${row.id}`,
									line: pipe(
										[
											clockOf(row.time, 'millisecond'),
											row.level,
											Option.match(row.spanName, {
												onNone: () => row.operation,
												onSome: name => `${name} · ${row.operation}`
											})
										],
										Array.filter(String.isNonEmpty),
										Array.join(' · ')
									),
									title: row.message
								},
								select: (el, event) =>
									Option.match(row.trace, {
										onNone: () => filter.inspect(el, event, row),
										onSome: trace => screen.logTarget(el, event, trace, row.span)
									})
							})
						)
					}
					if (Array.isReadonlyArrayEmpty(operations)) return empty
					const section = operationSection(host, ui, surface, screen, operations, activeId)
					if (!wide || flat) return section
					const traces = traceSection(host, system, screen, ui, activeId !== undefined)
					if (traces === undefined) return section
					return [section, traces]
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
			title: 'Scope',
			toolbar: screen.toolbar,
			top: ui.view(host, {}, [
				...Boolean.match(flat, {onFalse: () => [picker(host, screen, ui)], onTrue: Array.empty}),
				ui.view(host, {style: {display: 'flex', flexDirection: 'row', gap: 8}}, [
					ui.button(host, {
						disabled: !filter.logs,
						label: 'Operations',
						press: (el, event) => filter.changeMode(el, event, false)
					}),
					ui.button(host, {
						disabled: filter.logs,
						label: 'Logs',
						press: (el, event) => filter.changeMode(el, event, true)
					})
				])
			])
		},
		search: filter,
		selection: screen.selection,
		sheet: Option.match(Option.fromUndefinedOr(filter.inspected), {
			onNone: () => pickerSheet(host, screen, ui),
			onSome: item => ({
				body: [ui.paragraph(host, item.message)],
				dismiss: (el, event) => filter.inspect(el, event),
				label: item.operation,
				open: true
			})
		})
	}
	return DuoList(host, screen, options, surface)
}
