import type {Native} from '@effect/ui-native'

import {Array, Function, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {Beside} from './beside.ts'
import {Modifier, SECONDARY} from './modifiers.ts'
import type {WriteFeedback} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import {PLAIN_PLACEHOLDER, loadingView, unavailable} from './states.ts'
import type {PlaceholderOptions} from './states.ts'
import {neutralTint, packageView} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import {toolbarControl} from './toolbar-control.ts'
import {encodeUndo, undoEvent, undoPressed} from './undo.ts'

import {listTitle} from '#src/shared/format.ts'
import {Profile, checkedActions} from '#src/shared/model.ts'
import type {Press, SignedIn, ToolbarOptions} from '#src/shared/model.ts'
import {PaneRead, paneProblem} from '#src/shared/panes.ts'
import {pickMenu, rangeMenu} from '#src/shared/range.ts'
import type {PickOptions, RangeOptions} from '#src/shared/range.ts'
import {NO_LINE, STATE_SYMBOLS} from '#src/shared/sections.ts'
import type {Section, SectionLine} from '#src/shared/sections.ts'
import type {UndoOptions} from '#src/shared/undo.ts'

export type ColumnLayout = {readonly beside: boolean}

// One column of the split: its title, its toolbar, and its read state or content.
export type ColumnOptions<M> = {
	// An extra toolbar item, such as a ticket or the status of an import.
	readonly accessory?: Leaf<M> | undefined
	// Something opened in the column's place, such as a leg's document: its leading glass button goes back to what the column showed, named by it, in place of the system's Back.
	readonly back?: {readonly label: string; readonly press: Press} | undefined
	// The column's rows, told whether the detail stands beside the list, so the list can select the item the detail shows.
	readonly content: (layout: ColumnLayout) => Leaf<M>
	readonly notice?: string | undefined
	// What the page narrows to, beside its range, such as one app's logs.
	readonly pick?: PickOptions | undefined
	// What the column shows under whose account, such as `github:5:chapters:one-piece`. A split mounted in this one's place, such as after OPM's reader, resumes the column only at the same place; a title can repeat across items and accounts. Without one, the column opens at its top.
	readonly place?: string | undefined
	// The shape of the list its first read will fill, such as inset groups of rows without figures, so the placeholder is the list that lands. Without it, a plain list of rows ending on a figure.
	readonly placeholder?: PlaceholderOptions | undefined
	// The page's one range menu under its title, after its views, such as `30d`: every figure on the page reads that span.
	readonly range?: RangeOptions | undefined
	readonly read: PaneRead
	// A line under the title, such as a key's masked value or the list's count.
	readonly subtitle?: string | undefined
	// A list whose line under its large title comes and goes, such as its count or how current it is, keeps the line's room in every state, so the rows never move when it lands or leaves.
	readonly subtitled?: boolean | undefined
	// The column's name, large over its rows folded and open; a detail's names what it shows, such as a leg's route. Empty, the column has no title.
	readonly title: string
	readonly toolbar?: ToolbarOptions | undefined
	// The views of what the column shows, as a segmented switch under its title, such as an app's Runs · Logs · Metrics, as the web's segmented filters at a list's head: one tap shows another, heard by `choose` with its id.
	readonly views?: ViewsOptions | undefined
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
	place: {readonly beside: boolean; readonly extra?: Option.Option<ToolbarOptions> | undefined; readonly retry: Press}
) {
	const content = Option.match(paneProblem(pane.read), {
		onNone: () => {
			if (PaneRead.is('Ready')(pane.read)) return pane.content({beside: place.beside})
			return Predicate.isUndefined(pane.waiting)
				? loadingView<M>(ui, pane.placeholder ?? PLAIN_PLACEHOLDER)
				: pane.waiting({beside: place.beside})
		},
		onSome: problem =>
			unavailable<M>(ui, {
				cause: problem.cause,
				retry: problem.retry ? place.retry : undefined,
				symbol: STATE_SYMBOLS.failed,
				title: problem.title
			})
	})
	const toolbar = Option.fromUndefinedOr(pane.toolbar)
	const extra = place.extra ?? Option.none()
	const large = String.isNonEmpty(pane.title)
	// A column that reserves its line keeps it in every state, so a line that comes and goes, such as `4 reading` or `Updated 06:10`, never moves the rows under the title.
	const heading = pipe(
		Option.fromUndefinedOr(pane.subtitle),
		Option.filter(String.isNonEmpty),
		Option.orElse(() => Option.liftPredicate(' ', () => pane.subtitled === true)),
		Option.filter(() => large)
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
				Option.map(Option.fromUndefinedOr(pane.range), range =>
					toolbarItem<M>('range', {placement: 'range', prominent: false}).children(
						ui
							.Stack<M>()
							.prop('modifiers', [
								Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
							])
							.children(
								...Option.toArray(
									Option.map(Option.fromUndefinedOr(pane.pick), pick =>
										toolbarControl<M>(ui, pickMenu(pick), pick.choose, {neutral: true})
									)
								),
								toolbarControl<M>(ui, rangeMenu(range), range.choose, {neutral: true})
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
							placement: action.primary ? 'primaryAction' : 'topBarTrailing',
							prominent: action.primary
						}).children(toolbarControl<M>(ui, action, group.found.choose, {neutral: true}))
					)
			),
			...Option.toArray(
				Option.map(accessory, control =>
					toolbarItem<M>('accessory', {placement: 'topBarTrailing', prominent: false}).children(control)
				)
			)
		)
}

