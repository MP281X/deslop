import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/geist-mono/wght.css'
import './design.css'

import {Component, Mount} from '@effect/ui'
import type {View} from '@effect/ui'
import {Button} from '@effect/ui-kit'
import type {Html} from '@effect/ui/html'

import {Array, Boolean, Effect, Function, MutableRef, Option, Predicate, Record, pipe} from 'effect'

import {FocusNode, WatchLayout} from './layout.ts'

import type {LayoutStyle} from '#src/shared/components.ts'
import {ListModel, detailState, listChildren, paneChildren, skeletonRows} from '#src/shared/model.ts'
import type {
	Absent,
	LayoutOptions,
	PaneLeaf,
	ListOptions,
	ListParts,
	Press,
	SheetOptions,
	SkeletonBar,
	Stale,
	SymbolName,
	ToolbarAction,
	ToolbarMenuItem,
	ToolbarOptions
} from '#src/shared/model.ts'
import {black, card, fold, hairline, ink, status, styles} from '#src/shared/styles.ts'

const FONT = '-apple-system, system-ui, "Geist Variable", sans-serif'

const MONO = '"SF Mono", "Geist Mono Variable", monospace'

const UNITLESS = ['aspectRatio', 'flex', 'flexGrow', 'flexShrink', 'fontWeight', 'opacity', 'order', 'zIndex']

const TRUNCATE: Html.Style = {minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}
const FIGURES: Html.Style = {fontVariantNumeric: 'tabular-nums'}
const ICON_SIZE = 18

export {FIGURES, FONT, MONO, TRUNCATE, WatchLayout, ink, status, styles}

export function webStyle(style: LayoutStyle) {
	return Record.map(style, (value, key) => {
		if (Predicate.isString(value)) return value
		if (Array.contains(UNITLESS, key)) return `${value}`
		return `${value}px`
	})
}

const control = {...webStyle(styles.control), border: '0', color: ink, cursor: 'pointer', fontFamily: FONT}
// The list header's and the detail row's buttons are 34 px circles; a plain one has no fill.
const roundControl = {
	...control,
	backgroundColor: card,
	borderRadius: '17px',
	flexShrink: '0',
	height: '34px',
	minHeight: '0',
	minWidth: '0',
	paddingInline: '0',
	width: '34px'
}
const plainControl = {...roundControl, backgroundColor: 'transparent'}

