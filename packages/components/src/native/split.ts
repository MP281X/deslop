import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate} from 'effect'

import {Beside} from './beside.ts'
import {Modifier} from './modifiers.ts'
import {signOutOf, withProfile, withoutAccount} from './navigation.ts'
import type {Leaf} from './pane.ts'
import {rangeLayout} from './range.ts'
import {packageView} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import {toolbarControl} from './toolbar-control.ts'

import type {Press, ToolbarOptions} from '#src/shared/model.ts'
import type {PaneRead} from '#src/shared/panes.ts'

const FILL = Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})
const SECONDARY = Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})

// One column of the split: its title, its toolbar, and its read state or content.
export type ColumnOptions<M> = {
	readonly content: () => Leaf<M>
	readonly read: PaneRead
	// A line under an inline title, such as a key's masked value.
	readonly subtitle?: string | undefined
	readonly title: string
	readonly toolbar?: ToolbarOptions | undefined
}

function column<M>(
	ui: SwiftUI,
	pane: ColumnOptions<M>,
	place: {
		readonly extra?: Option.Option<ToolbarOptions> | undefined
		readonly large: boolean
		readonly profile: Option.Option<Leaf<M>>
		readonly range: Option.Option<Native.NoTextInput<M>>
		readonly retry: Press
	}
) {
	// The pane's one state: a centred spinner, Apple's empty-state view with one Retry, or the content.
	const content = Option.match(pane.read.problem, {
		onNone: () =>
			pane.read.loading
				? ui.Column<M>().prop('modifiers', [FILL]).children(ui.Spacer<M>(), ui.Progress<M>(), ui.Spacer<M>())
				: pane.content(),
		onSome: problem =>
			ui
				.Unavailable<M>()
				.prop('title', problem)
				.prop('systemImage', 'exclamationmark.triangle')
				.prop('modifiers', [FILL])
				.children(
					pane.read.retry &&
						ui
							.Slot<M>()
							.prop('name', 'actions')
							.children(
								place.retry(
									ui
										.Button<M>()
										.prop('label', 'Retry')
										.prop('modifiers', [Modifier.cases.buttonStyle.make({style: 'glass'})]),
									'buttonPress'
								)
							)
				)
	})
	const toolbar = withoutAccount(Option.fromUndefinedOr(pane.toolbar))
	const extra = place.extra ?? Option.none()
	const actions = Option.match(toolbar, {onNone: Array.empty, onSome: found => found.actions})
	const extraActions = Option.match(extra, {onNone: Array.empty, onSome: found => found.actions})
	const subtitle = Option.fromUndefinedOr(pane.subtitle)
	const largeSubtitle = Option.filter(subtitle, () => place.large)
	const inlineSubtitle = Option.filter(subtitle, () => !place.large)
	const titledContent = ui
		.Group<M>()
		.prop('modifiers', [
			Modifier.cases.navigationTitle.make({title: pane.title}),
			...Option.toArray(Option.map(largeSubtitle, line => Modifier.cases.navigationSubtitle.make({subtitle: line}))),
			Modifier.cases.navigationBarTitleDisplayMode.make({displayMode: place.large ? 'large' : 'inline'})
		])
		.children(content)
	if (
		Option.isNone(place.profile) &&
		Option.isNone(place.range) &&
		Array.isReadonlyArrayEmpty(actions) &&
		Array.isReadonlyArrayEmpty(extraActions) &&
		Option.isNone(inlineSubtitle)
	) {
		return titledContent
	}
	return ui.Toolbar<M>().children(
		titledContent,
		ui
			.Slot<M>()
			.prop('name', 'content')
			.children(
				...Option.toArray(
					Option.map(inlineSubtitle, line =>
						ui
							.Slot<M>()
							.key('principal')
							.prop('name', 'item')
							.prop('extraProps', {placement: 'principal'})
							.children(
								ui
									.Column<M>()
									.prop('spacing', 0)
									.children(
										ui
											.Text<M>()
											.prop('text', pane.title)
											.prop('modifiers', [
												Modifier.cases.font.make({textStyle: Option.some('headline')}),
												Modifier.cases.lineLimit.make({limit: 1})
											]),
										ui
											.Text<M>()
											.prop('text', line)
											.prop('modifiers', [
												Modifier.cases.font.make({textStyle: Option.some('caption')}),
												SECONDARY,
												Modifier.cases.lineLimit.make({limit: 1})
											])
									)
							)
					)
				),
				...Array.flatMap(
					Array.getSomes([
						Option.map(extra, found => ({found, prefix: 'list:'})),
						Option.map(toolbar, found => ({found, prefix: ''}))
					]),
					group =>
						Array.map(group.found.actions, action =>
							ui
								.Slot<M>()
								.key(`${group.prefix}${action.id}`)
								.prop('name', 'item')
								.prop('extraProps', {
									placement: action.id === 'add' ? 'primaryAction' : 'topBarTrailing',
									visibilityPriority: action.id === 'add' ? 'high' : 'automatic'
								})
								.children(toolbarControl<M>(ui, action, group.found.choose, {neutral: true}))
						)
				),
				...Option.toArray(
					Option.map(place.range, control =>
						ui
							.Slot<M>()
							.key('range')
							.prop('name', 'item')
							.prop('extraProps', {placement: 'topBarTrailing', visibilityPriority: 'low'})
							.children(control)
					)
				),
				...Option.toArray(
					Option.map(place.profile, avatar =>
						ui
							.Slot<M>()
							.key('profile')
							.prop('name', 'item')
							.prop('extraProps', {placement: 'topBarTrailing', visibilityPriority: 'high'})
							.children(avatar)
					)
				)
			)
	)
}

