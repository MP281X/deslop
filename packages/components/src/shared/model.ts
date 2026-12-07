import {Array, Function, Option, Predicate, Schema, String, pipe} from 'effect'

import type {ImageProps} from '@expo/ui/swift-ui'
import type {View} from 'effect/ui'

import type {RowData} from '#src/shared/row.ts'
import type {Hue, Tone} from '#src/shared/styles.ts'

export type Selection = {
	back: View.Part<string, [event: string]>
	id: Option.Option<string>
	select: View.Part<string, [event: string, id: string]>
}

// An event binding with its message arguments already given.
export type Press = Selection['back']

// An existing button or destination, using the same binding and availability as its visible control.
export type Destination = ButtonOptions & {id: string}

export type Status = Option.Option.Value<RowData['problem']>['status']
export type StatusTone = typeof StatusTone.Type
const StatusTone = Schema.Literals(['success', 'warning', 'error', 'info', 'identity'])
export type StatusPresentation = typeof StatusPresentation.Type
const StatusPresentation = Schema.Literals(['led', 'pill'])
export type StatusOptions = {hue?: Hue | undefined; label: string; presentation: StatusPresentation; tone: StatusTone}

// The name of a symbol SF Symbols ships, so a misspelt one does not compile.
export type SFSymbol = NonNullable<ImageProps['systemName']>

export type Figure = {label: string; value: string}

export type ButtonOptions = {
	description?: string | undefined
	// Drawn in the error colour, for what can't be undone.
	destructive?: boolean | undefined
	disabled?: boolean | undefined
	// The web submits this form instead of pressing; the iPhone presses.
	form?: string | undefined
	key?: string | undefined
	label: string
	press: Press
}

export type ChoiceOptions = {
	description?: string | undefined
	disabled?: boolean | undefined
	id: string
	label: string
	press?: Press | undefined
}

export type FactsOptions = {
	choices?: {items: readonly ChoiceOptions[]; label: string} | undefined
	values: readonly Figure[]
}

// What a row offers besides opening: its menu at a right click on the web or a hold on the iPhone, and on the iPhone the `swipe` item's button under a swipe.
export type RowActionOptions = {
	choose: ToolbarOptions['choose']
	items: readonly ToolbarMenuItemOptions[]
	label?: string | undefined
	// An item with a symbol or a destructive item; the web does nothing with it.
	swipe?: ToolbarMenuItemOptions | undefined
}

// A row that shows its contents beneath it, closed and open, on both hosts.
export type Disclosure = typeof Disclosure.Type
const Disclosure = Schema.Literals(['right', 'down'])

export type RowOptions<Content> = {
	actions?: RowActionOptions | undefined
	active: boolean
	chevron?: boolean | Disclosure | undefined
	cover?: Content | undefined
	depth?: number | undefined
	// The web draws the row as a link to this URL: a click opens it in place through `select`, and a modified click or the browser's menu opens or copies it.
	href?: string | undefined
	item: RowData
	lineTone?: Tone | undefined
	// An image source drawn before the overline's text.
	logo?: string | undefined
	mono?: boolean | undefined
	motionKey?: string | undefined
	muted?: boolean | undefined
	select?: Selection['select']
	status?: StatusOptions | undefined
	trailing?: Content | undefined
}

export const ROW_DEPTH_STEP = 12

export type SheetOptions<Content> = {
	actions?: Content | PaneContent<PaneLeaf<Content>>
	body: Content | PaneContent<PaneLeaf<Content>>
	confirmation?: ConfirmationOptions | undefined
	dismiss: Selection['back']
	height?: number | undefined
	label: string
	open: boolean
	pending?: boolean | undefined
	toolbar?: ToolbarOptions | undefined
}

export type ConfirmationOptions = {action: string; confirm: Press; message?: string | undefined}

export type LayoutOptions<Content> = {
	// The web's hard header, which stays above the content.
	header?: Content | undefined
	sheet?: SheetOptions<Content> | undefined
	title?: string | undefined
	toolbar?: ToolbarOptions | undefined
}

export type PaneContent<Leaf> = Leaf | readonly PaneContent<Leaf>[]
export type PaneLeaf<Content> = Exclude<Content, readonly unknown[]>

// Effect UI builders flatten one level; app pane slots may compose several lists.
export function paneChildren<Leaf>(content: Option.Option<PaneContent<Leaf>>): readonly Leaf[] {
	return Option.match(content, {
		onNone: Array.empty<Leaf>,
		onSome: found =>
			Array.isArray<PaneContent<Leaf>>(found)
				? Array.flatMap(found, child => paneChildren<Leaf>(Option.some(child)))
				: Array.of(found)
	})
}

