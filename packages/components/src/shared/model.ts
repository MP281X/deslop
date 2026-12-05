import {
	Array,
	Boolean,
	Context,
	Effect,
	Function,
	Number,
	Option,
	Predicate,
	Schema,
	Stream,
	String,
	SubscriptionRef
} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import type {Mount, View} from 'effect/ui'

import type {Hue, Tone} from '#src/shared/styles.ts'

const PLACEHOLDER_BARS = [
	{line: 70, title: 52},
	{line: 30, title: 34},
	{line: 36, title: 46},
	{line: 28, title: 40},
	{line: 40, title: 56},
	{line: 26, title: 38},
	{line: 34, title: 44},
	{line: 30, title: 50}
]

export type RowData = typeof RowData.Type
const RowData = Schema.Struct({
	id: Schema.String,
	line: Schema.String,
	overline: Schema.optional(Schema.Struct({text: Schema.String, time: Schema.optional(Schema.String)})),
	problem: Schema.optional(Schema.Struct({reason: Schema.String, status: Schema.Literals(['error', 'warning'])})),
	summary: Schema.optional(Schema.String),
	title: Schema.String,
	trailing: Schema.optional(Schema.String)
})

const RowMessage = UiSchema.TaggedEnum({
	BeganDrag: {},
	ClosedMenu: {},
	ClosedSwipe: {},
	Dragged: {width: Schema.Finite, x: Schema.Finite},
	Measured: {width: Schema.Finite},
	OpenedMenu: {x: Schema.UndefinedOr(Schema.Finite), y: Schema.UndefinedOr(Schema.Finite)},
	SettledSwipe: {}
})

// An open menu sits at the pointer, or beside its row when a key opened it; each step of a swipe's generation scrolls its row closed, and a drag past half the row's width marks it to close once it settles.
type RowState = typeof RowState.Type
const RowState = Schema.Struct({
	crossed: Schema.Boolean,
	generation: Schema.Finite,
	menuX: Schema.UndefinedOr(Schema.Finite),
	menuY: Schema.UndefinedOr(Schema.Finite),
	open: Schema.Boolean,
	width: Schema.Finite
})

function finite(value: unknown, key: string) {
	if (!Predicate.hasProperty(value, key)) return undefined
	const found = value[key]
	if (Predicate.isNumber(found)) return found
	return undefined
}

