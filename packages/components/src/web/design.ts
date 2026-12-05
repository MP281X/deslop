import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/geist-mono/wght.css'
import './design.css'

import {Array, Boolean, Effect, Function, Option, Predicate, Record, pipe} from 'effect'
import type {Schema} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {watchDrops} from './drop.ts'
import {
	FocusNode,
	NavigateMenu,
	RestoreSheetFocus,
	WatchLayout,
	WatchWorkspace,
	paneDivider,
	paneGrid,
	panePair,
	paneScroll,
	primaryRows,
	secondaryRegion,
	splitBasis
} from './layout.ts'
import {ActionPalette, rangeControlId, toolbarCommands, toolbarRange} from './palette.ts'
import {Search} from './search.ts'
import {ReadStatus, actionLabel} from './status.ts'
import {Tabs, tabPanel} from './tabs.ts'

import type {LayoutStyle} from '#src/shared/components.ts'
import {ListModel, detailState, listMeasured, paneChildren, readChildren, skeletonRows} from '#src/shared/model.ts'
import type {
	Absent,
	LayoutOptions,
	ListOptions,
	PaneLeaf,
	PaneRail,
	PaneTitle,
	ListParts,
	Press,
	Selection,
	SheetOptions,
	SymbolName,
	ToolbarMenuItem,
	ToolbarOptions
} from '#src/shared/model.ts'
import {WatchSelectionMotion} from '#src/shared/navigation.ts'
import type {SearchableListOptions} from '#src/shared/search.ts'
import {colors, workbenchStyles} from '#src/shared/styles.ts'

const FONT = '-apple-system, system-ui, "Geist Variable", sans-serif'

const MONO = '"SF Mono", "Geist Mono Variable", monospace'

const UNITLESS = ['aspectRatio', 'flex', 'flexGrow', 'flexShrink', 'fontWeight', 'opacity', 'order', 'zIndex']

const ICON_SIZE = 18
const LIST_PANE = 'design-list-pane'
const FIGURES: Html.Style = {fontFamily: MONO, fontVariantNumeric: 'tabular-nums'}

export {FIGURES, FONT, MONO, ReadStatus, Search, WatchLayout, workbenchStyles}

export function optionalChild<A, B>(value: A | Absent, draw: (part: A) => B) {
	if (value === undefined) return undefined
	return draw(value)
}

export function webStyle(style: LayoutStyle) {
	return Record.map(style, (value, key) => {
		if (Predicate.isString(value)) return value
		if (Array.contains(UNITLESS, key)) return `${value}`
		return `${value}px`
	})
}

const control = {
	...webStyle(workbenchStyles.control),
	border: '0',
	color: colors.ink,
	cursor: 'pointer',
	fontFamily: FONT
}
const images = {
	airplane: new URL('./symbols/airplane.png', import.meta.url).href,
	'airplane.arrival': new URL('./symbols/airplane.arrival.png', import.meta.url).href,
	'airplane.departure': new URL('./symbols/airplane.departure.png', import.meta.url).href,
	'arrow.clockwise': new URL('./symbols/arrow.clockwise.png', import.meta.url).href,
	'books.vertical': new URL('./symbols/books.vertical.png', import.meta.url).href,
	car: new URL('./symbols/car.png', import.meta.url).href,
	checkmark: new URL('./symbols/checkmark.png', import.meta.url).href,
	'chevron.down': new URL('./symbols/chevron.down.png', import.meta.url).href,
	'chevron.left': new URL('./symbols/chevron.left.png', import.meta.url).href,
	'chevron.right': new URL('./symbols/chevron.right.png', import.meta.url).href,
	clock: new URL('./symbols/clock.png', import.meta.url).href,
	cpu: new URL('./symbols/cpu.png', import.meta.url).href,
	'doc.on.clipboard': new URL('./symbols/doc.on.clipboard.png', import.meta.url).href,
	'doc.text': new URL('./symbols/doc.text.png', import.meta.url).href,
	'document.on.clipboard': new URL('./symbols/document.on.clipboard.png', import.meta.url).href,
	ellipsis: new URL('./symbols/ellipsis.png', import.meta.url).href,
	'exclamationmark.circle': new URL('./symbols/exclamationmark.circle.png', import.meta.url).href,
	'line.3.horizontal.decrease': new URL('./symbols/line.3.horizontal.decrease.png', import.meta.url).href,
	link: new URL('./symbols/link.png', import.meta.url).href,
	location: new URL('./symbols/location.png', import.meta.url).href,
	paperclip: new URL('./symbols/paperclip.png', import.meta.url).href,
	photo: new URL('./symbols/photo.png', import.meta.url).href,
	'play.fill': new URL('./symbols/play.fill.png', import.meta.url).href,
	plus: new URL('./symbols/plus.png', import.meta.url).href,
	'rectangle.portrait.and.arrow.right': new URL('./symbols/rectangle.portrait.and.arrow.right.png', import.meta.url)
		.href,
	'sidebar.left': new URL('./symbols/sidebar.left.png', import.meta.url).href,
	'square.and.arrow.up': new URL('./symbols/square.and.arrow.up.png', import.meta.url).href,
	'square.and.pencil': new URL('./symbols/square.and.pencil.png', import.meta.url).href,
	'square.stack': new URL('./symbols/square.stack.png', import.meta.url).href,
	'stop.fill': new URL('./symbols/stop.fill.png', import.meta.url).href,
	ticket: new URL('./symbols/ticket.png', import.meta.url).href,
	xmark: new URL('./symbols/xmark.png', import.meta.url).href
} satisfies Record.ReadonlyRecord<SymbolName, string>

