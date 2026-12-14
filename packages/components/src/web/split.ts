import './split.css'
import './workspace.css'

import {Array, Function, HashSet, Option, Predicate, String, Struct} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {Menu, narrowOverflow, readNotice, webLabel} from './controls.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import {MirrorChart} from './mirror.ts'
import type {MirrorOptions} from './mirror.ts'
import {DetailDrawn, KeepPlace, skeleton} from './place.ts'
import {ICON_SIZE, Icon} from './style.ts'

import {Control, checkedActions} from '#src/shared/model.ts'
import type {Press, ToolbarOptions} from '#src/shared/model.ts'
import {PaneRead} from '#src/shared/panes.ts'
import {drawsChart} from '#src/shared/slots.ts'
import {colors} from '#src/shared/styles.ts'
import type {Hue} from '#src/shared/styles.ts'
import {container, muted, rigid, row, shrinks, statusMessage, wraps} from '#src/web/styles.ts'

export type ColumnOptions<M> = {
	readonly content: () => View.Input<M>
	// Controls at the end of the column's header, such as the range or the account menu.
	readonly controls?: View.Input<M>
	readonly read: PaneRead
	readonly subtitle?: string | undefined
	readonly title: string
	// What the column draws while its read loads, when it has more than rows to wait for: its static controls and what it already holds, with bones only where data is still on its way. Drawn in the content's own place, so the controls keep focus when the read lands.
	readonly waiting?: (() => View.Input<M>) | undefined
}

// The list's address, and the press that returns to it in place.
export type Back = {readonly href: string; readonly press: Press}

function column<M>(
	h: Html.H<M>,
	pane: ColumnOptions<M>,
	place: {readonly back: Option.Option<Back>; readonly contentKey: string; readonly name: string; readonly retry: Press}
) {
	const heading = String.isEmpty(pane.title) ? undefined : `split-title-${place.name}`
	return h.section
		.key(place.name)
		.class('split-column')
		.style({...shrinks, flexDirection: 'column', minHeight: '0'})
		.attrs({
			'aria-busy': PaneRead.is('Loading')(pane.read) ? 'true' : undefined,
			'aria-labelledby': heading,
			'data-pane': place.name
		})
		.children(
			h.header
				.class('split-head')
				.style(container)
				.children(
					Option.getOrUndefined(
						Option.map(place.back, back =>
							back.press(
								RowLink(h, Option.some(back.href))
									.class('split-back')
									.attr('data-back', '')
									.attr('aria-label', 'Back')
									.children(Icon(h, 'chevron.left', 16)),
								ROW_OPEN
							)
						)
					),
					Predicate.isNotUndefined(heading) && h.h1.attrs({id: heading, tabindex: '-1'}).children(pane.title),
					Predicate.isNotUndefined(pane.subtitle) &&
						!String.isEmpty(pane.subtitle) &&
						h.span
							.class('split-subtitle')
							.style({...shrinks, ...muted, flex: '1 1 0', fontSize: '13px', textOverflow: 'ellipsis'})
							.children(pane.subtitle),
					Predicate.isNotUndefined(pane.controls) &&
						h.div
							.class('split-controls')
							.style({...row, ...rigid, marginInlineStart: 'auto'})
							.children(pane.controls)
				),
			PaneRead.match(pane.read, {
				Failed: failed =>
					h.div
						.key('problem')
						.class('split-state')
						.style(statusMessage)
						.attr('data-recovery', '')
						.children(
							h.p.attr('role', 'status').children(failed.message),
							failed.retry &&
								place.retry(h.button.class('split-button').attr('type', 'button'), 'click').children('Retry')
						),
				Loading: () =>
					Predicate.isUndefined(pane.waiting)
						? skeleton(h)
						: h.div
								.key(place.contentKey)
								.class('split-content')
								.style({flex: '1', minHeight: '0', overflowY: 'auto', overscrollBehaviorY: 'contain'})
								.attr('data-scroll', '')
								.children(pane.waiting()),
				Ready: () =>
					h.div
						.key(place.contentKey)
						.class('split-content')
						.style({flex: '1', minHeight: '0', overflowY: 'auto', overscrollBehaviorY: 'contain'})
						.attr('data-scroll', '')
						.children(pane.content())
			})
		)
}