const images = {
	airplane: new URL('./symbols/airplane.png', import.meta.url).href,
	'airplane.arrival': new URL('./symbols/airplane.arrival.png', import.meta.url).href,
	'airplane.departure': new URL('./symbols/airplane.departure.png', import.meta.url).href,
	'arrow.clockwise': new URL('./symbols/arrow.clockwise.png', import.meta.url).href,
	'books.vertical': new URL('./symbols/books.vertical.png', import.meta.url).href,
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

// The popover under a menu: each item is its symbol and label, destructive ones in red after a separator.
export function Menu<M>(
	h: Html.H<M>,
	options: {
		choose: ToolbarOptions['choose']
		// A menu opened beside a row takes focus on its first item, as a toolbar's does not.
		focusFirst?: boolean
		id: string
		items: readonly ToolbarMenuItem[]
		label: string
		style?: Html.Style
	}
) {
	return h.div
		.class('design-menu')
		.attrs({'aria-label': options.label, id: options.id, role: 'group'})
		.style({
			backgroundColor: styles.sheet.backgroundColor,
			border: '0',
			borderRadius: '8px',
			boxSizing: 'border-box',
			color: ink,
			fontFamily: FONT,
			minWidth: '160px',
			padding: '4px',
			...options.style
		})
		.children(
			Array.flatMap(options.items, (item, index) => [
				item.destructive === true &&
					options.items[index - 1]?.destructive !== true &&
					index > 0 &&
					h.div
						.key(`${item.id}-separator`)
						.attr('role', 'separator')
						.style({backgroundColor: fold, height: '1px', margin: '4px 6px'}),
				options.choose(
					Button(h, {props: {disabled: item.disabled}})
						.key(item.id)
						.class('design-menu-item')
						.attrs({
							'aria-pressed': pipe(
								Option.fromUndefinedOr(item.checked),
								Option.map(checked => `${checked}`),
								Option.getOrUndefined
							),
							autofocus: Boolean.match(options.focusFirst === true && index === 0, {
								onFalse: Function.constUndefined,
								onTrue: Function.constant('')
							}),
							popovertarget: options.id,
							popovertargetaction: 'hide'
						})
						.style({
							...control,
							backgroundColor: 'transparent',
							color: Boolean.match(item.destructive === true, {
								onFalse: Function.constant(ink),
								onTrue: Function.constant(status.error)
							}),
							gap: '8px',
							justifyContent: 'flex-start',
							textAlign: 'start',
							width: '100%'
						})
						.children(
							item.symbol !== undefined && Icon(h, item.symbol, ICON_SIZE),
							h.span.style({flex: '1'}).children(item.label),
							item.checked === true && Icon(h, 'checkmark', ICON_SIZE)
						),
					'click',
					() => item.id
				)
			])
		)
}

export function ControlButton<M>(h: Html.H<M>, disabled: boolean | Absent, destructive?: boolean) {
	return h.button
		.class('design-control design-button')
		.attr('type', 'button')
		.disabled(disabled === true)
		.style({...webStyle(styles.control), ...(destructive === true && {color: status.error})})
}

export function Notice<M>(h: Html.H<M>, text: string, retry?: Press) {
	return h.div.style({padding: '8px 12px'}).children(
		h.p
			.attr('role', 'status')
			.style({...webStyle(styles.line), margin: '0'})
			.children(text),
		retry?.(ControlButton(h, false), 'click').children('Retry')
	)
}

// A toolbar button, or one that opens its menu beside it; `round` is the 34 px circle of the list header and the detail row.
function actionView<M>(h: Html.H<M>, toolbar: ToolbarOptions, action: ToolbarAction, scope: string, round: boolean) {
	const button = Button(h, {props: {disabled: action.disabled}})
		.class('design-control')
		.attrs({'aria-label': action.label, title: action.label})
		.style(Boolean.match(round, {onFalse: Function.constant(control), onTrue: Function.constant(roundControl)}))
		.children(
			Icon(
				h,
				action.symbol,
				Boolean.match(round, {onFalse: Function.constant(ICON_SIZE), onTrue: Function.constant(16)})
			)
		)
	if (action.menu === undefined) return toolbar.choose(button.key(action.id), 'click', () => action.id)
	const id = `design-menu-${scope}-${action.id}`
	return h.div
		.key(action.id)
		.children(
			button.attr('popovertarget', id),
			Menu(h, {choose: toolbar.choose, id, items: action.menu, label: action.label}).attr('popover', 'auto')
		)
}

// The toolbar of a sheet or of a screen with no list: one row of buttons.
function toolbarView<M>(h: Html.H<M>, toolbar?: ToolbarOptions, scope = 'screen') {
	return h.div
		.style({
			alignItems: 'center',
			display: 'flex',
			gap: '8px',
			justifyContent: 'flex-end',
			minHeight: '52px',
			padding: '0 12px'
		})
		.children(
			toolbar !== undefined && Array.map(toolbar.actions, action => actionView(h, toolbar, action, scope, false))
		)
}

function Sheet<M, R>(h: Html.H<M>, options: SheetOptions<View.Input<M, R>>) {
	if (!options.open) return undefined
	const dialog = h.dialog.modal(true).on('cancel', Function.constUndefined, {preventDefault: 'always'})
	const element = Boolean.match(options.pending === true, {
		onFalse: () => options.dismiss(dialog, 'cancel'),
		onTrue: () => dialog
	})
	return element
		.class('design-sheet')
		.attr('aria-label', options.label)
		.style({
			...webStyle(styles.sheet),
			border: '0',
			borderRadius: '20px 20px 0 0',
			boxSizing: 'border-box',
			colorScheme: 'dark',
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
			options.toolbar !== undefined && toolbarView(h, options.toolbar, 'sheet'),
			h.div.style({flex: '1', minHeight: '0', overflowY: 'auto'}).children(paneChildren(options.body)),
			options.actions !== undefined &&
				h.div.style(webStyle(styles.sheetActions)).children(paneChildren(options.actions))
		)
}

export function Toolbar<M>(h: Html.H<M>, toolbar: ToolbarOptions) {
	return toolbarView(h, toolbar)
}

function sidebarToggle<M>(h: Html.H<M>, parts: ListParts) {
	const toggle = parts
		.toggleList(Button(h), 'click')
		.class('design-control')
		.style(plainControl)
		.attrs({'aria-label': parts.listAction, 'aria-pressed': `${!parts.listHidden}`, title: parts.listAction})
		.children(Icon(h, 'sidebar.left', ICON_SIZE))
	// Pressing it moves it between the list header and the detail's first row, so the new one takes focus.
	if (!parts.focusToggle) return toggle
	return toggle.onMount(FocusNode({}))
}

// The list pane's first row: the app's mark and name, which keep at least 100 px, then the list toolbar's actions, which wrap below them when the pane is narrow, and, while the list shows beside a detail, the sidebar toggle.
function listHeader<M, R>(h: Html.H<M>, parts: ListParts, options: ListOptions<View.Input<M, R>>) {
	const toolbar = options.toolbar
	return h.header
		.style({
			alignItems: 'center',
			backgroundColor: black,
			display: 'flex',
			flexWrap: 'wrap',
			gap: '8px',
			padding: '14px 12px 6px 20px',
			position: 'sticky',
			top: '0',
			zIndex: '1'
		})
		.children(
			h.div
				.style({alignItems: 'center', display: 'flex', flex: '1 1 100px', gap: '8px', minWidth: '0'})
				.children(
					options.mark !== undefined &&
						h.img
							.attrs({alt: '', src: options.mark})
							.style({display: 'block', flexShrink: '0', height: '22px', imageRendering: 'pixelated', width: '22px'}),
					h.h1
						.style({...webStyle(styles.heading), ...TRUNCATE, fontSize: '17px', fontWeight: '700', margin: '0'})
						.children(options.name)
				),
			h.div
				.style({alignItems: 'center', display: 'flex', flexShrink: '0', gap: '8px', marginInlineStart: 'auto'})
				.children(
					toolbar !== undefined && Array.map(toolbar.actions, action => actionView(h, toolbar, action, 'list', true)),
					parts.showSidebar && !parts.listHidden && sidebarToggle(h, parts)
				)
		)
}

function frame<M>(h: Html.H<M>) {
	return h.main.style({
		...webStyle(styles.frame),
		color: ink,
		colorScheme: 'dark',
		flexDirection: 'column',
		fontFamily: FONT,
		height: '100%',
		overflow: 'hidden'
	})
}

export function Layout<M, R>(h: Html.H<M>, options: LayoutOptions<View.Input<M, R>> & {content: View.Input<M, R>}) {
	return frame(h).children(
		options.toolbar !== undefined && Toolbar(h, options.toolbar),
		options.content,
		options.sheet !== undefined && Sheet<M, R>(h, options.sheet)
	)
}

// Placeholder bars are one neutral gray, with no sweep and no hue.
function Bone<M>(h: Html.H<M>, width: string, height: string) {
	return h.span.style({...webStyle(styles.bone), display: 'block', height, width})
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
				const visible = MutableRef.make(Array.empty<HTMLElement>())

				function update() {
					const active = MutableRef.updateAndGet(
						visible,
						Array.filter(placeholder => pane.contains(placeholder) && placeholder.checkVisibility())
					)
					const text = Boolean.match(Array.isArrayNonEmpty(active), {
						onFalse: Function.constant(''),
						onTrue: Function.constant('Loading…')
					})
					if (node.textContent !== text) node.replaceChildren(text)
				}

				function start(event: AnimationEvent) {
					if (event.animationName !== 'design-fade-in' || !(event.target instanceof HTMLElement)) return
					if (!event.target.matches('[data-design-pending] > .design-delayed')) return
					MutableRef.update(visible, Array.append(event.target))
					update()
				}

				// The animation starts after the existing delay. Removal or a hidden pane clears its announcement.
				pane.addEventListener('animationstart', start)
				const observer = new MutationObserver(update)
				observer.observe(pane, {attributeFilter: ['style'], childList: true, subtree: true})
				return {observer, pane, start}
			}),
			() => Effect.never,
			listening =>
				Effect.sync(() => {
					listening.observer.disconnect()
					listening.pane.removeEventListener('animationstart', listening.start)
				})
		),
		Component.noop
	)
)

