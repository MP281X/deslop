import './split.css'
import './workspace.css'

import {Array, Function, HashSet, Option, String} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {Menu, narrowOverflow, readNotice} from './controls.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import {MirrorChart} from './mirror.ts'
import type {MirrorOptions} from './mirror.ts'
import {DetailDrawn, KeepPlace, skeleton} from './place.ts'
import {actionLabel} from './status.ts'
import {ICON_SIZE, Icon} from './style.ts'

import {checkedActions} from '#src/shared/model.ts'
import type {Press, ToolbarOptions} from '#src/shared/model.ts'
import type {PaneRead} from '#src/shared/panes.ts'
import {drawsChart} from '#src/shared/slots.ts'
import {colors} from '#src/shared/styles.ts'
import type {Hue} from '#src/shared/styles.ts'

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
	const heading = pane.title === '' ? undefined : `split-title-${place.name}`
	return h.section
		.key(place.name)
		.class('split-column')
		.attrs({
			'aria-busy': pane.read.loading && Option.isNone(pane.read.problem) ? 'true' : undefined,
			'aria-labelledby': heading,
			'data-pane': place.name
		})
		.children(
			h.header.class('split-head').children(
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
				heading !== undefined && h.h1.attrs({id: heading, tabindex: '-1'}).children(pane.title),
				pane.subtitle !== undefined && pane.subtitle !== '' && h.span.class('split-subtitle').children(pane.subtitle),
				pane.controls !== undefined && h.div.class('split-controls').children(pane.controls)
			),
			Option.match(pane.read.problem, {
				onNone: () => {
					const draw = pane.read.loading ? pane.waiting : pane.content
					return draw === undefined
						? skeleton(h)
						: h.div.key(place.contentKey).class('split-content').attr('data-scroll', '').children(draw())
				},
				onSome: problem =>
					h.div
						.key('problem')
						.class('split-state')
						.attr('data-recovery', '')
						.children(
							h.p.attr('role', 'status').children(problem),
							pane.read.retry &&
								place.retry(h.button.class('split-button').attr('type', 'button'), 'click').children('Retry')
						)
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
		readonly workspace: Hue
	}
) {
	return h.main
		.class('split')
		.attr('data-workspace', options.workspace)
		.style({'--accent': colors.accent[options.workspace]})
		.onMount(KeepPlace({}))
		.attr('data-open', Option.isSome(options.back) ? '' : undefined)
		.children(
			options.notice !== undefined && readNotice(h, options.notice),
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
		.attr('data-columns', options.columns === true ? '' : undefined)
		.children(options.rows)
}

export function section<M>(h: Html.H<M>, key: string, title: string, rows: View.Input<M>) {
	return h.div
		.key(key)
		.class('split-section')
		.children(title !== '' && h.h2.children(title), h.div.attr('role', 'list').children(rows))
}

function identifier<M>(h: Html.H<M>, shown: string, full = shown) {
	if (full === shown || !String.startsWith(full, shown)) return shown
	return h.span
		.style({userSelect: 'all'})
		.children(shown, h.span.style({fontSize: '0'}).children(String.slice(full, shown.length)))
}

// The one row: its mark and name, a line under the name when it needs one, colour only for state, at most one number and at most one action. With a link it opens its item in place.
export function row<M>(
	h: Html.H<M>,
	options: {
		readonly action?: View.Input<M>
		readonly active?: boolean | undefined
		readonly color?: string | undefined
		// Keep the full identifier available to hover, selection and copy.
		readonly full?: string | undefined
		readonly fullName?: string | undefined
		readonly id: string
		// Where the row leads, and the binding of its plain click, which opens the item without leaving the page.
		readonly link?:
			| {readonly href: string; readonly open: (link: ReturnType<typeof RowLink<M>>) => View.Input<M>}
			| undefined
		readonly mark?: View.Input<M>
		// Code, such as a model's name or a log line, in the monospaced face.
		readonly mono?: boolean | undefined
		readonly name: string
		// A quiet line under the name, such as where a session is from.
		readonly subtitle?: string | undefined
		readonly value?: string | undefined
		// A sentence, such as a rule, a log line or an attribute's value beside its name, wraps whole instead of ellipsising.
		readonly wrap?: boolean | undefined
	}
) {
	const shown = options.value !== undefined && options.value !== ''
	const name = h.span
		.class('split-name')
		.style(options.color === undefined ? {} : {color: options.color})
		.attr('title', options.fullName ?? (options.wrap === true ? undefined : options.name))
		.children(identifier(h, options.name, options.fullName))
	const label =
		options.subtitle !== undefined && options.subtitle !== ''
			? h.span.class('split-labels').children(name, h.span.class('split-row-line').children(options.subtitle))
			: name
	const value =
		shown &&
		h.span
			.class('split-value')
			.attr('title', options.full ?? (options.wrap === true ? undefined : options.value))
			.children(identifier(h, options.value, options.full))
	return h.div
		.key(options.id)
		.class('split-row')
		.attrs({
			'data-active': options.active === true ? '' : undefined,
			'data-mono': options.mono === true ? '' : undefined,
			'data-wrap': options.wrap === true ? '' : undefined,
			role: 'listitem'
		})
		.children(
			Option.match(Option.fromUndefinedOr(options.link), {
				onNone: () => h.span.class('split-row-label').children(options.mark, label, value),
				onSome: link =>
					link.open(
						RowLink(h, Option.some(link.href))
							.class('split-row-label')
							.attr('aria-current', options.active === true ? 'true' : undefined)
							.children(options.mark, label, value)
					)
			}),
			options.action
		)
}

// A person's mark: their picture in a circle, or their initial where they have none.
export function avatar<M>(h: Html.H<M>, options: {readonly initial: string; readonly url: Option.Option<string>}) {
	return h.span
		.class('split-avatar')
		.attr('aria-hidden', 'true')
		.children(
			Option.match(options.url, {
				onNone: () => options.initial,
				onSome: url => h.img.attrs({alt: '', referrerpolicy: 'no-referrer', src: url})
			})
		)
}

// A sheet's primary action can submit a named form or run an independent command.
export function PrimaryButton<M>(
	h: Html.H<M>,
	options: {readonly accent: Hue; readonly disabled?: boolean; readonly form?: string}
) {
	return Button(h, {
		props: {disabled: options.disabled === true, type: options.form === undefined ? 'button' : 'submit'}
	})
		.class('split-button')
		.attrs({'data-prominent': '', form: options.form})
		.style({'--split-hue': colors.accent[options.accent]})
}

// A row's one action, a small button in the app's hue, such as Sign In.
export function rowAction<M>(
	h: Html.H<M>,
	options: {readonly disabled: boolean; readonly hue: string; readonly label: string},
	press: Press
) {
	return press(
		h.button
			.class('split-button')
			.attr('type', 'button')
			.attr('data-prominent', '')
			.style({'--split-hue': options.hue})
			.disabled(options.disabled),
		'click'
	).children(options.label)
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
				items: Array.map(options.ranges, range => ({checked: range === options.selected, id: range, label: range})),
				label: 'Time range'
			}).attr('popover', 'auto')
		)
}