// The keys that open a context menu from the keyboard.
export const RowModel = Component.define({
	message: RowMessage,
	model: RowState,
	name: 'DesignRow',
	props: RowData
}).make({
	init: () => ({crossed: false, generation: 0, menuX: undefined, menuY: undefined, open: false, width: 0}),
	parts: (p, model) => ({
		// The iPhone's swipe: a new drag starts unmarked.
		beginDrag: p.part((el, event: string) => el.on(event, () => RowMessage.BeganDrag())),
		// The iPhone's swipe button, once pressed.
		closeSwipe: p.part((el, event: string) => el.on(event, () => RowMessage.ClosedSwipe())),
		// The web's Menu key and Shift+F10.
		contextKey: p.part((el, event: string) =>
			el.on(
				event,
				value =>
					Boolean.match(
						Predicate.hasProperty(value, 'key') &&
							(value.key === 'ContextMenu' ||
								(value.key === 'F10' && Predicate.hasProperty(value, 'shift') && value.shift === true)),
						{onFalse: Function.constUndefined, onTrue: () => RowMessage.OpenedMenu({x: undefined, y: undefined})}
					),
				{preventDefault: true}
			)
		),
		// The web's right click, which the browser's own menu never follows.
		contextMenu: p.part((el, event: string) =>
			el.on(event, value => RowMessage.OpenedMenu({x: finite(value, 'x'), y: finite(value, 'y')}), {
				preventDefault: 'always'
			})
		),
		// The iPhone's swipe, as the scroll view moves: the row's width and the drag's offset.
		drag: p.part((el, event: string) =>
			el.on(event, value => {
				const x = finite(value, 'x')
				const width = finite(value, 'width')
				if (x === undefined || width === undefined) return undefined
				return RowMessage.Dragged({width, x})
			})
		),
		generation: model.generation,
		line: p.props.problem?.reason ?? p.props.line,
		// The iPhone's swipe: the row's width, and the point a drag was let go.
		measure: p.part((el, event: string) =>
			el.on(event, value => {
				if (!Predicate.hasProperty(value, 'layout')) return undefined
				const width = finite(value.layout, 'width')
				if (width === undefined) return undefined
				return RowMessage.Measured({width})
			})
		),
		menuOpen: model.open,
		menuX: model.menuX,
		menuY: model.menuY,
		openMenu: p.part((el, event: string) => el.on(event, () => RowMessage.OpenedMenu({x: undefined, y: undefined}))),
		overline: p.props.overline,
		// The iPhone's swipe, once the scroll view stops moving, however it was let go.
		settle: p.part((el, event: string) => el.on(event, () => RowMessage.SettledSwipe())),
		status: p.props.problem?.status,
		summary: p.props.summary,
		title: p.props.title,
		toggleMenu: p.part((el, event: string) =>
			el.on(event, value => {
				if (!Predicate.hasProperty(value, 'open') || value.open !== false) return undefined
				return RowMessage.ClosedMenu()
			})
		),
		trailing: p.props.trailing,
		width: model.width
	}),
	update: {
		BeganDrag: $ => $.evolve({crossed: false}),
		ClosedMenu: $ => $.evolve({menuX: undefined, menuY: undefined, open: false}),
		ClosedSwipe: $ => $.evolve({generation: count => count + 1}),
		Dragged: ($, message) => {
			if (message.x <= message.width / 2) return $.model
			return $.evolve({crossed: true})
		},
		Measured: ($, message) => $.evolve({width: message.width}),
		OpenedMenu: ($, message) => $.evolve({menuX: message.x, menuY: message.y, open: true}),
		SettledSwipe: $ => {
			if (!$.model.crossed) return $.model
			return $.evolve({crossed: false, generation: count => count + 1})
		}
	}
})

export type SkeletonBar = typeof SkeletonBar.Type
const SkeletonBar = Schema.Struct({line: Schema.Finite, opacity: Schema.Finite, title: Schema.Finite})

// The loading list's rows: each bar's width in percent, fading from 1 to about .15 down the list.
export const skeletonRows: readonly SkeletonBar[] = Array.map(PLACEHOLDER_BARS, (bars, index) => ({
	...bars,
	opacity: Number.max(0.15, 1 - index * 0.12)
}))

type WebFrame = typeof WebFrame.Type
const WebFrame = Schema.Struct({
	seam: Schema.optionalKey(
		Schema.Struct({axis: Schema.Literals(['columns', 'rows']), gap: Schema.Finite, lead: Schema.Finite})
	)
})
const sameWebFrame = Schema.toEquivalence(Schema.UndefinedOr(WebFrame))
export type PaneName = typeof PaneName.Type
const PaneName = Schema.Literals(['list', 'rail', 'detail'])
const LayoutMessage = UiSchema.TaggedEnum({
	ListMeasured: {roomy: Schema.Boolean},
	PaneMoved: {pane: PaneName, width: Schema.Finite},
	Resized: {height: Schema.Finite, web: Schema.optionalKey(WebFrame), width: Schema.Finite},
	ToggledList: {}
})
type LayoutMessage = typeof LayoutMessage.Type

type Layout = typeof Layout.Type
// The sidebar toggle takes focus where it lands after it was pressed, which moves it between the list header and the detail's first row.
const Layout = Schema.Struct({
	focusToggle: Schema.Boolean,
	height: Schema.Finite,
	listHidden: Schema.Boolean,
	listRoomy: Schema.optionalKey(Schema.Boolean),
	paneWidths: Schema.Record(PaneName, Schema.optionalKey(Schema.Finite)),
	web: Schema.optionalKey(WebFrame),
	width: Schema.Finite
})

