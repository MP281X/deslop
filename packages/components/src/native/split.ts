import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {Beside} from './beside.ts'
import {Modifier, SECONDARY} from './modifiers.ts'
import type {WriteFeedback} from './modifiers.ts'
import {signOutOf, withProfile, withoutAccount} from './navigation.ts'
import type {Leaf} from './pane.ts'
import {loadingView, unavailable} from './states.ts'
import {neutralTint, packageView} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import {toolbarControl} from './toolbar-control.ts'

import {checkedActions} from '#src/shared/model.ts'
import type {Press, SFSymbol, ToolbarOptions} from '#src/shared/model.ts'
import {PaneRead} from '#src/shared/panes.ts'

export type ColumnLayout = {readonly beside: boolean}

// One column of the split: its title, its toolbar, and its read state or content.
export type ColumnOptions<M> = {
	// An extra toolbar item, such as a ticket or the status of an import.
	readonly accessory?: Leaf<M> | undefined
	// Something opened in the column's place, such as a leg's document: its leading glass button goes back to what the column showed, named by it, in place of the system's Back.
	readonly back?: {readonly label: string; readonly press: Press} | undefined
	// The column's rows, told whether the detail stands beside the list, so the list can select the item the detail shows.
	readonly content: (layout: ColumnLayout) => Leaf<M>
	// What the column lists, such as `notes`: a failed read is then titled “Couldn’t load notes”, its problem the cause under it. Without one, the problem is the title.
	readonly notice?: string | undefined
	readonly noun?: string | undefined
	// What the column shows under whose account, such as `github:5:chapters:one-piece`. A split mounted in this one's place, such as after OPM's reader, resumes the column only at the same place; a title can repeat across items and accounts. Without one, the column opens at its top.
	readonly place?: string | undefined
	readonly read: PaneRead
	// A line under the title, such as a key's masked value or the list's count.
	readonly subtitle?: string | undefined
	// A list that counts its rows under its large title keeps that line while its first read loads, so the title does not grow when the count lands.
	readonly subtitled?: boolean | undefined
	// The column's name, large over its rows folded and open; a detail's names what it shows, such as a leg's route. Empty, the column has no title.
	readonly title: string
	readonly toolbar?: ToolbarOptions | undefined
	// The views of what the column shows, as a segmented switch under its title, such as an app's Runs · Logs · Metrics, as the web's segmented filters at a list's head: one tap shows another, heard by `choose` with its id.
	readonly views?: TabsOptions | undefined
	// What the column draws while its read loads, when it has more than rows to wait for: its search, static rows and what it already holds, with progress only where data is still on its way. The same list as its content, so search keeps the keyboard when the read lands.
	readonly waiting?: ((layout: ColumnLayout) => Leaf<M>) | undefined
}

// Where a column's toolbar item sits.
export type ToolbarPlacement = typeof ToolbarPlacement.Type
export const ToolbarPlacement = Schema.Literals([
	'compactPrincipal',
	'largeSubtitle',
	'primaryAction',
	'principal',
	'range',
	'topBarLeading',
	'topBarTrailing'
])

// A column's props as Swift reads them: its title and whether the title is large.
type PaneColumnEncoded = {
	readonly hidesBack: boolean
	readonly large: boolean
	readonly notice: string
	readonly title: string
}
type PaneToolbarItemEncoded = {readonly placement: ToolbarPlacement; readonly prominent: boolean}

// A column in Swift: its content under its title and toolbar items, built the same way whatever they are, so a fold, a rotation or an action arriving never rebuilds the list under it.
const paneColumn = packageView<PaneColumnEncoded>('PaneColumnView', {})
const paneToolbarItem = packageView<PaneToolbarItemEncoded>('PaneToolbarItemView', {})

// The column reads an item's placement when it lays out its bar, so the key carries it: an item that moves is a new item.
function toolbarItem<M>(id: string, item: PaneToolbarItemEncoded) {
	return paneToolbarItem<M>()
		.key(`${item.placement}:${id}`)
		.prop('placement', item.placement)
		.prop('prominent', item.prominent)
}

// Each completed write as one haptic: `count` grows by one per write, `feedback` says how the last one ended.
export type Writes = {readonly count: number; readonly feedback: WriteFeedback}