export function splitPane<M>(
	h: Html.H<M>,
	options: {
		// Where Back leads while an item is chosen; none shows the overview alone.
		readonly back: Option.Option<Back>
		readonly detail: ColumnOptions<M>
		// A fold retains the element and scroll offset. A different selection starts at the top.
		readonly detailKey: Option.Option<string>
		readonly list: ColumnOptions<M>
		readonly notice?: string | undefined
		readonly retry: Press
		readonly workspace: Hue | {readonly accent: Hue; readonly id: string}
	}
) {
	const workspace = Predicate.isString(options.workspace)
		? {accent: options.workspace, id: options.workspace}
		: options.workspace
	return h.main
		.class('split')
		.attr('data-workspace', workspace.id)
		.style({'--accent': colors.accent[workspace.accent]})
		.onMount(KeepPlace({}))
		.attr('data-open', Option.isSome(options.back) ? '' : undefined)
		.children(
			Predicate.isNotUndefined(options.notice) && readNotice(h, options.notice),
			column(h, options.list, {back: Option.none(), contentKey: 'content', name: 'list', retry: options.retry}),
			column(h, options.detail, {
				back: options.back,
				contentKey: Option.match(options.detailKey, {
					onNone: Function.constant('default'),
					onSome: key => `detail:${key}`
				}),
				name: 'detail',
				retry: options.retry
			}).onMount(DetailDrawn({}))
		)
}

export function list<M>(
	h: Html.H<M>,
	options: {readonly columns?: boolean; readonly key: string; readonly rows: View.Input<M>}
) {
	return h.div
		.key(options.key)
		.class('split-list')
		.style({paddingBlockEnd: '20px'})
		.attr('data-columns', options.columns === true ? '' : undefined)
		.children(options.rows)
}

export function section<M>(h: Html.H<M>, key: string, title: string, rows: View.Input<M>) {
	return h.div
		.key(key)
		.class('split-section')
		.attr('data-slot', 'section')
		.children(
			!String.isEmpty(title) && h.h2.attr('data-slot', 'heading').children(title),
			h.div.attr('role', 'list').children(rows)
		)
}

// A sheet's primary action can submit a named form or run an independent command.
export function PrimaryButton<M>(
	h: Html.H<M>,
	options: {readonly accent: Hue; readonly disabled?: boolean; readonly form?: string}
) {
	return Button(h, {
		props: {disabled: options.disabled === true, type: Predicate.isUndefined(options.form) ? 'button' : 'submit'}
	})
		.class('split-button')
		.attrs({'data-prominent': '', form: options.form})
		.style({'--split-hue': colors.accent[options.accent]})
}

export function rangeControl<M>(
	h: Html.H<M>,
	options: {readonly choose: ToolbarOptions['choose']; readonly ranges: readonly string[]; readonly selected: string}
) {
	const id = 'workspace-range'
	return h.div
		.class('split-range')
		.children(
			h.button
				.attrs({
					'aria-controls': id,
					'aria-label': `Time range, ${options.selected}`,
					popovertarget: id,
					type: 'button'
				})
				.children(Icon(h, 'clock', 15), options.selected, Icon(h, 'chevron.down', 11)),
			Menu(h, {
				choose: options.choose,
				id,
				items: Array.map(options.ranges, range =>
					Control.cases.Choice.make({checked: range === options.selected, id: range, label: range})
				),
				label: 'Time range'
			}).attr('popover', 'auto')
		)
}