export function isWide(size: {width: number; height: number}) {
	return size.width >= 640 && (size.width >= 800 || size.height >= 600)
}

function splitWidth(layout: Layout) {
	if (layout.width < layout.height) return 270
	if (layout.width < 1000) return 320
	if (layout.web !== undefined) return 384
	return 380
}

export class WorkspaceFrame extends Context.Service<WorkspaceFrame, true>()(
	'@deslop/components/shared/model/WorkspaceFrame'
) {}

export class DetailPane extends Context.Service<DetailPane, SubscriptionRef.SubscriptionRef<boolean>>()(
	'@deslop/components/shared/model/DetailPane'
) {}

// fallow-ignore-next-line unused-export -- Own-logic tests exercise the layout decision without mounting a host.
export function paneState(
	// fallow-ignore-next-line private-type-leak -- The host owns the measured frame; tests supply an ordinary size.
	layout: {readonly height: number; readonly width: number; readonly web?: WebFrame},
	props: {readonly hasDetail: boolean; readonly id: string | Absent}
) {
	const wide = layout.web?.seam !== undefined || isWide(layout)
	// A wide screen keeps the detail's column only while the app has a detail to draw there, even an empty one.
	const showSidebar = wide && props.hasDetail
	return {detailVisible: showSidebar || (props.hasDetail && props.id !== undefined), showSidebar, wide}
}

// Scope the signal to the split that can draw an implicit detail.
// fallow-ignore-next-line unused-export -- The pane test drives the report without mounting a list-detail screen.
export const reportDetailPane = Stream.unwrap(
	Effect.map(
		Effect.serviceOption(DetailPane),
		Option.match({
			onNone: () => Stream.empty,
			onSome: pane =>
				Stream.scoped(
					Stream.fromEffectDrain(
						Effect.andThen(
							Effect.acquireRelease(SubscriptionRef.set(pane, true), () => SubscriptionRef.set(pane, false)),
							Effect.never
						)
					)
				)
		})
	)
)

// A narrow detail is explicit; its visibility must not authorize the default on Back.
// fallow-ignore-next-line unused-export -- Deploy tests the report and selection together without mounting a host.
export function detailPaneReport(
	layout: Parameters<typeof paneState>[0],
	props: {readonly hasDetail: boolean; readonly id: string | Absent}
) {
	return paneState(layout, props).showSidebar && Subscription.make('detail-pane', reportDetailPane)
}