function column<M>(
	ui: SwiftUI,
	pane: ColumnOptions<M>,
	place: {
		readonly beside: boolean
		readonly extra?: Option.Option<ToolbarOptions> | undefined
		readonly profile: Option.Option<Leaf<M>>
		readonly retry: Press
	}
) {
	const content = PaneRead.match(pane.read, {
		Failed: failed =>
			unavailable<M>(ui, {
				...(Predicate.isUndefined(pane.noun)
					? {title: failed.message}
					: {cause: failed.message, title: `Couldn’t load ${pane.noun}`}),
				retry: failed.retry ? place.retry : undefined,
				symbol: 'exclamationmark.triangle'
			}),
		Loading: () => (Predicate.isUndefined(pane.waiting) ? loadingView<M>(ui) : pane.waiting({beside: place.beside})),
		Ready: () => pane.content({beside: place.beside})
	})
	const toolbar = withoutAccount(Option.fromUndefinedOr(pane.toolbar))
	const extra = place.extra ?? Option.none()
	const large = String.isNonEmpty(pane.title)
	const heading = pipe(
		Option.fromUndefinedOr(pane.subtitle),
		Option.orElse(() => Option.liftPredicate(' ', () => pane.subtitled === true && PaneRead.is('Loading')(pane.read))),
		Option.filter(line => large && String.isNonEmpty(line))
	)
	const accessory = Option.liftPredicate(
		pane.accessory,
		(found): found is Leaf<M> => Predicate.isNotNullish(found) && found !== false
	)
	return paneColumn<M>()
		.prop('title', pane.title)
		.prop('notice', pane.notice ?? '')
		.prop('large', large)
		.prop('hidesBack', Predicate.isNotUndefined(pane.back))
		.children(
			// SwiftUI needs a view to host the rail even before a detail is selected.
			Predicate.isNullish(content) || content === false ? ui.Spacer<M>() : content,
			...Option.toArray(
				Option.map(heading, line =>
					// Under the large title, leading as the title is. The system's navigationSubtitle would also draw it centred in the collapsed bar.
					toolbarItem<M>('subtitle', {placement: 'largeSubtitle', prominent: false}).children(
						ui
							.Text<M>()
							.prop('text', line)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
								SECONDARY,
								Modifier.cases.lineLimit.make({limit: 1}),
								Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
							])
					)
				)
			),
			...Option.toArray(
				Option.map(Option.fromUndefinedOr(pane.views), views =>
					toolbarItem<M>('views', {placement: 'range', prominent: false}).children(
						views.choose(
							ui
								.Picker<M>()
								.prop('label', 'Views')
								.prop('selection', views.selected)
								.prop('modifiers', [Modifier.cases.pickerStyle.make({style: 'segmented'})])
								.children(
									ui
										.Slot<M>()
										.prop('name', 'content')
										.children(
											...Array.map(views.items, item =>
												ui
													.Text<M>()
													.key(item.id)
													.prop('text', item.label)
													.prop('modifiers', [Modifier.cases.tag.make({tag: item.id})])
											)
										)
								),
							'selectionChange',
							payload =>
								Option.map(
									Schema.decodeUnknownOption(Schema.Struct({selection: Schema.NonEmptyString}))(payload),
									Struct.get('selection')
								)
						)
					)
				)
			),
			...Option.toArray(
				Option.map(Option.fromUndefinedOr(pane.back), back =>
					toolbarItem<M>('back', {placement: 'topBarLeading', prominent: true}).children(
						back.press(
							ui
								.Button<M>()
								.prop('label', back.label)
								.prop('systemImage', 'chevron.backward')
								.prop('modifiers', [neutralTint, Modifier.cases.lineLimit.make({limit: 1})]),
							'buttonPress'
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
						toolbarItem<M>(`${group.prefix}${action.id}`, {
							placement: action.primary && Option.isNone(place.profile) ? 'primaryAction' : 'topBarTrailing',
							prominent: action.primary
						}).children(toolbarControl<M>(ui, action, group.found.choose, {neutral: true}))
					)
			),
			...Option.toArray(
				Option.map(accessory, control =>
					toolbarItem<M>('accessory', {placement: 'topBarTrailing', prominent: false}).children(control)
				)
			),
			...Option.toArray(
				Option.map(place.profile, avatar =>
					// The list's actions take the trailing edge, so its account leads, folded or open. One placement keeps one item across a fold: a moved item is a new one, and the system can drop it from the bar.
					toolbarItem<M>('profile', {
						placement:
							Predicate.isUndefined(place.extra) && Option.isSome(toolbar) ? 'topBarLeading' : 'topBarTrailing',
						prominent: true
					}).children(avatar)
				)
			)
		)
}

// One page of an app's tab bar: its word, its SF Symbol and a count it waits on, such as sign-ins to approve.
export type TabOptions = {
	readonly badge?: number
	readonly id: string
	readonly label: string
	readonly symbol: SFSymbol
}
type PaneTabEncoded = {readonly badge: number; readonly id: string; readonly label: string; readonly symbol: string}

// The app's pages as the tab bar at the foot of its list, folded or open: one tap switches page. `choose` hears the page chosen by its id, as a title menu's did.
export type TabsOptions = {
	readonly choose: ToolbarOptions['choose']
	readonly items: readonly TabOptions[]
	readonly selected: string
}

// The bar's search tab: its field takes the bar's place and searches the page shown. Each edit reaches `input` as a `searchText` event with its `value`; leaving the tab clears the query.
export type TabSearch = {readonly input: Press; readonly prompt: string; readonly query: string}