export function Icon<M>(h: Html.H<M>, name: SymbolName, size: number) {
	return h.span
		.attrs({'aria-hidden': 'true'})
		.style({
			backgroundColor: 'currentColor',
			display: 'inline-block',
			flexShrink: '0',
			height: `${size}px`,
			mask: `url("${images[name]}") center / contain no-repeat`,
			width: `${size}px`
		})
}

// A menu's items: each is its symbol and label, destructive ones in red after a separator.
export function menuItems<M>(
	h: Html.H<M>,
	options: {choose: ToolbarOptions['choose']; items: readonly ToolbarMenuItem[]}
) {
	return Array.flatMap(options.items, (item, index) => {
		// A command and a link look alike: the symbol, then the label taking the row.
		const look = {
			...control,
			backgroundColor: 'transparent',
			gap: '8px',
			justifyContent: 'flex-start',
			textAlign: 'start',
			width: '100%'
		}
		const content = [
			item.symbol !== undefined && Icon(h, item.symbol, ICON_SIZE),
			h.span.style({flex: '1', minWidth: '0', overflowWrap: 'anywhere'}).children(actionLabel(item.label))
		]
		return [
			item.destructive === true &&
				options.items[index - 1]?.destructive !== true &&
				index > 0 &&
				h.div
					.key(`${item.id}-separator`)
					.attr('role', 'separator')
					.style({backgroundColor: colors.rule, height: '1px', margin: '4px 6px'}),
			Option.match(Option.fromUndefinedOr(item.href), {
				onNone: () =>
					options.choose(
						Button(h, {props: {disabled: item.disabled}})
							.key(item.id)
							.class('design-menu-item')
							.attrs({
								'aria-pressed': pipe(
									Option.fromUndefinedOr(item.checked),
									Option.map(checked => `${checked}` as const),
									Option.getOrUndefined
								),
								...(item.overflow === true && {'data-overflow': ''})
							})
							.style({
								...look,
								color: Boolean.match(item.destructive === true, {
									onFalse: Function.constant(colors.ink),
									onTrue: Function.constant(colors.error)
								})
							})
							.children(...content, item.checked === true && Icon(h, 'checkmark', ICON_SIZE)),
						'click',
						() =>
							Boolean.match(
								item.disabled === true || Array.countBy(options.items, other => other.id === item.id) !== 1,
								{onFalse: () => item.id, onTrue: Function.constUndefined}
							)
					),
				onSome: href =>
					h.a
						.key(item.id)
						.class('design-menu-item')
						.attrs({href, rel: 'noreferrer', target: '_blank'})
						.style({...look, alignItems: 'center', boxSizing: 'border-box', display: 'flex', textDecoration: 'none'})
						.children(content)
			})
		]
	})
}

// The popover under a menu.
export function Menu<M>(
	h: Html.H<M>,
	options: {choose: ToolbarOptions['choose']; id?: string; items: readonly ToolbarMenuItem[]; label: string}
) {
	return h.div
		.class('design-menu')
		.attrs({'aria-label': options.label, id: options.id, role: 'group'})
		.onMount(NavigateMenu({}))
		.children(menuItems(h, options))
}

export function ControlButton<M>(h: Html.H<M>, disabled: boolean | Absent, destructive?: boolean) {
	return h.button
		.class('design-control design-button')
		.attr('type', 'button')
		.disabled(disabled === true)
		.style({...webStyle(workbenchStyles.control), ...(destructive === true && {color: colors.error})})
}

export function Notice<M>(h: Html.H<M>, text: string, retry?: Press) {
	return h.div.style({padding: '8px 12px'}).children(
		h.p
			.attr('role', 'status')
			.style({...webStyle(workbenchStyles.line), margin: '0'})
			.children(text),
		retry?.(ControlButton(h, false), 'click').children('Retry')
	)
}

export function Segmented<M>(
	h: Html.H<M>,
	label: string,
	items: readonly ToolbarMenuItem[],
	choose: ToolbarOptions['choose']
) {
	return h.div
		.class('design-segmented')
		.attrs({'aria-label': label, role: 'group'})
		.children(
			Array.map(items, item =>
				choose(
					ControlButton(h, item.disabled, item.destructive)
						.key(item.id)
						.attr(
							'aria-pressed',
							Option.getOrUndefined(Option.map(Option.fromUndefinedOr(item.checked), value => `${value}` as const))
						)
						.children(item.label),
					'click',
					() => item.id
				)
			)
		)
}