export const ListModel = Component.define({
	message: LayoutMessage,
	model: Layout,
	name: 'DesignListDetail',
	props: Schema.Struct({
		defaultId: Schema.optional(Schema.String),
		hasDetail: Schema.Boolean,
		id: Schema.UndefinedOr(Schema.String)
	})
}).make({
	init: () => ({focusToggle: false, height: 0, listHidden: false, paneWidths: {}, width: 0}),
	parts: (p, model) => {
		const panes = paneState(model, p.props)
		const listHidden = panes.showSidebar && model.listHidden
		const seam = model.web?.seam
		const width = model.width
		const listWidth = Boolean.match(panes.showSidebar, {
			onFalse: () => width,
			onTrue: () => {
				if (seam?.axis === 'rows') return width
				return seam?.lead ?? splitWidth(model)
			}
		})
		return {
			...panes,
			activeId: Boolean.match(panes.showSidebar && !listHidden, {
				onFalse: Function.constUndefined,
				onTrue: () => p.props.id ?? p.props.defaultId
			}),
			bounded: model.web !== undefined,
			focusToggle: model.focusToggle,
			layout: p.part((el, event: string) =>
				el.on(event, value => {
					if (!Predicate.hasProperty(value, 'layout')) return undefined
					if (!Predicate.hasProperty(value.layout, 'width') || !Predicate.hasProperty(value.layout, 'height')) {
						return undefined
					}
					if (!Predicate.isNumber(value.layout.width) || !Predicate.isNumber(value.layout.height)) return undefined
					return LayoutMessage.Resized({height: value.layout.height, width: value.layout.width})
				})
			),
			listAction: Boolean.match(listHidden, {
				onFalse: Function.constant('Hide list'),
				onTrue: Function.constant('Show list')
			}),
			listHidden,
			// Whether the list column itself has room for a trend beside a row's figures.
			listRoomy: model.listRoomy ?? listWidth >= 360,
			paneWidths: model.paneWidths,
			seam,
			splitWidth: splitWidth(model),
			toggleList: p.part((el, event: string) => el.on(event, LayoutMessage.ToggledList())),
			watch: p.part((el, mount: Mount.Issued<LayoutMessage, never, unknown, never>) => el.onMount(mount)),
			width
		}
	},
	subscriptions: $ => [detailPaneReport($.model, $.props)],
	update: {
		ListMeasured: ($, message) => {
			if ($.model.listRoomy === message.roomy) return $.model
			return $.evolve({listRoomy: message.roomy})
		},
		PaneMoved: ($, message) => {
			if ($.model.paneWidths[message.pane] === message.width) return $.model
			return $.evolve({paneWidths: {...$.model.paneWidths, [message.pane]: message.width}})
		},
		Resized: ($, size) => {
			if (sameWebFrame($.model.web, size.web) && $.model.width === size.width && $.model.height === size.height) {
				return $.model
			}
			const next = $.evolve({...size, focusToggle: false})
			if (size.web !== undefined || isWide($.model) === isWide(size)) return next
			return next.viewTransition(['design-layout'])
		},
		ToggledList: $ => $.evolve({focusToggle: true, listHidden: !$.model.listHidden}).viewTransition(['design-layout'])
	}
})

export type ListParts = Component.Headless.Parts<typeof ListModel>
export const resized = LayoutMessage.Resized
export const listMeasured = LayoutMessage.ListMeasured
export const paneMoved = LayoutMessage.PaneMoved
// A part can explicitly supply an absent value to either host.
export type Absent = Schema.Undefined['Type']
export type Selection = {
	id: string | Absent
	select: View.Part<string, [event: string, id: string]>
	back: View.Part<string, [event: string]>
}

// An event binding with its message arguments already given.
export type Press = Selection['back']

// An existing button or destination, using the same binding and availability as its visible control.
export type PaletteAction = ButtonOptions & {id: string}

export type Status = NonNullable<RowData['problem']>['status']
export type StatusTone = typeof StatusTone.Type
const StatusTone = Schema.Literals(['success', 'warning', 'error', 'info', 'identity'])
export type StatusPresentation = typeof StatusPresentation.Type
const StatusPresentation = Schema.Literals(['led', 'pill'])
export type StatusOptions = {label: string; tone: StatusTone; hue?: Hue | Absent; presentation: StatusPresentation}

export type Figure = {label: string; value: string}

export type ButtonOptions = {
	label: string
	press: Press
	description?: string | Absent
	// Drawn in the error colour, for what can't be undone.
	destructive?: boolean | Absent
	disabled?: boolean | Absent
	// The web submits this form instead of pressing; the iPhone presses.
	form?: string | Absent
	key?: string | Absent
}

export type Choice = {
	id: string
	label: string
	description?: string | Absent
	disabled?: boolean | Absent
	press?: Press | Absent
}

export type FactsOptions = {values: readonly Figure[]; choices?: {label: string; items: readonly Choice[]} | Absent}

// What a row offers besides opening: on the web a menu at a right click, on the iPhone the `swipe` item's button under a swipe.
export type RowActions = {
	items: readonly ToolbarMenuItem[]
	choose: ToolbarOptions['choose']
	label?: string | Absent
	// The ID of an item with a symbol or a destructive item; the web does nothing with it.
	swipe?: string | Absent
}

// A row that shows its contents beneath it, closed and open, on both hosts.
export type Disclosure = typeof Disclosure.Type
const Disclosure = Schema.Literals(['right', 'down'])

