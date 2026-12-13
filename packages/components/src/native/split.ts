import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate} from 'effect'

import {Beside} from './beside.ts'
import {Modifier, SECONDARY} from './modifiers.ts'
import type {WriteFeedback} from './modifiers.ts'
import {signOutOf, withProfile, withoutAccount} from './navigation.ts'
import type {Leaf} from './pane.ts'
import {loadingView, unavailable} from './states.ts'
import {packageView} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import {toolbarControl} from './toolbar-control.ts'

import {checkedActions} from '#src/shared/model.ts'
import type {Press, ToolbarOptions} from '#src/shared/model.ts'
import type {PaneRead} from '#src/shared/panes.ts'

// One column of the split: its title, its toolbar, and its read state or content.
export type ColumnOptions<M> = {
	// The column's one floating control at the bottom centre, over its rows, such as a pass's ticket or a status while something is read.
	readonly bottom?: Leaf<M> | undefined
	// The column's rows, told whether the detail stands beside the list, so the list can select the item the detail shows.
	readonly content: (layout: {readonly beside: boolean}) => Leaf<M>
	// A detail titled large, as a list is, when its title names all its rows, such as a series over its chapters.
	readonly large?: boolean | undefined
	// What the column lists, such as `Notes`: a failed read is then titled “Couldn’t Load Notes”, its problem the cause under it. Without one, the problem is the title.
	readonly noun?: string | undefined
	readonly read: PaneRead
	// A line under the title, such as a key's masked value or the list's count.
	readonly subtitle?: string | undefined
	// A list that counts its rows under its large title keeps that line while its first read loads, so the title does not grow when the count lands.
	readonly subtitled?: boolean | undefined
	readonly title: string
	readonly toolbar?: ToolbarOptions | undefined
	// What the column draws while its read loads, when it has more than rows to wait for: its search, static rows and what it already holds, with progress only where data is still on its way. The same list as its content, so search keeps the keyboard when the read lands.
	readonly waiting?: ((layout: {readonly beside: boolean}) => Leaf<M>) | undefined
}

// Each completed write as one haptic: `count` grows by one per write, `feedback` says how the last one ended.
export type Writes = {readonly count: number; readonly feedback: WriteFeedback}

function column<M>(
	ui: SwiftUI,
	pane: ColumnOptions<M>,
	place: {
		readonly beside: boolean
		readonly extra?: Option.Option<ToolbarOptions> | undefined
		readonly large: boolean
		readonly profile: Option.Option<Leaf<M>>
		readonly retry: Press
	}
) {
	// A failed read takes precedence over loading and empty content; a loading one without its own waiting view waits for its first result.
	const content = Option.match(pane.read.problem, {
		onNone: () => {
			if (!pane.read.loading) return pane.content({beside: place.beside})
			return pane.waiting === undefined ? loadingView<M>(ui) : pane.waiting({beside: place.beside})
		},
		onSome: problem =>
			unavailable<M>(ui, {
				...(pane.noun === undefined ? {title: problem} : {cause: problem, title: `Couldn’t Load ${pane.noun}`}),
				retry: pane.read.retry ? place.retry : undefined,
				symbol: 'exclamationmark.triangle'
			})
	})
	const toolbar = withoutAccount(Option.fromUndefinedOr(pane.toolbar))
	const extra = place.extra ?? Option.none()
	const subtitle = Option.orElse(Option.fromUndefinedOr(pane.subtitle), () =>
		Option.liftPredicate(' ', () => place.beside || (pane.subtitled === true && pane.read.loading))
	)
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
	const bottom = Option.liftPredicate(
		pane.bottom,
		(found): found is Leaf<M> => Predicate.isNotNullish(found) && found !== false
	)
	// Keep the same parent around a live list while its profile and actions arrive.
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
												Modifier.cases.minimumScaleFactor.make({factor: 0.83}),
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
						Option.map(toolbar, found => ({found, prefix: 'main:'}))
					]),
					group =>
						Array.map(checkedActions(group.found.actions), action =>
							ui
								.Slot<M>()
								.key(`${group.prefix}${action.id}`)
								.prop('name', 'item')
								.prop('extraProps', {
									placement: action.placement ?? 'topBarTrailing',
									visibilityPriority: action.placement === 'primaryAction' ? 'high' : 'automatic'
								})
								.children(toolbarControl<M>(ui, action, group.found.choose, {neutral: true}))
						)
				),
				...Option.toArray(
					Option.map(bottom, control =>
						ui.Slot<M>().key('bottom').prop('name', 'item').prop('extraProps', {placement: 'status'}).children(control)
					)
				),
				...Option.toArray(
					Option.map(place.profile, avatar =>
						ui
							.Slot<M>()
							.key('profile')
							.prop('name', 'item')
							.prop('extraProps', {
								placement:
									place.beside && place.extra === undefined && Option.isSome(toolbar)
										? 'topBarLeading'
										: 'topBarTrailing',
								visibilityPriority: 'high'
							})
							.children(avatar)
					)
				)
			)
	)
}

// The system's split in Swift, its first child the list and its second the detail.
const split = packageView<{beside: boolean}>('PaneSplitView', {})

// One SwiftUI tree for the whole screen: the system's split view, the list beside its detail when there is room and the detail pushed over the list when there is not. The split owns its columns, scroll, search, rotation and the fold; the screen gives only what each column shows and how its writes ended.
export function splitPane<M>(
	h: Native.H<M>,
	ui: SwiftUI,
	options: {
		readonly detail: ColumnOptions<M>
		readonly list: ColumnOptions<M>
		readonly presentation?: Leaf<M> | undefined
		readonly retry: Press
		readonly writes?: Writes | undefined
	}
) {
	const signOut = signOutOf(Option.fromUndefinedOr(options.list.toolbar))
	const listActions = withoutAccount(Option.fromUndefinedOr(options.list.toolbar))
	return withProfile<M>(h, ui, signOut, avatar => {
		const profile = Option.liftPredicate(
			avatar,
			(found): found is Leaf<M> => Predicate.isNotNullish(found) && found !== false
		)
		return Beside(h, {
			key: 'beside',
			view: beside => {
				// Only landscape has a side rail. In portrait leave the account with the list so it cannot displace the detail title.
				const listColumn = column(ui, beside.rail ? {...options.list, toolbar: undefined} : options.list, {
					beside: beside.beside,
					large: !beside.beside,
					profile: beside.rail ? Option.none() : profile,
					retry: options.retry
				})
				const detailColumn = column(ui, options.detail, {
					beside: beside.beside,
					extra: beside.rail ? listActions : Option.none(),
					large: !beside.beside && options.detail.large === true,
					profile: beside.rail ? profile : Option.none(),
					retry: options.retry
				})
				return ui
					.Host<M>()
					.key('pane')
					.style({flex: 1})
					.children(
						split<M>()
							.prop('beside', beside.beside)
							.children(
								ui
									.Group<M>()
									.key('list')
									.prop('modifiers', [
										Modifier.cases.navigationSplitViewColumnWidth.make({ideal: 320, max: 400, min: 280}),
										// The list stays in the hierarchy folded or open, so it plays each write's haptic.
										...Option.toArray(
											Option.map(Option.fromUndefinedOr(options.writes), writes =>
												Modifier.cases.writeHaptic.make(writes)
											)
										)
									])
									.children(listColumn),
								ui.Group<M>().key('detail').children(detailColumn)
							),
						options.presentation
					)
			}
		})
	})
}