function loadingStatus<M>(h: Html.H<M>) {
	return h.span
		.attr('role', 'status')
		.style({clipPath: 'inset(50%)', height: '1px', overflow: 'hidden', position: 'absolute', width: '1px'})
		.onMount(AnnounceLoading({}))
}

function pendingContent<M>(h: Html.H<M>, content: View.Input<M>) {
	return h.div.key('pending-content').attrs({'aria-busy': 'true', 'data-design-pending': ''}).children(content)
}

// A rounded card holding rows; its first row's hairline falls above the card and is clipped.
export function Card<M>(h: Html.H<M>, children: View.Input<M>) {
	return h.div.style(webStyle(styles.card)).children(h.div.style({marginTop: '-1px'}).children(children))
}

function RowSkeleton<M>(h: Html.H<M>, bar: SkeletonBar, index: number) {
	return h.div
		.key(`${index}`)
		.style({...webStyle(styles.row), opacity: `${bar.opacity}`})
		.children(
			h.span.style({...webStyle(styles.bone), borderRadius: '9px', flexShrink: '0', height: '36px', width: '36px'}),
			h.span
				.style({...webStyle(styles.rowBody), borderTop: `.5px solid ${hairline}`})
				.children(
					h.span
						.style({...webStyle(styles.lead), gap: '6px'})
						.children(Bone(h, `${bar.title}%`, '13px'), Bone(h, `${bar.line}%`, '10px')),
					Bone(h, '52px', '12px')
				)
		)
}