export type RowOptions<Content> = {
	status?: StatusOptions | Absent
	lineTone?: Tone | Absent
	chevron?: boolean | Disclosure | Absent
	depth?: number | Absent
	motionKey?: string | Absent
	item: RowData
	active: boolean
	actions?: RowActions | Absent
	cover?: Content | Absent
	// The web draws the row as a link to this URL: a click opens it in place through `select`, and a modified click or the browser's menu opens or copies it.
	href?: string | Absent
	// An image source drawn before the overline's text.
	logo?: string | Absent
	mono?: boolean | Absent
	muted?: boolean | Absent
	select?: Selection['select']
	trailing?: Content | Absent
}

export const ROW_DEPTH_STEP = 12

export type SheetOptions<Content> = {
	open: boolean
	label: string
	dismiss: Selection['back']
	body: Content | PaneContent<PaneLeaf<Content>>
	actions?: Content | PaneContent<PaneLeaf<Content>>
	height?: number | Absent
	pending?: boolean | Absent
	toolbar?: ToolbarOptions | Absent
	confirmation?: {action: string; confirm: Press; message?: string | Absent} | Absent
}

export type LayoutOptions<Content> = {
	// The web's hard header, which stays above the content.
	header?: Content | Absent
	title?: string | Absent
	toolbar?: ToolbarOptions | Absent
	sheet?: SheetOptions<Content> | Absent
	commands?: readonly PaletteAction[] | Absent
}

export type PaneContent<Leaf> = Leaf | readonly PaneContent<Leaf>[]
export type PaneLeaf<Content> = Exclude<Content, readonly unknown[]>

// Effect UI builders flatten one level; app pane slots may compose several lists.
export function paneChildren<Leaf>(content?: PaneContent<Leaf>): readonly Leaf[] {
	if (content === undefined) return []
	if (Array.isArray<PaneContent<Leaf>>(content)) return Array.flatMap(content, paneChildren<Leaf>)
	return [content]
}

// A refresh that failed while the old data stays shown: the notice's text and the press that tries again.
export type Stale = {text: string; retry: Press}

// The keyboard a field's text calls for: a decimal number's, or a web address's.
export type Keyboard = typeof Keyboard.Type
const Keyboard = Schema.Literals(['decimal', 'url'])

export type ReadState = typeof ReadState.Type
const ReadState = Schema.Literals(['ready', 'loading'])
export type ReadProblem = typeof ReadProblem.Type
const ReadProblem = Schema.Literals(['failed', 'stale'])
export type PaneRead = {state: ReadState} | ({state: ReadProblem} & Stale)

export type PaneTitle<Content> = {
	title: string
	subtitle?: string | Absent
	leading?: Content | Absent
	badge?: Content | Absent
}

export type SearchOptions = {label: string; placeholder: string; value: string; input: Press; cancel: Press}

export type ListOptions<Content> = {
	selection: Selection
	defaultId?: string | Absent
	// Flat web workspaces may drag the list's edge. A physical seam always owns the split instead.
	resizeList?: {label: string; minimum: number; detailMinimum: number} | Absent
	// A secondary region of the same page, not an item to navigate to.
	region?: PaneContent<PaneLeaf<Content>> | Absent
	list: PaneTitle<Content> & {
		rail?: PaneRail<Content> | Absent
		state: PaneRead
		top?: Content | Absent
		bottom?: Content | Absent
		empty?: PaneContent<PaneLeaf<Content>> | Absent
		rows?: ((activeId: Selection['id'], wide: boolean, roomy: boolean) => PaneContent<PaneLeaf<Content>>) | Absent
		toolbar?: ToolbarOptions | Absent
		search?: SearchOptions | Absent
		commands?: readonly PaletteAction[] | Absent
	}
	detail?:
		| {
				heading?: PaneTitle<Content> | Absent
				state: PaneRead
				content?: PaneContent<PaneLeaf<Content>> | Absent
				toolbar?: ToolbarOptions | Absent
				commands?: readonly PaletteAction[] | Absent
				motionKey?: string | Absent
				rail?: PaneRail<Content> | Absent
		  }
		| Absent
	sheet?: SheetOptions<Content> | Absent
}