// A segmented switch's choices under a column's title, such as an app's Runs · Logs · Metrics: one tap shows another, heard by `choose` with its id.
export type ViewsOptions = {
	readonly choose: ToolbarOptions['choose']
	readonly items: readonly {readonly id: string; readonly label: string}[]
	readonly selected: string
}

// The app's sections, from its `SECTIONS`, in the system's tab bar, folded or open, each with its live line; one section or none draws no bar. `choose` hears the section chosen by its id.
export type SectionsOptions = {
	readonly choose: ToolbarOptions['choose']
	readonly items: readonly (Section & {readonly line: SectionLine})[]
	readonly selected: string
}
type PaneSectionEncoded = {
	readonly id: string
	readonly label: string
	readonly summary: string
	readonly symbol: string
}

// An app's sections as its tab bar lists them: the one shown, how a choice reaches the screen, and what each says now.
export function sectionsOf<Id extends string>(
	list: readonly Section<Id>[],
	options: {
		readonly choose: ToolbarOptions['choose']
		readonly line?: ((id: Id) => SectionLine) | undefined
		readonly selected: Id
	}
) {
	return {
		choose: options.choose,
		items: Array.map(list, section => ({
			...section,
			line: Predicate.isUndefined(options.line) ? NO_LINE : options.line(section.id)
		})),
		selected: options.selected
	} satisfies SectionsOptions
}

// The account behind the bar's pinned Account button at the window's top-trailing corner: the screen's `accountSignOut`.
export type AccountOptions = {
	readonly account: Option.Option<SignedIn>
	readonly pending: boolean
	readonly press: Press
}

// The bar's search, at its trailing end: the button grows into the field in place and searches every section. Each edit reaches `input` as a `searchText` event with its `value`; the query stays until it is cleared.
export type BottomSearch = {readonly input: Press; readonly prompt: string; readonly query: string}

// The system's split in Swift, its first child the list and its second the detail.
const split = packageView<{
	readonly accent: string
	readonly accountAvatar: string
	readonly accountInitial: string
	readonly accountName: string
	readonly compactDetail: boolean
	readonly detailPlace: string
	readonly listPlace: string
	readonly listWidth: number
	readonly prompt: string
	readonly query: string
	readonly scopedSearch: boolean
	readonly search: boolean
	readonly section: string
	readonly sections: readonly PaneSectionEncoded[]
	readonly signingOut: boolean
	readonly signsOut: boolean
	readonly single: boolean
	readonly undo: string
}>('PaneSplitView', {
	topSearchText: (node, payload: unknown, host) => host.fire(node, 'searchText', payload),
	topSection: (node, payload: unknown, host) => host.fire(node, 'section', payload),
	topSignOut: (node, payload: unknown, host) => host.fire(node, 'signOut', payload),
	topUndo: undoPressed
})