// A refresh that failed while the old data stays shown: the notice's text and the press that tries again.
export type Stale = {retry: Press; text: string}

// The keyboard a field's text calls for: a decimal number's, or a web address's.
export type Keyboard = typeof Keyboard.Type
const Keyboard = Schema.Literals(['decimal', 'url'])

export type ReadState = typeof ReadState.Type
const ReadState = Schema.Literals(['ready', 'loading'])
export type ReadProblem = typeof ReadProblem.Type
const ReadProblem = Schema.Literals(['failed', 'stale'])
export type PaneRead = {state: ReadState} | ({state: ReadProblem} & Stale)

export type PaneTitleOptions<Content> = {
	badge?: Content | undefined
	leading?: Content | undefined
	subtitle?: string | undefined
	title: string
}

export type SearchOptions = {cancel: Press; input: Press; label: string; placeholder: string; value: string}

export type ListOptions<Content> = {
	defaultId?: string | undefined
	detail?: ListDetailOptions<Content> | undefined
	list: ListPaneOptions<Content>
	// A secondary region of the same page, not an item to navigate to.
	region?: PaneContent<PaneLeaf<Content>> | undefined
	// Flat web workspaces may drag the list's edge. A physical seam always owns the split instead.
	resizeList?: {detailMinimum: number; label: string; minimum: number} | undefined
	selection: Selection
	sheet?: SheetOptions<Content> | undefined
}

export type ListDetailOptions<Content> = {
	content?: PaneContent<PaneLeaf<Content>> | undefined
	heading?: PaneTitleOptions<Content> | undefined
	motionKey?: string | undefined
	rail?: PaneRailOptions<Content> | undefined
	state: PaneRead
	toolbar?: ToolbarOptions | undefined
}

export type ListPaneOptions<Content> = PaneTitleOptions<Content> & {
	bottom?: Content | undefined
	empty?: PaneContent<PaneLeaf<Content>> | undefined
	rail?: PaneRailOptions<Content> | undefined
	rows?: ((activeId: Selection['id'], wide: boolean, roomy: boolean) => PaneContent<PaneLeaf<Content>>) | undefined
	search?: SearchOptions | undefined
	state: PaneRead
	toolbar?: ToolbarOptions | undefined
	top?: Content | undefined
}

export type PaneRailOptions<Content> = {
	at: number
	content?: PaneContent<PaneLeaf<Content>> | undefined
	empty?: PaneContent<PaneLeaf<Content>> | undefined
	label: string
	primaryLabel: string
}

export type SymbolName = typeof SymbolName.Type
const SymbolName = Schema.Literals([
	'airplane.arrival',
	'airplane.departure',
	'airplane',
	'arrow.clockwise',
	'books.vertical',
	'car',
	'checkmark',
	'chevron.down',
	'chevron.left',
	'chevron.right',
	'clock',
	'cpu',
	'doc.on.clipboard',
	'doc.text',
	'document.on.clipboard',
	'ellipsis',
	'exclamationmark.circle',
	'line.3.horizontal.decrease',
	'link',
	'location',
	'paperclip',
	'photo',
	'play.fill',
	'plus',
	'rectangle.portrait.and.arrow.right',
	'sidebar.left',
	'square.and.arrow.up',
	'square.and.pencil',
	'square.stack',
	'stop.fill',
	'ticket',
	'xmark'
])

export type ToolbarMenuItemOptions = {
	checked?: boolean | undefined
	destructive?: boolean | undefined
	disabled?: boolean | undefined
	// A place the web opens in a new tab, drawn as a link so the browser can copy it, never as a command.
	href?: string | undefined
	id: string
	label: string
	// Drawn only in a toolbar's menu when the toolbar has folded its controls into it.
	overflow?: boolean | undefined
	symbol?: SymbolName | undefined
}

export type ToolbarActionOptions = {
	disabled?: boolean | undefined
	// A place the web opens in a new tab, drawn as a link so the browser can copy it, never as a command.
	href?: string | undefined
	id: string
	label: string
	menu?: readonly ToolbarMenuItemOptions[] | undefined
	nativeSymbol?: SFSymbol | undefined
	// Shown only while the list isn't beside the detail, as it repeats the list's rows.
	repeatsList?: boolean | undefined
	selected?: boolean | undefined
	symbol?: SymbolName | undefined
}