export type PaneRail<Content> = {
	at: number
	content: PaneContent<PaneLeaf<Content>> | Absent
	empty?: PaneContent<PaneLeaf<Content>> | Absent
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

export type ToolbarMenuItem = {
	id: string
	label: string
	checked?: boolean | Absent
	destructive?: boolean | Absent
	disabled?: boolean | Absent
	// A place the web opens in a new tab, drawn as a link so the browser can copy it, never as a command.
	href?: string | Absent
	// Drawn only in a toolbar's menu when the toolbar has folded its controls into it.
	overflow?: boolean | Absent
	// Opt in only at an executable leaf.
	palette?: boolean | Absent
	symbol?: SymbolName | Absent
}

export type ToolbarAction = {
	id: string
	label: string
	disabled?: boolean | Absent
	// A place the web opens in a new tab, drawn as a link so the browser can copy it, never as a command.
	href?: string | Absent
	menu?: readonly ToolbarMenuItem[] | Absent
	palette?: ToolbarMenuItem['palette']
	// Shown only while the list isn't beside the detail, as it repeats the list's rows.
	repeatsList?: boolean | Absent
	selected?: boolean | Absent
	nativeImage?: string | Absent
	nativeSymbol?: string | Absent
	nativeText?: string | Absent
	symbol?: SymbolName | Absent
}

export type ToolbarOptions = {
	actions: readonly ToolbarAction[]
	choose: View.Part<string, [event: string, id: (payload: unknown) => Selection['id']]>
}

function detailActionId(id: string) {
	return `detail:${id}`
}

// The single native split header still sends each event to its own pane.
export function splitToolbar(list: ToolbarOptions | Absent, detail: ToolbarOptions | Absent, hidden: boolean) {
	if (detail === undefined) return list
	const actions = Array.filter(detail.actions, action => hidden || action.repeatsList !== true)
	if (list === undefined) return {...detail, actions}
	return {
		actions: [
			...list.actions,
			...Array.map(actions, action => ({
				...action,
				id: detailActionId(action.id),
				menu: Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(action.menu), items =>
						Array.map(items, item => ({...item, id: detailActionId(item.id)}))
					)
				)
			}))
		],
		choose: (el, event, identify) =>
			detail.choose(
				list.choose(el, event, payload => {
					const id = identify(payload)
					if (id === undefined || String.startsWith(id, 'detail:')) return undefined
					return id
				}),
				event,
				payload => {
					const id = identify(payload)
					if (id === undefined || !String.startsWith(id, 'detail:')) return undefined
					return String.slice(id, 'detail:'.length)
				}
			)
	} satisfies ToolbarOptions
}

export function chooseToolbar<M>(message: (input: {id: string}) => M) {
	return (el: View.ContainerBuilder<M>, event: string, identify: Parameters<ToolbarOptions['choose']>[2]) =>
		el.on(event, payload => {
			const id = identify(payload)
			if (id === undefined) return undefined
			return message({id})
		})
}

export function detailState(options: {selection: Selection; defaultId?: string | Absent; detail?: unknown}) {
	const hasDetail = options.detail !== undefined
	return {
		opened: options.selection.id !== undefined && hasDetail,
		props: {defaultId: options.defaultId, hasDetail, id: options.selection.id}
	}
}

// A failed read has no content; a failed refresh keeps the last ready content, not the empty state.
export function readChildren<Leaf>(
	state: PaneRead,
	content: () => PaneContent<Leaf> | Absent,
	draw: {skeleton: () => Leaf; notice: (stale: Stale) => Leaf},
	empty?: PaneContent<Leaf>
) {
	if (state.state === 'loading') return [draw.skeleton()]
	if (state.state === 'failed') return [draw.notice(state)]
	if (state.state === 'stale') return [draw.notice(state), ...paneChildren(content())]
	return paneChildren(content() ?? empty)
}