function toolbarView<M>(h: Html.H<M>, toolbar: ToolbarOptions | Absent, scope: string, label: string, icons = false) {
	if (toolbar === undefined || Array.isReadonlyArrayEmpty(toolbar.actions)) return undefined
	// A narrow screen folds a range and its neighbours into the toolbar's own popover menu.
	const folds =
		Array.some(toolbar.actions, action => toolbarRange(action) !== undefined) &&
		Array.some(
			toolbar.actions,
			action => action.menu !== undefined && !(scope === 'detail' && action.symbol === 'ellipsis')
		)
	const overflow = Boolean.match(folds, {
		onFalse: () => Array.empty<ToolbarMenuItem>(),
		onTrue: () =>
			Array.flatMap(toolbar.actions, action => {
				const range = toolbarRange(action)
				if (range !== undefined) return Array.map(range, item => ({...item, overflow: true as const}))
				if (action.menu !== undefined) return Array.empty<ToolbarMenuItem>()
				return [
					{
						disabled: action.disabled,
						id: action.id,
						label: action.label,
						overflow: true as const,
						symbol: action.symbol
					}
				]
			})
	})
	return h.div
		.class('design-toolbar')
		.attrs({'aria-label': label, role: 'group'})
		.children(
			// A named action either dispatches its existing binding or opens its own scoped popover.
			Array.map(toolbar.actions, action => {
				const range = toolbarRange(action)
				if (range !== undefined) {
					return Segmented(
						h,
						action.label,
						Array.map(range, item => ({...item, disabled: action.disabled === true || item.disabled === true})),
						toolbar.choose
					)
						.key(action.id)
						.id(rangeControlId(scope, action))
						.class('design-segmented design-range', folds && 'design-toolbar-folded')
				}
				if (scope === 'detail' && action.symbol === 'ellipsis' && action.menu !== undefined) {
					return h.div
						.key(action.id)
						.class('design-action-set')
						.children(
							Array.map(action.menu, item =>
								toolbar.choose(
									ControlButton(h, action.disabled === true || item.disabled === true, item.destructive)
										.key(item.id)
										.attr(
											'aria-pressed',
											Option.getOrUndefined(
												Option.map(Option.fromUndefinedOr(item.checked), checked => `${checked}` as const)
											)
										)
										.children(actionLabel(item.label)),
									'click',
									() => item.id
								)
							)
						)
				}
				// The header draws every action as its glyph, a menu's too.
				const symbol = Option.getOrUndefined(
					Option.liftPredicate(action.symbol, () => icons && (action.menu === undefined || scope === 'header'))
				)
				if (action.href !== undefined && action.menu === undefined) {
					return h.a
						.key(action.id)
						.class(
							'design-control design-icon-control',
							symbol !== undefined && 'design-toolbar-symbol',
							folds && 'design-toolbar-folded'
						)
						.attrs({
							'aria-label': actionLabel(action.label),
							href: action.href,
							rel: 'noreferrer',
							target: '_blank',
							title: actionLabel(action.label)
						})
						.children(optionalChild(symbol, name => Icon(h, name, ICON_SIZE)) ?? actionLabel(action.label))
				}
				const button = Button(h, {props: {disabled: action.disabled}})
					.class('design-control design-icon-control', symbol !== undefined && 'design-toolbar-symbol')
					.attrs({'aria-label': actionLabel(action.label), title: actionLabel(action.label)})
					.children(
						Boolean.match(action.menu !== undefined && action.symbol === 'ellipsis', {
							onFalse: () => optionalChild(symbol, name => Icon(h, name, ICON_SIZE)) ?? actionLabel(action.label),
							onTrue: Function.constant('More')
						})
					)
				if (action.menu === undefined) {
					return toolbar.choose(button.class(folds && 'design-toolbar-folded').key(action.id), 'click', () =>
						Boolean.match(
							action.disabled === true || Array.countBy(toolbar.actions, other => other.id === action.id) !== 1,
							{onFalse: () => action.id, onTrue: Function.constUndefined}
						)
					)
				}
				const id = `design-menu-${scope}-${encodeURIComponent(action.id)}`
				const extra = Boolean.match(folds && action.symbol !== 'ellipsis', {
					onFalse: Function.constant(overflow),
					onTrue: () => Array.empty<ToolbarMenuItem>()
				})
				return h.div
					.key(action.id)
					.attr('data-action', action.id)
					.children(
						button.attrs({'aria-controls': id, popovertarget: id}),
						Menu(h, {choose: toolbar.choose, id, items: [...action.menu, ...extra], label: action.label}).attr(
							'popover',
							'auto'
						)
					)
			})
		)
}