// The system's split in Swift, its first child the list and its second the detail.
const split = packageView<{
	readonly compactDetail: boolean
	readonly detailPlace: string
	readonly listPlace: string
	readonly listWidth: number
	readonly prompt: string
	readonly query: string
	readonly scopedSearch: boolean
	readonly search: boolean
	readonly single: boolean
	readonly tab: string
	readonly tabs: readonly PaneTabEncoded[]
}>('PaneSplitView', {
	topSearchText: (node, payload: unknown, host) => host.fire(node, 'searchText', payload),
	topTab: (node, payload: unknown, host) => host.fire(node, 'tab', payload)
})

// What the Swift split is given, each option with its default.
function splitProps(options: {
	readonly compactDetail?: boolean
	readonly detail: Pick<ColumnOptions<never>, 'place'>
	readonly list: Pick<ColumnOptions<never>, 'place'>
	readonly listWidth?: number
	readonly scopedSearch?: boolean
	readonly search?: TabSearch | undefined
	readonly single?: boolean
	readonly tabs?: TabsOptions | undefined
}) {
	return {
		compactDetail: options.compactDetail === true,
		detailPlace: options.detail.place ?? '',
		listPlace: options.list.place ?? '',
		listWidth: options.listWidth ?? 300,
		prompt: options.search?.prompt ?? '',
		query: options.search?.query ?? '',
		scopedSearch: options.scopedSearch === true,
		search: Predicate.isNotUndefined(options.search),
		single: options.single === true,
		tab: options.tabs?.selected ?? '',
		tabs: Array.map(options.tabs?.items ?? [], item => ({
			badge: item.badge ?? 0,
			id: item.id,
			label: item.label,
			symbol: item.symbol
		}))
	}
}

// One SwiftUI tree for the whole screen: the system's split view, the list beside its detail when there is room and the detail pushed over the list when there is not. The split owns its columns, scroll, search, rotation and the fold, and anchors each list across changes in orientation; the screen gives only what each column shows and how its writes ended.
export function splitPane<M>(
	h: Native.H<M>,
	ui: SwiftUI,
	options: {
		// A fixed sidebar, such as Portfolio's rail, gives way to the detail alone when folded.
		readonly compactDetail?: boolean
		readonly detail: ColumnOptions<M>
		readonly list: ColumnOptions<M>
		readonly listWidth?: number
		readonly presentation?: Leaf<M> | undefined
		readonly retry: Press
		readonly scopedSearch?: boolean
		readonly search?: TabSearch | undefined
		readonly single?: boolean
		readonly tabs?: TabsOptions | undefined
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
				const rail = (beside.rail && options.single !== true) || (!beside.beside && options.compactDetail === true)
				const listColumn = column(ui, rail ? {...options.list, toolbar: undefined} : options.list, {
					beside: beside.beside,
					profile: rail ? Option.none() : profile,
					retry: options.retry
				})

				const detailColumn = column(
					ui,
					beside.beside ? options.detail : {...options.detail, notice: options.detail.notice ?? options.list.notice},
					{
						beside: beside.beside,
						extra: rail ? listActions : Option.none(),
						profile: rail ? profile : Option.none(),
						retry: options.retry
					}
				)
				const props = splitProps(options)
				const pane = split<M>()
					.prop('scopedSearch', props.scopedSearch)
					.prop('tabs', props.tabs)
					.prop('tab', props.tab)
					.prop('search', props.search)
					.prop('query', props.query)
					.prop('prompt', props.prompt)
					.prop('compactDetail', props.compactDetail)
					.prop('single', props.single)
					.prop('listPlace', props.listPlace)
					.prop('listWidth', props.listWidth)
					.prop('detailPlace', props.detailPlace)
					.children(
						ui
							.Group<M>()
							.key('list')
							.prop(
								'modifiers',
								// The list stays in the hierarchy folded or open, so it plays each write's haptic.
								Option.toArray(
									Option.map(Option.fromUndefinedOr(options.writes), writes => Modifier.cases.writeHaptic.make(writes))
								)
							)
							.children(listColumn),
						ui.Group<M>().key('detail').children(detailColumn)
					)
				// The split hears a page chosen in its tab bar, by its id, and each edit of the bar's search.
				const chosen = Option.match(Option.fromUndefinedOr(options.tabs), {
					onNone: () => pane,
					onSome: tabs =>
						tabs.choose(pane, 'tab', payload =>
							Option.map(
								Schema.decodeUnknownOption(Schema.Struct({tab: Schema.NonEmptyString}))(payload),
								Struct.get('tab')
							)
						)
				})
				return ui
					.Host<M>()
					.key('pane')
					.style({flex: 1})
					.children(
						Option.match(Option.fromUndefinedOr(options.search), {
							onNone: () => chosen,
							onSome: search => search.input(chosen, 'searchText')
						}),
						options.presentation
					)
			}
		})
	})
}