export type ToolbarOptions = {
	actions: readonly ToolbarActionOptions[]
	choose: View.Part<string, [event: string, id: (payload: unknown) => Selection['id']]>
}

function detailActionId(id: string) {
	return `detail:${id}`
}

// The single native split header still sends each event to its own pane.
export function splitToolbar(
	list: Option.Option<ToolbarOptions>,
	detail: Option.Option<ToolbarOptions>,
	options: {hidden: boolean}
) {
	const shown = Option.map(detail, toolbar => ({
		...toolbar,
		actions: Array.filter(toolbar.actions, action => options.hidden || action.repeatsList !== true)
	}))
	const prefixed = pipe(
		shown,
		Option.match({onNone: Array.empty<ToolbarActionOptions>, onSome: toolbar => toolbar.actions}),
		Array.map(action => ({
			...action,
			id: detailActionId(action.id),
			menu: pipe(
				Option.fromUndefinedOr(action.menu),
				Option.map(Array.map(item => ({...item, id: detailActionId(item.id)}))),
				Option.getOrUndefined
			)
		}))
	)
	return pipe(
		Option.zipWith(
			list,
			detail,
			(listed, own) =>
				({
					actions: [...listed.actions, ...prefixed],
					choose: (el, event, identify) =>
						own.choose(
							listed.choose(el, event, payload =>
								Option.filter(identify(payload), Predicate.not(String.startsWith('detail:')))
							),
							event,
							payload =>
								pipe(
									identify(payload),
									Option.filter(String.startsWith('detail:')),
									Option.map(String.slice('detail:'.length))
								)
						)
				}) satisfies ToolbarOptions
		),
		Option.orElse(() => shown),
		Option.orElse(() => list)
	)
}

// A toolbar whose 'sign-out' choice reaches only the shell's `pressWhen`; every other choice reaches the screen's `choose`.
export function signOutChoice(
	choose: ToolbarOptions['choose'],
	pressWhen: View.Part<string, [event: string, matches: (payload: unknown) => boolean]>
) {
	return ((el, event, idOf) =>
		pressWhen(
			choose(el, event, payload => Option.filter(idOf(payload), id => id !== 'sign-out')),
			event,
			payload => Option.contains(idOf(payload), 'sign-out')
		)) satisfies ToolbarOptions['choose']
}

export function chooseToolbar<M>(message: (input: {id: string}) => M) {
	return (el: View.ContainerBuilder<M>, event: string, identify: Parameters<ToolbarOptions['choose']>[2]) =>
		el.on(event, payload => Option.getOrUndefined(Option.map(identify(payload), id => message({id}))))
}

export function detailState(options: {defaultId?: string | undefined; detail?: unknown; selection: Selection}) {
	const hasDetail = options.detail !== undefined
	return {
		opened: Option.isSome(options.selection.id) && hasDetail,
		props: {defaultId: Option.fromUndefinedOr(options.defaultId), hasDetail, id: options.selection.id}
	}
}

// A failed read has no content; a failed refresh keeps the last ready content, not the empty state.
export function readChildren<Leaf>(
	state: PaneRead,
	content: () => Option.Option<PaneContent<Leaf>>,
	draw: {failed: (failed: Stale) => Leaf; notice: (stale: Stale) => Leaf; skeleton: () => Leaf},
	empty: Option.Option<PaneContent<Leaf>>
) {
	if (state.state === 'loading') return [draw.skeleton()]
	if (state.state === 'failed') return [draw.failed(state)]
	if (state.state === 'stale') return [draw.notice(state), ...paneChildren(content())]
	return paneChildren(Option.orElse(content(), () => empty))
}

type ListSelection = typeof ListSelection.Type
const ListSelection = Schema.Struct({selection: Schema.Array(Schema.Union([Schema.String, Schema.Finite]))})

// A native list's selection as the screen's message: a tap on a row sends what `open` makes of its id, and Back, or a second tap that leaves none, sends `back`.
export function chooseRow<M>(choice: {readonly back?: M; readonly open: (id: string) => Option.Option<M>}) {
	return (el: View.ContainerBuilder<M>, event: string) =>
		el.on(event, payload => {
			if (!Schema.is(ListSelection)(payload)) return undefined
			const id = pipe(
				Array.head(payload.selection),
				Option.filter(Predicate.isString),
				Option.getOrElse(Function.constant(''))
			)
			return id === '' ? choice.back : Option.getOrUndefined(choice.open(id))
		})
}