export function headerActions<M>(h: Html.H<M>, toolbar: ToolbarOptions) {
	if (Array.isReadonlyArrayEmpty(toolbar.actions)) return undefined
	const narrow = narrowOverflow(checkedActions(toolbar.actions))
	const folded = HashSet.fromIterable(Array.map(narrow.folded, action => action.id))
	const narrowId = `design-menu-split-${narrow.id}`
	return h.div
		.class('design-toolbar')
		.attrs({
			'aria-label': toolbar.actions.length > 1 ? 'Actions' : undefined,
			role: toolbar.actions.length > 1 ? 'group' : undefined
		})
		.children(
			Array.map(toolbar.actions, action => {
				const past = HashSet.has(folded, action.id) && 'design-toolbar-past'
				const symbol = Option.fromUndefinedOr(action.symbol)
				const content = Option.match(symbol, {
					onNone: () => actionLabel(action.label),
					onSome: name => [
						Icon(h, name, ICON_SIZE),
						action.placement === 'primaryAction' &&
							h.span.class('split-action-label').children(actionLabel(action.label))
					]
				})
				if (action.href !== undefined && action.menu === undefined && action.disabled !== true) {
					return h.a
						.key(action.id)
						.class('design-control design-icon-control', Option.isSome(symbol) && 'design-toolbar-symbol', past)
						.attrs({
							'aria-label': actionLabel(action.label),
							href: action.href,
							rel: 'noreferrer',
							target: '_blank',
							title: actionLabel(action.label)
						})
						.children(content)
				}
				const button = Button(h, {props: {disabled: action.disabled}})
					.class('design-control design-icon-control', Option.isSome(symbol) && 'design-toolbar-symbol')
					.attrs({'aria-label': actionLabel(action.label), title: actionLabel(action.label)})
					.children(content)
				if (action.menu === undefined) {
					return toolbar.choose(button.class(past).key(action.id), 'click', () =>
						action.disabled === true ? Option.none() : Option.some(action.id)
					)
				}
				const id = `design-menu-split-${encodeURIComponent(action.id)}`
				return h.div
					.key(action.id)
					.class(past)
					.attr('data-action', action.id)
					.children(
						button.attrs({'aria-controls': id, popovertarget: id}),
						Menu(h, {choose: toolbar.choose, id, items: action.menu, label: action.label}).attr('popover', 'auto')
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
	// Escape or a click outside closes it; not while a write runs or a delete question waits for its answer.
	readonly dismissible: boolean
	readonly label: string
	readonly open: boolean
}

// The one sheet, a plain modal over the page.
export function sheet<M>(h: Html.H<M>, options: Sheet<M>) {
	const dialog = h.dialog
		.modal(options.open)
		.attr('closedby', options.dismissible ? 'any' : 'none')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})
	return (options.dismissible ? options.dismiss(dialog, 'cancel') : dialog)
		.class('split-sheet')
		.attr('aria-label', options.label)
		.children(h.h2.children(options.label), options.body, h.div.class('split-sheet-actions').children(options.actions))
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
		.children(
			Option.getOrUndefined(
				Option.map(options.total, total =>
					h.p.class('split-total').children(h.b.children(total.value), ' ', h.span.children(total.unit))
				)
			),
			drawn && MirrorChart(h, options.chart),
			drawn && options.caption !== undefined && h.small.class('split-chart-caption').children(options.caption)
		)
}