// Eight neutral rows shaped like real ones; they appear after 300 ms of loading.
function ListSkeleton<M>(h: Html.H<M>) {
	return pendingContent(
		h,
		h.div
			.class('design-delayed')
			.attr('aria-hidden', 'true')
			.style({paddingBlock: '10px'})
			.children(
				Card(
					h,
					Array.map(skeletonRows, (bar, index) => RowSkeleton(h, bar, index))
				)
			)
	)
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
					...webStyle(styles.bone),
					borderRadius: '24px',
					display: 'block',
					height: '200px',
					marginTop: '10px'
				})
			)
	)
}

export function ListDetail<M, R>(h: Html.H<M>, options: ListOptions<View.Input<M, R>>) {
	const detailLayout = detailState(options)

	function notice(stale: Stale) {
		return Notice(h, stale.text, stale.retry)
	}

	function list(parts: ListParts) {
		const children = listChildren<PaneLeaf<View.Input<M, R>>, View.Input<M, R>>(options, parts, {
			notice,
			skeleton: () => ListSkeleton(h)
		})
		// The empty view fills the pane under the header, so all of it takes the tap.
		const empty = options.loading !== true && options.list === undefined
		return h.section
			.attr('aria-label', 'List')
			.style({
				...webStyle(styles.pane),
				borderInlineEnd: parts.showSidebar && `1px solid ${fold}`,
				boxSizing: 'border-box',
				display: Boolean.match(parts.listHidden || (!parts.wide && detailLayout.opened), {
					onFalse: () => Boolean.match(empty, {onFalse: Function.constant('block'), onTrue: Function.constant('flex')}),
					onTrue: Function.constant('none')
				}),
				flex: Boolean.match(parts.showSidebar, {
					onFalse: Function.constant('1'),
					onTrue: () => `0 0 ${parts.splitWidth}px`
				}),
				flexDirection: 'column',
				overflowY: 'auto'
			})
			.children(
				listHeader(h, parts, options),
				h.div
					.style({...webStyle(styles.rows), display: empty && 'flex', flex: empty && '1', flexDirection: 'column'})
					.children(...children)
			)
	}

	// The detail's first row: the back button or the sidebar toggle, the headline and the detail toolbar's actions.
	function detail(parts: ListParts) {
		const toolbar = options.toolbar
		const [first, ...rest] = Boolean.match(detailLayout.pending, {
			onFalse: () => paneChildren(options.detail),
			onTrue: () => [DetailSkeleton(h)]
		})
		return h.section
			.class('design-detail')
			.attr('aria-label', 'Detail')
			.style({...webStyle(styles.pane), overflowY: 'auto'})
			.children(
				h.div
					.key(detailLayout.props.id ?? 'board')
					.style({
						...webStyle(styles.detail),
						boxSizing: 'border-box',
						marginInline: 'auto',
						maxWidth: '1000px',
						width: '100%'
					})
					.children(
						// The row sticks to the top of the pane; the negative margins let its black cover the detail's padding.
						h.div
							.style({
								alignItems: 'center',
								backgroundColor: black,
								display: 'flex',
								gap: '12px',
								margin: `-${styles.detail.padding}px -${styles.detail.padding}px 0`,
								padding: `${styles.detail.padding}px ${styles.detail.padding}px 8px`,
								position: 'sticky',
								top: '0',
								zIndex: '1'
							})
							.children(
								!parts.wide &&
									detailLayout.opened &&
									options.selection
										.back(Button(h), 'click')
										.class('design-control')
										.attrs({'aria-label': 'Back', title: 'Back'})
										.style(plainControl)
										.children(Icon(h, 'chevron.left', ICON_SIZE)),
								parts.showSidebar && parts.listHidden && sidebarToggle(h, parts),
								h.div.style({flex: '1', minWidth: '0'}).children(first),
								// With the list hidden its actions move here, ahead of the detail's own.
								toolbar !== undefined &&
									parts.showSidebar &&
									parts.listHidden &&
									Array.map(toolbar.actions, action => actionView(h, toolbar, action, 'list-detail', true)),
								toolbar !== undefined &&
									!detailLayout.pending &&
									pipe(
										options.detailToolbar ?? [],
										Array.filter(action => !(parts.showSidebar && !parts.listHidden && action.repeatsList === true)),
										Array.map(action => actionView(h, toolbar, action, 'detail', true))
									)
							),
						// The list's notice moves here while the list is off screen.
						options.stale !== undefined && !(parts.showSidebar && !parts.listHidden) && notice(options.stale),
						rest
					)
			)
	}

	return ListModel(h, {
		props: detailLayout.props,
		view: parts =>
			parts.watch(frame(h), WatchLayout({})).children(
				h.div
					.class('design-panes')
					.style(webStyle(styles.panes))
					.children(list(parts), (parts.showSidebar || detailLayout.opened) && detail(parts)),
				options.sheet !== undefined && Sheet<M, R>(h, options.sheet),
				loadingStatus(h)
			)
	})
}