// A sheet over another is drawn inside the lower one's body, so the lower stays open under it.
export function Sheet<M, R>(h: Html.H<M>, options: SheetOptions<View.Input<M, R>>) {
	// A closed sheet stays drawn, so closing can ease out as opening rose in. A backdrop click asks to cancel, as Escape does.
	const dialog = h.dialog
		.modal(options.open)
		.attr('closedby', 'any')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})

	return Boolean.match(options.pending === true, {
		onFalse: () => options.dismiss(dialog, 'cancel'),
		onTrue: () => dialog
	})
		.class('design-sheet')
		.attr('aria-label', options.label)
		.style({
			...webStyle(workbenchStyles.sheet),
			border: '0',
			borderRadius: '0',
			boxSizing: 'border-box',
			color: colors.ink,
			display: undefined,
			fontFamily: FONT,
			height: pipe(
				Option.fromUndefinedOr(options.height),
				Option.map(fraction => `${fraction * 100}dvh`),
				Option.getOrUndefined
			),
			inset: 'auto 0 0',
			margin: '0 auto',
			maxHeight: '100dvh',
			paddingBottom: 'max(20px, env(safe-area-inset-bottom))',
			width: 'min(100%, 540px)'
		})
		.children(
			h.header
				.class('design-sheet-heading')
				.children(h.h2.children(options.label), toolbarView(h, options.toolbar, 'sheet', 'Sheet actions')),
			h.div.style({flex: '1', minHeight: '0', overflowY: 'auto'}).children(paneChildren(options.body)),
			options.actions !== undefined &&
				h.div.style(webStyle(workbenchStyles.sheetActions)).children(paneChildren(options.actions))
		)
}

// The actions as cells of the hard header.
export function HeaderActions<M>(h: Html.H<M>, toolbar: ToolbarOptions) {
	return toolbarView(h, toolbar, 'header', 'Actions', true)
}

function sidebarToggle<M>(h: Html.H<M>, parts: ListParts, glyph = false) {
	const toggle = parts
		.toggleList(Button(h), 'click')
		.class('design-control design-icon-control')
		.attrs({'aria-label': parts.listAction, 'aria-pressed': `${!parts.listHidden}`, title: parts.listAction})
		.children(
			Icon(h, 'sidebar.left', ICON_SIZE),
			Boolean.match(glyph, {onFalse: Function.constant(parts.listAction), onTrue: Function.constUndefined})
		)
	// Pressing it moves it between the pane docks, so the new one takes focus.
	if (!parts.focusToggle) return toggle
	return toggle.onMount(FocusNode({}))
}

function paneTitle<M, R>(h: Html.H<M>, heading: PaneTitle<View.Input<M, R>>, list: boolean, stale?: boolean) {
	const title = h.h1
		.class(
			Boolean.match(list, {
				onFalse: Function.constant('design-detail-title'),
				onTrue: Function.constant('design-workspace-title')
			})
		)
		.children(heading.title)
	return h.header
		.class('design-pane-title')
		.children(
			heading.leading,
			h.div
				.style({minWidth: '0'})
				.children(
					Boolean.match(heading.badge === undefined, {
						onFalse: () =>
							h.div
								.style({alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '8px'})
								.children(title, h.span.style({display: 'flex'}).children(heading.badge)),
						onTrue: () => title
					}),
					heading.subtitle !== undefined && h.p.class('design-caption').children(heading.subtitle)
				),
			stale !== undefined && ReadStatus(h, {props: {stale}})
		)
}

function frame<M>(h: Html.H<M>) {
	return h.main
		.onMount(RestoreSheetFocus({}))
		.style({
			...webStyle(workbenchStyles.frame),
			color: colors.ink,
			flexDirection: 'column',
			fontFamily: FONT,
			height: '100%',
			overflow: 'hidden'
		})
}

export function Layout<M, R>(
	h: Html.H<M>,
	options: LayoutOptions<View.Input<M, R>> & {content: View.Input<M, R>},
	stale = false
) {
	return frame(h).children(
		// A title takes the workspace's own header bar, with its padding and rule, over the content.
		options.title !== undefined &&
			h.div
				.class('design-dock design-list-dock design-workspace-bar')
				.children(paneTitle<M, R>(h, {title: options.title}, true, stale)),
		options.toolbar !== undefined && (toolbarView(h, options.toolbar, 'screen', 'Actions') ?? h.div.attr('hidden', '')),
		options.content,
		options.sheet !== undefined && Sheet<M, R>(h, options.sheet),
		ActionPalette(h, [...toolbarCommands(options.toolbar, 'screen'), ...(options.commands ?? [])])
	)
}

// Placeholder bars are one neutral gray, with no sweep and no hue.
function Bone<M>(h: Html.H<M>, width: string, height: string) {
	return h.span.style({...webStyle(workbenchStyles.bone), display: 'block', height, width})
}

// One live region outside the busy content, even when both panes show placeholders.
const AnnounceLoading = Mount.make('AnnounceDesignLoading', {}, (node: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const pane = Option.getOrThrowWith(
					Option.fromNullishOr(node.parentElement),
					() => new TypeError('The loading status needs a pane')
				)
				function update() {
					const text = Boolean.match(
						pipe(
							pane.querySelectorAll('[data-design-pending] > .design-delayed'),
							Array.fromIterable,
							Array.some(placeholder => placeholder.checkVisibility({opacityProperty: true, visibilityProperty: true}))
						),
						{onFalse: Function.constant(''), onTrue: Function.constant('Loading…')}
					)
					if (node.textContent !== text) node.replaceChildren(text)
				}

				function start(event: AnimationEvent) {
					if (event.animationName === 'design-fade-in') update()
				}

				// First load uses the shared deadline; later reads reveal after their own animation delay.
				pane.addEventListener('animationend', start)
				const observer = new MutationObserver(update)
				observer.observe(pane, {
					attributeFilter: ['data-design-first-pending', 'style'],
					childList: true,
					subtree: true
				})
				const page: HTMLElement = pane.ownerDocument.documentElement
				if (page.hasAttribute('data-design-first-load')) {
					observer.observe(page, {attributeFilter: ['data-design-first-load']})
				}
				update()
				return {observer, pane, start}
			}),
			() => Effect.never,
			listening =>
				Effect.sync(() => {
					listening.observer.disconnect()
					listening.pane.removeEventListener('animationend', listening.start)
				})
		),
		Component.noop
	)
)