// What the Swift split is given, each option with its default.
function splitProps(options: {
	readonly accent?: string | undefined
	readonly account?: AccountOptions | undefined
	readonly compactDetail?: boolean
	readonly detail: Pick<ColumnOptions<never>, 'place'>
	readonly list: Pick<ColumnOptions<never>, 'place'>
	readonly listWidth?: number
	readonly scopedSearch?: boolean
	readonly search?: BottomSearch | undefined
	readonly sections: SectionsOptions
	readonly single?: boolean
}) {
	const profile = pipe(
		Option.fromUndefinedOr(options.account),
		Option.flatMap(Struct.get('account')),
		Option.flatMap(Struct.get('profile'))
	)
	return {
		accent: options.accent ?? '',
		// The account's GitHub picture in the bar's Account circle, its initial where it has none or offline.
		accountAvatar: pipe(profile, Option.flatMap(Struct.get('avatar')), Option.getOrElse(Function.constant(''))),
		accountInitial: Option.match(profile, {onNone: Function.constant(''), onSome: Profile.initial}),
		accountName: Option.match(profile, {onNone: Function.constant(''), onSome: Struct.get('name')}),
		compactDetail: options.compactDetail === true,
		detailPlace: options.detail.place ?? '',
		listPlace: options.list.place ?? '',
		listWidth: options.listWidth ?? 300,
		prompt: options.search?.prompt ?? '',
		query: options.search?.query ?? '',
		scopedSearch: options.scopedSearch === true,
		search: Predicate.isNotUndefined(options.search),
		section: options.sections.selected,
		sections: Array.map(options.sections.items, item => ({
			id: item.id,
			label: item.label,
			summary: Option.getOrElse(item.line.summary, Function.constant('')),
			symbol: item.symbol
		})),
		signingOut: options.account?.pending === true,
		signsOut: pipe(
			Option.fromUndefinedOr(options.account),
			Option.flatMap(Struct.get('account')),
			Option.exists(Struct.get('signOut'))
		),
		single: options.single === true
	}
}

// One SwiftUI tree for the whole screen: the system's split view, the list beside its detail when there is room and the detail pushed over the list when there is not. The split owns its columns, scroll, search, rotation and the fold, and anchors each list across changes in orientation; the screen gives only what each column shows and how its writes ended.
export function splitPane<M>(
	h: Native.H<M>,
	ui: SwiftUI,
	options: {
		// The app's muted tint, such as `APP_TINTS.trips.dark`: only the section shown and alerts take it.
		readonly accent?: string | undefined
		// The signed-in account, behind the pinned Account button; an app nobody signs in to, such as Portfolio, has none.
		readonly account?: AccountOptions | undefined
		// A fixed sidebar, such as Portfolio's rail, gives way to the detail alone when folded.
		readonly compactDetail?: boolean
		readonly detail: ColumnOptions<M>
		readonly list: ColumnOptions<M>
		readonly listWidth?: number
		readonly presentation?: Leaf<M> | undefined
		readonly retry: Press
		readonly scopedSearch?: boolean
		readonly search?: BottomSearch | undefined
		readonly sections: SectionsOptions
		readonly single?: boolean
		// What the last delete took away, over the foot of the page while it can come back.
		readonly undo?: UndoOptions | undefined
		readonly writes?: Writes | undefined
	}
) {
	return Beside(h, {
		key: 'beside',
		view: beside => {
			// Only landscape has a side rail, where the list's actions join the detail's bar.
			const rail = (beside.rail && options.single !== true) || (!beside.beside && options.compactDetail === true)
			// While the search holds a query the list shows what it found, titled Results in every app.
			const list = String.isEmpty(options.list.title)
				? options.list
				: {...options.list, title: listTitle(options.list.title, options.search?.query ?? '')}
			const listColumn = column(ui, rail ? {...list, toolbar: undefined} : list, {
				beside: beside.beside,
				retry: options.retry
			})
			const detailColumn = column(
				ui,
				beside.beside ? options.detail : {...options.detail, notice: options.detail.notice ?? list.notice},
				{
					beside: beside.beside,
					extra: rail ? Option.fromUndefinedOr(options.list.toolbar) : Option.none(),
					retry: options.retry
				}
			)
			const props = splitProps(options)
			const pane = split<M>()
				.prop('accent', props.accent)
				.prop('scopedSearch', props.scopedSearch)
				.prop('sections', props.sections)
				.prop('section', props.section)
				.prop('accountName', props.accountName)
				.prop('accountAvatar', props.accountAvatar)
				.prop('accountInitial', props.accountInitial)
				.prop('signsOut', props.signsOut)
				.prop('signingOut', props.signingOut)
				.prop('search', props.search)
				.prop('query', props.query)
				.prop('prompt', props.prompt)
				.prop('compactDetail', props.compactDetail)
				.prop('single', props.single)
				.prop('undo', encodeUndo(options))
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
			// The split hears a section chosen in its tab bar, by its id, Undo, Sign out, and each edit of the bar's search.
			const sectioned = options.sections.choose(pane, 'section', payload =>
				Option.map(
					Schema.decodeUnknownOption(Schema.Struct({section: Schema.NonEmptyString}))(payload),
					Struct.get('section')
				)
			)
			const offered = Predicate.isUndefined(options.undo)
				? sectioned
				: options.undo.undo(sectioned, undoEvent(options.undo.attempt))
			const chosen = Predicate.isUndefined(options.account) ? offered : options.account.press(offered, 'signOut')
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
}