export function headerActions<M>(h: Html.H<M>, toolbar: ToolbarOptions) {
	if (Array.isReadonlyArrayEmpty(toolbar.actions)) return undefined
	const narrow = narrowOverflow(checkedActions(toolbar.actions))
	const folded = HashSet.fromIterable(Array.map(narrow.folded, Struct.get('id')))
	const narrowId = `design-menu-split-${narrow.id}`
	return h.div
		.class('design-toolbar')
		.style(wraps)
		.attrs({
			'aria-label': toolbar.actions.length > 1 ? 'Actions' : undefined,
			role: toolbar.actions.length > 1 ? 'group' : undefined
		})
		.children(
			Array.map(toolbar.actions, action => {
				const past = HashSet.has(folded, action.id) && 'design-toolbar-past'
				const label = webLabel(action)
				const content = Option.match(action.symbol, {
					onNone: () => label,
					onSome: name => [
						Icon(h, name, ICON_SIZE),
						action.primary && h.span.class('split-action-label').children(label)
					]
				})
				if (Control.isAnyOf(['Link'])(action) && !action.disabled) {
					return h.a
						.key(action.id)
						.class('design-control design-icon-control', Option.isSome(action.symbol) && 'design-toolbar-symbol', past)
						.attrs({'aria-label': label, href: action.href, rel: 'noreferrer', target: '_blank', title: label})
						.children(content)
				}
				const button = Button(h, {props: {disabled: action.disabled}})
					.class('design-control design-icon-control', Option.isSome(action.symbol) && 'design-toolbar-symbol')
					.attrs({'aria-label': label, title: label})
					.children(content)
				if (!Control.isAnyOf(['Menu'])(action)) {
					return toolbar.choose(button.class(past).key(action.id), 'click', () =>
						action.disabled ? Option.none() : Option.some(action.id)
					)
				}
				const id = `design-menu-split-${encodeURIComponent(action.id)}`
				return h.div
					.key(action.id)
					.class(past)
					.attr('data-action', action.id)
					.children(
						button.attrs({'aria-controls': id, popovertarget: id}),
						Menu(h, {choose: toolbar.choose, id, items: action.items, label: action.label}).attr('popover', 'auto')
					)
			}),
			Array.isReadonlyArrayNonEmpty(narrow.items) &&
				h.div
					.key('narrow-more')
					.class('design-toolbar-overflow')
					.children(
						Button(h, {props: {}})
							.class('design-control design-icon-control design-toolbar-symbol')
							.attrs({'aria-controls': narrowId, 'aria-label': 'More', popovertarget: narrowId, title: 'More'})
							.children(Icon(h, 'ellipsis', ICON_SIZE)),
						Menu(h, {choose: toolbar.choose, id: narrowId, items: narrow.items, label: 'More'}).attr('popover', 'auto')
					)
		)
}

// What is asked of him over the panes: a titled modal with its answers at the foot.
export type Sheet<M> = {
	readonly actions: View.Input<M>
	readonly body: View.Input<M>
	readonly dismiss: Press
	readonly label: string
	readonly open: boolean
	// A write in flight, during which Escape and a click outside leave the sheet open.
	readonly pending: boolean
}

// The one sheet, a plain modal over the page, under a caller's shared style, since an element keeps only its last style.
export function sheet<M>(h: Html.H<M>, options: Sheet<M>, style: Html.Style = {}) {
	const dialog = h.dialog
		.modal(options.open)
		.attr('closedby', options.pending ? 'none' : 'any')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})
	return (options.pending ? dialog : options.dismiss(dialog, 'cancel'))
		.class('split-sheet')
		.style({
			boxShadow: '0 12px 36px rgb(0 0 0 / 28%)',
			boxSizing: 'border-box',
			maxHeight: 'calc(100dvh - 32px)',
			width: 'min(calc(100% - 32px), 480px)',
			...style
		})
		.attr('aria-label', options.label)
		.children(
			h.h2.children(options.label),
			options.body,
			h.div
				.class('split-sheet-actions')
				.style({
					borderBlockStart: '1px solid var(--lyra-border-subtle)',
					gap: '6px',
					justifyContent: 'flex-end',
					paddingBlockStart: '10px'
				})
				.children(options.actions)
		)
}

// The one chart over the range, under its total when it has one, such as `7.1M tokens`.
export function chartCell<M>(
	h: Html.H<M>,
	options: {
		readonly caption?: string
		readonly chart: MirrorOptions
		readonly total: Option.Option<{readonly unit: string; readonly value: string}>
	}
) {
	const drawn = drawsChart(options.chart)
	if (!drawn && Option.isNone(options.total)) return false
	return h.div
		.key('chart')
		.class('split-chart')
		.attr('data-summary', options.chart.summary === true ? '' : undefined)
		.children(
			Option.getOrUndefined(
				Option.map(options.total, total =>
					h.p
						.class('split-total')
						.style({...wraps, alignItems: 'baseline', display: 'flex', gap: '6px', margin: '0 0 10px'})
						.children(h.b.children(total.value), ' ', h.span.children(total.unit))
				)
			),
			drawn && MirrorChart(h, options.chart),
			drawn &&
				Predicate.isNotUndefined(options.caption) &&
				h.small.style({...muted, display: 'block', fontSize: '13px', marginTop: '8px'}).children(options.caption)
		)
}