// The system's split in Swift, its first child the list and its second the detail.
const split = packageView('PaneSplitView', {
	topBeside: (node, payload: unknown, host) => host.fire(node, 'beside', payload)
})

// One SwiftUI tree for the whole screen: the system's split view, the list beside its detail when there is room and the detail pushed over the list when there is not. The split owns its columns, scroll, search, rotation and the fold; the screen gives only what each column shows.
export function splitPane<M>(
	h: Native.H<M>,
	ui: SwiftUI,
	options: {readonly detail: ColumnOptions<M>; readonly list: ColumnOptions<M>; readonly retry: Press}
) {
	const signOut = signOutOf(Option.fromUndefinedOr(options.list.toolbar))
	const listActions = withoutAccount(Option.fromUndefinedOr(options.list.toolbar))
	return withProfile<M>(h, ui, signOut, avatar => {
		const profile = Option.liftPredicate(
			avatar,
			(found): found is Leaf<M> => Predicate.isNotNullish(found) && found !== false
		)
		return rangeLayout<M>(h, ui, range =>
			Beside(h, {
				key: 'beside',
				view: beside => {
					// App-level controls (Add, range, profile) move to the detail's toolbar (the Duo sidebar) when both columns show, so every app's list header stays identical beside the system sidebar toggle.
					const listColumn = column(ui, beside.beside ? {...options.list, toolbar: undefined} : options.list, {
						large: true,
						profile: beside.beside ? Option.none() : profile,
						range: beside.beside ? Option.none() : range,
						retry: options.retry
					})
					const detailColumn = column(ui, options.detail, {
						extra: beside.beside ? listActions : Option.none(),
						large: false,
						profile: beside.beside ? profile : Option.none(),
						range: beside.beside ? range : Option.none(),
						retry: options.retry
					})
					return ui
						.Host<M>()
						.key('pane')
						.style({flex: 1})
						.children(
							beside.arranged(split<M>()).children(
								ui
									.Group<M>()
									.key('list')
									.prop('modifiers', [
										Modifier.cases.navigationSplitViewColumnWidth.make({ideal: 320, max: 400, min: 280})
									])
									.children(listColumn),
								ui.Group<M>().key('detail').children(detailColumn)
							)
						)
				}
			})
		)
	})
}