function pendingContent<M>(h: Html.H<M>, content: View.Input<M>) {
	return h.div.key('pending-content').attrs({'aria-busy': 'true', 'data-design-pending': ''}).children(content)
}

// A rounded card holding rows; its first row's hairline falls above the card and is clipped.
export function Card<M>(h: Html.H<M>, children: View.Input<M>) {
	return h.div.style(webStyle(workbenchStyles.card)).children(h.div.style({marginTop: '-1px'}).children(children))
}

// A title bar, a line and a chart-sized block; they appear after 300 ms of loading.
export function DetailSkeleton<M>(h: Html.H<M>) {
	return pendingContent(
		h,
		h.div
			.class('design-delayed')
			.attr('aria-hidden', 'true')
			.style({display: 'flex', flexDirection: 'column', gap: '10px'})
			.children(
				Bone(h, '40%', '26px'),
				Bone(h, '26%', '13px'),
				h.span.style({
					...webStyle(workbenchStyles.bone),
					borderRadius: '0',
					display: 'block',
					height: '200px',
					marginTop: '10px'
				})
			)
	)
}

export type TabsOptions = {
	id: string
	items: Array.NonEmptyReadonlyArray<{active: boolean; id: string; label: string}>
	label: string
	select: Selection['select']
}

export type TabbedListOptions<C> = SearchableListOptions<C> & {
	tabs?: TabsOptions | Absent
	stale?: boolean
	workspaceBar?: Schema.Union<[Schema.Boolean, Schema.Literal<'always'>]>['Type']
	listActionIcons?: boolean
	backInWorkspaceBar?: Schema.Literals<['always', 'compact']>['Type']
	headingInBar?: boolean
	listFooter?: PaneLeaf<C>
	keepListFooterVisible?: boolean
	// A hidden list keeps its top and rows above the detail, for a page whose overview lives in the list.
	keepListBodyVisible?: boolean
	detailBarStart?: PaneLeaf<C>
	detailBarEnd?: PaneLeaf<C>
	detailFooter?: PaneLeaf<C>
	// The app's hard header, which holds the list's sidebar toggle (its back button once a detail fills the screen), search and actions as cells, so the list below holds only rows.
	header?: (cells: HeaderCells<C>) => PaneLeaf<C>
}

export type HeaderCells<C> = {search: C | Absent; toggle: C | Absent; toolbar: ToolbarOptions | Absent}

function railChildren<C>(rail: PaneRail<C>, active: boolean) {
	return paneChildren(rail.content ?? Option.getOrUndefined(Option.liftPredicate(rail.empty, () => active)))
}

