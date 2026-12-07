import {Array, Option, Schema, String} from 'effect'

import type {ImageProps} from '@expo/ui/swift-ui'
import type {View} from 'effect/ui'

import type {RowData} from '#src/shared/row.ts'
import type {Hue, Tone} from '#src/shared/styles.ts'

// A part can explicitly supply an absent value to either host.
export type Absent = Schema.Undefined['Type']
export type Selection = {
	back: View.Part<string, [event: string]>
	id: string | Absent
	select: View.Part<string, [event: string, id: string]>
}

// An event binding with its message arguments already given.
export type Press = Selection['back']

// An existing button or destination, using the same binding and availability as its visible control.
export type Destination = ButtonOptions & {id: string}

export type Status = NonNullable<RowData['problem']>['status']
export type StatusTone = typeof StatusTone.Type
const StatusTone = Schema.Literals(['success', 'warning', 'error', 'info', 'identity'])
export type StatusPresentation = typeof StatusPresentation.Type
const StatusPresentation = Schema.Literals(['led', 'pill'])
export type StatusOptions = {hue?: Hue | Absent; label: string; presentation: StatusPresentation; tone: StatusTone}

// The name of a symbol SF Symbols ships, so a misspelt one does not compile.
export type SFSymbol = NonNullable<ImageProps['systemName']>

export type Figure = {label: string; value: string}

export type ButtonOptions = {
	description?: string | Absent
	// Drawn in the error colour, for what can't be undone.
	destructive?: boolean | Absent
	disabled?: boolean | Absent
	// The web submits this form instead of pressing; the iPhone presses.
	form?: string | Absent
	key?: string | Absent
	label: string
	press: Press
}

export type Choice = {
	description?: string | Absent
	disabled?: boolean | Absent
	id: string
	label: string
	press?: Press | Absent
}

export type FactsOptions = {choices?: {items: readonly Choice[]; label: string} | Absent; values: readonly Figure[]}

// What a row offers besides opening: on the web a menu at a right click, on the iPhone the `swipe` item's button under a swipe.
export type RowActions = {
	choose: ToolbarOptions['choose']
	items: readonly ToolbarMenuItem[]
	label?: string | Absent
	// The ID of an item with a symbol or a destructive item; the web does nothing with it.
	swipe?: string | Absent
}

// A row that shows its contents beneath it, closed and open, on both hosts.
export type Disclosure = typeof Disclosure.Type
const Disclosure = Schema.Literals(['right', 'down'])

export type RowOptions<Content> = {
	actions?: RowActions | Absent
	active: boolean
	chevron?: boolean | Disclosure | Absent
	cover?: Content | Absent
	depth?: number | Absent
	// The web draws the row as a link to this URL: a click opens it in place through `select`, and a modified click or the browser's menu opens or copies it.
	href?: string | Absent
	item: RowData
	lineTone?: Tone | Absent
	// An image source drawn before the overline's text.
	logo?: string | Absent
	mono?: boolean | Absent
	motionKey?: string | Absent
	muted?: boolean | Absent
	select?: Selection['select']
	status?: StatusOptions | Absent
	trailing?: Content | Absent
}

export const ROW_DEPTH_STEP = 12

export type SheetOptions<Content> = {
	actions?: Content | PaneContent<PaneLeaf<Content>>
	body: Content | PaneContent<PaneLeaf<Content>>
	confirmation?: {action: string; confirm: Press; message?: string | Absent} | Absent
	dismiss: Selection['back']
	height?: number | Absent
	label: string
	open: boolean
	pending?: boolean | Absent
	toolbar?: ToolbarOptions | Absent
}

export type LayoutOptions<Content> = {
	// The web's hard header, which stays above the content.
	header?: Content | Absent
	sheet?: SheetOptions<Content> | Absent
	title?: string | Absent
	toolbar?: ToolbarOptions | Absent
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
export type Stale = {retry: Press; text: string}

// The keyboard a field's text calls for: a decimal number's, or a web address's.
export type Keyboard = typeof Keyboard.Type
const Keyboard = Schema.Literals(['decimal', 'url'])

export type ReadState = typeof ReadState.Type
const ReadState = Schema.Literals(['ready', 'loading'])
export type ReadProblem = typeof ReadProblem.Type
const ReadProblem = Schema.Literals(['failed', 'stale'])
export type PaneRead = {state: ReadState} | ({state: ReadProblem} & Stale)

export type PaneTitle<Content> = {
	badge?: Content | Absent
	leading?: Content | Absent
	subtitle?: string | Absent
	title: string
}

export type SearchOptions = {cancel: Press; input: Press; label: string; placeholder: string; value: string}

export type ListOptions<Content> = {
	defaultId?: string | Absent
	detail?:
		| {
				content?: PaneContent<PaneLeaf<Content>> | Absent
				heading?: PaneTitle<Content> | Absent
				motionKey?: string | Absent
				rail?: PaneRail<Content> | Absent
				state: PaneRead
				toolbar?: ToolbarOptions | Absent
		  }
		| Absent
	list: PaneTitle<Content> & {
		bottom?: Content | Absent
		empty?: PaneContent<PaneLeaf<Content>> | Absent
		rail?: PaneRail<Content> | Absent
		rows?: ((activeId: Selection['id'], wide: boolean, roomy: boolean) => PaneContent<PaneLeaf<Content>>) | Absent
		search?: SearchOptions | Absent
		state: PaneRead
		toolbar?: ToolbarOptions | Absent
		top?: Content | Absent
	}
	// A secondary region of the same page, not an item to navigate to.
	region?: PaneContent<PaneLeaf<Content>> | Absent
	// Flat web workspaces may drag the list's edge. A physical seam always owns the split instead.
	resizeList?: {detailMinimum: number; label: string; minimum: number} | Absent
	selection: Selection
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
	checked?: boolean | Absent
	destructive?: boolean | Absent
	disabled?: boolean | Absent
	// A place the web opens in a new tab, drawn as a link so the browser can copy it, never as a command.
	href?: string | Absent
	id: string
	label: string
	// Drawn only in a toolbar's menu when the toolbar has folded its controls into it.
	overflow?: boolean | Absent
	symbol?: SymbolName | Absent
}

export type ToolbarAction = {
	disabled?: boolean | Absent
	// A place the web opens in a new tab, drawn as a link so the browser can copy it, never as a command.
	href?: string | Absent
	id: string
	label: string
	menu?: readonly ToolbarMenuItem[] | Absent
	nativeImage?: string | Absent
	nativeSymbol?: SFSymbol | Absent
	nativeText?: string | Absent
	// Shown only while the list isn't beside the detail, as it repeats the list's rows.
	repeatsList?: boolean | Absent
	selected?: boolean | Absent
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
export function splitToolbar(
	list: ToolbarOptions | Absent,
	detail: ToolbarOptions | Absent,
	options: {hidden: boolean}
) {
	if (detail === undefined) return list
	const actions = Array.filter(detail.actions, action => options.hidden || action.repeatsList !== true)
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

export function detailState(options: {defaultId?: string | Absent; detail?: unknown; selection: Selection}) {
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
	draw: {notice: (stale: Stale) => Leaf; skeleton: () => Leaf},
	empty?: PaneContent<Leaf>
) {
	if (state.state === 'loading') return [draw.skeleton()]
	if (state.state === 'failed') return [draw.notice(state)]
	if (state.state === 'stale') return [draw.notice(state), ...paneChildren(content())]
	return paneChildren(content() ?? empty)
}