export function ListDetail<M, R>(h: Html.H<M>, options: TabbedListOptions<View.Input<M, R>>) {
	const detailLayout = detailState(options)
	const shelf = options.list
	const hard = options.header !== undefined
	const persistentBar = options.workspaceBar === 'always'
	const rail = shelf.rail
	const listResize = options.resizeList
	const split = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(listResize), resize => ({
			label: resize.label,
			minimum: resize.minimum,
			remainder: resize.detailMinimum
		}))
	)

	const stale = options.stale === true || shelf.state.state === 'stale' || options.detail?.state.state === 'stale'
	const listEmpty = shelf.state.state === 'ready' && shelf.rows === undefined
	function showsRail(parts: ListParts, side: typeof rail) {
		return side !== undefined && parts.seam === undefined && parts.width >= side.at
	}

	function canResize(parts: ListParts) {
		return (
			split !== undefined &&
			parts.showSidebar &&
			!parts.listHidden &&
			parts.seam === undefined &&
			(rail === undefined || showsRail(parts, rail))
		)
	}

	function listOffscreen(parts: ListParts) {
		return parts.listHidden || (!parts.wide && detailLayout.opened)
	}

	function hiddenShelf(parts: ListParts) {
		return parts.listHidden && !persistentBar
	}

	function read(
		state: ListOptions<View.Input<M, R>>['list']['state'],
		content: () => ListOptions<View.Input<M, R>>['list']['empty'],
		skeleton: () => PaneLeaf<View.Input<M, R>>,
		empty?: ListOptions<View.Input<M, R>>['list']['empty']
	) {
		return readChildren(state, content, {notice: value => Notice(h, value.text, value.retry), skeleton}, empty)
	}

	function fullBar(parts: ListParts) {
		return (
			persistentBar ||
			(options.workspaceBar === true &&
				parts.showSidebar &&
				!parts.listHidden &&
				parts.seam === undefined &&
				parts.width >= 1024)
		)
	}

	function search(parts: ListParts, bar: boolean) {
		if (hard) return undefined
		// A narrow persistent bar has no room for it beside the title and actions.
		if (bar !== (fullBar(parts) && (parts.wide || !persistentBar)) || (persistentBar && listOffscreen(parts))) {
			return undefined
		}
		return optionalChild(options.search, value => Search(h, value))
	}

	function heading(parts: ListParts, value: PaneTitle<View.Input<M, R>> | Absent, bar: boolean) {
		if (
			(options.headingInBar === true && parts.showSidebar && parts.seam === undefined && parts.width >= 1024) !== bar
		) {
			return undefined
		}
		return optionalChild(value, title => paneTitle(h, title, false))
	}

	function backInBar(parts: ListParts) {
		return (
			!hard &&
			detailLayout.opened &&
			parts.detailVisible &&
			(options.backInWorkspaceBar === 'always' || (options.backInWorkspaceBar === 'compact' && !parts.wide))
		)
	}

	function backButton(glyph = false) {
		return options.selection
			.back(Button(h), 'click')
			.class('design-control design-back')
			.attr('aria-label', 'Back')
			.children(
				Icon(h, 'chevron.left', ICON_SIZE),
				Boolean.match(glyph, {
					onFalse: () => Boolean.match(persistentBar, {onFalse: () => shelf.title, onTrue: Function.constant('Back')}),
					onTrue: Function.constUndefined
				})
			)
	}

	function dock(parts: ListParts, bar: boolean) {
		if (hard || fullBar(parts) !== bar) return undefined
		const toolbar = toolbarView(h, shelf.toolbar, 'list', `${shelf.title} list actions`, options.listActionIcons)
		// A wide screen keeps the detail's column even with no detail to draw; the toggle can wait for one.
		const toggle =
			options.detail !== undefined &&
			parts.showSidebar &&
			(persistentBar || !parts.listHidden) &&
			sidebarToggle(h, parts)
		return h.div
			.key('dock')
			.class('design-dock design-list-dock', fullBar(parts) && 'design-workspace-bar')
			.children(
				backInBar(parts) && backButton(),
				paneTitle(h, shelf, true, stale),
				toggle !== false && h.div.class('design-toolbar').children(toggle),
				search(parts, true),
				toolbar
			)
	}

	const listDrawing = {
		actionDock(parts: ListParts) {
			if (hard) return 'header'
			if (fullBar(parts) || !listOffscreen(parts)) return 'list'
			if (hiddenShelf(parts) && parts.detailVisible) return 'hidden-list'
			return undefined
		},

		pane(
			parts: ListParts,
			paneDock: ReturnType<typeof dock>,
			footer: PaneLeaf<View.Input<M, R>> | Absent,
			footerInDetail: boolean
		) {
			const withRail = showsRail(parts, rail)
			const contents = [
				h.div
					.class('design-list-body')
					.style({
						display: listEmpty && 'flex',
						flex: listEmpty && '1',
						flexDirection: 'column',
						paddingBlockEnd: parts.wide && !withRail && rail?.content !== undefined && '0'
					})
					.children(
						search(parts, false),
						shelf.top,
						...read(
							shelf.state,
							() => primaryRows(parts, options),
							() =>
								pendingContent(
									h,
									h.div
										.class('design-delayed')
										.attr('aria-hidden', 'true')
										.style({paddingBlock: '10px'})
										.children(
											Card(
												h,
												// Eight neutral rows shaped like real ones; they appear after 300 ms of loading.
												Array.map(skeletonRows, (bar, index) =>
													h.div
														.key(`${index}`)
														.style({...webStyle(workbenchStyles.row), opacity: `${bar.opacity}`})
														.children(
															h.span.style({
																...webStyle(workbenchStyles.bone),
																borderRadius: '0',
																flexShrink: '0',
																height: '36px',
																width: '36px'
															}),
															h.span
																.style({...webStyle(workbenchStyles.rowBody), borderTop: `1px solid ${colors.rule}`})
																.children(
																	h.span
																		.style({...webStyle(workbenchStyles.lead), gap: '6px'})
																		.children(Bone(h, `${bar.title}%`, '13px'), Bone(h, `${bar.line}%`, '10px')),
																	Bone(h, '52px', '12px')
																)
														)
												)
											)
										)
								),
							shelf.empty
						),
						shelf.bottom
					)
			]
			const scroll = paneScroll(h, parts.bounded).children(
				Option.match(Option.fromUndefinedOr(rail), {
					onNone: () => contents,
					onSome: side =>
						panePair(h, parts, {
							active: withRail,
							id: 'design-list-primary',
							initial: `${parts.splitWidth}px`,
							label: side.label,
							pane: 'rail',
							primary: contents,
							primaryLabel: side.primaryLabel,
							rail: h.div
								.class('design-list-body')
								.style({paddingBlockStart: !withRail && '0'})
								.children(railChildren(side, withRail)),
							split: {minimum: 272, remainder: 264},
							visible: parts.wide && (withRail || side.content !== undefined)
						})
				})
			)
			const initial = `var(--design-initial-list, ${parts.splitWidth + Boolean.match(withRail, {onFalse: Function.constant(0), onTrue: Function.constant(328)})}px)`
			const basis = pipe(
				Option.fromUndefinedOr(split),
				Option.filter(() => canResize(parts)),
				Option.match({
					onNone: () => `0 0 ${initial}`,
					onSome: bounds => splitBasis(bounds, initial, parts.paneWidths.list)
				})
			)
			return h.section
				.class('design-dock-pane design-list-pane')
				.onMount(WatchSelectionMotion({id: detailLayout.props.id}))
				.attrs({
					'aria-label': 'List',
					hidden: Boolean.match(listOffscreen(parts), {
						onFalse: Function.constUndefined,
						onTrue: Function.constant('')
					}),
					id: Option.getOrUndefined(Option.liftPredicate(LIST_PANE, () => split !== undefined))
				})
				.style({
					...webStyle(workbenchStyles.pane),
					borderInlineEnd: canResize(parts) && 'none',
					...(parts.showSidebar && {flex: basis})
				})
				.children(
					listResize !== undefined &&
						rail === undefined &&
						parts.watch(
							h.span
								.key('measure')
								.attr('aria-hidden', 'true')
								.style({inset: '0', pointerEvents: 'none', position: 'absolute', visibility: 'hidden'}),
							Mount.map(WatchLayout({}), size => listMeasured({roomy: size.width >= 360}))
						),
					...Boolean.match(parts.showSidebar || (parts.bounded && options.region === undefined), {
						onFalse: () => [scroll, paneDock],
						onTrue: () => [paneDock, scroll]
					}),
					!footerInDetail && footer
				)
		}
	}

	return ListModel(h, {
		props: detailLayout.props,
		view: parts => {
			const paneDock = dock(parts, false)
			const footerInDetail = options.keepListFooterVisible === true && listOffscreen(parts)
			const footer = optionalChild(options.listFooter, content =>
				h.div
					.key('list-footer')
					.class('design-list-footer')
					.style({flexShrink: '0', minInlineSize: '0'})
					.children(content)
			)

			const list = listDrawing.pane(parts, paneDock, footer, footerInDetail)

			const backInDetail = parts.bounded || !parts.wide
			const phoneStatus = !parts.wide && ReadStatus(h, {props: {stale}})
			const visibleDetail = Option.filter(
				Option.fromUndefinedOr(options.detail),
				() => parts.bounded || parts.detailVisible
			)
			const detailToolbarOptions = Option.getOrUndefined(
				pipe(
					visibleDetail,
					Option.flatMap(panel => Option.fromUndefinedOr(panel.toolbar)),
					Option.map(toolbar => ({
						...toolbar,
						actions: Array.filter(
							toolbar.actions,
							action =>
								!(
									(persistentBar || parts.showSidebar) &&
									action.repeatsList === true &&
									Array.some(shelf.toolbar?.actions ?? [], item => item.id === action.id)
								)
						)
					}))
				)
			)
			const toolbarKey = Option.match(Option.fromUndefinedOr(detailLayout.props.id ?? detailLayout.props.defaultId), {
				onNone: Function.constant('detail'),
				onSome: id => `detail:${id}`
			})
			const shelfCommands = Option.match(Option.fromUndefinedOr(listDrawing.actionDock(parts)), {
				onNone: Array.empty,
				onSome: scope => toolbarCommands(shelf.toolbar, 'list', scope)
			})
			const panelToolbar = Option.getOrUndefined(Option.liftPredicate(detailToolbarOptions, () => parts.detailVisible))
			const listCommands = Option.getOrUndefined(
				Option.liftPredicate(
					shelf.commands,
					() => !listOffscreen(parts) && (shelf.state.state === 'ready' || shelf.state.state === 'stale')
				)
			)
			const detailCommands = Option.getOrUndefined(
				Option.liftPredicate(
					options.detail?.commands,
					() =>
						parts.detailVisible && (options.detail?.state.state === 'ready' || options.detail?.state.state === 'stale')
				)
			)
			const detailDock = Option.match(visibleDetail, {
				onNone: Function.constUndefined,
				onSome: panel => {
					// The dock survives the detail body. Its actions must not outlive the item they act on.
					const detailToolbar = toolbarView(h, detailToolbarOptions, 'detail', 'Detail actions')?.key(toolbarKey)
					const shelfAtDetail = hiddenShelf(parts) && !hard
					const listActions =
						shelfAtDetail && toolbarView(h, shelf.toolbar, 'hidden-list', `${shelf.title} list actions`)
					return h.div
						.key('dock')
						.class('design-dock')
						.children(
							shelfAtDetail &&
								h.div.class('design-toolbar').children(paneTitle(h, shelf, true, stale), sidebarToggle(h, parts)),
							heading(parts, panel.heading, true),
							options.detailBarStart,
							listActions,
							detailToolbar,
							options.detailBarEnd
						)
				}
			})
			const detailPane = Option.match(visibleDetail, {
				onNone: Function.constUndefined,
				onSome: panel => {
					// An opened detail with no heading or actions still needs a way out, even beside the list.
					const bareDetail =
						panel.heading === undefined &&
						panel.toolbar === undefined &&
						options.detailBarEnd === undefined &&
						options.detailFooter === undefined &&
						panel.state.state !== 'loading'
					// The header holds Back wherever the detail fills the screen.
					const backBar = Boolean.match(hard, {
						onFalse: () => backInDetail || bareDetail,
						onTrue: () => bareDetail && !backInDetail
					})
					const withFields = showsRail(parts, panel.rail)
					const keptRows = Boolean.match(options.keepListBodyVisible === true && listOffscreen(parts), {
						onFalse: () => [],
						onTrue: () => paneChildren(primaryRows(parts, options))
					})
					const detailContents = [
						Array.isReadonlyArrayNonEmpty(keptRows) && h.div.class('design-list-body').children(shelf.top, ...keptRows),
						heading(parts, panel.heading, false),
						listOffscreen(parts) && shelf.state.state === 'stale' && Notice(h, shelf.state.text, shelf.state.retry),
						...read(
							panel.state,
							() => panel.content,
							() => DetailSkeleton(h)
						),
						options.detailFooter
					]
					return h.section
						.class('design-detail design-dock-pane', detailLayout.opened && 'design-explicit-detail')
						.attrs({
							'aria-label': 'Detail',
							hidden: Boolean.match(parts.detailVisible, {
								onFalse: Function.constant(''),
								onTrue: Function.constUndefined
							})
						})
						.style(webStyle(workbenchStyles.pane))
						.children(
							detailLayout.opened &&
								!backInBar(parts) &&
								backBar &&
								h.div
									.key('back')
									.class('design-back-bar', parts.wide && !bareDetail && 'design-back-folded')
									.children(backButton(), phoneStatus),
							paneScroll(h, parts.bounded, detailLayout.props.id).children(
								h.div
									.key(detailLayout.props.id ?? 'board')
									.class('design-detail-body')
									.style(
										Boolean.match(withFields, {
											onFalse: () => ({}),
											onTrue: () => ({...webStyle(workbenchStyles.pane), maxWidth: 'none', padding: '0'})
										})
									)
									.children(
										Option.match(Option.fromUndefinedOr(panel.rail), {
											onNone: () => detailContents,
											onSome: fields =>
												panePair(h, parts, {
													active: withFields,
													id: 'design-detail-primary',
													initial: 'calc(100% - 408px)',
													label: fields.label,
													pane: 'detail',
													primary: h.div
														.style({
															display: 'flex',
															flexDirection: 'column',
															gap: '12px',
															padding: withFields && '8px 16px 16px'
														})
														.children(detailContents),
													primaryLabel: fields.primaryLabel,
													rail: h.div
														.style({
															display: 'flex',
															flexDirection: 'column',
															gap: '12px',
															padding: withFields && '8px 16px 16px',
															paddingBlockStart: !withFields && fields.content !== undefined && '12px'
														})
														.children(railChildren(fields, withFields)),
													split: {minimum: 340, remainder: 320},
													visible: true
												})
										})
									)
							),
							detailDock,
							footerInDetail && footer
						)
				}
			})
			return parts
				.watch(
					frame(h).class(
						'design-workspace-frame',
						options.region !== undefined && 'design-regions',
						hard && 'design-hard-frame'
					),
					WatchWorkspace({})
				)
				.children(
					dock(parts, true),
					options.header?.({
						search: optionalChild(options.search, value => Search(h, value)),
						// A detail that fills the screen is left by Back, else the list's pane is shown or hidden.
						toggle: Boolean.match(detailLayout.opened && backInDetail, {
							onFalse: () =>
								Boolean.match(options.detail !== undefined && parts.showSidebar, {
									onFalse: Function.constUndefined,
									onTrue: () => sidebarToggle(h, parts, true)
								}),
							onTrue: () => backButton(true)
						}),
						toolbar: shelf.toolbar
					}),
					optionalChild(options.tabs, value => Tabs(h, value)),
					h.div
						.attr('aria-hidden', 'true')
						.style({overflow: 'hidden', position: 'relative'})
						.children(h.span.class('design-seam-measure')),
					paneGrid(h, parts, options.region !== undefined, showsRail(parts, rail), detailLayout.props.id)
						.attrs(tabPanel(options.tabs))
						.children(
							list,
							optionalChild(split, bounds =>
								paneDivider(h, parts, bounds, {
									active: canResize(parts),
									controls: LIST_PANE,
									label: bounds.label,
									pane: 'list'
								})
							),
							detailPane,
							optionalChild(options.region, region => parts.seam !== undefined && secondaryRegion(h, region))
						),
					optionalChild(options.sheet, value => Sheet<M, R>(h, value)),
					ActionPalette(h, [
						...shelfCommands,
						...toolbarCommands(panelToolbar, toolbarKey, 'detail'),
						...(detailCommands ?? []),
						...(listCommands ?? [])
					]),
					h.span
						.attr('role', 'status')
						.style({clipPath: 'inset(50%)', height: '1px', overflow: 'hidden', position: 'absolute', width: '1px'})
						.onMount(AnnounceLoading({}))
				)
		}
	})
}

export function dropTarget(label: string, accent: string, available: boolean) {
	return watchDrops(
		label,
		`background-color:${colors.glass};border:2px dashed ${accent};border-radius:24px;
			box-sizing:border-box;color:${colors.ink};font:600 17px/1.35 ${FONT};height:auto;
			inset:12px;margin:0;padding:24px;place-items:center;pointer-events:none;text-align:center;width:auto`,
		available
	)
}
